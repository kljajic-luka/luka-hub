import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AgentSessionCursor, HandoffAgent, HandoffSeamPayload, LivingHandoffLedger } from "./types.js";

export const HANDOFF_SCHEMA = `
  CREATE TABLE IF NOT EXISTS agent_session_cursors (
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    agent_key TEXT NOT NULL CHECK (agent_key IN ('claude', 'antigravity', 'codex')),
    cli_session_id TEXT NOT NULL,
    last_seen_turn_seq INTEGER NOT NULL,
    last_seen_message_id TEXT,
    last_seen_head_sha TEXT,
    last_seen_tree_hash TEXT,
    last_seen_branch TEXT,
    last_active_at_ms INTEGER NOT NULL,
    estimated_ctx_tokens INTEGER NOT NULL,
    cache_ttl_sec INTEGER NOT NULL,
    session_compacted INTEGER NOT NULL CHECK (session_compacted IN (0, 1)),
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (thread_id, agent_key)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS thread_handoff_ledgers (
    thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
    ledger_version INTEGER NOT NULL,
    deterministic_turn_seq INTEGER NOT NULL,
    semantic_turn_seq INTEGER NOT NULL,
    synthesis_status TEXT NOT NULL,
    deterministic_json TEXT NOT NULL,
    semantic_bullets_json TEXT NOT NULL,
    rendered_markdown TEXT NOT NULL,
    rendered_token_est INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS turn_handoff_events (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    turn_seq INTEGER NOT NULL,
    from_agent_key TEXT,
    to_agent_key TEXT NOT NULL,
    intent_mode TEXT NOT NULL,
    sync_mode TEXT NOT NULL,
    decision_reason TEXT NOT NULL,
    injected_token_est INTEGER NOT NULL,
    stale_files_json TEXT NOT NULL,
    semantic_lag_turns INTEGER NOT NULL,
    user_edited_override INTEGER NOT NULL CHECK (user_edited_override IN (0, 1)),
    payload_file_path TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS idx_handoff_events_thread_seq ON turn_handoff_events(thread_id, turn_seq);
`;

export class HandoffStore {
  constructor(private readonly db: DatabaseSync, private readonly write: <T>(fn: () => T) => T) {}

  watermarks(threadId: string): { turnSeq: number; ledgerVersion: number } {
    return this.db.prepare(`
      SELECT current_turn_seq AS turnSeq, ledger_version AS ledgerVersion FROM threads WHERE id = ?
    `).get(threadId) as { turnSeq: number; ledgerVersion: number };
  }

  cursor(threadId: string, agent: HandoffAgent): AgentSessionCursor | undefined {
    const row = this.db.prepare(`
      SELECT cli_session_id AS cliSessionId, last_seen_turn_seq AS lastSeenTurnSeq,
        last_seen_message_id AS lastSeenMessageId, last_seen_head_sha AS lastSeenHeadSha,
        last_seen_tree_hash AS lastSeenTreeHash, last_seen_branch AS lastSeenBranch,
        last_active_at_ms AS lastActiveAtMs, estimated_ctx_tokens AS estimatedCtxTokens,
        cache_ttl_sec AS cacheTtlSec, session_compacted AS sessionCompacted
      FROM agent_session_cursors WHERE thread_id = ? AND agent_key = ?
    `).get(threadId, agent) as (Omit<AgentSessionCursor, "sessionCompacted"> & { sessionCompacted: number }) | undefined;
    return row && { ...row, sessionCompacted: Boolean(row.sessionCompacted) };
  }

  clearCursors(threadId: string, agent?: string): void {
    if (agent) this.db.prepare("DELETE FROM agent_session_cursors WHERE thread_id = ? AND agent_key = ?").run(threadId, agent);
    else this.db.prepare("DELETE FROM agent_session_cursors WHERE thread_id = ?").run(threadId);
  }

  ledger(threadId: string): { data: LivingHandoffLedger; markdown: string } | undefined {
    const row = this.db.prepare("SELECT deterministic_json, rendered_markdown FROM thread_handoff_ledgers WHERE thread_id = ?")
      .get(threadId) as { deterministic_json: string; rendered_markdown: string } | undefined;
    return row && { data: JSON.parse(row.deterministic_json) as LivingHandoffLedger, markdown: row.rendered_markdown };
  }

  save(input: {
    threadId: string; turnSeq: number; ledger: LivingHandoffLedger; markdown: string; tokenEstimate: number;
    cursor?: AgentSessionCursor; agent?: HandoffAgent;
  }): void {
    this.write(() => {
      const { threadId, turnSeq, ledger, markdown, tokenEstimate, cursor, agent } = input;
      const { ledgerVersion } = this.db.prepare(`
        UPDATE threads SET current_turn_seq = ?, ledger_version = ledger_version + 1 WHERE id = ?
        RETURNING ledger_version AS ledgerVersion
      `).get(turnSeq, threadId) as { ledgerVersion: number };
      const now = Date.now();
      this.db.prepare(`
        INSERT INTO thread_handoff_ledgers VALUES (?, ?, ?, 0, 'deterministic_only', ?, '[]', ?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET ledger_version = excluded.ledger_version,
          deterministic_turn_seq = excluded.deterministic_turn_seq,
          deterministic_json = excluded.deterministic_json, rendered_markdown = excluded.rendered_markdown,
          rendered_token_est = excluded.rendered_token_est, updated_at_ms = excluded.updated_at_ms
      `).run(threadId, ledgerVersion, turnSeq, JSON.stringify(ledger), markdown, tokenEstimate, now);
      if (cursor && agent) {
        this.db.prepare(`
          INSERT INTO agent_session_cursors VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(thread_id, agent_key) DO UPDATE SET cli_session_id = excluded.cli_session_id,
            last_seen_turn_seq = excluded.last_seen_turn_seq, last_seen_message_id = excluded.last_seen_message_id,
            last_seen_head_sha = excluded.last_seen_head_sha, last_seen_tree_hash = excluded.last_seen_tree_hash,
            last_seen_branch = excluded.last_seen_branch, last_active_at_ms = excluded.last_active_at_ms,
            estimated_ctx_tokens = excluded.estimated_ctx_tokens, cache_ttl_sec = excluded.cache_ttl_sec,
            session_compacted = excluded.session_compacted, updated_at_ms = excluded.updated_at_ms
        `).run(threadId, agent, cursor.cliSessionId, cursor.lastSeenTurnSeq, cursor.lastSeenMessageId,
          cursor.lastSeenHeadSha, cursor.lastSeenTreeHash, cursor.lastSeenBranch, cursor.lastActiveAtMs,
          cursor.estimatedCtxTokens, cursor.cacheTtlSec, Number(cursor.sessionCompacted), now);
      }
    });
  }

  /** The stored seam file of one turn; the newest when a turn was prepared more than once. */
  /**
   * Storage state of files sent in this thread (ADR 0064 decision 15). A file of another
   * workspace or thread is never named here, so it reads as gone.
   */
  sentFileStates(threadId: string, ids: readonly string[]): Map<string, string> {
    const states = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const rows = this.db.prepare(`
        SELECT b.id AS id, b.status AS status FROM attachment_blobs b JOIN threads t ON t.id = ?
        WHERE b.id IN (${chunk.map(() => "?").join(", ")}) AND b.workspace_id = t.workspace_id
          AND (b.thread_id IS NULL OR b.thread_id = t.id)
      `).all(threadId, ...chunk) as { id: string; status: string }[];
      for (const row of rows) states.set(row.id, row.status);
    }
    return states;
  }

  eventFile(threadId: string, turnSeq: number): string | undefined {
    const row = this.db.prepare(`
      SELECT payload_file_path AS file FROM turn_handoff_events
      WHERE thread_id = ? AND turn_seq = ? ORDER BY created_at_ms DESC, rowid DESC LIMIT 1
    `).get(threadId, turnSeq) as { file: string } | undefined;
    return row?.file;
  }

  /** The hub renamed a thread's own branch (ADR 0038): the history is the same, so the cursors follow. */
  renameBranch(worktreePath: string, from: string, to: string): void {
    this.db.prepare(`
      UPDATE agent_session_cursors SET last_seen_branch = ?
      WHERE last_seen_branch = ? AND thread_id IN (SELECT id FROM threads WHERE worktree_path = ?)
    `).run(to, from, worktreePath);
  }

  recordEvent(threadId: string, payload: HandoffSeamPayload, override: boolean, filePath: string): void {
    this.db.prepare(`
      INSERT INTO turn_handoff_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), threadId, payload.provenance.turnSeq, payload.provenance.fromAgent,
      payload.provenance.toAgent, payload.intent, payload.syncMode, payload.decisionReason,
      payload.budget.estimatedTokens, JSON.stringify(payload.invalidatedFiles),
      0, Number(override), filePath, Date.now());
  }
}
