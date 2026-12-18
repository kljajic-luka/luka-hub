import { QuotaClock } from "./quotaClock.js";
import { QuotaKickoff } from "./quotaKickoff.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isAccountAgent, resolveClaudeModelId, type AccountAgentId, type AccountSnapshot } from "./accounts.js";
import { FINDINGS_ADDED_COLUMNS, FINDINGS_SCHEMA, FindingStore } from "./autoRun/findings.js";
import { COMPANY_FINDINGS_SCHEMA, CompanyFindingStore } from "./company/findings.js";
import { LESSON_GOVERNANCE_SCHEMA, LessonGovernanceStore } from "./autoRun/lessonGovernance.js";
import { OUTCOMES_SCHEMA, OutcomeStore } from "./autoRun/outcomes.js";
import {
  classifyUsageSignal,
  splitAgyModelId,
  isEffortLevel,
  isPersonaEngine,
  isTurnProvenance,
  sanitizeContextUsage,
  type GrokTranscriptMode,
  type TurnProvenance,
  type PersonaEngine,
  type PromptPrefix,
  type TurnRequestUsage,
  type MessageAttachmentReceipt,
  type UsageSignal
} from "@luka-ai-hub/core";
import { clampBatonTurnBudget, DEFAULT_BATON_TURN_BUDGET, type BatonStatus, type ThreadBatonRecord } from "./baton.js";
import { HANDOFF_SCHEMA, HandoffStore } from "./handoff/store.js";
import { CHANGE_HISTORY_SCHEMA, ChangeHistoryStore } from "./changeHistory.js";
import { migrateResearchRunsSchema, RESEARCH_RUNS_SCHEMA, ResearchRunStore } from "./research/store.js";
import { THREAD_STATE_SCHEMA, ThreadStateStore } from "./threadStateStore.js";
import { THREAD_STATUS_SCHEMA, ThreadStatusStore } from "./threadStatusStore.js";
import { WALK_CAPTURE_SCHEMA, WalkCaptureStore } from "./walkCaptureStore.js";
import { BRAIN_DIGEST_SCHEMA, BrainDigestStore } from "./brainDigestStore.js";
import { BRAIN_HITS_SCHEMA, BrainHitsStore } from "./brainHitsStore.js";
import { TIDY_RUNS_SCHEMA, TidyRunsStore } from "./tidy/runsStore.js";
import { ATTACHMENT_CAPABILITIES_SCHEMA, AttachmentCapabilityStore } from "./attachments/capabilityStore.js";
import { ATTACHMENT_STORAGE_SCHEMA, AttachmentStorage, type AttachmentStorageOptions } from "./attachments/storage.js";
import { ThreadCreateRequestStore } from "./infra/db/createReservations.js";
import { MessageSearchStore } from "./infra/db/messageSearch.js";
import {
  ATTACHMENT_DRAFTS_SCHEMA,
  AttachmentDraftStore,
  deleteThreadDraftRecords,
  deleteWorkspaceDraftRecords,
  type AttachmentDraftStoreOptions
} from "./attachments/draftStore.js";
import { ATTACHMENT_QUEUE_SCHEMA, AttachmentQueueStore } from "./attachments/queueStore.js";
import { addFileRefs, bindFilesToThread, isFileSentInOtherThread, releaseFileRefs } from "./attachments/refs.js";
import type { CacheBreak, PreviousTurnCache, ThreadCacheState } from "./usage/cacheBreak.js";
import { usageKind, type BackgroundSpendRow, type UsageKind } from "./usage/kinds.js";
import { describeUnseenUpdate, type UnseenUpdateKind } from "./unseenUpdates.js";

export type WorkspaceKind = "brain" | "repo" | "scratch";
export type ThreadMode = "ask" | "edit";
export type MessageRole = "user" | "assistant" | "system";
export type UsageStatus = "ok" | "rate_limited" | "error" | "pending";

/**
 * Repo-relative file paths for each role in a project's own loop (ADR 0014, decision 9).
 * `decisions` and `lessons` may be a single Markdown file or a directory of records.
 */
export interface WorkspaceRolePaths {
  state: string;
  handoff: string | null;
  decisions: string;
  lessons: string;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  defaultAgent: string;
  /** Saved role map, or null when the workspace uses its preset/defaults. */
  rolePaths: WorkspaceRolePaths | null;
  /** Optional 6 px sidebar dot (ADR 0048 B1), one of `PROJECT_COLORS`; null when unset. */
  color: ProjectColor | null;
  createdAt: string;
  updatedAt: string;
}

/** The project dot colours Luka can pick (tokens `--color-project-*`). Never amber: that means "Needs you". */
export const PROJECT_COLORS = ["iris", "blue", "teal", "green", "rose", "slate"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

export function isProjectColor(value: unknown): value is ProjectColor {
  return typeof value === "string" && (PROJECT_COLORS as readonly string[]).includes(value);
}

export interface UpsertWorkspaceInput {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  defaultAgent?: string;
}

export interface ThreadContextUsage {
  usedTokens: number;
  contextWindow?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheCreationTokens?: number | null;
  model?: string | null;
  agent: string;
  updatedAt: string;
  /** The last turn's first request and when the cache it left runs out; absent = not measured. */
  cache?: ThreadCacheState | null;
}

/** `brainstorm` (ADR 0042, ledger P03): a walk; it gets the End-of-Walk Say-Back. */
export type ThreadKind = "execution" | "council" | "brainstorm";

function parseThreadKind(raw: string | null | undefined): ThreadKind {
  return raw === "council" || raw === "brainstorm" ? raw : "execution";
}

export interface ThreadRecord {
  id: string;
  workspaceId: string;
  title: string;
  activeAgent: string;
  mode: ThreadMode;
  threadKind: ThreadKind;
  participants: string[] | null;
  worktreePath: string | null;
  worktreeBranch: string | null;
  modelSelections?: Partial<Record<AccountAgentId, AccountSnapshot["selection"] & { revision?: number }>>;
  agentSessions: Record<string, string>;
  contextUsage: ThreadContextUsage | null;
  agentContextUsage: Record<string, ThreadContextUsage>;
  compactedSummary: string | null;
  compactedAt: string | null;
  /** Set on the hidden thread of an autonomous run (ADR 0027). */
  autoRunId?: string;
  /**
   * Who wrote the title (ADR 0038): `prompt` is the instant placeholder cut from the
   * first prompt, `model` the short title a fast model wrote, `manual` Luka's own.
   * Null on threads from before ADR 0038 and on auto-run threads; those are never renamed.
   */
  titleSource?: ThreadTitleSource | null;
  /** Who named the worktree branch: `derived` (word rules), `model`, or `manual`. */
  branchSource?: ThreadBranchSource | null;
  /** The model's branch for a thread that has no worktree yet (used when one is made). */
  suggestedBranch?: string | null;
  /** Engine this thread's `@pm`-style persona turns are pinned to; null = fast local (ADR 0041). */
  personaEngine?: PersonaEngine | null;
  /** Pinned to the sidebar's Pinned section (ADR 0048 B4); null when not pinned. */
  pinnedAt?: string | null;
  /** Archived threads leave the sidebar but stay searchable (ADR 0048 B4). */
  archivedAt?: string | null;
  /**
   * `had_preference_correction` (ADR 0042 decision 14): Luka had to explain a preference again
   * in this thread. One tap on the thread; the Sunday CUSUM reads it. Null when not marked.
   */
  preferenceCorrectionAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ThreadTitleSource = "prompt" | "model" | "manual";
export type ThreadBranchSource = "derived" | "model" | "manual";

export interface CreateThreadInput {
  modelSelections?: ThreadRecord["modelSelections"];
  id?: string;
  workspaceId: string;
  title: string;
  activeAgent?: string;
  mode?: ThreadMode;
  threadKind?: ThreadKind;
  participants?: string[] | null;
  worktreePath?: string | null;
  worktreeBranch?: string | null;
  agentSessions?: Record<string, string>;
  contextUsage?: ThreadContextUsage | null;
  agentContextUsage?: Record<string, ThreadContextUsage>;
  compactedSummary?: string | null;
  compactedAt?: string | null;
  autoRunId?: string | null;
  titleSource?: ThreadTitleSource | null;
  personaEngine?: PersonaEngine | null;
}

export type LearningSignalKind = "friction" | "first_pass_verify" | "graduated_check";

export interface LearningMetricsSummary {
  frictionCount: number;
  firstPassVerifyCount: number;
  graduatedCheckCount: number;
}

export interface UpdateThreadInput {
  title?: string;
  activeAgent?: string;
  mode?: ThreadMode;
  worktreePath?: string | null;
  worktreeBranch?: string | null;
  agentSessions?: Record<string, string>;
  contextUsage?: ThreadContextUsage | null;
  agentContextUsage?: Record<string, ThreadContextUsage>;
  compactedSummary?: string | null;
  compactedAt?: string | null;
  titleSource?: ThreadTitleSource | null;
  branchSource?: ThreadBranchSource | null;
  suggestedBranch?: string | null;
  personaEngine?: PersonaEngine | null;
  /** Leave `updated_at` alone (background renames must not reorder the list). */
  keepUpdatedAt?: boolean;
}

export interface UnseenThreadUpdate {
  threadId: string;
  kind: UnseenUpdateKind;
  headline: string;
  finishedAt: string;
}

export type RunCheckpointStatus = "running" | "completed" | "interrupted" | "cancelled" | "error";

export interface RunCheckpointInput {
  id: string;
  threadId: string;
  workspaceId: string;
  agent: string;
  model?: string | null;
  prompt: string;
  partialText?: string;
  activity?: unknown[];
  startedAt?: string;
}

export interface MessageRecord {
  id: string;
  threadId: string;
  role: MessageRole;
  agent: string | null;
  content: string;
  metadata: Record<string, unknown> | null;
  /**
   * Who wrote a user turn (ADR 0042, ledger P03): `owner_voice` (dictated), `owner_text`
   * (typed) or `third_party` (pasted). Null on assistant turns and turns from before it existed;
   * walk capture reads only owner turns.
   */
  provenance: TurnProvenance | null;
  createdAt: string;
}

export class QuestionConflict extends Error {
  readonly status = 409;
  constructor() {
    super("The pending questions changed. Check the latest reply before sending.");
  }
}

/**
 * One row per accepted send that named itself (ADR 0064). A client that lost the answer
 * sends the same id again and gets the first turn back instead of a second one.
 */
const CHAT_SEND_IDEMPOTENCY_SCHEMA = `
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

// Only the last conversational message can own an actionable batch. System notices are transparent.
const pendingBatch = `json_array_length(m.metadata_json, '$.questions') > 0
  AND json_extract(m.metadata_json, '$.questionAnswers') IS NULL
  AND json_extract(m.metadata_json, '$.questionSupersededBy') IS NULL
  AND NOT COALESCE(json_extract(m.metadata_json, '$.interrupted'), 0)
  AND NOT COALESCE(json_extract(m.metadata_json, '$.cancelled'), 0)
  AND NOT COALESCE(length(json_extract(m.metadata_json, '$.error')), 0)
  AND m.role = 'assistant'`;

export interface AddMessageInput {
  id?: string;
  threadId: string;
  role: MessageRole;
  agent?: string | null;
  content: string;
  metadata?: Record<string, unknown> | null;
  /** User turns only; anything else is stored as null. */
  provenance?: TurnProvenance | null;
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
  /** What the call was for. Rows from before 2026-12-12 have none and stay as they are. */
  kind?: UsageKind;
  /** The model that answered, or the one asked for when the engine does not say. */
  model?: string | null;
  /** The turn's own requests; absent when the engine did not show them. */
  requests?: TurnRequestUsage;
  /** Thread turns only: whether it resumed the engine's saved session. */
  resumed?: boolean;
  cacheBreak?: CacheBreak | null;
  /** Milliseconds between the previous turn's last request and this turn's first. */
  firstIdleMs?: number | null;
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

export const MAX_BOT_TURNS_PER_USER_MESSAGE = DEFAULT_BATON_TURN_BUDGET;

export interface GrokRequestRecord {
  id: string;
  workspaceId: string;
  threadId: string | null;
  userMessageId: string | null;
  personaId: string;
  personaHandle: string;
  personaRole: string;
  prompt: string;
  packedPrompt: string;
  resultPath: string;
  requestPath: string | null;
  transcriptMode: GrokTranscriptMode | null;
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
  userMessageId?: string | null;
  personaId: string;
  personaHandle: string;
  personaRole: string;
  prompt: string;
  packedPrompt: string;
  resultPath: string;
  requestPath?: string | null;
  transcriptMode?: GrokTranscriptMode | null;
  webhookTriggered?: boolean;
}

export type ReviewItemKind = "decision" | "idea" | "lesson";
export type ReviewItemOrigin = "distill" | "after_turn";
export type ReviewItemStatus = "pending" | "approved" | "dropped";

export interface ReviewItemRecord {
  id: string;
  workspaceId: string;
  threadId: string | null;
  kind: ReviewItemKind;
  origin: ReviewItemOrigin;
  status: ReviewItemStatus;
  title: string;
  payload: Record<string, unknown>;
  proposedBy: string | null;
  sourceMessageId: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export type SessionRetroTrigger = "idle" | "manual";
export type SessionRetroStatus = "skipped" | "waiting_capacity" | "done" | "error";

/** One session retro attempt (ADR 0025). */
export interface SessionRetroRecord {
  id: string;
  threadId: string;
  workspaceId: string;
  trigger: SessionRetroTrigger;
  status: SessionRetroStatus;
  /** Why it stopped where it did (skip reason, capacity wait, error); null when done. */
  reason: string | null;
  signals: unknown[];
  triage: Record<string, unknown> | null;
  lessonCount: number;
  /** The newest message this retro covered; later retros only look at newer messages. */
  lastMessageId: string | null;
  /** For `waiting_capacity`: when the Claude window resets, if known. */
  retryAfter: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSessionRetroInput {
  threadId: string;
  workspaceId: string;
  trigger: SessionRetroTrigger;
  status: SessionRetroStatus;
  reason?: string | null;
  signals?: unknown[];
  triage?: Record<string, unknown> | null;
  lessonCount?: number;
  lastMessageId?: string | null;
  retryAfter?: string | null;
}

export interface CreateReviewItemInput {
  id?: string;
  workspaceId: string;
  threadId?: string | null;
  kind: ReviewItemKind;
  origin: ReviewItemOrigin;
  title: string;
  payload: Record<string, unknown>;
  proposedBy?: string | null;
  sourceMessageId?: string | null;
}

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

interface WorkspaceRow {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  default_agent: string;
  role_paths_json: string | null;
  color: string | null;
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
  model_selections_json: string | null;
  agent_sessions_json: string | null;
  context_usage_json: string | null;
  agent_context_usage_json: string | null;
  compacted_summary: string | null;
  compacted_at: string | null;
  auto_run_id?: string | null;
  title_source?: string | null;
  branch_source?: string | null;
  suggested_branch?: string | null;
  persona_engine?: string | null;
  pinned_at?: string | null;
  archived_at?: string | null;
  preference_correction_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface GrokRequestRow {
  id: string;
  workspace_id: string;
  thread_id: string | null;
  user_message_id: string | null;
  persona_id: string;
  persona_handle: string;
  persona_role: string;
  prompt: string;
  packed_prompt: string;
  result_path: string;
  request_path: string | null;
  transcript_mode: string | null;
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
  provenance?: string | null;
  created_at: string;
}

interface ReviewItemRow {
  id: string;
  workspace_id: string;
  thread_id: string | null;
  kind: ReviewItemKind;
  origin: ReviewItemOrigin;
  status: ReviewItemStatus;
  title: string;
  payload_json: string;
  proposed_by: string | null;
  source_message_id: string | null;
  created_at: string;
  resolved_at: string | null;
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
}

function parseRolePaths(json: string | null): WorkspaceRolePaths | null {
  if (!json) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj.state !== "string" ||
      typeof obj.decisions !== "string" ||
      typeof obj.lessons !== "string"
    ) {
      return null;
    }
    return {
      state: obj.state,
      handoff: typeof obj.handoff === "string" ? obj.handoff : null,
      decisions: obj.decisions,
      lessons: obj.lessons
    };
  } catch {
    return null;
  }
}

function mapWorkspace(row: WorkspaceRow): WorkspaceRecord {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    kind: row.kind,
    defaultAgent: row.default_agent,
    rolePaths: parseRolePaths(row.role_paths_json),
    color: isProjectColor(row.color) ? row.color : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function sanitizeThreadContextUsage(raw: unknown): ThreadContextUsage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const u = raw as Record<string, unknown>;
  if (typeof u.usedTokens !== "number" || !Number.isFinite(u.usedTokens)) return null;
  if (typeof u.agent !== "string" || !u.agent.trim()) return null;
  const checked = sanitizeContextUsage(
    {
      usedTokens: u.usedTokens,
      contextWindow: typeof u.contextWindow === "number" ? u.contextWindow : undefined,
      model: typeof u.model === "string" ? u.model : undefined,
      source: u.agent
    },
    u.agent,
    typeof u.model === "string" ? u.model : undefined
  );
  if (!checked) return null;
  return u as unknown as ThreadContextUsage;
}

function mapThread(row: ThreadRow): ThreadRecord {
  let agentSessions: Record<string, string> = {};
  if (row.agent_sessions_json) {
    try {
      const parsed: unknown = JSON.parse(row.agent_sessions_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        agentSessions = parsed as Record<string, string>;
      }
    } catch {
      agentSessions = {};
    }
  }
  let contextUsage: ThreadContextUsage | null = null;
  if (row.context_usage_json) {
    try {
      const parsed: unknown = JSON.parse(row.context_usage_json);
      contextUsage = sanitizeThreadContextUsage(parsed);
    } catch {
      contextUsage = null;
    }
  }
  const agentContextUsage: Record<string, ThreadContextUsage> = {};
  if (row.agent_context_usage_json) {
    try {
      const parsed: unknown = JSON.parse(row.agent_context_usage_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, val] of Object.entries(parsed as Record<string, unknown>)) {
          const clean = sanitizeThreadContextUsage(val);
          if (clean) agentContextUsage[k] = clean;
        }
      }
    } catch {
      // Ignore corrupt JSON
    }
  }
  if (contextUsage && !agentContextUsage[contextUsage.agent]) {
    agentContextUsage[contextUsage.agent] = contextUsage;
  }
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    activeAgent: row.active_agent,
    mode: row.mode,
    threadKind: parseThreadKind((row as { thread_kind?: string | null }).thread_kind),
    participants: (row as { participants_json?: string | null }).participants_json
      ? (parseJsonArray((row as { participants_json?: string | null }).participants_json!) as string[])
      : null,
    worktreePath: row.worktree_path ?? null,
    worktreeBranch: row.worktree_branch ?? null,
    ...(row.model_selections_json ? { modelSelections: JSON.parse(row.model_selections_json) } : {}),
    agentSessions,
    contextUsage,
    agentContextUsage,
    compactedSummary: row.compacted_summary ?? null,
    compactedAt: row.compacted_at ?? null,
    ...(row.auto_run_id ? { autoRunId: row.auto_run_id } : {}),
    titleSource: parseTitleSource(row.title_source),
    branchSource: parseBranchSource(row.branch_source),
    suggestedBranch: row.suggested_branch ?? null,
    personaEngine: isPersonaEngine(row.persona_engine) ? row.persona_engine : null,
    pinnedAt: row.pinned_at ?? null,
    archivedAt: row.archived_at ?? null,
    preferenceCorrectionAt: row.preference_correction_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function parseTitleSource(raw: string | null | undefined): ThreadTitleSource | null {
  return raw === "prompt" || raw === "model" || raw === "manual" ? raw : null;
}

function parseBranchSource(raw: string | null | undefined): ThreadBranchSource | null {
  return raw === "derived" || raw === "model" || raw === "manual" ? raw : null;
}

function mapGrokRequest(row: GrokRequestRow): GrokRequestRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    threadId: row.thread_id ?? null,
    userMessageId: row.user_message_id ?? null,
    personaId: row.persona_id,
    personaHandle: row.persona_handle,
    personaRole: row.persona_role,
    prompt: row.prompt,
    packedPrompt: row.packed_prompt,
    resultPath: row.result_path,
    requestPath: row.request_path ?? null,
    transcriptMode:
      row.transcript_mode === "drop_pointer" || row.transcript_mode === "inline"
        ? row.transcript_mode
        : null,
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
    provenance: isTurnProvenance(row.provenance) ? row.provenance : null,
    createdAt: row.created_at
  };
}

function mapReviewItem(row: ReviewItemRow): ReviewItemRecord {
  let payload: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(row.payload_json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = {};
  }
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    threadId: row.thread_id ?? null,
    kind: row.kind,
    origin: row.origin,
    status: row.status,
    title: row.title,
    payload,
    proposedBy: row.proposed_by ?? null,
    sourceMessageId: row.source_message_id ?? null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at ?? null
  };
}

function mapRunOutput(row: RunOutputRow): RunOutputRecord {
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
    createdAt: row.created_at
  };
}

/**
 * Local SQLite persistence built on Node 22's built-in `node:sqlite`.
 */
export class HubDatabase {
  private readonly db: DatabaseSync;
  private readonly beforeCloseHooks = new Set<() => void>();

  /** Register cleanup that must run synchronously before the SQLite handle closes. */
  onBeforeClose(fn: () => void): () => void {
    this.beforeCloseHooks.add(fn);
    return () => { this.beforeCloseHooks.delete(fn); };
  }
  startQuotaChecks(source: ConstructorParameters<typeof QuotaKickoff>[1]) {
    return new QuotaKickoff(this.db, source);
  }

  /** The reset clock over this database: quota windows and the one-shot jobs that wait for them. */
  openQuotaClock(runners?: ConstructorParameters<typeof QuotaClock>[1]): QuotaClock {
    return new QuotaClock(this.db, runners);
  }

  /** Private attachment storage backed by this database and serialized write tx (ADR 0064). */
  openAttachmentStorage(
    rootDir: string,
    opts?: Omit<AttachmentStorageOptions, "rootDir" | "db" | "withWriteTx">
  ): AttachmentStorage {
    return new AttachmentStorage({
      rootDir,
      db: this.db,
      withWriteTx: (fn) => this.withWriteTx(fn),
      ...opts
    });
  }

  /** Versioned attachment draft & conflict store backed by this database (PR 4 / ADR 0064). */
  openAttachmentDraftStore(
    storage: AttachmentStorage,
    opts?: Omit<AttachmentDraftStoreOptions, "db" | "withWriteTx" | "storage">
  ): AttachmentDraftStore {
    return new AttachmentDraftStore({
      db: this.db,
      withWriteTx: (fn) => this.withWriteTx(fn),
      storage,
      ...opts
    });
  }

  /** Follow-ups with files that wait for the running turn (PR 9 / ADR 0064). */
  openAttachmentQueue(drafts: AttachmentDraftStore, opts?: { now?: () => number }): AttachmentQueueStore {
    return new AttachmentQueueStore(this.db, (fn) => this.withWriteTx(fn), drafts, opts?.now);
  }

  private txDepth = 0;
  private handoffStore?: HandoffStore;
  private messageSearchStore?: MessageSearchStore;
  private changeHistoryStore?: ChangeHistoryStore;
  private threadStateStore?: ThreadStateStore;
  private findingStore: FindingStore | null = null;
  private companyFindingStore: CompanyFindingStore | null = null;
  private outcomeStore: OutcomeStore | null = null;
  private lessonGovernanceStore: LessonGovernanceStore | null = null;
  private researchRunStore: ResearchRunStore | null = null;
  private threadStatusStore: ThreadStatusStore | null = null;
  private walkCaptureStore: WalkCaptureStore | null = null;
  private brainDigestStore: BrainDigestStore | null = null;
  private brainHitsStore: BrainHitsStore | null = null;
  private tidyRunsStore: TidyRunsStore | null = null;
  private attachmentCapabilityStore: AttachmentCapabilityStore | null = null;
  private threadCreateRequestStore: ThreadCreateRequestStore<ThreadRecord> | null = null;

  constructor(private readonly dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath, { timeout: 5000 });
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
      this.db.exec("PRAGMA synchronous = NORMAL;");
    }
    this.db.exec("PRAGMA temp_store = MEMORY;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.migrate();
    this.pruneRunCheckpoints();
  }

  /** Serializes write and read-modify-write sequences using `BEGIN IMMEDIATE` (safe for nested calls). */
  withWriteTx<T>(fn: () => T): T {
    const isOuter = this.txDepth === 0;
    if (isOuter) {
      this.db.exec("BEGIN IMMEDIATE");
    }
    this.txDepth += 1;
    try {
      const result = fn();
      this.txDepth -= 1;
      if (isOuter) {
        this.db.exec("COMMIT");
      }
      return result;
    } catch (err) {
      this.txDepth -= 1;
      if (isOuter) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // Ignore rollback failure when transaction is no longer active
        }
      }
      throw err;
    }
  }

  /** The auto-run finding queue (ADR 0032, slice 2) on this database. */
  get findings(): FindingStore {
    this.findingStore ??= new FindingStore(this.db, (fn) => this.withWriteTx(fn));
    return this.findingStore;
  }

  /** Project company proposals (ADR 0045), apart from the hub's own auto-run queue. */
  get companyFindings(): CompanyFindingStore {
    this.companyFindingStore ??= new CompanyFindingStore(this.db, (fn) => this.withWriteTx(fn));
    return this.companyFindingStore;
  }

  /** End-to-end auto-run outcomes & yield metrics (ADR 0032, slice 5). */
  get outcomes(): OutcomeStore {
    this.outcomeStore ??= new OutcomeStore(this.db, (fn) => this.withWriteTx(fn));
    return this.outcomeStore;
  }

  /** Versioned lesson evaluation, activation & rollback (ADR 0032, slice 6). */
  get lessonGovernance(): LessonGovernanceStore {
    this.lessonGovernanceStore ??= new LessonGovernanceStore(this.db, (fn) => this.withWriteTx(fn), this.outcomes);
    return this.lessonGovernanceStore;
  }

  /** Versioned thread state written by turn-card ops (ADR 0041). */
  get threadStates(): ThreadStateStore {
    this.threadStateStore ??= new ThreadStateStore(this.db, (fn) => this.withWriteTx(fn));
    return this.threadStateStore;
  }

  /** Five-state thread status (ADR 0048 A5). */
  /** End-of-Walk Say-Back cards (ADR 0042 decision 8). */
  get walkCaptures(): WalkCaptureStore {
    return (this.walkCaptureStore ??= new WalkCaptureStore(this.db));
  }

  /** The Sunday digest's actions and weekly tallies (ADR 0042 decision 8). */
  get brainDigest(): BrainDigestStore {
    return (this.brainDigestStore ??= new BrainDigestStore(this.db));
  }

  /** How often replies cited each brain id (ADR 0042 decision 14, ledger P14). */
  get brainHits(): BrainHitsStore {
    return (this.brainHitsStore ??= new BrainHitsStore(this.db));
  }

  /** One row per Tidy up press, local only (ADR 0061 decision 8). */
  get tidyRuns(): TidyRunsStore {
    return (this.tidyRunsStore ??= new TidyRunsStore(this.db));
  }

  /** Per-engine attachment & vision capability probe cache (ADR 0064). */
  get attachmentCapabilities(): AttachmentCapabilityStore {
    return (this.attachmentCapabilityStore ??= new AttachmentCapabilityStore(this.db));
  }

  /**
   * The newest Luka sessions for the re-explanation CUSUM (ADR 0042 decision 14): threads he
   * wrote in (auto-run threads left out), oldest first, each with its one-tap correction flag.
   */
  recentSessionCorrections(limit = 15): Array<{ threadId: string; createdAt: string; corrected: boolean }> {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.created_at, t.preference_correction_at FROM threads t
         WHERE t.auto_run_id IS NULL AND EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.role = 'user')
         ORDER BY t.created_at DESC, t.rowid DESC LIMIT ?`
      )
      .all(limit) as Array<{ id: string; created_at: string; preference_correction_at: string | null }>;
    return rows.reverse().map((r) => ({ threadId: r.id, createdAt: r.created_at, corrected: Boolean(r.preference_correction_at) }));
  }

  /**
   * Brainstorm threads gone quiet (ADR 0042 decision 8, the Say-Back that starts by itself):
   * the last turn from Luka is between `since` and `quietBefore`, at least one turn was spoken,
   * nothing is running, and the thread is not archived.
   */
  listQuietBrainstorms(quietBefore: string, since: string): Array<{ threadId: string; lastUserAt: string }> {
    const rows = this.db
      .prepare(
        `SELECT t.id AS thread_id, m.created_at AS last_user_at
         FROM threads AS t
         JOIN messages AS m ON m.rowid = (
           SELECT rowid FROM messages WHERE thread_id = t.id AND role = 'user' ORDER BY created_at DESC, rowid DESC LIMIT 1
         )
         WHERE t.thread_kind = 'brainstorm' AND t.archived_at IS NULL
           AND m.created_at <= ? AND m.created_at >= ?
           AND EXISTS (SELECT 1 FROM messages WHERE thread_id = t.id AND role = 'user' AND provenance = 'owner_voice')
           AND NOT EXISTS (SELECT 1 FROM run_checkpoints AS r WHERE r.thread_id = t.id AND r.status = 'running')`
      )
      .all(quietBefore, since) as Array<{ thread_id: string; last_user_at: string }>;
    return rows.map((r) => ({ threadId: r.thread_id, lastUserAt: r.last_user_at }));
  }

  /** Local message search (ADR 0075 F29): opened at startup, so its triggers see every new message. */
  get messageSearch(): MessageSearchStore {
    return (this.messageSearchStore ??= new MessageSearchStore(this.db, (fn) => this.withWriteTx(fn)));
  }

  /** New threads a client named (ADR 0067, Calm 10b): asking again gives the same thread back. */
  get threadCreateRequests(): ThreadCreateRequestStore<ThreadRecord> {
    return (this.threadCreateRequestStore ??= new ThreadCreateRequestStore(this.db, (fn) => this.withWriteTx(fn), (id) => this.getThread(id)));
  }

  get threadStatus(): ThreadStatusStore {
    return (this.threadStatusStore ??= new ThreadStatusStore(this.db, (fn) => this.withWriteTx(fn)));
  }

  /** Gemini Deep Research runs by the Gemini Grok Bot (ADR 0044). */
  get researchRuns(): ResearchRunStore {
    return (this.researchRunStore ??= new ResearchRunStore(this.db, (fn) => this.withWriteTx(fn)));
  }

  get changeHistory(): ChangeHistoryStore {
    return (this.changeHistoryStore ??= new ChangeHistoryStore(this.db, (fn) => this.withWriteTx(fn)));
  }

  get handoffs(): HandoffStore {
    return (this.handoffStore ??= new HandoffStore(this.db, (fn) => this.withWriteTx(fn)));
  }

  private ensureColumn(table: string, column: string, definition: string): boolean {
    const cols = this.db
      .prepare(`PRAGMA table_info(${table})`)
      .all() as unknown as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
      return true;
    }
    return false;
  }

  /**
   * Older databases only allow `brain` and `repo`; the Scratch project (ADR 0048 B4) needs
   * `scratch`.
   */
  private widenWorkspaceKinds(): void {
    this.widenCheck(
      "workspaces",
      /CHECK\s*\(\s*kind\s+IN\s*\(\s*'brain'\s*,\s*'repo'\s*\)\s*\)/i,
      "CHECK(kind IN ('brain', 'repo', 'scratch'))"
    );
  }

  /** Older databases keep handoff cursors for Claude and Antigravity only; Codex (kickoff slice 2) needs its own. */
  private widenHandoffAgents(): void {
    this.widenCheck(
      "agent_session_cursors",
      /CHECK\s*\(\s*agent_key\s+IN\s*\(\s*'claude'\s*,\s*'antigravity'\s*\)\s*\)/i,
      "CHECK (agent_key IN ('claude', 'antigravity', 'codex'))"
    );
  }

  /**
   * SQLite can't change a CHECK constraint, so the table is rebuilt the way SQLite documents
   * it: foreign keys off, copy every row into a table with the new rule (built from the stored
   * schema, so added columns survive), swap the names, check the keys, keys back on. Indexes on
   * the table are dropped with it, so callers re-create them afterwards (`CREATE INDEX IF NOT EXISTS`).
   */
  private widenCheck(table: string, oldRule: RegExp, newRule: string): void {
    const row = this.db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .get(table) as { sql?: string } | undefined;
    const sql = row?.sql ?? "";
    if (!oldRule.test(sql)) return;
    const widened = `${table}_widened`;
    const createNew = sql
      .replace(oldRule, newRule)
      .replace(new RegExp(`^CREATE TABLE\\s+(?:IF NOT EXISTS\\s+)?["\`]?${table}["\`]?`, "i"), `CREATE TABLE ${widened}`);
    this.db.exec("PRAGMA foreign_keys = OFF;");
    try {
      this.db.exec("BEGIN IMMEDIATE;");
      try {
        this.db.exec(`DROP TABLE IF EXISTS ${widened};`);
        this.db.exec(createNew);
        this.db.exec(`INSERT INTO ${widened} SELECT * FROM ${table};`);
        this.db.exec(`DROP TABLE ${table};`);
        this.db.exec(`ALTER TABLE ${widened} RENAME TO ${table};`);
        const broken = this.db.prepare("PRAGMA foreign_key_check").all();
        if (broken.length > 0) throw new Error(`${table} rebuild broke ${broken.length} foreign key(s)`);
        this.db.exec("COMMIT;");
      } catch (err) {
        this.db.exec("ROLLBACK;");
        throw err;
      }
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON;");
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL CHECK(kind IN ('brain', 'repo', 'scratch')),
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
        user_message_id TEXT,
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

      CREATE TABLE IF NOT EXISTS grok_drop_consumed (
        request_id TEXT PRIMARY KEY,
        file_path TEXT NOT NULL,
        file_sha TEXT,
        consumed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS http_etag_cache (
        url TEXT PRIMARY KEY,
        etag TEXT NOT NULL,
        body_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS thread_baton (
        thread_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'idle',
        turn_budget INTEGER NOT NULL DEFAULT 8,
        turns_used INTEGER NOT NULL DEFAULT 0,
        session_agent TEXT NOT NULL DEFAULT 'claude',
        current_holder TEXT,
        last_speaker TEXT,
        last_note TEXT,
        last_stop_reason TEXT,
        user_message_id TEXT,
        pending_grok_request_id TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_threads_workspace_updated
        ON threads(workspace_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_messages_thread_created
        ON messages(thread_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_usage_agent_created
        ON usage_events(agent, created_at);
      CREATE INDEX IF NOT EXISTS idx_grok_requests_workspace_status
        ON grok_requests(workspace_id, status, created_at);

      CREATE TABLE IF NOT EXISTS review_items (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
        kind TEXT NOT NULL CHECK(kind IN ('decision', 'idea', 'lesson')),
        origin TEXT NOT NULL CHECK(origin IN ('distill', 'after_turn')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'dropped')),
        title TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        proposed_by TEXT,
        source_message_id TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_review_items_workspace_status
        ON review_items(workspace_id, status, created_at);

      CREATE TABLE IF NOT EXISTS run_outputs (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
        message_id TEXT,
        agent TEXT,
        kind TEXT NOT NULL CHECK(kind IN ('image', 'mockup', 'report', 'file')),
        title TEXT NOT NULL,
        filename TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        preview_text TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_run_outputs_workspace_created
        ON run_outputs(workspace_id, created_at);

      CREATE TABLE IF NOT EXISTS run_checkpoints (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        model TEXT,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('running', 'completed', 'interrupted', 'cancelled', 'error')),
        partial_text TEXT NOT NULL DEFAULT '',
        activity_json TEXT,
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_run_checkpoints_status
        ON run_checkpoints(status, updated_at);

      CREATE TABLE IF NOT EXISTS session_retros (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL,
        trigger TEXT NOT NULL CHECK(trigger IN ('idle', 'manual')),
        status TEXT NOT NULL CHECK(status IN ('skipped', 'waiting_capacity', 'done', 'error')),
        reason TEXT,
        signals_json TEXT NOT NULL DEFAULT '[]',
        triage_json TEXT,
        lesson_count INTEGER NOT NULL DEFAULT 0,
        last_message_id TEXT,
        retry_after TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_session_retros_thread_created
        ON session_retros(thread_id, created_at);

      CREATE TABLE IF NOT EXISTS learning_signals (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('friction', 'first_pass_verify', 'graduated_check')),
        signature TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_learning_signals_ws_kind
        ON learning_signals(workspace_id, kind, created_at);
    `);

    // The finding queue & outcome ledger for auto-runs (ADR 0032, slices 2, 5 & 6).
    this.db.exec(HANDOFF_SCHEMA);
    this.db.exec(CHANGE_HISTORY_SCHEMA);
    this.widenHandoffAgents();
    this.db.exec(THREAD_STATE_SCHEMA);
    this.db.exec(THREAD_STATUS_SCHEMA);
    this.db.exec(WALK_CAPTURE_SCHEMA);
    this.db.exec(BRAIN_DIGEST_SCHEMA);
    this.db.exec(BRAIN_HITS_SCHEMA);
    this.db.exec(TIDY_RUNS_SCHEMA);
    this.ensureColumn("tidy_runs", "mode", "TEXT NOT NULL DEFAULT 'clean'");
    this.ensureColumn("tidy_runs", "choices_json", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("tidy_runs", "clashes_json", "TEXT NOT NULL DEFAULT '[]'");
    this.db.exec(ATTACHMENT_CAPABILITIES_SCHEMA);
    this.db.exec(ATTACHMENT_STORAGE_SCHEMA);
    this.db.exec(ATTACHMENT_DRAFTS_SCHEMA);
    this.db.exec(ATTACHMENT_QUEUE_SCHEMA);
    this.db.exec(CHAT_SEND_IDEMPOTENCY_SCHEMA);
    this.db.exec(FINDINGS_SCHEMA);
    for (const [column, definition] of FINDINGS_ADDED_COLUMNS) this.ensureColumn("findings", column, definition);
    this.db.exec(COMPANY_FINDINGS_SCHEMA);
    this.ensureColumn("company_findings", "proposed_at", "TEXT");
    this.db.exec(OUTCOMES_SCHEMA);
    this.db.exec(LESSON_GOVERNANCE_SCHEMA);
    this.db.exec(RESEARCH_RUNS_SCHEMA);
    migrateResearchRunsSchema(this.db);
    for (const col of [
      "fix_ms",
      "proof_ms",
      "proof_runs",
      "train_wait_ms",
      "train_service_ms",
      "ci_wait_ms",
      "ci_executions",
      "main_ci_executions",
      "ci_wall_ms",
      "ci_billed_minutes",
      "publish_attempts",
      "max_queue_depth"
    ]) {
      this.ensureColumn("finding_outcomes", col, "INTEGER NOT NULL DEFAULT 0");
    }

    this.ensureColumn("workspaces", "role_paths_json", "TEXT");
    this.ensureColumn("workspaces", "color", "TEXT");
    this.widenWorkspaceKinds();
    this.ensureColumn("threads", "worktree_path", "TEXT");
    this.ensureColumn("threads", "worktree_branch", "TEXT");
    this.ensureColumn("threads", "agent_sessions_json", "TEXT");
    this.ensureColumn("threads", "context_usage_json", "TEXT");
    this.ensureColumn("threads", "agent_context_usage_json", "TEXT");
    this.ensureColumn("threads", "compacted_summary", "TEXT");
    this.ensureColumn("threads", "compacted_at", "TEXT");
    this.ensureColumn("threads", "reviewed_at", "TEXT");
    this.ensureColumn("threads", "pinned_at", "TEXT");
    this.ensureColumn("threads", "archived_at", "TEXT");
    this.ensureColumn("threads", "auto_run_id", "TEXT");
    this.ensureColumn("threads", "title_source", "TEXT");
    this.ensureColumn("threads", "branch_source", "TEXT");
    this.ensureColumn("threads", "suggested_branch", "TEXT");
    this.ensureColumn("threads", "persona_engine", "TEXT");
    this.ensureColumn("threads", "thread_kind", "TEXT NOT NULL DEFAULT 'execution'");
    this.ensureColumn("threads", "preference_correction_at", "TEXT");
    this.ensureColumn("messages", "provenance", "TEXT");
    this.ensureColumn("threads", "participants_json", "TEXT");
    this.ensureColumn("threads", "current_turn_seq", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("threads", "ledger_version", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("grok_requests", "user_message_id", "TEXT");
    this.ensureColumn("grok_requests", "request_path", "TEXT");
    this.ensureColumn("grok_requests", "transcript_mode", "TEXT");

    this.withWriteTx(() => {
      if (this.ensureColumn("threads", "model_selections_json", "TEXT")) this.recoverThreadModelSelections();
    });

    // Covering composite indexes for hot queries (after ensureColumn ensures columns exist on legacy DBs).
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_messages_thread_role_created
        ON messages(thread_id, role, created_at);
      CREATE INDEX IF NOT EXISTS idx_threads_auto_run
        ON threads(auto_run_id);
      CREATE INDEX IF NOT EXISTS idx_threads_updated
        ON threads(updated_at);
      CREATE INDEX IF NOT EXISTS idx_usage_ws_agent_id
        ON usage_events(workspace_id, agent, id);
      CREATE INDEX IF NOT EXISTS idx_review_status_created
        ON review_items(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_review_thread
        ON review_items(thread_id);
      CREATE INDEX IF NOT EXISTS idx_outputs_thread
        ON run_outputs(thread_id);
      CREATE INDEX IF NOT EXISTS idx_outputs_run
        ON run_outputs(run_id);
      CREATE INDEX IF NOT EXISTS idx_checkpoints_thread
        ON run_checkpoints(thread_id);
    `);
    // Existing threads were already seen. Only turns that finish after this point show on Home.
    this.db.prepare(`UPDATE threads SET reviewed_at = updated_at WHERE reviewed_at IS NULL`).run();
    this.ensureColumn("usage_events", "signal_code", "TEXT");
    this.ensureColumn("usage_events", "cooldown_until", "TEXT");
    this.ensureColumn("usage_events", "hint", "TEXT");
    this.ensureColumn("usage_events", "suggested_handoff_to", "TEXT");
    this.ensureColumn("usage_events", "input_tokens", "INTEGER");
    this.ensureColumn("usage_events", "output_tokens", "INTEGER");
    // Agents plan, slice c. Nullable on purpose: older rows are never rewritten.
    for (const column of ["kind", "model", "cache_break", "cache_json"]) this.ensureColumn("usage_events", column, "TEXT");
    for (const column of [
      "resumed", "prompt_tokens", "cache_read_tokens", "cache_write_tokens",
      "first_prompt_tokens", "first_cache_read_tokens", "first_cache_write_tokens", "first_idle_ms", "last_request_at"
    ]) this.ensureColumn("usage_events", column, "INTEGER");
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_usage_thread_agent ON usage_events(thread_id, agent, id)");
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_usage_created ON usage_events(created_at)");
    this.backfillThreadStates();
  }

  /** Replays turn cards saved before the thread state existed, once per thread. */
  private backfillThreadStates(): void {
    const rows = this.db
      .prepare(
        `SELECT id, thread_id, role, agent, content, metadata_json, provenance, created_at FROM messages
         WHERE role = 'assistant' AND metadata_json LIKE '%"baton":%'
           AND thread_id NOT IN (SELECT thread_id FROM thread_state_versions)
         ORDER BY created_at ASC, rowid ASC`
      )
      .all() as unknown as MessageRow[];
    if (rows.length === 0) return;
    this.withWriteTx(() => {
      for (const row of rows) {
        const message = mapMessage(row);
        this.threadStates.recordMessage(message, message.createdAt);
      }
    });
  }

  /** The health check's proof that the database answers (the self-check after an update). */
  ping(): boolean {
    try {
      this.db.prepare("SELECT 1").get();
      return true;
    } catch {
      return false;
    }
  }

  close(): void {
    for (const hook of [...this.beforeCloseHooks]) {
      try {
        hook();
      } catch {
        // Ignore teardown hook errors while closing the database.
      }
    }
    this.beforeCloseHooks.clear();
    try {
      if (this.dbPath !== ":memory:") {
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      }
      this.db.exec("PRAGMA optimize;");
    } catch {
      // Ignore optimization errors on shutdown.
    }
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
        `SELECT id, name, path, kind, default_agent, role_paths_json, color, created_at, updated_at
         FROM workspaces
         ORDER BY CASE WHEN id = 'global' THEN 0 ELSE 1 END, lower(name) ASC`
      )
      .all() as unknown as WorkspaceRow[];
    return rows.map(mapWorkspace);
  }

  getWorkspace(id: string): WorkspaceRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, name, path, kind, default_agent, role_paths_json, color, created_at, updated_at
         FROM workspaces WHERE id = ?`
      )
      .get(id) as unknown as WorkspaceRow | undefined;
    return row ? mapWorkspace(row) : null;
  }

  /**
   * Saves (or clears, with null) a workspace's role map. Validation happens in the caller.
   */
  updateWorkspaceRolePaths(id: string, rolePaths: WorkspaceRolePaths | null): WorkspaceRecord | null {
    const res = this.db
      .prepare(`UPDATE workspaces SET role_paths_json = ?, updated_at = ? WHERE id = ?`)
      .run(rolePaths ? JSON.stringify(rolePaths) : null, new Date().toISOString(), id);
    if (Number(res.changes) === 0) return null;
    return this.getWorkspace(id);
  }

  /** Sets (or clears, with null) the project's sidebar dot colour. */
  updateWorkspaceColor(id: string, color: ProjectColor | null): WorkspaceRecord | null {
    const res = this.db
      .prepare(`UPDATE workspaces SET color = ?, updated_at = ? WHERE id = ?`)
      .run(color, new Date().toISOString(), id);
    if (Number(res.changes) === 0) return null;
    return this.getWorkspace(id);
  }

  deleteWorkspace(id: string): boolean {
    return this.withWriteTx(() => {
      deleteWorkspaceDraftRecords(this.db, (fn) => this.withWriteTx(fn), id);
      const res = this.db.prepare(`DELETE FROM workspaces WHERE id = ?`).run(id);
      return Number(res.changes) > 0;
    });
  }

  createThread(input: CreateThreadInput): ThreadRecord {
    const now = new Date().toISOString();
    const id = input.id ?? randomUUID();
    const activeAgent = input.activeAgent ?? "claude";
    const mode = input.mode ?? "ask";
    const agentSessionsJson = input.agentSessions ? JSON.stringify(input.agentSessions) : null;
    const cleanContextUsage = sanitizeThreadContextUsage(input.contextUsage);
    const contextUsageJson = cleanContextUsage ? JSON.stringify(cleanContextUsage) : null;
    const initialMap: Record<string, ThreadContextUsage> = {};
    if (input.agentContextUsage) {
      for (const [k, v] of Object.entries(input.agentContextUsage)) {
        const clean = sanitizeThreadContextUsage(v);
        if (clean) initialMap[k] = clean;
      }
    }
    if (cleanContextUsage && !initialMap[cleanContextUsage.agent]) {
      initialMap[cleanContextUsage.agent] = cleanContextUsage;
    }
    const agentContextUsageJson =
      Object.keys(initialMap).length > 0 ? JSON.stringify(initialMap) : null;
    this.db
      .prepare(
        `INSERT INTO threads (id, workspace_id, title, active_agent, mode, thread_kind, participants_json, worktree_path, worktree_branch, agent_sessions_json, context_usage_json, agent_context_usage_json, compacted_summary, compacted_at, auto_run_id, title_source, reviewed_at, persona_engine, model_selections_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.workspaceId,
        input.title,
        activeAgent,
        mode,
        input.threadKind ?? "execution",
        input.participants ? JSON.stringify(input.participants) : null,
        input.worktreePath ?? null,
        input.worktreeBranch ?? null,
        agentSessionsJson,
        contextUsageJson,
        agentContextUsageJson,
        input.compactedSummary ?? null,
        input.compactedAt ?? null,
        input.autoRunId ?? null,
        input.titleSource ?? null,
        now,
        input.personaEngine ?? null,
        input.modelSelections ? JSON.stringify(input.modelSelections) : null,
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
              `SELECT id, workspace_id, title, active_agent, mode, thread_kind, participants_json, worktree_path, worktree_branch, agent_sessions_json, context_usage_json, agent_context_usage_json, compacted_summary, compacted_at, auto_run_id, title_source, branch_source, suggested_branch, persona_engine, model_selections_json, pinned_at, archived_at, preference_correction_at, created_at, updated_at
               FROM threads WHERE workspace_id = ?
               ORDER BY updated_at DESC, rowid DESC`
            )
            .all(workspaceId)
        : this.db
            .prepare(
              `SELECT id, workspace_id, title, active_agent, mode, thread_kind, participants_json, worktree_path, worktree_branch, agent_sessions_json, context_usage_json, agent_context_usage_json, compacted_summary, compacted_at, auto_run_id, title_source, branch_source, suggested_branch, persona_engine, model_selections_json, pinned_at, archived_at, preference_correction_at, created_at, updated_at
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
        `SELECT id, workspace_id, title, active_agent, mode, thread_kind, participants_json, worktree_path, worktree_branch, agent_sessions_json, context_usage_json, agent_context_usage_json, compacted_summary, compacted_at, auto_run_id, title_source, branch_source, suggested_branch, persona_engine, model_selections_json, pinned_at, archived_at, preference_correction_at, created_at, updated_at
         FROM threads WHERE id = ?`
      )
      .get(id) as unknown as ThreadRow | undefined;
    return row ? mapThread(row) : null;
  }

  getThreadByAutoRunId(autoRunId: string): ThreadRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, workspace_id, title, active_agent, mode, thread_kind, participants_json, worktree_path, worktree_branch, agent_sessions_json, context_usage_json, agent_context_usage_json, compacted_summary, compacted_at, auto_run_id, title_source, branch_source, suggested_branch, persona_engine, model_selections_json, pinned_at, archived_at, preference_correction_at, created_at, updated_at
         FROM threads WHERE auto_run_id = ? LIMIT 1`
      )
      .get(autoRunId) as unknown as ThreadRow | undefined;
    return row ? mapThread(row) : null;
  }

  updateThread(id: string, patch: UpdateThreadInput): ThreadRecord | null {
    return this.withWriteTx(() => {
      const existing = this.getThread(id);
      if (!existing) return null;

      const now = patch.keepUpdatedAt ? existing.updatedAt : new Date().toISOString();
      const title = patch.title ?? existing.title;
      const titleSource = patch.titleSource !== undefined ? patch.titleSource : existing.titleSource ?? null;
      const branchSource = patch.branchSource !== undefined ? patch.branchSource : existing.branchSource ?? null;
      const suggestedBranch =
        patch.suggestedBranch !== undefined ? patch.suggestedBranch : existing.suggestedBranch ?? null;
      const personaEngine =
        patch.personaEngine !== undefined ? patch.personaEngine : existing.personaEngine ?? null;
      const activeAgent = patch.activeAgent ?? existing.activeAgent;
      const mode = patch.mode ?? existing.mode;
      const worktreePath =
        patch.worktreePath !== undefined ? patch.worktreePath : existing.worktreePath;
      const worktreeBranch =
        patch.worktreeBranch !== undefined ? patch.worktreeBranch : existing.worktreeBranch;
      const agentSessions =
        patch.agentSessions !== undefined ? patch.agentSessions : existing.agentSessions;
      const contextUsage =
        patch.contextUsage !== undefined
          ? sanitizeThreadContextUsage(patch.contextUsage)
          : existing.contextUsage;
      let nextAgentContextUsage: Record<string, ThreadContextUsage>;
      if (patch.agentContextUsage !== undefined) {
        nextAgentContextUsage = {};
        for (const [k, v] of Object.entries(patch.agentContextUsage)) {
          const clean = sanitizeThreadContextUsage(v);
          if (clean) nextAgentContextUsage[k] = clean;
        }
      } else {
        nextAgentContextUsage = { ...existing.agentContextUsage };
        if (patch.contextUsage === null && existing.contextUsage) {
          delete nextAgentContextUsage[existing.contextUsage.agent];
        }
      }
      if (patch.contextUsage && contextUsage) {
        nextAgentContextUsage[contextUsage.agent] = contextUsage;
      }
      const compactedSummary =
        patch.compactedSummary !== undefined ? patch.compactedSummary : existing.compactedSummary;
      const compactedAt =
        patch.compactedAt !== undefined ? patch.compactedAt : existing.compactedAt;

      this.db
        .prepare(
          `UPDATE threads
           SET title = ?, active_agent = ?, mode = ?, worktree_path = ?, worktree_branch = ?, agent_sessions_json = ?, context_usage_json = ?, agent_context_usage_json = ?, compacted_summary = ?, compacted_at = ?, title_source = ?, branch_source = ?, suggested_branch = ?, persona_engine = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          title,
          activeAgent,
          mode,
          worktreePath,
          worktreeBranch,
          Object.keys(agentSessions).length > 0 ? JSON.stringify(agentSessions) : null,
          contextUsage ? JSON.stringify(contextUsage) : null,
          Object.keys(nextAgentContextUsage).length > 0 ? JSON.stringify(nextAgentContextUsage) : null,
          compactedSummary,
          compactedAt,
          titleSource,
          branchSource,
          suggestedBranch,
          personaEngine,
          now,
          id
        );

      return this.getThread(id);
    });
  }

  private recoverThreadModelSelections(): void {
    // Older hubs only recorded the model on the completed turn. Recover the
    // latest ordinary turn for each engine, ignoring persona and side turns.
    const rows = this.db.prepare(`
      SELECT thread_id, agent, model, effort FROM (
        SELECT thread_id, agent, metadata_json ->> '$.model' AS model,
          metadata_json ->> '$.effort' AS effort,
          row_number() OVER (PARTITION BY thread_id, agent ORDER BY created_at DESC, rowid DESC) AS rank
        FROM messages WHERE role = 'assistant' AND agent IN ('claude', 'antigravity')
          AND json_valid(metadata_json) AND json_type(metadata_json, '$.model') = 'text'
          AND trim(metadata_json ->> '$.model') != '' AND metadata_json ->> '$.personaId' IS NULL
      ) WHERE rank = 1
    `).all() as unknown as Array<{ thread_id: string; agent: AccountAgentId; model: string; effort: unknown }>;
    // Some early versions kept the provider model only in the context meter.
    const withHistory = new Set(rows.map(row => `${row.thread_id}/${row.agent}`));
    for (const thread of this.listThreads()) {
      for (const [agent, usage] of Object.entries(thread.agentContextUsage)) {
        if (isAccountAgent(agent) && usage.model && !withHistory.has(`${thread.id}/${agent}`)) {
          rows.push({ thread_id: thread.id, agent, model: usage.model, effort: null });
        }
      }
    }
    for (const row of rows) {
      const pick = row.agent === "antigravity" ? splitAgyModelId(row.model)
        : { model: row.model === "opusplan" ? row.model : resolveClaudeModelId(row.model) ?? row.model };
      this.setThreadModelSelection(row.thread_id, row.agent, {
        model: pick.model, effort: isEffortLevel(row.effort) ? row.effort : pick.effort ?? null
      });
    }
  }

  /** Update one engine atomically without reordering the sidebar. */
  setThreadModelSelection(id: string, agent: AccountAgentId, pick: AccountSnapshot["selection"]): number {
    const field = `$.${agent}`;
    const rev = `${field}.revision`;
    const row = this.db.prepare(`UPDATE threads SET model_selections_json =
      json_set(coalesce(model_selections_json, '{}'), ?, json_set(json(?), '$.revision',
        coalesce(json_extract(model_selections_json, ?), 0) + 1)) WHERE id = ?
      RETURNING json_extract(model_selections_json, ?) AS revision`)
      .get(field, JSON.stringify(pick), rev, id, rev);
    return Number(row!.revision);
  }

  /** Pin or unpin (ADR 0048 B4). Leaves `updated_at` alone so the list order holds. */
  /** Brainstorm on or off (the thread chip); council threads keep their kind. */
  setThreadKind(id: string, kind: "execution" | "brainstorm"): ThreadRecord | null {
    this.db.prepare(`UPDATE threads SET thread_kind = ? WHERE id = ? AND thread_kind != 'council'`).run(kind, id);
    return this.getThread(id);
  }

  /** The one-tap "I had to re-explain myself" flag. Leaves `updated_at` alone. */
  setThreadPreferenceCorrection(id: string, corrected: boolean): ThreadRecord | null {
    this.db.prepare(`UPDATE threads SET preference_correction_at = ? WHERE id = ?`).run(corrected ? new Date().toISOString() : null, id);
    return this.getThread(id);
  }

  setThreadPinned(id: string, pinned: boolean, at?: string): ThreadRecord | null {
    this.db.prepare(`UPDATE threads SET pinned_at = ? WHERE id = ?`).run(pinned ? at ?? new Date().toISOString() : null, id);
    return this.getThread(id);
  }

  /** Archive or restore (ADR 0048 B4). An archived thread also loses its pin. */
  setThreadArchived(id: string, archived: boolean): ThreadRecord | null {
    if (archived) {
      this.db.prepare(`UPDATE threads SET archived_at = ?, pinned_at = NULL WHERE id = ?`).run(new Date().toISOString(), id);
    } else {
      this.db.prepare(`UPDATE threads SET archived_at = NULL WHERE id = ?`).run(id);
    }
    return this.getThread(id);
  }

  /**
   * Move a thread to another project (ADR 0048 B4, e.g. out of Scratch). Agent sessions are
   * tied to the old folder, so they are dropped; the transcript stays.
   */
  moveThread(id: string, workspaceId: string): ThreadRecord | null {
    return this.withWriteTx(() => {
      this.db
        .prepare(`UPDATE threads SET workspace_id = ?, agent_sessions_json = NULL WHERE id = ?`)
        .run(workspaceId, id);
      this.db
        .prepare(`UPDATE attachment_blobs SET workspace_id = ? WHERE thread_id = ?`)
        .run(workspaceId, id);
      this.db
        .prepare(`UPDATE attachment_uploads SET workspace_id = ? WHERE thread_id = ?`)
        .run(workspaceId, id);
      this.db
        .prepare(`UPDATE attachment_refs SET workspace_id = ? WHERE thread_id = ?`)
        .run(workspaceId, id);
      this.db
        .prepare(`UPDATE attachment_drafts SET workspace_id = ? WHERE thread_id = ?`)
        .run(workspaceId, id);
      this.db
        .prepare(`UPDATE attachment_draft_conflicts SET workspace_id = ? WHERE thread_id = ?`)
        .run(workspaceId, id);
      this.db
        .prepare(`UPDATE attachment_queue SET workspace_id = ? WHERE thread_id = ?`)
        .run(workspaceId, id);
      return this.getThread(id);
    });
  }

  deleteThread(id: string): boolean {
    return this.withWriteTx(() => {
      deleteThreadDraftRecords(this.db, (fn) => this.withWriteTx(fn), id);
      this.db.prepare(`DELETE FROM attachment_refs WHERE thread_id = ?`).run(id);
      this.db.prepare(`DELETE FROM chat_send_idempotency WHERE thread_id = ?`).run(id);
      const res = this.db.prepare(`DELETE FROM threads WHERE id = ?`).run(id);
      return Number(res.changes) > 0;
    });
  }

  addMessage(input: AddMessageInput): MessageRecord {
    return this.withWriteTx(() => {
      const now = new Date().toISOString();
      const id = input.id ?? randomUUID();
      const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

      this.db
        .prepare(
          `INSERT INTO messages (id, thread_id, role, agent, content, metadata_json, provenance, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.threadId,
          input.role,
          input.agent ?? null,
          input.content,
          metadataJson,
          input.role === "user" && isTurnProvenance(input.provenance) ? input.provenance : null,
          now
        );

      this.db.prepare(`UPDATE threads SET updated_at = ? WHERE id = ?`).run(now, input.threadId);

      const row = this.db
        .prepare(
          `SELECT id, thread_id, role, agent, content, metadata_json, provenance, created_at
           FROM messages WHERE id = ?`
        )
        .get(id) as unknown as MessageRow;
      const message = mapMessage(row);
      // Same transaction: a saved turn card and its state ops never drift apart.
      this.threadStates.recordMessage(message, now);
      if (message.role === "user") this.threadStatus.apply(message.threadId, { type: "answered" }, now);
      // Hit counts for the brain hygiene ratio: which brain ids this reply cited.
      if (message.role === "assistant") this.brainHits.recordReply(message.content, now);
      return message;
    });
  }

  private assertPending(threadId: string, observed: string | null) {
    const row = this.db.prepare(`SELECT m.id FROM messages m WHERE m.rowid = (
      SELECT rowid FROM messages WHERE thread_id = ? AND role IN ('assistant','user')
      ORDER BY created_at DESC, rowid DESC LIMIT 1
    ) AND ${pendingBatch}`).get(threadId);
    if ((row?.id ?? null) !== observed) throw new QuestionConflict();
  }

  /** An unseen decision wins the race. A rejected write cannot consume it. */
  addChatMessage(input: Omit<AddMessageInput, "role">, observed: string | null = null, clientSendId?: string): MessageRecord {
    return this.withWriteTx(() => {
      this.assertPending(input.threadId, observed);
      const metadata = isClientSendId(clientSendId) ? { ...input.metadata, clientSendId } : input.metadata;
      const saved = this.addMessage({ ...input, metadata, role: "user" });
      if (observed) this.updateMessageMetadata(observed, { questionSupersededBy: saved.id });
      return saved;
    });
  }

  getChatSendIdempotency(threadId: string, clientSendId: unknown): ChatSendRecord | null {
    if (!isClientSendId(clientSendId)) return null;
    const row = this.db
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

  /** True when a message outside this thread already carries the file. */
  hasAttachmentMessageRefInOtherThread(attachmentId: string, threadId: string): boolean {
    return isFileSentInOtherThread(this.db, attachmentId, threadId);
  }

  /**
   * Accepts one turn with its files, all or nothing: the message, its receipts, the file
   * references and the send id. A send id that was already accepted returns the first turn.
   */
  commitUserTurnWithAttachments(opts: {
    message: Omit<AddMessageInput, "role">;
    workspaceId: string;
    runId: string;
    clientSendId?: string;
    observedQuestionId?: string | null;
    receipts: readonly MessageAttachmentReceipt[];
    /** Files uploaded before the thread existed. */
    unassignedBlobIds: readonly string[];
    /** Takes what this turn came from (a draft revision, a queued follow-up). Throwing keeps everything as it was. */
    claim?: () => void;
  }): { message: MessageRecord; duplicate: ChatSendRecord | null } {
    const { threadId } = opts.message;
    return this.withWriteTx(() => {
      const earlier = this.getChatSendIdempotency(threadId, opts.clientSendId);
      const earlierMessage = earlier ? this.getMessage(earlier.userMessageId) : null;
      if (earlier && earlierMessage) return { message: earlierMessage, duplicate: earlier };

      opts.claim?.();
      const now = new Date().toISOString();
      const { workspaceId, unassignedBlobIds } = opts;
      const attachmentIds = opts.receipts.map((receipt) => receipt.attachmentId);
      bindFilesToThread(this.db, { workspaceId, threadId, attachmentIds, unassignedBlobIds, now });
      const message = this.addChatMessage(
        {
          ...opts.message,
          metadata: { ...opts.message.metadata, ...(opts.receipts.length ? { attachments: opts.receipts } : {}) }
        },
        opts.observedQuestionId,
        opts.clientSendId
      );
      if (isClientSendId(opts.clientSendId)) {
        this.db
          .prepare(
            `INSERT OR REPLACE INTO chat_send_idempotency (thread_id, client_send_id, user_message_id, run_id, created_at)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(threadId, opts.clientSendId, message.id, opts.runId, now);
      }
      addFileRefs(this.db, { kind: "message", refId: message.id, workspaceId, threadId, attachmentIds, now });
      addFileRefs(this.db, { kind: "active_turn", refId: opts.runId, workspaceId, threadId, attachmentIds, now });
      return { message, duplicate: null };
    });
  }

  /** The turn ended: its message keeps the files from here on. */
  releaseActiveTurnAttachmentRefs(runId: string): void {
    releaseFileRefs(this.db, "active_turn", runId);
  }

  /** At start no run is alive, so a reference left by a crash is dropped. */
  releaseAllActiveTurnAttachmentRefs(): void {
    this.db.prepare(`DELETE FROM attachment_refs WHERE ref_kind = 'active_turn'`).run();
  }

  /** A request that waits for a usage reset holds its files until it is sent, dropped or refused. */
  holdFilesForReset(jobId: string, opts: { workspaceId: string; threadId: string; attachmentIds: readonly string[] }): void {
    addFileRefs(this.db, { ...opts, kind: "scheduled_retry", refId: jobId, now: new Date().toISOString() });
  }

  releaseFilesForReset(jobId: string): void {
    releaseFileRefs(this.db, "scheduled_retry", jobId);
  }

  /**
   * Drops the references of requests that no longer wait: missed while the Mac slept, or cut
   * off by a crash between the send and the release. `running` counts only while this hub runs it.
   */
  releaseSettledResetFiles(atStart = false): void {
    const jobs = this.db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quota_jobs'`).get();
    const held = jobs
      ? `AND ref_id NOT IN (SELECT id FROM quota_jobs WHERE state ${atStart ? "= 'waiting'" : "IN ('waiting', 'running')"})`
      : "";
    this.db.prepare(`DELETE FROM attachment_refs WHERE ref_kind = 'scheduled_retry' ${held}`).run();
  }

  saveQuestionAnswers(messageId: string, threadId: string, answers: Record<string, string | string[]>, notes?: Record<string, string>) {
    return this.withWriteTx(() => {
      this.assertPending(threadId, messageId);
      const saved = this.updateMessageMetadata(messageId, {
        questionAnswers: answers,
        // A note qualifies a picked option (ADR 0079 decision 4); the record shows it under the answer.
        ...(notes && Object.keys(notes).length ? { questionAnswerNotes: notes } : {}),
        questionAnsweredAt: new Date().toISOString()
      });
      this.threadStatus.apply(threadId, { type: "answered" });
      return saved;
    });
  }

  addQuestionReply(messageId: string, threadId: string, answers: Record<string, string | string[]>, content: string, clientSendId?: string, notes?: Record<string, string>): MessageRecord {
    return this.withWriteTx(() => {
      this.saveQuestionAnswers(messageId, threadId, answers, notes);
      // The link lets the thread show the answers in the card's record instead of a bubble.
      const metadata = { questionReplyTo: messageId, ...(typeof clientSendId === "string" && clientSendId.length <= 100 ? { clientSendId } : {}) };
      return this.addMessage({ threadId, role: "user", content, metadata });
    });
  }

  listMessages(threadId: string): MessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, thread_id, role, agent, content, metadata_json, provenance, created_at
         FROM messages WHERE thread_id = ?
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(threadId) as unknown as MessageRow[];
    const messages = rows.map((row) => this.withoutDeletedOutputs(mapMessage(row)));
    // Legacy history has no successor link. Derive it on read without manufacturing answers.
    let successor: string | undefined;
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i]!;
      if (message.role === "system") continue;
      const meta = message.metadata;
      if (successor && Array.isArray(meta?.questions) && meta.questions.length &&
          !meta.questionAnswers && !meta.questionSupersededBy) meta.questionSupersededBy = successor;
      successor = message.id;
    }
    return messages;
  }

  /** A reply keeps its own copy of its output cards; drop the ones deleted since. */
  private withoutDeletedOutputs(message: MessageRecord): MessageRecord {
    const outputs = message.metadata?.outputs;
    if (!Array.isArray(outputs) || outputs.length === 0) return message;
    const exists = this.db.prepare(`SELECT 1 FROM run_outputs WHERE id = ?`);
    const kept = (outputs as Array<{ id: string }>).filter((o) => exists.get(o.id) !== undefined);
    if (kept.length === outputs.length) return message;
    return { ...message, metadata: { ...message.metadata, outputs: kept } };
  }

  listThreadsAwaitingReply(): string[] {
    const rows = this.db.prepare(
      `SELECT t.id FROM threads AS t
       JOIN messages AS m ON m.rowid = (
         SELECT rowid FROM messages
         WHERE thread_id = t.id AND role IN ('assistant','user')
         ORDER BY created_at DESC, rowid DESC LIMIT 1
       )
       WHERE ${pendingBatch}`
    ).all() as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  /**
   * The first unanswered question on each thread waiting for Luka (ADR 0038 sidebar
   * "Asks:" line), with when it was asked. Same rule as `listThreadsAwaitingReply`.
   */
  listThreadQuestionPreviews(): Array<{ threadId: string; question: string; askedAt: string }> {
    const rows = this.db.prepare(
      `SELECT t.id AS thread_id, json_extract(m.metadata_json, '$.questions[0].question') AS question, m.created_at
       FROM threads AS t
       JOIN messages AS m ON m.rowid = (
         SELECT rowid FROM messages
         WHERE thread_id = t.id AND role IN ('assistant','user')
         ORDER BY created_at DESC, rowid DESC LIMIT 1
       )
       WHERE ${pendingBatch}`
    ).all() as Array<{ thread_id: string; question: unknown; created_at: string }>;
    return rows.map((row) => ({
      threadId: row.thread_id,
      question: typeof row.question === "string" ? row.question.replace(/\s+/g, " ").trim().slice(0, 160) : "",
      askedAt: row.created_at
    }));
  }

  /**
   * Latest assistant turn on each thread that landed after the user last opened it.
   * Does not change `updated_at`.
   */
  listUnseenUpdates(): UnseenThreadUpdate[] {
    const rows = this.db
      .prepare(
        `SELECT t.id AS thread_id, m.content, m.metadata_json, m.created_at
         FROM threads AS t
         JOIN messages AS m ON m.rowid = (
           SELECT rowid FROM messages
           WHERE thread_id = t.id AND role IN ('assistant','user')
           ORDER BY created_at DESC, rowid DESC
           LIMIT 1
         )
         WHERE m.role = 'assistant' AND t.reviewed_at IS NOT NULL
           AND m.created_at > t.reviewed_at
         ORDER BY m.created_at DESC, m.rowid DESC`
      )
      .all() as Array<{
      thread_id: string;
      content: string;
      metadata_json: string | null;
      created_at: string;
    }>;

    const updates: UnseenThreadUpdate[] = [];
    for (const row of rows) {
      let metadata: Record<string, unknown> | null = null;
      if (row.metadata_json) {
        try {
          const parsed: unknown = JSON.parse(row.metadata_json);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            metadata = parsed as Record<string, unknown>;
          }
        } catch {
          metadata = null;
        }
      }
      const view = describeUnseenUpdate({ content: row.content, metadata });
      if (!view) continue;
      updates.push({
        threadId: row.thread_id,
        kind: view.kind,
        headline: view.headline,
        finishedAt: row.created_at
      });
    }
    return updates;
  }

  /** Records that the user is looking at this thread. Does not bump `updated_at`. */
  markThreadReviewed(id: string, at = new Date().toISOString()): boolean {
    const res = this.db.prepare(`UPDATE threads SET reviewed_at = ? WHERE id = ?`).run(at, id);
    return Number(res.changes) > 0;
  }

  getMessage(id: string): MessageRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, thread_id, role, agent, content, metadata_json, provenance, created_at
         FROM messages WHERE id = ?`
      )
      .get(id) as unknown as MessageRow | undefined;
    return row ? this.withoutDeletedOutputs(mapMessage(row)) : null;
  }

  getThreadMessageStats(threadId: string): {
    count: number;
    lastMessageId: string | null;
    lastRole: MessageRole | null;
    lastCreatedAt: string | null;
  } {
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM messages WHERE thread_id = ?`)
      .get(threadId) as unknown as { cnt: number };
    const lastRow = this.db
      .prepare(
        `SELECT id, role, created_at FROM messages
         WHERE thread_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`
      )
      .get(threadId) as unknown as { id: string; role: MessageRole; created_at: string } | undefined;
    return {
      count: Number(countRow?.cnt ?? 0),
      lastMessageId: lastRow?.id ?? null,
      lastRole: lastRow?.role ?? null,
      lastCreatedAt: lastRow?.created_at ?? null
    };
  }

  updateMessageMetadata(id: string, patch: Record<string, unknown>): MessageRecord | null {
    return this.withWriteTx(() => {
      const existing = this.getMessage(id);
      if (!existing) return null;
      const merged = { ...(existing.metadata ?? {}), ...patch };
      this.db
        .prepare(`UPDATE messages SET metadata_json = ? WHERE id = ?`)
        .run(JSON.stringify(merged), id);
      return this.getMessage(id);
    });
  }

  /** Keeps the engine's cache state on the thread's reading. No reading yet means nothing to show it on. */
  setThreadCache(threadId: string, agent: string, cache: ThreadCacheState | null): void {
    const thread = this.getThread(threadId);
    const own = thread?.agentContextUsage[agent];
    if (!thread || !own) return;
    this.updateThread(threadId, {
      keepUpdatedAt: true,
      agentContextUsage: { ...thread.agentContextUsage, [agent]: { ...own, cache } },
      ...(thread.contextUsage?.agent === agent ? { contextUsage: { ...thread.contextUsage, cache } } : {})
    });
  }

  recordUsage(input: UsageEventInput): void {
    const now = new Date().toISOString();
    const { requests } = input;
    // What the next turn's cache-break check compares with, and what changed this time.
    const cacheState = {
      ...(requests?.prefix ? { prefix: requests.prefix } : {}),
      ...(requests?.lastPromptTokens !== undefined ? { lastPromptTokens: requests.lastPromptTokens } : {}),
      ...(requests?.compactedAfterLast ? { compactedAfterLast: true } : {}),
      ...(input.cacheBreak?.changes.length ? { changes: input.cacheBreak.changes } : {})
    };
    this.db
      .prepare(
        `INSERT INTO usage_events (
           thread_id, workspace_id, agent, status, signal_code, cooldown_until, hint, suggested_handoff_to,
           input_tokens, output_tokens, context_chars, output_chars, duration_ms, detail, created_at,
           kind, model, resumed, prompt_tokens, cache_read_tokens, cache_write_tokens,
           first_prompt_tokens, first_cache_read_tokens, first_cache_write_tokens, first_idle_ms,
           last_request_at, cache_break, cache_json
         ) VALUES (${Array(28).fill("?").join(", ")})`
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
        input.outputTokens ?? requests?.outputTokens ?? null,
        input.contextChars ?? 0,
        input.outputChars ?? 0,
        input.durationMs ?? 0,
        input.detail ?? null,
        now,
        input.kind ?? null,
        requests?.model ?? input.model ?? null,
        input.resumed === undefined ? null : Number(input.resumed),
        requests?.promptTokens ?? null,
        requests?.cacheReadTokens ?? null,
        requests?.cacheWriteTokens ?? null,
        requests?.first?.promptTokens ?? null,
        requests?.first?.cacheReadTokens ?? null,
        requests?.first?.cacheWriteTokens ?? null,
        input.firstIdleMs ?? null,
        requests?.lastStartedAt ?? null,
        input.cacheBreak?.cause ?? null,
        Object.keys(cacheState).length ? JSON.stringify(cacheState) : null
      );
  }

  /** What the thread's last measured turn on this engine left in the engine's prompt cache. */
  previousTurnCache(threadId: string, agent: string): PreviousTurnCache | null {
    const row = this.db
      .prepare(
        `SELECT last_request_at, model, cache_json FROM usage_events
         WHERE thread_id = ? AND agent = ? AND kind = 'thread' AND last_request_at IS NOT NULL
         ORDER BY id DESC LIMIT 1`
      )
      .get(threadId, agent) as { last_request_at: number; model: string | null; cache_json: string | null } | undefined;
    if (!row) return null;
    const state = JSON.parse(row.cache_json ?? "{}") as {
      prefix?: PromptPrefix; lastPromptTokens?: number; compactedAfterLast?: boolean;
    };
    return {
      lastRequestAt: Number(row.last_request_at),
      model: row.model,
      lastPromptTokens: state.lastPromptTokens ?? null,
      prefix: state.prefix ?? null,
      compactedAfterLast: state.compactedAfterLast === true
    };
  }

  /** The hub's own calls since `since`, by engine and kind, biggest first. Rows with no kind are not counted. */
  backgroundSpend(since: Date): BackgroundSpendRow[] {
    const rows = this.db
      .prepare(
        `SELECT agent, kind, model, COUNT(*) AS calls,
           SUM(COALESCE(prompt_tokens - COALESCE(cache_read_tokens, 0), input_tokens)) AS input,
           SUM(output_tokens) AS output
         FROM usage_events
         WHERE created_at >= ? AND kind IS NOT NULL AND kind <> 'thread'
         GROUP BY agent, kind, model ORDER BY calls DESC`
      )
      .all(since.toISOString()) as unknown as Array<{
        agent: string; kind: string; model: string | null; calls: number; input: number | null; output: number | null;
      }>;
    const byKind = new Map<string, BackgroundSpendRow>();
    for (const row of rows) {
      const key = `${row.agent} ${row.kind}`;
      const entry = byKind.get(key) ?? { agent: row.agent, kind: usageKind(row.kind), calls: 0, tokens: null, models: [] };
      entry.calls += Number(row.calls);
      if (row.input !== null || row.output !== null) {
        entry.tokens = (entry.tokens ?? 0) + Number(row.input ?? 0) + Number(row.output ?? 0);
      }
      if (row.model) entry.models.push(row.model);
      byKind.set(key, entry);
    }
    return [...byKind.values()].sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0) || b.calls - a.calls);
  }

  /** Records usage for side-channel turns (btw, voice_tidy, compact, distill, retro, narrator, handoff, plan). */
  recordAgentUsage(opts: {
    agent: string;
    workspaceId?: string | null;
    threadId?: string | null;
    kind: string;
    model?: string | null;
    response?: {
      text?: string;
      error?: string;
      usage?: UsageSignal;
      contextUsage?: { model?: string } | null;
      requests?: TurnRequestUsage;
    } | null;
    durationMs?: number;
    /** Tokens counted by the caller (auto-run turns), which win over any in `response.usage`. */
    inputTokens?: number;
    outputTokens?: number;
  }): void {
    const res = opts.response;
    const signal =
      res?.usage ??
      classifyUsageSignal({
        agentId: opts.agent,
        error: res?.error
      });
    const model = opts.model ?? res?.contextUsage?.model ?? null;
    const detailParts = [
      `kind=${opts.kind}`,
      ...(model ? [`model=${model}`] : []),
      ...(res?.error ? [res.error.slice(0, 200)] : [])
    ];
    this.recordUsage({
      agent: opts.agent,
      workspaceId: opts.workspaceId ?? null,
      threadId: opts.threadId ?? null,
      status: signal.status,
      signalCode: signal.code,
      cooldownUntil: signal.cooldownUntil ?? null,
      hint: signal.hint ?? null,
      suggestedHandoffTo: signal.suggestedHandoffTo ?? null,
      inputTokens: opts.inputTokens ?? signal.inputTokens ?? null,
      outputTokens: opts.outputTokens ?? signal.outputTokens ?? null,
      outputChars: res?.text?.length ?? 0,
      durationMs: opts.durationMs ?? 0,
      detail: detailParts.join(" · "),
      kind: usageKind(opts.kind),
      model,
      ...(res?.requests ? { requests: res.requests } : {})
    });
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
           id, workspace_id, thread_id, user_message_id, persona_id, persona_handle, persona_role,
           prompt, packed_prompt, result_path, request_path, transcript_mode, status, webhook_triggered, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           workspace_id = excluded.workspace_id,
           thread_id = excluded.thread_id,
           user_message_id = excluded.user_message_id,
           persona_id = excluded.persona_id,
           persona_handle = excluded.persona_handle,
           persona_role = excluded.persona_role,
           prompt = excluded.prompt,
           packed_prompt = excluded.packed_prompt,
           result_path = excluded.result_path,
           request_path = excluded.request_path,
           transcript_mode = excluded.transcript_mode,
           status = 'pending',
           reply_text = NULL,
           replied_at = NULL,
           webhook_triggered = excluded.webhook_triggered`
      )
      .run(
        input.id,
        input.workspaceId,
        input.threadId ?? null,
        input.userMessageId ?? null,
        input.personaId,
        input.personaHandle,
        input.personaRole,
        input.prompt,
        input.packedPrompt,
        input.resultPath,
        input.requestPath ?? null,
        input.transcriptMode ?? null,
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
        `SELECT id, workspace_id, thread_id, user_message_id, persona_id, persona_handle, persona_role,
                prompt, packed_prompt, result_path, request_path, transcript_mode, status, reply_text,
                webhook_triggered, created_at, replied_at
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
        `SELECT id, workspace_id, thread_id, user_message_id, persona_id, persona_handle, persona_role,
                prompt, packed_prompt, result_path, request_path, transcript_mode, status, reply_text,
                webhook_triggered, created_at, replied_at
         FROM grok_requests
         ${whereSql}
         ORDER BY created_at DESC, rowid DESC`
      )
      .all(...params) as unknown as GrokRequestRow[];
    return rows.map(mapGrokRequest);
  }

  markGrokRequestReplied(id: string, replyText: string): GrokRequestRecord | null {
    return this.withWriteTx(() => {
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
    });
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

  isGrokDropConsumed(requestId: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 AS found FROM grok_drop_consumed WHERE request_id = ?`)
      .get(requestId) as unknown as { found: number } | undefined;
    return Boolean(row?.found);
  }

  markGrokDropConsumed(input: {
    requestId: string;
    filePath: string;
    fileSha?: string | null;
  }): boolean {
    return this.withWriteTx(() => {
      const result = this.db
        .prepare(
          `INSERT OR IGNORE INTO grok_drop_consumed (request_id, file_path, file_sha, consumed_at)
           VALUES (?, ?, ?, ?)`
        )
        .run(input.requestId, input.filePath, input.fileSha ?? null, new Date().toISOString());
      return Number(result.changes ?? 0) > 0;
    });
  }

  getHttpEtagCache(url: string): { etag: string; body: unknown } | null {
    const row = this.db
      .prepare(`SELECT etag, body_json FROM http_etag_cache WHERE url = ?`)
      .get(url) as unknown as { etag: string; body_json: string } | undefined;
    if (!row) return null;
    try {
      return { etag: row.etag, body: JSON.parse(row.body_json) as unknown };
    } catch {
      return null;
    }
  }

  putHttpEtagCache(url: string, etag: string, body: unknown): void {
    this.withWriteTx(() => {
      this.db
        .prepare(
          `INSERT INTO http_etag_cache (url, etag, body_json, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(url) DO UPDATE SET
             etag = excluded.etag,
             body_json = excluded.body_json,
             updated_at = excluded.updated_at`
        )
        .run(url, etag, JSON.stringify(body), new Date().toISOString());
    });
  }

  countBotTurnsSinceLastUserMessage(threadId: string): { userMessageId: string | null; count: number } {
    const lastUser = this.db
      .prepare(
        `SELECT id, rowid, created_at
         FROM messages
         WHERE thread_id = ? AND role = 'user'
         ORDER BY rowid DESC
         LIMIT 1`
      )
      .get(threadId) as unknown as { id: string; rowid: number; created_at: string } | undefined;

    if (lastUser) {
      const grokRow = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM grok_requests
           WHERE thread_id = ?
             AND (user_message_id = ? OR (user_message_id IS NULL AND created_at >= ?))`
        )
        .get(threadId, lastUser.id, lastUser.created_at) as unknown as { cnt: number };
      const otherRow = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM messages
           WHERE thread_id = ?
             AND rowid > ?
             AND role = 'assistant'
             AND COALESCE(json_extract(metadata_json, '$.bridge'), '') != 'grok'
             AND COALESCE(json_extract(metadata_json, '$.grokRequestId'), '') = ''`
        )
        .get(threadId, lastUser.rowid) as unknown as { cnt: number };
      return {
        userMessageId: lastUser.id,
        count: Number(grokRow?.cnt ?? 0) + Number(otherRow?.cnt ?? 0)
      };
    }

    const grokRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM grok_requests WHERE thread_id = ?`)
      .get(threadId) as unknown as { cnt: number };
    const otherRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM messages
         WHERE thread_id = ?
           AND role = 'assistant'
           AND COALESCE(json_extract(metadata_json, '$.bridge'), '') != 'grok'
           AND COALESCE(json_extract(metadata_json, '$.grokRequestId'), '') = ''`
      )
      .get(threadId) as unknown as { cnt: number };
    return {
      userMessageId: null,
      count: Number(grokRow?.cnt ?? 0) + Number(otherRow?.cnt ?? 0)
    };
  }

  // ---- Autonomous Thread Baton (ADR 0040) ----

  private mapThreadBatonRow(row: {
    thread_id: string;
    enabled: number;
    status: string;
    turn_budget: number;
    turns_used: number;
    session_agent: string;
    current_holder: string | null;
    last_speaker: string | null;
    last_note: string | null;
    last_stop_reason: string | null;
    user_message_id: string | null;
    pending_grok_request_id: string | null;
    updated_at: string;
  }): ThreadBatonRecord {
    const validStatus: BatonStatus =
      row.status === "running" ||
      row.status === "waiting_grok" ||
      row.status === "paused_luka" ||
      row.status === "budget_exhausted" ||
      row.status === "stopped" ||
      row.status === "error"
        ? row.status
        : "idle";
    return {
      threadId: row.thread_id,
      enabled: Boolean(row.enabled),
      status: validStatus,
      turnBudget: clampBatonTurnBudget(row.turn_budget),
      turnsUsed: Math.max(0, Number(row.turns_used ?? 0)),
      sessionAgent: row.session_agent || "claude",
      currentHolder: row.current_holder ?? null,
      lastSpeaker: row.last_speaker ?? null,
      lastNote: row.last_note ?? null,
      lastStopReason: row.last_stop_reason ?? null,
      userMessageId: row.user_message_id ?? null,
      pendingGrokRequestId: row.pending_grok_request_id ?? null,
      updatedAt: row.updated_at
    };
  }

  getThreadBatonIfExists(threadId: string): ThreadBatonRecord | null {
    const row = this.db
      .prepare(
        `SELECT thread_id, enabled, status, turn_budget, turns_used, session_agent,
                current_holder, last_speaker, last_note, last_stop_reason,
                user_message_id, pending_grok_request_id, updated_at
         FROM thread_baton WHERE thread_id = ?`
      )
      .get(threadId) as
      | {
          thread_id: string;
          enabled: number;
          status: string;
          turn_budget: number;
          turns_used: number;
          session_agent: string;
          current_holder: string | null;
          last_speaker: string | null;
          last_note: string | null;
          last_stop_reason: string | null;
          user_message_id: string | null;
          pending_grok_request_id: string | null;
          updated_at: string;
        }
      | undefined;
    return row ? this.mapThreadBatonRow(row) : null;
  }

  getThreadBaton(
    threadId: string,
    defaults?: { turnBudget?: number; sessionAgent?: string }
  ): ThreadBatonRecord {
    const existing = this.getThreadBatonIfExists(threadId);
    if (existing) return existing;
    const thread = this.getThread(threadId);
    const defaultSession =
      defaults?.sessionAgent ??
      (thread?.activeAgent === "claude" || thread?.activeAgent === "antigravity"
        ? thread.activeAgent
        : "claude");
    return {
      threadId,
      enabled: true,
      status: "idle",
      turnBudget: clampBatonTurnBudget(defaults?.turnBudget),
      turnsUsed: 0,
      sessionAgent: defaultSession,
      currentHolder: null,
      lastSpeaker: null,
      lastNote: null,
      lastStopReason: null,
      userMessageId: null,
      pendingGrokRequestId: null,
      updatedAt: thread?.updatedAt ?? new Date().toISOString()
    };
  }

  listActiveThreadBatons(): ThreadBatonRecord[] {
    const rows = this.db
      .prepare(
        `SELECT thread_id, enabled, status, turn_budget, turns_used, session_agent,
                current_holder, last_speaker, last_note, last_stop_reason,
                user_message_id, pending_grok_request_id, updated_at
         FROM thread_baton
         WHERE status IN ('running', 'waiting_grok', 'paused_luka', 'budget_exhausted', 'stopped', 'error')
            OR turns_used > 0
         ORDER BY updated_at DESC`
      )
      .all() as Array<{
      thread_id: string;
      enabled: number;
      status: string;
      turn_budget: number;
      turns_used: number;
      session_agent: string;
      current_holder: string | null;
      last_speaker: string | null;
      last_note: string | null;
      last_stop_reason: string | null;
      user_message_id: string | null;
      pending_grok_request_id: string | null;
      updated_at: string;
    }>;
    return rows.map((row) => this.mapThreadBatonRow(row));
  }

  upsertThreadBaton(
    threadId: string,
    patch: Partial<{
      enabled: boolean;
      status: BatonStatus;
      turnBudget: number;
      turnsUsed: number;
      sessionAgent: string;
      currentHolder: string | null;
      lastSpeaker: string | null;
      lastNote: string | null;
      lastStopReason: string | null;
      userMessageId: string | null;
      pendingGrokRequestId: string | null;
    }>,
    defaults?: { turnBudget?: number; sessionAgent?: string }
  ): ThreadBatonRecord {
    return this.withWriteTx(() => {
      const current = this.getThreadBaton(threadId, defaults);
      const next: ThreadBatonRecord = {
        threadId,
        enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
        status: patch.status !== undefined ? patch.status : current.status,
        turnBudget:
          patch.turnBudget !== undefined
            ? clampBatonTurnBudget(patch.turnBudget, current.turnBudget)
            : current.turnBudget,
        turnsUsed:
          patch.turnsUsed !== undefined ? Math.max(0, Math.trunc(patch.turnsUsed)) : current.turnsUsed,
        sessionAgent:
          patch.sessionAgent !== undefined && patch.sessionAgent.trim()
            ? patch.sessionAgent.trim()
            : current.sessionAgent,
        currentHolder:
          patch.currentHolder !== undefined ? patch.currentHolder : current.currentHolder,
        lastSpeaker: patch.lastSpeaker !== undefined ? patch.lastSpeaker : current.lastSpeaker,
        lastNote: patch.lastNote !== undefined ? patch.lastNote : current.lastNote,
        lastStopReason:
          patch.lastStopReason !== undefined ? patch.lastStopReason : current.lastStopReason,
        userMessageId:
          patch.userMessageId !== undefined ? patch.userMessageId : current.userMessageId,
        pendingGrokRequestId:
          patch.pendingGrokRequestId !== undefined
            ? patch.pendingGrokRequestId
            : current.pendingGrokRequestId,
        updatedAt: new Date().toISOString()
      };
      this.db
        .prepare(
          `INSERT INTO thread_baton (
             thread_id, enabled, status, turn_budget, turns_used, session_agent,
             current_holder, last_speaker, last_note, last_stop_reason,
             user_message_id, pending_grok_request_id, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(thread_id) DO UPDATE SET
             enabled = excluded.enabled,
             status = excluded.status,
             turn_budget = excluded.turn_budget,
             turns_used = excluded.turns_used,
             session_agent = excluded.session_agent,
             current_holder = excluded.current_holder,
             last_speaker = excluded.last_speaker,
             last_note = excluded.last_note,
             last_stop_reason = excluded.last_stop_reason,
             user_message_id = excluded.user_message_id,
             pending_grok_request_id = excluded.pending_grok_request_id,
             updated_at = excluded.updated_at`
        )
        .run(
          next.threadId,
          next.enabled ? 1 : 0,
          next.status,
          next.turnBudget,
          next.turnsUsed,
          next.sessionAgent,
          next.currentHolder,
          next.lastSpeaker,
          next.lastNote,
          next.lastStopReason,
          next.userMessageId,
          next.pendingGrokRequestId,
          next.updatedAt
        );
      return this.getThreadBaton(threadId, defaults);
    });
  }

  resetThreadBatonForUserMessage(opts: {
    threadId: string;
    userMessageId: string | null;
    defaultBudget?: number;
    sessionAgent?: string;
    turnsUsed?: number;
    status?: BatonStatus;
    currentHolder?: string | null;
    pendingGrokRequestId?: string | null;
  }): ThreadBatonRecord {
    return this.withWriteTx(() => {
      const existing = this.getThreadBatonIfExists(opts.threadId);
      const nextSession =
        opts.sessionAgent === "claude" || opts.sessionAgent === "antigravity"
          ? opts.sessionAgent
          : existing?.sessionAgent ??
            this.getThreadBaton(opts.threadId, { turnBudget: opts.defaultBudget }).sessionAgent;
      const turnBudget = existing
        ? existing.turnBudget
        : clampBatonTurnBudget(opts.defaultBudget);
      return this.upsertThreadBaton(
        opts.threadId,
        {
          enabled: existing ? existing.enabled : true,
          status: opts.status ?? "idle",
          turnBudget,
          turnsUsed: opts.turnsUsed ?? 0,
          sessionAgent: nextSession,
          currentHolder: opts.currentHolder ?? null,
          lastSpeaker: "luka",
          lastNote: null,
          lastStopReason: null,
          userMessageId: opts.userMessageId,
          pendingGrokRequestId: opts.pendingGrokRequestId ?? null
        },
        { turnBudget, sessionAgent: nextSession }
      );
    });
  }

  consumeThreadBatonTurn(opts: {
    threadId: string;
    nextHolder: string;
    status: BatonStatus;
    lastSpeaker: string;
    note?: string | null;
    pendingGrokRequestId?: string | null;
    defaultBudget?: number;
  }): { allowed: boolean; baton: ThreadBatonRecord } {
    return this.withWriteTx(() => {
      const current = this.getThreadBaton(opts.threadId, {
        turnBudget: opts.defaultBudget
      });
      if (!current.enabled || current.status === "stopped") {
        const stopped = this.upsertThreadBaton(opts.threadId, {
          status: "stopped",
          lastStopReason: "paused_by_user"
        });
        return { allowed: false, baton: stopped };
      }
      if (current.turnsUsed >= current.turnBudget) {
        const exhausted = this.upsertThreadBaton(opts.threadId, {
          status: "budget_exhausted",
          currentHolder: null,
          lastStopReason: "turn_budget_reached"
        });
        return { allowed: false, baton: exhausted };
      }
      const updated = this.upsertThreadBaton(opts.threadId, {
        status: opts.status,
        turnsUsed: current.turnsUsed + 1,
        currentHolder: opts.nextHolder,
        lastSpeaker: opts.lastSpeaker,
        lastNote: opts.note ?? null,
        lastStopReason: null,
        pendingGrokRequestId: opts.pendingGrokRequestId ?? null
      });
      return { allowed: true, baton: updated };
    });
  }

  // ---- Review Queue (Distill + After-Turn Lesson Proposals) ----

  addReviewItem(input: CreateReviewItemInput): ReviewItemRecord {
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO review_items (
           id, workspace_id, thread_id, kind, origin, status, title, payload_json,
           proposed_by, source_message_id, created_at, resolved_at
         ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        id,
        input.workspaceId,
        input.threadId ?? null,
        input.kind,
        input.origin,
        input.title,
        JSON.stringify(input.payload),
        input.proposedBy ?? null,
        input.sourceMessageId ?? null,
        now
      );
    const created = this.getReviewItem(id);
    if (!created) {
      throw new Error(`Failed to read back review item: ${id}`);
    }
    return created;
  }

  getReviewItem(id: string): ReviewItemRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, workspace_id, thread_id, kind, origin, status, title, payload_json,
                proposed_by, source_message_id, created_at, resolved_at
         FROM review_items WHERE id = ?`
      )
      .get(id) as unknown as ReviewItemRow | undefined;
    return row ? mapReviewItem(row) : null;
  }

  listReviewItems(opts?: {
    workspaceId?: string;
    threadId?: string;
    status?: ReviewItemStatus | "all";
  }): ReviewItemRecord[] {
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
    if (opts?.status && opts.status !== "all") {
      clauses.push("status = ?");
      params.push(opts.status);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT id, workspace_id, thread_id, kind, origin, status, title, payload_json,
                proposed_by, source_message_id, created_at, resolved_at
         FROM review_items
         ${whereSql}
         ORDER BY created_at DESC, rowid DESC`
      )
      .all(...params) as unknown as ReviewItemRow[];
    return rows.map(mapReviewItem);
  }

  updateReviewItem(
    id: string,
    patch: {
      title?: string;
      payload?: Record<string, unknown>;
      status?: ReviewItemStatus;
      resolvedAt?: string | null;
    }
  ): ReviewItemRecord | null {
    return this.withWriteTx(() => {
      const existing = this.getReviewItem(id);
      if (!existing) return null;
      const title = patch.title ?? existing.title;
      const payload = patch.payload ?? existing.payload;
      const status = patch.status ?? existing.status;
      const resolvedAt =
        patch.resolvedAt !== undefined ? patch.resolvedAt : existing.resolvedAt;
      this.db
        .prepare(
          `UPDATE review_items
           SET title = ?, payload_json = ?, status = ?, resolved_at = ?
           WHERE id = ?`
        )
        .run(title, JSON.stringify(payload), status, resolvedAt, id);
      return this.getReviewItem(id);
    });
  }

  countPendingReviewItems(workspaceId?: string): number {
    const row = (
      workspaceId
        ? this.db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM review_items WHERE status = 'pending' AND workspace_id = ?`
            )
            .get(workspaceId)
        : this.db
            .prepare(`SELECT COUNT(*) AS cnt FROM review_items WHERE status = 'pending'`)
            .get()
    ) as unknown as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  // ---- Per-Run Outputs ----

  addRunOutput(input: AddRunOutputInput): RunOutputRecord {
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO run_outputs (
           id, run_id, workspace_id, thread_id, message_id, agent, kind, title,
           filename, rel_path, mime_type, size_bytes, preview_text, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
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
        now
      );
    const created = this.getRunOutput(id);
    if (!created) {
      throw new Error(`Failed to read back run output: ${id}`);
    }
    return created;
  }

  getRunOutput(id: string): RunOutputRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, run_id, workspace_id, thread_id, message_id, agent, kind, title,
                filename, rel_path, mime_type, size_bytes, preview_text, created_at
         FROM run_outputs WHERE id = ?`
      )
      .get(id) as unknown as RunOutputRow | undefined;
    return row ? mapRunOutput(row) : null;
  }

  listRunOutputs(opts?: {
    workspaceId?: string;
    threadId?: string;
    runId?: string;
    kind?: RunOutputKind;
  }): RunOutputRecord[] {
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
    if (opts?.runId) {
      clauses.push("run_id = ?");
      params.push(opts.runId);
    }
    if (opts?.kind) {
      clauses.push("kind = ?");
      params.push(opts.kind);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT id, run_id, workspace_id, thread_id, message_id, agent, kind, title,
                filename, rel_path, mime_type, size_bytes, preview_text, created_at
         FROM run_outputs
         ${whereSql}
         ORDER BY created_at DESC, rowid DESC`
      )
      .all(...params) as unknown as RunOutputRow[];
    return rows.map(mapRunOutput);
  }

  deleteRunOutput(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM run_outputs WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  // ---- Run Checkpoints & Restart Recovery ----

  upsertRunCheckpoint(input: RunCheckpointInput): void {
    const now = new Date().toISOString();
    const startedAt = input.startedAt ?? now;
    const activityJson = input.activity ? JSON.stringify(input.activity) : null;
    this.db
      .prepare(
        `INSERT INTO run_checkpoints (
           id, thread_id, workspace_id, agent, model, prompt, status, partial_text, activity_json, started_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           model = COALESCE(excluded.model, run_checkpoints.model),
           partial_text = excluded.partial_text,
           activity_json = excluded.activity_json,
           updated_at = excluded.updated_at`
      )
      .run(
        input.id,
        input.threadId,
        input.workspaceId,
        input.agent,
        input.model ?? null,
        input.prompt,
        input.partialText ?? "",
        activityJson,
        startedAt,
        now
      );
  }

  finishRunCheckpoint(
    id: string,
    status: Exclude<RunCheckpointStatus, "running">,
    opts?: { partialText?: string; activity?: unknown[]; model?: string | null }
  ): void {
    const now = new Date().toISOString();
    if (opts) {
      this.db
        .prepare(
          `UPDATE run_checkpoints
           SET status = ?,
               partial_text = COALESCE(?, partial_text),
               activity_json = COALESCE(?, activity_json),
               model = COALESCE(?, model),
               updated_at = ?,
               finished_at = ?
           WHERE id = ?`
        )
        .run(
          status,
          opts.partialText ?? null,
          opts.activity ? JSON.stringify(opts.activity) : null,
          opts.model ?? null,
          now,
          now,
          id
        );
      return;
    }
    this.db
      .prepare(
        `UPDATE run_checkpoints
         SET status = ?, updated_at = ?, finished_at = ?
         WHERE id = ?`
      )
      .run(status, now, now, id);
  }

  markOrphanedRunsInterrupted(): number {
    return this.withWriteTx(() => {
      const rows = this.db
        .prepare(
          `SELECT id, thread_id, workspace_id, agent, model, prompt, partial_text, activity_json, started_at
           FROM run_checkpoints
           WHERE status = 'running'
           ORDER BY started_at ASC`
        )
        .all() as unknown as Array<{
        id: string;
        thread_id: string;
        workspace_id: string;
        agent: string;
        model: string | null;
        prompt: string;
        partial_text: string;
        activity_json: string | null;
        started_at: string;
      }>;

      if (rows.length === 0) return 0;
      const now = new Date().toISOString();
      let recovered = 0;

      for (const row of rows) {
        this.db
          .prepare(
            `UPDATE run_checkpoints
             SET status = 'interrupted', updated_at = ?, finished_at = ?
             WHERE id = ?`
          )
          .run(now, now, row.id);

        const thread = this.getThread(row.thread_id);
        if (!thread) continue;

        let activity: unknown[] | undefined;
        if (row.activity_json) {
          try {
            const parsed: unknown = JSON.parse(row.activity_json);
            if (Array.isArray(parsed) && parsed.length > 0) activity = parsed;
          } catch {
            activity = undefined;
          }
        }

        this.addMessage({
          threadId: row.thread_id,
          role: "assistant",
          agent: row.agent,
          content: row.partial_text || "",
          metadata: {
            interrupted: true,
            interruptedRunId: row.id,
            interruptedPrompt: row.prompt,
            ...(row.model ? { model: row.model } : {}),
            ...(activity ? { activity } : {})
          }
        });
        recovered += 1;
      }

      return recovered;
    });
  }

  /** Keeps finished checkpoints bounded per thread and prunes stale checkpoints older than `maxAgeDays`. */
  pruneRunCheckpoints(keepPerThread = 5, maxAgeDays = 14): number {
    const cutoff = new Date(Date.now() - maxAgeDays * 86_400_000).toISOString();
    const res = this.db
      .prepare(
        `DELETE FROM run_checkpoints
         WHERE status != 'running'
           AND (
             updated_at < ?
             OR id NOT IN (
               SELECT rc2.id FROM run_checkpoints rc2
               WHERE rc2.thread_id = run_checkpoints.thread_id
               ORDER BY rc2.updated_at DESC, rc2.rowid DESC
               LIMIT ?
             )
           )`
      )
      .run(cutoff, keepPerThread);
    return Number(res.changes);
  }

  // ---- Session retros (ADR 0025) ----

  addSessionRetro(input: CreateSessionRetroInput): SessionRetroRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO session_retros (
           id, thread_id, workspace_id, trigger, status, reason, signals_json, triage_json,
           lesson_count, last_message_id, retry_after, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.threadId,
        input.workspaceId,
        input.trigger,
        input.status,
        input.reason ?? null,
        JSON.stringify(input.signals ?? []),
        input.triage ? JSON.stringify(input.triage) : null,
        input.lessonCount ?? 0,
        input.lastMessageId ?? null,
        input.retryAfter ?? null,
        now,
        now
      );
    return this.getSessionRetro(id)!;
  }

  getSessionRetro(id: string): SessionRetroRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, thread_id, workspace_id, trigger, status, reason, signals_json, triage_json,
                lesson_count, last_message_id, retry_after, created_at, updated_at
         FROM session_retros WHERE id = ?`
      )
      .get(id) as unknown as
      | {
          id: string;
          thread_id: string;
          workspace_id: string;
          trigger: SessionRetroTrigger;
          status: SessionRetroStatus;
          reason: string | null;
          signals_json: string;
          triage_json: string | null;
          lesson_count: number;
          last_message_id: string | null;
          retry_after: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      threadId: row.thread_id,
      workspaceId: row.workspace_id,
      trigger: row.trigger,
      status: row.status,
      reason: row.reason,
      signals: parseJsonArray(row.signals_json),
      triage: row.triage_json ? parseJsonRecord(row.triage_json) : null,
      lessonCount: Number(row.lesson_count) || 0,
      lastMessageId: row.last_message_id,
      retryAfter: row.retry_after,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  /** Newest first. */
  listSessionRetros(opts: { threadId?: string; status?: SessionRetroStatus; limit?: number } = {}): SessionRetroRecord[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (opts.threadId) {
      clauses.push("thread_id = ?");
      params.push(opts.threadId);
    }
    if (opts.status) {
      clauses.push("status = ?");
      params.push(opts.status);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limitSql = opts.limit && opts.limit > 0 ? `LIMIT ?` : "";
    if (limitSql && opts.limit) params.push(opts.limit);
    const rows = this.db
      .prepare(
        `SELECT id, thread_id, workspace_id, trigger, status, reason, signals_json, triage_json,
                lesson_count, last_message_id, retry_after, created_at, updated_at
         FROM session_retros ${whereSql}
         ORDER BY created_at DESC, rowid DESC ${limitSql}`
      )
      .all(...params) as unknown as Array<{
      id: string;
      thread_id: string;
      workspace_id: string;
      trigger: SessionRetroTrigger;
      status: SessionRetroStatus;
      reason: string | null;
      signals_json: string;
      triage_json: string | null;
      lesson_count: number;
      last_message_id: string | null;
      retry_after: string | null;
      created_at: string;
      updated_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      threadId: row.thread_id,
      workspaceId: row.workspace_id,
      trigger: row.trigger,
      status: row.status,
      reason: row.reason,
      signals: parseJsonArray(row.signals_json),
      triage: row.triage_json ? parseJsonRecord(row.triage_json) : null,
      lessonCount: Number(row.lesson_count) || 0,
      lastMessageId: row.last_message_id,
      retryAfter: row.retry_after,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  latestSessionRetro(threadId: string): SessionRetroRecord | null {
    return this.listSessionRetros({ threadId, limit: 1 })[0] ?? null;
  }

  // ---- Learning Signals (Lesson Graduation Ladder) ----

  recordLearningSignal(input: { workspaceId: string; kind: LearningSignalKind; signature: string }): void {
    this.db
      .prepare(
        `INSERT INTO learning_signals (id, workspace_id, kind, signature, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(randomUUID(), input.workspaceId, input.kind, input.signature, new Date().toISOString());
  }

  getLearningMetrics(workspaceId?: string): LearningMetricsSummary {
    const row = (
      workspaceId
        ? this.db
            .prepare(
              `SELECT
                 SUM(CASE WHEN kind = 'friction' THEN 1 ELSE 0 END) AS friction_count,
                 SUM(CASE WHEN kind = 'first_pass_verify' THEN 1 ELSE 0 END) AS first_pass_count,
                 SUM(CASE WHEN kind = 'graduated_check' THEN 1 ELSE 0 END) AS graduated_count
               FROM learning_signals WHERE workspace_id = ?`
            )
            .get(workspaceId)
        : this.db
            .prepare(
              `SELECT
                 SUM(CASE WHEN kind = 'friction' THEN 1 ELSE 0 END) AS friction_count,
                 SUM(CASE WHEN kind = 'first_pass_verify' THEN 1 ELSE 0 END) AS first_pass_count,
                 SUM(CASE WHEN kind = 'graduated_check' THEN 1 ELSE 0 END) AS graduated_count
               FROM learning_signals`
            )
            .get()
    ) as unknown as { friction_count: number | null; first_pass_count: number | null; graduated_count: number | null };
    return {
      frictionCount: Number(row?.friction_count ?? 0),
      firstPassVerifyCount: Number(row?.first_pass_count ?? 0),
      graduatedCheckCount: Number(row?.graduated_count ?? 0)
    };
  }
}

function parseJsonArray(raw: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseJsonRecord(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
