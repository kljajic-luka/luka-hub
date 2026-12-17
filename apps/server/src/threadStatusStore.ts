import type { DatabaseSync } from "node:sqlite";
import {
  IDLE,
  isThreadStatus,
  nextThreadStatus,
  type ThreadStatusEvent,
  type ThreadStatusRecord,
  type ThreadWait
} from "./threadStatus.js";

/** One row per thread that ever left Idle (ADR 0048 A5). */
export const THREAD_STATUS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS thread_status (
    thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    reason TEXT,
    since TEXT NOT NULL,
    failed TEXT
  ) STRICT;
`;

export interface ThreadStatusView extends ThreadStatusRecord {
  threadId: string;
}

interface StatusRow {
  thread_id: string;
  status: string;
  reason: string | null;
  since: string;
  failed: string | null;
}

function mapRow(row: StatusRow): ThreadStatusView | null {
  if (!isThreadStatus(row.status)) return null;
  return { threadId: row.thread_id, status: row.status, reason: row.reason, since: row.since, ...(row.failed ? { failed: row.failed } : {}) };
}

export class ThreadStatusStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly tx: <T>(fn: () => T) => T
  ) {
    // Older hubs made the table before a retry could carry its failure (ADR 0075 F14).
    const cols = db.prepare(`PRAGMA table_info(thread_status)`).all() as unknown as Array<{ name: string }>;
    if (cols.length && !cols.some((c) => c.name === "failed")) db.exec(`ALTER TABLE thread_status ADD COLUMN failed TEXT`);
  }

  get(threadId: string): ThreadStatusRecord {
    const row = this.db
      .prepare(`SELECT thread_id, status, reason, since, failed FROM thread_status WHERE thread_id = ?`)
      .get(threadId) as unknown as StatusRow | undefined;
    return (row && mapRow(row)) || IDLE;
  }

  /** Every thread that is not Idle. */
  list(): ThreadStatusView[] {
    const rows = this.db
      .prepare(`SELECT thread_id, status, reason, since, failed FROM thread_status WHERE status != 'idle' ORDER BY since DESC`)
      .all() as unknown as StatusRow[];
    return rows.flatMap((row) => mapRow(row) ?? []);
  }

  /** Applies one event; returns the new record, or null when nothing changed (or the thread is gone). */
  apply(threadId: string, event: ThreadStatusEvent, now = new Date().toISOString()): ThreadStatusRecord | null {
    return this.tx(() => {
      const current = this.get(threadId);
      const next = nextThreadStatus(current, event, now);
      if (next === current) return null;
      const exists = this.db.prepare(`SELECT 1 FROM threads WHERE id = ?`).get(threadId);
      if (!exists) return null;
      this.db
        .prepare(
          `INSERT INTO thread_status (thread_id, status, reason, since, failed) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(thread_id) DO UPDATE SET status = excluded.status, reason = excluded.reason, since = excluded.since, failed = excluded.failed`
        )
        .run(threadId, next.status, next.reason, next.since, next.failed ?? null);
      return next;
    });
  }

  /**
   * What the thread's last reply waits for: an unanswered question, or a kickoff plan that no
   * later message has acted on. Same rule as the "Needs reply" list and the needs-you push.
   */
  waitOf(threadId: string): ThreadWait | null {
    const row = this.db
      .prepare(
        `SELECT m.role, m.metadata_json FROM messages AS m
         WHERE m.thread_id = ? AND m.role IN ('assistant','user') ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1`
      )
      .get(threadId) as unknown as { role: string; metadata_json: string | null } | undefined;
    // A later user message means Luka already acted on it.
    if (!row || row.role !== "assistant" || !row.metadata_json) return null;
    let meta: Record<string, unknown>;
    try {
      meta = JSON.parse(row.metadata_json) as Record<string, unknown>;
    } catch {
      return null;
    }
    if (meta.questionSupersededBy || meta.error || meta.interrupted === true || meta.cancelled === true) return null;
    if (Array.isArray(meta.questions) && meta.questions.length > 0 && meta.questionAnswers == null) return "question";
    if (meta.kickoffPlan && typeof meta.kickoffPlan === "object") return "plan";
    return null;
  }

  /** The error line of the thread's last reply if it was saved at or after `since` and failed. */
  lastError(threadId: string, since: string): string | undefined {
    const row = this.db
      .prepare(
        `SELECT json_extract(metadata_json, '$.error') AS error FROM messages
         WHERE thread_id = ? AND role = 'assistant' AND created_at >= ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`
      )
      .get(threadId, since) as unknown as { error: unknown } | undefined;
    return typeof row?.error === "string" && row.error !== "Aborted" ? row.error : undefined;
  }

  /** After a restart no run is live: every Working thread lost its run. Returns how many. */
  settleAfterRestart(now = new Date().toISOString()): number {
    const working = this.db
      .prepare(`SELECT thread_id FROM thread_status WHERE status = 'working'`)
      .all() as unknown as Array<{ thread_id: string }>;
    let changed = 0;
    for (const row of working) {
      if (this.apply(row.thread_id, { type: "hub-restarted" }, now)) changed += 1;
    }
    return changed;
  }
}
