import type { DatabaseSync } from "node:sqlite";

/**
 * Each project's own check, and what it said about which code (ADR 0081, Jumpstart 01).
 *
 * Owner: the hub's database. `project_checks` holds the one command Luka confirmed per project.
 * `proof_runs` holds every run of it: the newest row of a thread decides that thread's state, and
 * the older ones are the numbers for the plan's gate A. A run belongs to one exact state of the
 * code; `code` stays null when it belongs to none. Rows go with their thread. Rollback: an older
 * hub ignores both tables.
 */
const PROOF_SCHEMA = `
  CREATE TABLE IF NOT EXISTS project_checks (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    command TEXT NOT NULL,
    files_json TEXT NOT NULL,
    confirmed_at TEXT NOT NULL,
    duration_ms INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS proof_runs (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    trigger TEXT NOT NULL,
    command TEXT NOT NULL,
    code TEXT,
    files_json TEXT NOT NULL,
    outcome TEXT NOT NULL,
    reason TEXT,
    exit_code INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    touched_json TEXT NOT NULL DEFAULT '[]',
    failure TEXT NOT NULL DEFAULT '',
    log TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_ms INTEGER
  ) STRICT;
  CREATE INDEX IF NOT EXISTS idx_proof_runs_thread ON proof_runs(thread_id);
`;

/** Only `passed` and `failed` say something about the code. Everything else is Unchecked or void. */
export type ProofOutcome = "running" | "passed" | "failed" | "void" | "refused" | "timeout" | "stopped" | "interrupted" | "died";
/** Who started it: a turn that ended well, a turn that ended in an error, or Luka. */
export type ProofTrigger = "turn" | "turn-error" | "tap";
/** Every file the check itself is made of, by its content (`checkFiles.ts`). */
export type CheckFiles = Record<string, string>;

export interface ProjectCheck {
  command: string;
  files: CheckFiles;
  confirmedAt: string;
  /** How long one try took last time. */
  durationMs: number;
}

export interface ProofRun {
  id: string;
  threadId: string;
  workspaceId: string;
  trigger: ProofTrigger;
  command: string;
  /** The code this result is about. Null: it counts for no code. */
  code: string | null;
  files: CheckFiles;
  outcome: ProofOutcome;
  reason: string | null;
  exitCode: number | null;
  attempts: number;
  /** Files that were written while it ran. */
  touched: string[];
  /** The first failing lines, for the engine that has to fix them. */
  failure: string;
  /** The end of the output. */
  log: string;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
}

/** Logs are for the last few runs. The rows stay, for the numbers. */
const LOGS_KEPT = 3;

export class ProofStore {
  constructor(private readonly db: DatabaseSync, private readonly write: <T>(fn: () => T) => T) {
    db.exec(PROOF_SCHEMA);
    // Nobody is left to see these end. What an orphan says later counts for nothing.
    db.prepare(`UPDATE proof_runs SET outcome = 'interrupted', code = NULL, reason = ?, ended_at = ? WHERE outcome = 'running'`)
      .run("The hub restarted during the check.", new Date().toISOString());
  }

  check(workspaceId: string): ProjectCheck | null {
    const row = this.db.prepare(`SELECT * FROM project_checks WHERE workspace_id = ?`).get(workspaceId) as Record<string, unknown> | undefined;
    return row ? {
      command: String(row.command), files: JSON.parse(String(row.files_json)) as CheckFiles,
      confirmedAt: String(row.confirmed_at), durationMs: Number(row.duration_ms)
    } : null;
  }

  confirm(run: ProofRun): void {
    this.write(() => this.db.prepare(`
      INSERT INTO project_checks (workspace_id, command, files_json, confirmed_at, duration_ms) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET command = excluded.command, files_json = excluded.files_json,
        confirmed_at = excluded.confirmed_at, duration_ms = excluded.duration_ms
    `).run(run.workspaceId, run.command, JSON.stringify(run.files), new Date().toISOString(), run.durationMs ?? 0));
  }

  start(run: Pick<ProofRun, "id" | "threadId" | "workspaceId" | "trigger" | "command" | "code" | "files">): void {
    this.write(() => {
      this.db.prepare(`
        INSERT INTO proof_runs (id, thread_id, workspace_id, trigger, command, code, files_json, outcome, started_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?)
      `).run(run.id, run.threadId, run.workspaceId, run.trigger, run.command, run.code, JSON.stringify(run.files), new Date().toISOString());
      this.db.prepare(`
        UPDATE proof_runs SET log = '', failure = '' WHERE thread_id = ? AND log <> ''
          AND id NOT IN (SELECT id FROM proof_runs WHERE thread_id = ? ORDER BY rowid DESC LIMIT ${LOGS_KEPT})
      `).run(run.threadId, run.threadId);
    });
  }

  /** The end of a run. Only a run that is still open can end, so a restart's verdict stands. */
  finish(id: string, end: Pick<ProofRun, "outcome" | "reason" | "exitCode" | "attempts" | "touched" | "failure" | "log" | "durationMs"> & { files?: CheckFiles }): void {
    const counts = end.outcome === "passed" || end.outcome === "failed";
    this.write(() => {
      this.db.prepare(`
        UPDATE proof_runs SET outcome = ?, reason = ?, exit_code = ?, attempts = ?, touched_json = ?, failure = ?, log = ?, duration_ms = ?,
          files_json = COALESCE(?, files_json), ended_at = ?${counts ? "" : ", code = NULL"} WHERE id = ? AND outcome = 'running'
      `).run(end.outcome, end.reason, end.exitCode, end.attempts, JSON.stringify(end.touched), end.failure, end.log, end.durationMs,
        end.files ? JSON.stringify(end.files) : null, new Date().toISOString(), id);
      if (counts || end.outcome === "timeout") {
        this.db.prepare(`
          UPDATE project_checks SET duration_ms = ? WHERE (workspace_id, command) = (SELECT workspace_id, command FROM proof_runs WHERE id = ?)
        `).run(end.durationMs, id);
      }
    });
  }

  get(id: string): ProofRun | null {
    return toRun(this.db.prepare(`SELECT * FROM proof_runs WHERE id = ?`).get(id));
  }

  /** The newest run of a thread. */
  latest(threadId: string): ProofRun | null {
    return toRun(this.db.prepare(`SELECT * FROM proof_runs WHERE thread_id = ? ORDER BY rowid DESC LIMIT 1`).get(threadId));
  }
}

function toRun(found: unknown): ProofRun | null {
  if (!found) return null;
  const row = found as Record<string, string | number | null>;
  return {
    id: String(row.id), threadId: String(row.thread_id), workspaceId: String(row.workspace_id),
    trigger: row.trigger as ProofTrigger, command: String(row.command), code: row.code as string | null,
    files: JSON.parse(String(row.files_json)) as CheckFiles, outcome: row.outcome as ProofOutcome,
    reason: row.reason as string | null, exitCode: row.exit_code as number | null, attempts: Number(row.attempts),
    touched: JSON.parse(String(row.touched_json)) as string[], failure: String(row.failure), log: String(row.log),
    startedAt: String(row.started_at), endedAt: row.ended_at as string | null, durationMs: row.duration_ms as number | null
  };
}
