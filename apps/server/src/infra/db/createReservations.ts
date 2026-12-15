import type { DatabaseSync } from "node:sqlite";

/**
 * New threads a client asked for by name (ADR 0067, Calm slice 10b). A first send whose answer
 * got lost asks again with the same id and gets the same thread, so a draft never makes two.
 *
 * Owner: the hub's database. One row per id (primary key). No foreign key: a row outlives its
 * thread, so asking again after a delete says the thread is gone instead of quietly making
 * another. Rows older than 30 days are dropped when the store opens. Rollback: an older hub
 * ignores the table and the field, and makes a thread per request as before.
 */
const THREAD_CREATE_REQUESTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS thread_create_requests (
    client_create_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
`;

const THREAD_CREATE_REQUEST_TTL_DAYS = 30;
const MAX_ID = 100;

export type ThreadCreateOnce<T> =
  | { status: "created" | "reused"; thread: T }
  /** The id is not a short string. */
  | { status: "invalid" }
  /** The id was used for another project. */
  | { status: "conflict" }
  /** The thread the id made was deleted since. */
  | { status: "gone" };

export class ThreadCreateRequestStore<T extends { id: string; createdAt: string }> {
  constructor(
    private readonly db: DatabaseSync,
    private readonly withWriteTx: <R>(fn: () => R) => R,
    private readonly getThread: (id: string) => T | null,
    now = Date.now()
  ) {
    db.exec(THREAD_CREATE_REQUESTS_SCHEMA);
    const cutoff = new Date(now - THREAD_CREATE_REQUEST_TTL_DAYS * 86_400_000).toISOString();
    db.prepare(`DELETE FROM thread_create_requests WHERE created_at < ?`).run(cutoff);
  }

  /** The same id gives the same thread back; `create` runs at most once per id. */
  createOnce<I extends { workspaceId: string }>(clientCreateId: unknown, input: I, create: (input: I) => T): ThreadCreateOnce<T> {
    if (typeof clientCreateId !== "string" || clientCreateId.length === 0 || clientCreateId.length > MAX_ID) return { status: "invalid" };
    return this.withWriteTx(() => {
      const row = this.db
        .prepare(`SELECT workspace_id, thread_id FROM thread_create_requests WHERE client_create_id = ?`)
        .get(clientCreateId) as { workspace_id: string; thread_id: string } | undefined;
      if (row) {
        if (row.workspace_id !== input.workspaceId) return { status: "conflict" as const };
        const thread = this.getThread(row.thread_id);
        return thread ? { status: "reused" as const, thread } : { status: "gone" as const };
      }
      const thread = create(input);
      this.db
        .prepare(`INSERT INTO thread_create_requests (client_create_id, workspace_id, thread_id, created_at) VALUES (?, ?, ?, ?)`)
        .run(clientCreateId, input.workspaceId, thread.id, thread.createdAt);
      return { status: "created" as const, thread };
    });
  }
}

/** The HTTP answer for a named create: 201 made, 200 the same one again, 400 or 409 otherwise. */
export function threadCreateReply<T>(once: ThreadCreateOnce<T>): { status: 200 | 201 | 400 | 409; body: Record<string, unknown> } {
  if (once.status === "invalid") return { status: 400, body: { error: "clientCreateId must be a short string" } };
  if (once.status === "conflict") return { status: 409, body: { error: "This request id was already used for another project", code: "thread_request_conflict" } };
  if (once.status === "gone") return { status: 409, body: { error: "The thread this request made was deleted", code: "thread_request_gone" } };
  return once.status === "reused" ? { status: 200, body: { thread: once.thread, reused: true } } : { status: 201, body: { thread: once.thread } };
}
