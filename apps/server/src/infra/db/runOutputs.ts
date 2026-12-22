import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

/**
 * The files a run saved, one row per run and path (ADR 0082). A file that is written again keeps
 * its row and gets the next version; up to five earlier ones stay in `run_output_versions`.
 *
 * Owner: the hub's database. The copies of each version live in the run's folder and are made and
 * removed by `apps/server/src/runFiles/`. The added columns are nullable: a row without a version
 * was saved with `filesInReply` off and is served from the run's own file. `still` is 1 when the
 * current version has a small picture, 0 when it cannot have one. Rollback: an older hub ignores
 * the columns and the second table.
 */
export type RunOutputKind = "image" | "mockup" | "report" | "file";

export interface RunOutputRecord {
  generating?: boolean;
  missing?: boolean;
  id: string;
  runId: string;
  workspaceId: string;
  threadId: string | null;
  messageId: string | null;
  agent: string | null;
  kind: RunOutputKind;
  title: string;
  filename: string;
  relPath: string;
  mimeType: string;
  sizeBytes: number;
  previewText: string | null;
  createdAt: string;
  /** Counts up from 1 each time the file changes. Not set: the hub keeps no copy of it. */
  version?: number;
  /** Of a picture that was opened, upright. */
  width?: number;
  height?: number;
  /** This version has a small picture, or cannot have one. Not set: nobody knows yet. */
  still?: boolean;
  /** The average colour of that picture, #rrggbb. */
  tint?: string;
}

/** What is known once a small picture was made. */
export interface RunOutputStill {
  tint: string | null;
  width?: number;
  height?: number;
}

export interface AddRunOutputInput {
  id?: string;
  runId: string;
  workspaceId: string;
  threadId?: string | null;
  messageId?: string | null;
  agent?: string | null;
  kind: RunOutputKind;
  title: string;
  filename: string;
  relPath: string;
  mimeType: string;
  sizeBytes: number;
  previewText?: string | null;
}

export interface ReadyRunOutput extends AddRunOutputInput {
  contentHash: string;
  width?: number | null;
  height?: number | null;
}

/** One version of a file, as its URL names it. */
export interface RunOutputVersion {
  version: number;
  contentHash: string;
}

interface RunOutputRow {
  id: string;
  run_id: string;
  workspace_id: string;
  thread_id: string | null;
  message_id: string | null;
  agent: string | null;
  kind: RunOutputKind;
  title: string;
  filename: string;
  rel_path: string;
  mime_type: string;
  size_bytes: number;
  preview_text: string | null;
  created_at: string;
  version: number | null;
  content_hash: string | null;
  width: number | null;
  height: number | null;
  still: number | null;
  tint: string | null;
}

const MAX_EARLIER_VERSIONS = 5;
const COLUMNS = `id, run_id, workspace_id, thread_id, message_id, agent, kind, title, filename, rel_path,
  mime_type, size_bytes, preview_text, created_at, version, content_hash, width, height, still, tint`;

const VERSIONS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS run_output_versions (
    output_id TEXT NOT NULL REFERENCES run_outputs(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    replaced_at TEXT NOT NULL,
    PRIMARY KEY (output_id, version)
  ) STRICT;
`;

function toRecord(row: RunOutputRow): RunOutputRecord {
  return {
    id: row.id,
    runId: row.run_id,
    workspaceId: row.workspace_id,
    threadId: row.thread_id ?? null,
    messageId: row.message_id ?? null,
    agent: row.agent ?? null,
    kind: row.kind,
    title: row.title,
    filename: row.filename,
    relPath: row.rel_path,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    previewText: row.preview_text ?? null,
    createdAt: row.created_at,
    ...(row.version ? { version: Number(row.version) } : {}),
    ...(row.width && row.height ? { width: Number(row.width), height: Number(row.height) } : {}),
    ...(row.still === null ? {} : { still: Boolean(row.still) }),
    ...(row.tint ? { tint: row.tint } : {})
  };
}

/** Adds what ADR 0082 needs. Safe to run on every start. */
export function migrateRunOutputs(
  db: DatabaseSync,
  ensureColumn: (table: string, column: string, definition: string) => unknown,
  withWriteTx: <T>(fn: () => T) => T
): void {
  for (const column of ["version", "width", "height", "still"]) ensureColumn("run_outputs", column, "INTEGER");
  for (const column of ["content_hash", "tint"]) ensureColumn("run_outputs", column, "TEXT");
  db.exec(VERSIONS_SCHEMA);
  const unique = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_outputs_run_path'`).get();
  if (unique) return;
  withWriteTx(() => {
    mergeDuplicates(db);
    db.exec(`CREATE UNIQUE INDEX idx_outputs_run_path ON run_outputs(run_id, rel_path)`);
  });
}

/**
 * Two rows for one file become the newest one, which is the one a link opens. A message that
 * names an older one is pointed at it, so its card stays.
 */
function mergeDuplicates(db: DatabaseSync): void {
  const older = db.prepare(`
    SELECT old.id AS id, (
      SELECT id FROM run_outputs WHERE run_id = old.run_id AND rel_path = old.rel_path
      ORDER BY created_at DESC, rowid DESC LIMIT 1
    ) AS kept
    FROM run_outputs old
    WHERE EXISTS (SELECT 1 FROM run_outputs b WHERE b.run_id = old.run_id AND b.rel_path = old.rel_path AND b.rowid <> old.rowid)
  `).all() as Array<{ id: string; kept: string }>;
  const repoint = db.prepare(`UPDATE messages SET metadata_json = replace(metadata_json, ?, ?) WHERE instr(metadata_json, ?) > 0`);
  const drop = db.prepare(`DELETE FROM run_outputs WHERE id = ?`);
  for (const { id, kept } of older) {
    if (id === kept) continue;
    repoint.run(id, kept, id);
    drop.run(id);
  }
}

export class RunOutputStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly withWriteTx: <T>(fn: () => T) => T
  ) {}

  /** Saves a file without a version. The same path of a run is one row: it is updated and keeps its id. */
  add(input: AddRunOutputInput): RunOutputRecord {
    const row = this.db
      .prepare(
        `INSERT INTO run_outputs (
           id, run_id, workspace_id, thread_id, message_id, agent, kind, title,
           filename, rel_path, mime_type, size_bytes, preview_text, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id, rel_path) DO UPDATE SET
           message_id = excluded.message_id, kind = excluded.kind, title = excluded.title, mime_type = excluded.mime_type,
           size_bytes = excluded.size_bytes, preview_text = excluded.preview_text
         RETURNING ${COLUMNS}`
      )
      .get(
        input.id ?? randomUUID(),
        input.runId,
        input.workspaceId,
        input.threadId ?? null,
        input.messageId ?? null,
        input.agent ?? null,
        input.kind,
        input.title,
        input.filename,
        input.relPath,
        input.mimeType,
        input.sizeBytes,
        input.previewText ?? null,
        new Date().toISOString()
      ) as unknown as RunOutputRow;
    return toRecord(row);
  }

  /**
   * Saves what a file holds now. The same content changes nothing; other content is the next
   * version of the same row. `place` puts the copy where this version belongs, inside the
   * transaction, so a row never names a copy that is not there. Returns the versions that fell
   * off the end, whose copies can go.
   */
  saveVersion(input: ReadyRunOutput, place: (id: string, version: number) => void): { record: RunOutputRecord; dropped: number[] } {
    return this.withWriteTx(() => {
      const row = this.db.prepare(`SELECT ${COLUMNS} FROM run_outputs WHERE run_id = ? AND rel_path = ?`)
        .get(input.runId, input.relPath) as unknown as RunOutputRow | undefined;
      if (row?.version && row.content_hash === input.contentHash) return { record: toRecord(row), dropped: [] };
      const id = row?.id ?? this.add(input).id;
      const version = (row?.version ?? 0) + 1;
      if (row?.version) {
        this.db.prepare(
          `INSERT INTO run_output_versions (output_id, version, content_hash, size_bytes, width, height, replaced_at)
           SELECT id, version, content_hash, size_bytes, width, height, ? FROM run_outputs WHERE id = ?`
        ).run(new Date().toISOString(), id);
      }
      const dropped = this.db.prepare(
        `DELETE FROM run_output_versions WHERE output_id = ? AND version < ? RETURNING version`
      ).all(id, version - MAX_EARLIER_VERSIONS) as Array<{ version: number }>;
      this.db.prepare(
        `UPDATE run_outputs SET version = ?, content_hash = ?, size_bytes = ?, width = ?, height = ?, preview_text = ?, kind = ?, still = NULL, tint = NULL
         WHERE id = ?`
      ).run(version, input.contentHash, input.sizeBytes, input.width ?? null, input.height ?? null, input.previewText ?? null, input.kind, id);
      place(id, version);
      return { record: this.get(id)!, dropped: dropped.map((d) => Number(d.version)) };
    });
  }

  /**
   * Notes the small picture of a version, or that it cannot have one. `place` puts it where it
   * belongs, inside the transaction, so a file that went meanwhile leaves none behind. Returns
   * the file as it is now, or null when the hub no longer keeps that version.
   */
  setStill(id: string, version: number, still: RunOutputStill | null, place: () => void): RunOutputRecord | null {
    return this.withWriteTx(() => {
      if (!this.version(id, version)) return null;
      if (still) place();
      this.db.prepare(
        `UPDATE run_outputs SET still = ?, tint = ?, width = COALESCE(?, width), height = COALESCE(?, height) WHERE id = ? AND version = ?`
      ).run(still ? 1 : 0, still?.tint ?? null, still?.width ?? null, still?.height ?? null, id, version);
      return this.get(id);
    });
  }

  /** Every file of an ended run belongs to its message. */
  setMessage(runId: string, messageId: string | null): void {
    this.db.prepare(`UPDATE run_outputs SET message_id = ? WHERE run_id = ?`).run(messageId, runId);
  }

  get(id: string): RunOutputRecord | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM run_outputs WHERE id = ?`).get(id) as unknown as RunOutputRow | undefined;
    return row ? toRecord(row) : null;
  }

  /** A version of a file the hub still keeps: the current one, or one of the earlier ones. */
  version(id: string, version: number): RunOutputVersion | null {
    const row = this.db.prepare(
      `SELECT version, content_hash FROM run_outputs WHERE id = ? AND version = ?
       UNION ALL SELECT version, content_hash FROM run_output_versions WHERE output_id = ? AND version = ?`
    ).get(id, version, id, version) as { version: number; content_hash: string } | undefined;
    return row ? { version: Number(row.version), contentHash: row.content_hash } : null;
  }

  list(opts?: { workspaceId?: string; threadId?: string; runId?: string; kind?: RunOutputKind }): RunOutputRecord[] {
    const wanted = ([["workspace_id", opts?.workspaceId], ["thread_id", opts?.threadId], ["run_id", opts?.runId], ["kind", opts?.kind]] as const)
      .flatMap(([column, value]) => (value ? [{ column, value }] : []));
    const whereSql = wanted.length > 0 ? `WHERE ${wanted.map((w) => `${w.column} = ?`).join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT ${COLUMNS} FROM run_outputs ${whereSql} ORDER BY created_at DESC, rowid DESC`)
      .all(...wanted.map((w) => w.value)) as unknown as RunOutputRow[];
    return rows.map(toRecord);
  }

  delete(id: string): boolean {
    return Number(this.db.prepare(`DELETE FROM run_outputs WHERE id = ?`).run(id).changes) > 0;
  }
}
