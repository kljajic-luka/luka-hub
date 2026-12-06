import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type WorkspaceKind = "brain" | "repo";
export type ThreadMode = "ask" | "edit";
export type MessageRole = "user" | "assistant" | "system";
export type UsageStatus = "ok" | "rate_limited" | "error" | "pending";

export interface WorkspaceRecord {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  defaultAgent: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertWorkspaceInput {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  defaultAgent?: string;
}

export interface ThreadRecord {
  id: string;
  workspaceId: string;
  title: string;
  activeAgent: string;
  mode: ThreadMode;
  worktreePath: string | null;
  worktreeBranch: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateThreadInput {
  id?: string;
  workspaceId: string;
  title: string;
  activeAgent?: string;
  mode?: ThreadMode;
  worktreePath?: string | null;
  worktreeBranch?: string | null;
}

export interface UpdateThreadInput {
  title?: string;
  activeAgent?: string;
  mode?: ThreadMode;
  worktreePath?: string | null;
  worktreeBranch?: string | null;
}

export interface MessageRecord {
  id: string;
  threadId: string;
  role: MessageRole;
  agent: string | null;
  content: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface AddMessageInput {
  id?: string;
  threadId: string;
  role: MessageRole;
  agent?: string | null;
  content: string;
  metadata?: Record<string, unknown> | null;
}

export interface UsageEventInput {
  threadId?: string | null;
  workspaceId?: string | null;
  agent: string;
  status: UsageStatus;
  signalCode?: string | null;
  cooldownUntil?: string | null;
  hint?: string | null;
  suggestedHandoffTo?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  contextChars?: number;
  outputChars?: number;
  durationMs?: number;
  detail?: string | null;
}

export interface AgentUsageSummary {
  agent: string;
  turns: number;
  rateLimitedCount: number;
  errorCount: number;
  totalContextChars: number;
  totalOutputChars: number;
  lastStatus: UsageStatus;
  lastSignalCode: string | null;
  lastCooldownUntil: string | null;
  lastHint: string | null;
  suggestedHandoffTo: string | null;
  lastUsedAt: string;
}

export interface GrokRequestRecord {
  id: string;
  workspaceId: string;
  threadId: string | null;
  personaId: string;
  personaHandle: string;
  personaRole: string;
  prompt: string;
  packedPrompt: string;
  resultPath: string;
  status: "pending" | "replied";
  replyText: string | null;
  webhookTriggered: boolean;
  createdAt: string;
  repliedAt: string | null;
}

export interface CreateGrokRequestInput {
  id: string;
  workspaceId: string;
  threadId?: string | null;
  personaId: string;
  personaHandle: string;
  personaRole: string;
  prompt: string;
  packedPrompt: string;
  resultPath: string;
  webhookTriggered?: boolean;
}

interface WorkspaceRow {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  default_agent: string;
  created_at: string;
  updated_at: string;
}

interface ThreadRow {
  id: string;
  workspace_id: string;
  title: string;
  active_agent: string;
  mode: ThreadMode;
  worktree_path: string | null;
  worktree_branch: string | null;
  created_at: string;
  updated_at: string;
}

interface GrokRequestRow {
  id: string;
  workspace_id: string;
  thread_id: string | null;
  persona_id: string;
  persona_handle: string;
  persona_role: string;
  prompt: string;
  packed_prompt: string;
  result_path: string;
  status: "pending" | "replied";
  reply_text: string | null;
  webhook_triggered: number;
  created_at: string;
  replied_at: string | null;
}

interface MessageRow {
  id: string;
  thread_id: string;
  role: MessageRole;
  agent: string | null;
  content: string;
  metadata_json: string | null;
  created_at: string;
}

function mapWorkspace(row: WorkspaceRow): WorkspaceRecord {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    kind: row.kind,
    defaultAgent: row.default_agent,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapThread(row: ThreadRow): ThreadRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    activeAgent: row.active_agent,
    mode: row.mode,
    worktreePath: row.worktree_path ?? null,
    worktreeBranch: row.worktree_branch ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapGrokRequest(row: GrokRequestRow): GrokRequestRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    threadId: row.thread_id ?? null,
    personaId: row.persona_id,
    personaHandle: row.persona_handle,
    personaRole: row.persona_role,
    prompt: row.prompt,
    packedPrompt: row.packed_prompt,
    resultPath: row.result_path,
    status: row.status,
    replyText: row.reply_text ?? null,
    webhookTriggered: Boolean(row.webhook_triggered),
    createdAt: row.created_at,
    repliedAt: row.replied_at ?? null
  };
}

function mapMessage(row: MessageRow): MessageRecord {
  let metadata: Record<string, unknown> | null = null;
  if (row.metadata_json) {
    try {
      metadata = JSON.parse(row.metadata_json) as Record<string, unknown>;
    } catch {
      metadata = null;
    }
  }
  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role,
    agent: row.agent,
    content: row.content,
    metadata,
    createdAt: row.created_at
  };
}

/**
 * Local SQLite persistence built on Node 22's built-in `node:sqlite`.
 */
export class HubDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db
      .prepare(`PRAGMA table_info(${table})`)
      .all() as unknown as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL CHECK(kind IN ('brain', 'repo')),
        default_agent TEXT NOT NULL DEFAULT 'antigravity',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        active_agent TEXT NOT NULL DEFAULT 'claude',
        mode TEXT NOT NULL DEFAULT 'ask' CHECK(mode IN ('ask', 'edit')),
        worktree_path TEXT,
        worktree_branch TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
        agent TEXT,
        content TEXT NOT NULL,
        metadata_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        agent TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('ok', 'rate_limited', 'error', 'pending')),
        signal_code TEXT,
        cooldown_until TEXT,
        hint TEXT,
        suggested_handoff_to TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        context_chars INTEGER NOT NULL DEFAULT 0,
        output_chars INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        detail TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS grok_requests (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
        persona_id TEXT NOT NULL,
        persona_handle TEXT NOT NULL,
        persona_role TEXT NOT NULL,
        prompt TEXT NOT NULL,
        packed_prompt TEXT NOT NULL,
        result_path TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'replied')),
        reply_text TEXT,
        webhook_triggered INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        replied_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_threads_workspace_updated
        ON threads(workspace_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_messages_thread_created
        ON messages(thread_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_usage_agent_created
        ON usage_events(agent, created_at);
      CREATE INDEX IF NOT EXISTS idx_grok_requests_workspace_status
        ON grok_requests(workspace_id, status, created_at);
    `);

    this.ensureColumn("threads", "worktree_path", "TEXT");
    this.ensureColumn("threads", "worktree_branch", "TEXT");
    this.ensureColumn("usage_events", "signal_code", "TEXT");
    this.ensureColumn("usage_events", "cooldown_until", "TEXT");
    this.ensureColumn("usage_events", "hint", "TEXT");
    this.ensureColumn("usage_events", "suggested_handoff_to", "TEXT");
    this.ensureColumn("usage_events", "input_tokens", "INTEGER");
    this.ensureColumn("usage_events", "output_tokens", "INTEGER");
  }

  close(): void {
    this.db.close();
  }

  upsertWorkspace(input: UpsertWorkspaceInput): WorkspaceRecord {
    const now = new Date().toISOString();
    const defaultAgent = input.defaultAgent ?? (input.kind === "brain" ? "claude" : "antigravity");
    this.db
      .prepare(
        `INSERT INTO workspaces (id, name, path, kind, default_agent, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           path = excluded.path,
           kind = excluded.kind,
           default_agent = excluded.default_agent,
           updated_at = excluded.updated_at`
      )
      .run(input.id, input.name, input.path, input.kind, defaultAgent, now, now);

    const record = this.getWorkspace(input.id);
    if (!record) {
      throw new Error(`Failed to read back workspace: ${input.id}`);
    }
    return record;
  }

  listWorkspaces(): WorkspaceRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, path, kind, default_agent, created_at, updated_at
         FROM workspaces
         ORDER BY CASE WHEN id = 'global' THEN 0 ELSE 1 END, lower(name) ASC`
      )
      .all() as unknown as WorkspaceRow[];
    return rows.map(mapWorkspace);
  }

  getWorkspace(id: string): WorkspaceRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, name, path, kind, default_agent, created_at, updated_at
         FROM workspaces WHERE id = ?`
      )
      .get(id) as unknown as WorkspaceRow | undefined;
    return row ? mapWorkspace(row) : null;
  }

  deleteWorkspace(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM workspaces WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  createThread(input: CreateThreadInput): ThreadRecord {
    const now = new Date().toISOString();
    const id = input.id ?? randomUUID();
    const activeAgent = input.activeAgent ?? "claude";
    const mode = input.mode ?? "ask";
    this.db
      .prepare(
        `INSERT INTO threads (id, workspace_id, title, active_agent, mode, worktree_path, worktree_branch, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.workspaceId,
        input.title,
        activeAgent,
        mode,
        input.worktreePath ?? null,
        input.worktreeBranch ?? null,
        now,
        now
      );

    const thread = this.getThread(id);
    if (!thread) {
      throw new Error(`Failed to read back thread: ${id}`);
    }
    return thread;
  }

  listThreads(workspaceId?: string): ThreadRecord[] {
    const rows = (
      workspaceId
        ? this.db
            .prepare(
              `SELECT id, workspace_id, title, active_agent, mode, worktree_path, worktree_branch, created_at, updated_at
               FROM threads WHERE workspace_id = ?
               ORDER BY updated_at DESC, rowid DESC`
            )
            .all(workspaceId)
        : this.db
            .prepare(
              `SELECT id, workspace_id, title, active_agent, mode, worktree_path, worktree_branch, created_at, updated_at
               FROM threads
               ORDER BY updated_at DESC, rowid DESC`
            )
            .all()
    ) as unknown as ThreadRow[];
    return rows.map(mapThread);
  }

  getThread(id: string): ThreadRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, workspace_id, title, active_agent, mode, worktree_path, worktree_branch, created_at, updated_at
         FROM threads WHERE id = ?`
      )
      .get(id) as unknown as ThreadRow | undefined;
    return row ? mapThread(row) : null;
  }

  updateThread(id: string, patch: UpdateThreadInput): ThreadRecord | null {
    const existing = this.getThread(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const title = patch.title ?? existing.title;
    const activeAgent = patch.activeAgent ?? existing.activeAgent;
    const mode = patch.mode ?? existing.mode;
    const worktreePath =
      patch.worktreePath !== undefined ? patch.worktreePath : existing.worktreePath;
    const worktreeBranch =
      patch.worktreeBranch !== undefined ? patch.worktreeBranch : existing.worktreeBranch;

    this.db
      .prepare(
        `UPDATE threads
         SET title = ?, active_agent = ?, mode = ?, worktree_path = ?, worktree_branch = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(title, activeAgent, mode, worktreePath, worktreeBranch, now, id);

    return this.getThread(id);
  }

  deleteThread(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM threads WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  addMessage(input: AddMessageInput): MessageRecord {
    const now = new Date().toISOString();
    const id = input.id ?? randomUUID();
    const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

    this.db
      .prepare(
        `INSERT INTO messages (id, thread_id, role, agent, content, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.threadId, input.role, input.agent ?? null, input.content, metadataJson, now);

    this.db.prepare(`UPDATE threads SET updated_at = ? WHERE id = ?`).run(now, input.threadId);

    const row = this.db
      .prepare(
        `SELECT id, thread_id, role, agent, content, metadata_json, created_at
         FROM messages WHERE id = ?`
      )
      .get(id) as unknown as MessageRow;
    return mapMessage(row);
  }

  listMessages(threadId: string): MessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, thread_id, role, agent, content, metadata_json, created_at
         FROM messages WHERE thread_id = ?
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(threadId) as unknown as MessageRow[];
    return rows.map(mapMessage);
  }

  recordUsage(input: UsageEventInput): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO usage_events (
           thread_id, workspace_id, agent, status, signal_code, cooldown_until, hint, suggested_handoff_to,
           input_tokens, output_tokens, context_chars, output_chars, duration_ms, detail, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.threadId ?? null,
        input.workspaceId ?? null,
        input.agent,
        input.status,
        input.signalCode ?? null,
        input.cooldownUntil ?? null,
        input.hint ?? null,
        input.suggestedHandoffTo ?? null,
        input.inputTokens ?? null,
        input.outputTokens ?? null,
        input.contextChars ?? 0,
        input.outputChars ?? 0,
        input.durationMs ?? 0,
        input.detail ?? null,
        now
      );
  }

  getUsageSummary(workspaceId?: string): AgentUsageSummary[] {
    const whereClause = workspaceId ? "WHERE workspace_id = ?" : "";
    const subWhere = workspaceId ? "AND u2.workspace_id = ?" : "";
    const params = workspaceId
      ? [workspaceId, workspaceId, workspaceId, workspaceId, workspaceId, workspaceId]
      : [];
    const rows = this.db
      .prepare(
        `SELECT
           agent,
           COUNT(*) AS turns,
           SUM(CASE WHEN status = 'rate_limited' THEN 1 ELSE 0 END) AS rate_limited_count,
           SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS error_count,
           COALESCE(SUM(context_chars), 0) AS total_context_chars,
           COALESCE(SUM(output_chars), 0) AS total_output_chars,
           (
             SELECT u2.status FROM usage_events u2
             WHERE u2.agent = usage_events.agent ${subWhere}
             ORDER BY u2.id DESC LIMIT 1
           ) AS last_status,
           (
             SELECT u2.signal_code FROM usage_events u2
             WHERE u2.agent = usage_events.agent ${subWhere}
             ORDER BY u2.id DESC LIMIT 1
           ) AS last_signal_code,
           (
             SELECT u2.cooldown_until FROM usage_events u2
             WHERE u2.agent = usage_events.agent ${subWhere}
             ORDER BY u2.id DESC LIMIT 1
           ) AS last_cooldown_until,
           (
             SELECT u2.hint FROM usage_events u2
             WHERE u2.agent = usage_events.agent ${subWhere}
             ORDER BY u2.id DESC LIMIT 1
           ) AS last_hint,
           (
             SELECT u2.suggested_handoff_to FROM usage_events u2
             WHERE u2.agent = usage_events.agent ${subWhere}
             ORDER BY u2.id DESC LIMIT 1
           ) AS suggested_handoff_to,
           MAX(created_at) AS last_used_at
         FROM usage_events
         ${whereClause}
         GROUP BY agent
         ORDER BY agent ASC`
      )
      .all(...params) as unknown as Array<{
      agent: string;
      turns: number;
      rate_limited_count: number;
      error_count: number;
      total_context_chars: number;
      total_output_chars: number;
      last_status: UsageStatus;
      last_signal_code: string | null;
      last_cooldown_until: string | null;
      last_hint: string | null;
      suggested_handoff_to: string | null;
      last_used_at: string;
    }>;

    return rows.map((row) => ({
      agent: row.agent,
      turns: Number(row.turns),
      rateLimitedCount: Number(row.rate_limited_count),
      errorCount: Number(row.error_count),
      totalContextChars: Number(row.total_context_chars),
      totalOutputChars: Number(row.total_output_chars),
      lastStatus: row.last_status,
      lastSignalCode: row.last_signal_code ?? null,
      lastCooldownUntil: row.last_cooldown_until ?? null,
      lastHint: row.last_hint ?? null,
      suggestedHandoffTo: row.suggested_handoff_to ?? null,
      lastUsedAt: row.last_used_at
    }));
  }

  createGrokRequest(input: CreateGrokRequestInput): GrokRequestRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO grok_requests (
           id, workspace_id, thread_id, persona_id, persona_handle, persona_role,
           prompt, packed_prompt, result_path, status, webhook_triggered, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           workspace_id = excluded.workspace_id,
           thread_id = excluded.thread_id,
           persona_id = excluded.persona_id,
           persona_handle = excluded.persona_handle,
           persona_role = excluded.persona_role,
           prompt = excluded.prompt,
           packed_prompt = excluded.packed_prompt,
           result_path = excluded.result_path,
           status = 'pending',
           reply_text = NULL,
           replied_at = NULL,
           webhook_triggered = excluded.webhook_triggered`
      )
      .run(
        input.id,
        input.workspaceId,
        input.threadId ?? null,
        input.personaId,
        input.personaHandle,
        input.personaRole,
        input.prompt,
        input.packedPrompt,
        input.resultPath,
        input.webhookTriggered ? 1 : 0,
        now
      );

    const record = this.getGrokRequest(input.id);
    if (!record) {
      throw new Error(`Failed to read back grok request: ${input.id}`);
    }
    return record;
  }

  getGrokRequest(id: string): GrokRequestRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, workspace_id, thread_id, persona_id, persona_handle, persona_role,
                prompt, packed_prompt, result_path, status, reply_text, webhook_triggered,
                created_at, replied_at
         FROM grok_requests WHERE id = ?`
      )
      .get(id) as unknown as GrokRequestRow | undefined;
    return row ? mapGrokRequest(row) : null;
  }

  listGrokRequests(opts?: {
    workspaceId?: string;
    threadId?: string;
    status?: "pending" | "replied";
  }): GrokRequestRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (opts?.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(opts.workspaceId);
    }
    if (opts?.threadId) {
      clauses.push("thread_id = ?");
      params.push(opts.threadId);
    }
    if (opts?.status) {
      clauses.push("status = ?");
      params.push(opts.status);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT id, workspace_id, thread_id, persona_id, persona_handle, persona_role,
                prompt, packed_prompt, result_path, status, reply_text, webhook_triggered,
                created_at, replied_at
         FROM grok_requests
         ${whereSql}
         ORDER BY created_at DESC, rowid DESC`
      )
      .all(...params) as unknown as GrokRequestRow[];
    return rows.map(mapGrokRequest);
  }

  markGrokRequestReplied(id: string, replyText: string): GrokRequestRecord | null {
    const existing = this.getGrokRequest(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE grok_requests
         SET status = 'replied', reply_text = ?, replied_at = ?
         WHERE id = ?`
      )
      .run(replyText, now, id);
    return this.getGrokRequest(id);
  }

  countPendingGrokRequests(workspaceId?: string): number {
    const row = (
      workspaceId
        ? this.db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM grok_requests WHERE status = 'pending' AND workspace_id = ?`
            )
            .get(workspaceId)
        : this.db
            .prepare(`SELECT COUNT(*) AS cnt FROM grok_requests WHERE status = 'pending'`)
            .get()
    ) as unknown as { cnt: number };
    return Number(row?.cnt ?? 0);
  }
}
