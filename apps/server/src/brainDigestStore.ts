import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/**
 * The Sunday digest's own memory (ADR 0042 decision 8): each Accept, Edit or Drop with the
 * files it changed (before and after, so Undo works with or without git, `private/` included),
 * and each week's timing and tallies for the stop gate (review over 4 minutes, or under 40%
 * accepted two weeks running).
 */
export const BRAIN_DIGEST_SCHEMA = `
  CREATE TABLE IF NOT EXISTS brain_digest_actions (
    id TEXT PRIMARY KEY,
    week TEXT NOT NULL,
    record_id TEXT NOT NULL,
    action TEXT NOT NULL,
    files_json TEXT NOT NULL,
    commit_sha TEXT,
    created_at TEXT NOT NULL,
    undone_at TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS idx_brain_digest_actions_week ON brain_digest_actions(week, created_at);
  CREATE TABLE IF NOT EXISTS brain_digest_weeks (
    week TEXT PRIMARY KEY,
    opened_at TEXT,
    finished_at TEXT,
    shown INTEGER NOT NULL DEFAULT 0,
    lint_at TEXT,
    lint_json TEXT
  ) STRICT;
`;

export type DigestAction = "accept" | "edit" | "drop";

export interface DigestFileChange {
  /** Path inside the brain. */
  path: string;
  before: string | null;
  after: string | null;
}

export interface DigestActionRecord {
  id: string;
  week: string;
  recordId: string;
  action: DigestAction;
  files: DigestFileChange[];
  commit?: string;
  createdAt: string;
  undoneAt?: string;
}

export interface DigestWeek {
  week: string;
  openedAt?: string;
  finishedAt?: string;
  shown: number;
  lintAt?: string;
  lint?: Record<string, number>;
}

interface ActionRow {
  id: string;
  week: string;
  record_id: string;
  action: string;
  files_json: string;
  commit_sha: string | null;
  created_at: string;
  undone_at: string | null;
}

interface WeekRow {
  week: string;
  opened_at: string | null;
  finished_at: string | null;
  shown: number;
  lint_at: string | null;
  lint_json: string | null;
}

function toAction(row: ActionRow): DigestActionRecord {
  return {
    id: row.id,
    week: row.week,
    recordId: row.record_id,
    action: row.action as DigestAction,
    files: JSON.parse(row.files_json) as DigestFileChange[],
    ...(row.commit_sha ? { commit: row.commit_sha } : {}),
    createdAt: row.created_at,
    ...(row.undone_at ? { undoneAt: row.undone_at } : {})
  };
}

export class BrainDigestStore {
  constructor(private readonly db: DatabaseSync) {}

  addAction(input: Omit<DigestActionRecord, "id" | "undoneAt">): DigestActionRecord {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO brain_digest_actions (id, week, record_id, action, files_json, commit_sha, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.week, input.recordId, input.action, JSON.stringify(input.files), input.commit ?? null, input.createdAt);
    return { ...input, id };
  }

  getAction(id: string): DigestActionRecord | null {
    const row = this.db.prepare(`SELECT * FROM brain_digest_actions WHERE id = ?`).get(id) as unknown as ActionRow | undefined;
    return row ? toAction(row) : null;
  }

  markUndone(id: string, at: string): void {
    this.db.prepare(`UPDATE brain_digest_actions SET undone_at = ? WHERE id = ?`).run(at, id);
  }

  listActions(week: string): DigestActionRecord[] {
    return (this.db.prepare(`SELECT * FROM brain_digest_actions WHERE week = ? ORDER BY created_at`).all(week) as unknown as ActionRow[]).map(
      toAction
    );
  }

  getWeek(week: string): DigestWeek | null {
    const row = this.db.prepare(`SELECT * FROM brain_digest_weeks WHERE week = ?`).get(week) as unknown as WeekRow | undefined;
    if (!row) return null;
    return {
      week: row.week,
      ...(row.opened_at ? { openedAt: row.opened_at } : {}),
      ...(row.finished_at ? { finishedAt: row.finished_at } : {}),
      shown: row.shown,
      ...(row.lint_at ? { lintAt: row.lint_at } : {}),
      ...(row.lint_json ? { lint: JSON.parse(row.lint_json) as Record<string, number> } : {})
    };
  }

  private ensureWeek(week: string): void {
    this.db.prepare(`INSERT INTO brain_digest_weeks (week) VALUES (?) ON CONFLICT(week) DO NOTHING`).run(week);
  }

  /** The first time this week's cards were on screen, and how many. Later calls keep the first. */
  markOpened(week: string, at: string, shown: number): void {
    this.ensureWeek(week);
    this.db
      .prepare(`UPDATE brain_digest_weeks SET opened_at = COALESCE(opened_at, ?), shown = MAX(shown, ?) WHERE week = ?`)
      .run(at, shown, week);
  }

  markFinished(week: string, at: string | null): void {
    this.ensureWeek(week);
    this.db.prepare(`UPDATE brain_digest_weeks SET finished_at = ? WHERE week = ?`).run(at, week);
  }

  markLinted(week: string, at: string, counts: Record<string, number>): void {
    this.ensureWeek(week);
    this.db.prepare(`UPDATE brain_digest_weeks SET lint_at = ?, lint_json = ? WHERE week = ?`).run(at, JSON.stringify(counts), week);
  }

  /** Weeks with their tallies, newest first, for the stop gate. */
  recentWeeks(limit = 4): Array<DigestWeek & { accepted: number; dropped: number }> {
    const weeks = this.db.prepare(`SELECT * FROM brain_digest_weeks ORDER BY week DESC LIMIT ?`).all(limit) as unknown as WeekRow[];
    return weeks.map((w) => {
      const actions = this.listActions(w.week).filter((a) => !a.undoneAt);
      return {
        ...this.getWeek(w.week)!,
        accepted: actions.filter((a) => a.action === "accept" || a.action === "edit").length,
        dropped: actions.filter((a) => a.action === "drop").length
      };
    });
  }
}
