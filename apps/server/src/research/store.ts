import type { DatabaseSync } from "node:sqlite";
import type { ResearchDepth } from "./block.js";

/**
 * Research runs (ADR 0044). A run outlives a hub restart: every timer is a timestamp in
 * this table, so the service picks unfinished runs up again on start.
 */
export const RESEARCH_RUNS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS research_runs (
    id TEXT PRIMARY KEY,
    thread_id TEXT,
    workspace_id TEXT NOT NULL,
    message_id TEXT,
    sent_by TEXT NOT NULL,
    depth TEXT NOT NULL,
    title TEXT NOT NULL,
    area TEXT NOT NULL,
    topic TEXT NOT NULL,
    parent TEXT,
    agent_prompt TEXT NOT NULL,
    sent_prompt TEXT NOT NULL,
    brief_included INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    note TEXT,
    chat_url TEXT,
    plan_seen INTEGER NOT NULL DEFAULT 0,
    plan_text TEXT,
    wakes_json TEXT NOT NULL DEFAULT '[]',
    started_at TEXT,
    retry_anchor_at TEXT,
    research_seen_at TEXT,
    next_collect_at TEXT,
    finished_at TEXT,
    folder TEXT,
    staged_path TEXT,
    ledger_prefix TEXT,
    claims_count INTEGER,
    claims_error TEXT,
    error TEXT,
    output_id TEXT,
    decision_message_id TEXT,
    pr_branch TEXT,
    pr_number INTEGER,
    pr_url TEXT,
    pr_status TEXT,
    pr_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS idx_research_runs_status ON research_runs(status);
  CREATE INDEX IF NOT EXISTS idx_research_runs_thread ON research_runs(thread_id, created_at);
`;

const EXTRA_COLUMNS: ReadonlyArray<[string, string]> = [
  ["plan_text", "TEXT"],
  ["retry_anchor_at", "TEXT"],
  ["output_id", "TEXT"],
  ["decision_message_id", "TEXT"],
  ["pr_branch", "TEXT"],
  ["pr_number", "INTEGER"],
  ["pr_url", "TEXT"],
  ["pr_status", "TEXT"],
  ["pr_error", "TEXT"]
];

/** Idempotent column migration for existing `research_runs` tables (slice 2). */
export function migrateResearchRunsSchema(db: DatabaseSync): void {
  const existing = new Set(
    (db.prepare("PRAGMA table_info(research_runs)").all() as Array<{ name: string }>).map((r) => r.name)
  );
  for (const [name, ddl] of EXTRA_COLUMNS) {
    if (!existing.has(name)) {
      db.exec(`ALTER TABLE research_runs ADD COLUMN ${name} ${ddl}`);
    }
  }
}

/**
 * - `sent`: request written and the Grok Bot woken (Wake A); nothing started yet.
 * - `researching`: Deep Research runs; collect wakes go out until it is done.
 * - `ready`: the report landed in its library folder.
 * - `failed`: timed out, the bot reported a failure, or a wake could not go out.
 */
export const RESEARCH_STATUSES = ["sent", "researching", "ready", "failed"] as const;
export type ResearchStatus = (typeof RESEARCH_STATUSES)[number];
export const OPEN_RESEARCH_STATUSES: readonly ResearchStatus[] = ["sent", "researching"];

export const RESEARCH_PR_STATUSES = ["pending", "open", "auto_merge", "merged", "failed"] as const;
export type ResearchPrStatus = (typeof RESEARCH_PR_STATUSES)[number];

export interface ResearchWake {
  kind: "research-start" | "research-collect";
  at: string;
  ok: boolean;
  error?: string;
}

export interface ResearchRunRecord {
  id: string;
  threadId: string | null;
  workspaceId: string;
  messageId: string | null;
  /** `claude` or `antigravity`. */
  sentBy: string;
  depth: ResearchDepth;
  title: string;
  area: string;
  topic: string;
  parent: string | null;
  /** The prompt as Luka approved it. */
  agentPrompt: string;
  /** What Gemini got: the prompt, the brief and the output contract. */
  sentPrompt: string;
  briefIncluded: boolean;
  status: ResearchStatus;
  /** Gemini's latest progress note. */
  note: string | null;
  chatUrl: string | null;
  planSeen: boolean;
  planText: string | null;
  wakes: ResearchWake[];
  /** Wake A. */
  startedAt: string | null;
  /** Reset on "Collect again" so timeouts count from the retry. */
  retryAnchorAt: string | null;
  /** When `status.json` first said `researching`. */
  researchSeenAt: string | null;
  nextCollectAt: string | null;
  finishedAt: string | null;
  folder: string | null;
  /** Where the landed folder waits for its docs PR (slice 2). */
  stagedPath: string | null;
  ledgerPrefix: string | null;
  claimsCount: number | null;
  claimsError: string | null;
  error: string | null;
  outputId: string | null;
  decisionMessageId: string | null;
  prBranch: string | null;
  prNumber: number | null;
  prUrl: string | null;
  prStatus: ResearchPrStatus | null;
  prError: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Row {
  id: string;
  thread_id: string | null;
  workspace_id: string;
  message_id: string | null;
  sent_by: string;
  depth: string;
  title: string;
  area: string;
  topic: string;
  parent: string | null;
  agent_prompt: string;
  sent_prompt: string;
  brief_included: number;
  status: string;
  note: string | null;
  chat_url: string | null;
  plan_seen: number;
  plan_text: string | null;
  wakes_json: string;
  started_at: string | null;
  retry_anchor_at: string | null;
  research_seen_at: string | null;
  next_collect_at: string | null;
  finished_at: string | null;
  folder: string | null;
  staged_path: string | null;
  ledger_prefix: string | null;
  claims_count: number | null;
  claims_error: string | null;
  error: string | null;
  output_id: string | null;
  decision_message_id: string | null;
  pr_branch: string | null;
  pr_number: number | null;
  pr_url: string | null;
  pr_status: string | null;
  pr_error: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(row: Row): ResearchRunRecord {
  return {
    id: row.id,
    threadId: row.thread_id,
    workspaceId: row.workspace_id,
    messageId: row.message_id,
    sentBy: row.sent_by,
    depth: row.depth as ResearchDepth,
    title: row.title,
    area: row.area,
    topic: row.topic,
    parent: row.parent,
    agentPrompt: row.agent_prompt,
    sentPrompt: row.sent_prompt,
    briefIncluded: row.brief_included === 1,
    status: row.status as ResearchStatus,
    note: row.note,
    chatUrl: row.chat_url,
    planSeen: row.plan_seen === 1,
    planText: row.plan_text,
    wakes: JSON.parse(row.wakes_json) as ResearchWake[],
    startedAt: row.started_at,
    retryAnchorAt: row.retry_anchor_at,
    researchSeenAt: row.research_seen_at,
    nextCollectAt: row.next_collect_at,
    finishedAt: row.finished_at,
    folder: row.folder,
    stagedPath: row.staged_path,
    ledgerPrefix: row.ledger_prefix,
    claimsCount: row.claims_count === null ? null : Number(row.claims_count),
    claimsError: row.claims_error,
    error: row.error,
    outputId: row.output_id,
    decisionMessageId: row.decision_message_id,
    prBranch: row.pr_branch,
    prNumber: row.pr_number === null ? null : Number(row.pr_number),
    prUrl: row.pr_url,
    prStatus: row.pr_status as ResearchPrStatus | null,
    prError: row.pr_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export type CreateResearchRunInput = Pick<
  ResearchRunRecord,
  "id" | "threadId" | "workspaceId" | "messageId" | "sentBy" | "depth" | "title" | "area" | "topic" | "parent" | "agentPrompt" | "sentPrompt" | "briefIncluded"
>;

export type ResearchRunPatch = Partial<
  Pick<
    ResearchRunRecord,
    | "status"
    | "sentPrompt"
    | "briefIncluded"
    | "note"
    | "chatUrl"
    | "planSeen"
    | "planText"
    | "wakes"
    | "startedAt"
    | "retryAnchorAt"
    | "researchSeenAt"
    | "nextCollectAt"
    | "finishedAt"
    | "folder"
    | "stagedPath"
    | "ledgerPrefix"
    | "claimsCount"
    | "claimsError"
    | "error"
    | "outputId"
    | "decisionMessageId"
    | "prBranch"
    | "prNumber"
    | "prUrl"
    | "prStatus"
    | "prError"
  >
>;

const COLUMNS: Record<keyof ResearchRunPatch, string> = {
  status: "status",
  sentPrompt: "sent_prompt",
  briefIncluded: "brief_included",
  note: "note",
  chatUrl: "chat_url",
  planSeen: "plan_seen",
  planText: "plan_text",
  wakes: "wakes_json",
  startedAt: "started_at",
  retryAnchorAt: "retry_anchor_at",
  researchSeenAt: "research_seen_at",
  nextCollectAt: "next_collect_at",
  finishedAt: "finished_at",
  folder: "folder",
  stagedPath: "staged_path",
  ledgerPrefix: "ledger_prefix",
  claimsCount: "claims_count",
  claimsError: "claims_error",
  error: "error",
  outputId: "output_id",
  decisionMessageId: "decision_message_id",
  prBranch: "pr_branch",
  prNumber: "pr_number",
  prUrl: "pr_url",
  prStatus: "pr_status",
  prError: "pr_error"
};

export class ResearchRunStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly write: <T>(fn: () => T) => T
  ) {}

  create(input: CreateResearchRunInput, now = new Date().toISOString()): ResearchRunRecord {
    this.write(() =>
      this.db
        .prepare(
          `INSERT INTO research_runs (id, thread_id, workspace_id, message_id, sent_by, depth, title, area, topic, parent,
             agent_prompt, sent_prompt, brief_included, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?)`
        )
        .run(
          input.id,
          input.threadId,
          input.workspaceId,
          input.messageId,
          input.sentBy,
          input.depth,
          input.title,
          input.area,
          input.topic,
          input.parent,
          input.agentPrompt,
          input.sentPrompt,
          input.briefIncluded ? 1 : 0,
          now,
          now
        )
    );
    return this.get(input.id)!;
  }

  get(id: string): ResearchRunRecord | null {
    const row = this.db.prepare(`SELECT * FROM research_runs WHERE id = ?`).get(id) as unknown as Row | undefined;
    return row ? mapRow(row) : null;
  }

  update(id: string, patch: ResearchRunPatch, now = new Date().toISOString()): ResearchRunRecord | null {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    for (const [key, value] of Object.entries(patch) as Array<[keyof ResearchRunPatch, unknown]>) {
      if (value === undefined) continue;
      sets.push(`${COLUMNS[key]} = ?`);
      if (key === "wakes") values.push(JSON.stringify(value));
      else if (typeof value === "boolean") values.push(value ? 1 : 0);
      else values.push(value as string | number | null);
    }
    if (sets.length === 0) return this.get(id);
    sets.push("updated_at = ?");
    values.push(now, id);
    this.write(() => this.db.prepare(`UPDATE research_runs SET ${sets.join(", ")} WHERE id = ?`).run(...values));
    return this.get(id);
  }

  /**
   * Landed reports that never got their decision cards or docs PR: a hub restart dropped
   * the wait for a busy thread. Runs that already opened a PR are done, with or without cards.
   */
  listLandedWithoutDecision(sinceIso: string): ResearchRunRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM research_runs WHERE status = 'ready' AND staged_path IS NOT NULL
           AND decision_message_id IS NULL AND pr_status IS NULL AND COALESCE(finished_at, updated_at) >= ?
         ORDER BY created_at ASC`
      )
      .all(sinceIso) as unknown as Row[];
    return rows.map(mapRow);
  }

  listOpen(): ResearchRunRecord[] {
    const marks = OPEN_RESEARCH_STATUSES.map(() => "?").join(", ");
    const rows = this.db
      .prepare(`SELECT * FROM research_runs WHERE status IN (${marks}) ORDER BY created_at ASC`)
      .all(...OPEN_RESEARCH_STATUSES) as unknown as Row[];
    return rows.map(mapRow);
  }

  listForThread(threadId: string): ResearchRunRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM research_runs WHERE thread_id = ? ORDER BY created_at ASC`)
      .all(threadId) as unknown as Row[];
    return rows.map(mapRow);
  }

  /** Ledger prefixes already given to runs whose folder may not be merged yet. */
  ledgerPrefixes(): string[] {
    const rows = this.db
      .prepare(`SELECT DISTINCT ledger_prefix FROM research_runs WHERE ledger_prefix IS NOT NULL`)
      .all() as unknown as Array<{ ledger_prefix: string }>;
    return rows.map((r) => r.ledger_prefix);
  }

  /** The run that landed `folder`, for a deeper run that continues its Gemini chat. */
  findByFolder(folder: string): ResearchRunRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM research_runs WHERE folder = ? ORDER BY created_at DESC LIMIT 1`)
      .get(folder) as unknown as Row | undefined;
    return row ? mapRow(row) : null;
  }

  /** Runs the bot was woken for since `isoUtc`: a run stopped before it left the hub spent no Gemini usage. */
  countSince(isoUtc: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM research_runs WHERE COALESCE(started_at, created_at) >= ? AND wakes_json LIKE '%"ok":true%'`)
      .get(isoUtc) as unknown as { n: number } | undefined;
    return Number(row?.n ?? 0);
  }

  /** The run whose landing decision-cards message is `messageId`. */
  findByDecisionMessageId(messageId: string): ResearchRunRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM research_runs WHERE decision_message_id = ? LIMIT 1`)
      .get(messageId) as unknown as Row | undefined;
    return row ? mapRow(row) : null;
  }
}
