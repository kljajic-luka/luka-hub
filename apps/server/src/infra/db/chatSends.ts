import type { DatabaseSync } from "node:sqlite";

/**
 * One row per accepted send that named itself (ADR 0064). A client that lost the answer
 * sends the same id again and gets the first turn back instead of a second one. An answer to
 * a question card is a send like any other (ADR 0079 decision 3).
 */
export const CHAT_SEND_IDEMPOTENCY_SCHEMA = `
  CREATE TABLE IF NOT EXISTS chat_send_idempotency (
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    client_send_id TEXT NOT NULL,
    user_message_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (thread_id, client_send_id)
  ) STRICT;
`;

export interface ChatSendRecord {
  threadId: string;
  clientSendId: string;
  userMessageId: string;
  runId: string;
  createdAt: string;
}

const CLIENT_SEND_ID_MAX = 100;

export function isClientSendId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= CLIENT_SEND_ID_MAX;
}

export function readChatSend(db: DatabaseSync, threadId: string, clientSendId: unknown): ChatSendRecord | null {
  if (!isClientSendId(clientSendId)) return null;
  const row = db
    .prepare(`SELECT * FROM chat_send_idempotency WHERE thread_id = ? AND client_send_id = ?`)
    .get(threadId, clientSendId) as Record<string, string> | undefined;
  return row
    ? {
        threadId: row.thread_id!,
        clientSendId: row.client_send_id!,
        userMessageId: row.user_message_id!,
        runId: row.run_id!,
        createdAt: row.created_at!
      }
    : null;
}

/** Names the turn a send started. A send without an id is not recorded. */
export function recordChatSend(
  db: DatabaseSync,
  send: { threadId: string; clientSendId: unknown; userMessageId: string; runId: string; now?: string }
): void {
  if (!isClientSendId(send.clientSendId)) return;
  db.prepare(
    `INSERT OR REPLACE INTO chat_send_idempotency (thread_id, client_send_id, user_message_id, run_id, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(send.threadId, send.clientSendId, send.userMessageId, send.runId, send.now ?? new Date().toISOString());
}
