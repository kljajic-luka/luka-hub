import type { ModelRequestUsage, PromptPrefix, TurnRequestUsage } from "./adapters/requestUsage.js";
import type { PreparedAttachmentImage } from "./attachments.js";

export type AgentId = "claude" | "antigravity" | "grok" | "grok-model" | (string & {});

export type ExecutionMode = "ask" | "edit";

export type UsageSignalStatus = "ok" | "pending" | "rate_limited" | "error";

export type UsageSignalCode =
  | "ok"
  | "pending"
  | "rate_limited"
  | "quota_exceeded"
  | "overloaded"
  | "auth_error"
  | "binary_missing"
  | "aborted"
  | "config_error"
  | "exit_error";

export interface UsageSignal {
  status: UsageSignalStatus;
  code: UsageSignalCode;
  label: string;
  retryAfterSeconds?: number;
  cooldownUntil?: string;
  hint?: string;
  suggestedHandoffTo?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
}

export interface FileChangeSummary {
  path: string;
  status: "M" | "A" | "D" | "R" | "C" | "U" | "?";
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  additions: number;
  deletions: number;
  /** "Protected" or "Too large": the file was not read, so its counts are unknown, not zero. */
  label?: string | null;
  /** Nothing proves that the unread file changed. It may have. */
  uncertain?: boolean;
}

export interface GrokPersonaMeta {
  id: string;
  handle: string;
  name: string;
  role: string;
  content?: string;
}

export type AgentCapability =
  | "code"
  | "chat"
  | "research"
  | "longContext"
  | "edits-files"
  | "refactor"
  | "test"
  | "summarize"
  | "ideas"
  | (string & {});

/** Personal git author/committer identity injected into agent child processes. */
export interface GitIdentity {
  name: string;
  email: string;
}

export type GrokTranscriptMode = "drop_pointer" | "inline";

export interface GrokBatonContext {
  turnsUsed: number;
  turnBudget: number;
  turnsLeft: number;
  sessionAgent: string;
  handoffNote?: string;
}

export interface AgentRequest {
  prompt: string;
  context?: string;
  /** Full chronological thread transcript for Grok drop-pointer requests (ADR 0040). */
  transcript?: string;
  /** Short tail of `transcript`. When shorter, a drop request carries it and links the full file (ADR 0041). */
  recentTranscript?: string;
  /** Rendered shared thread state, shown before any transcript (ADR 0041). */
  threadState?: string;
  /** Current autonomous baton budget/holder context (ADR 0040). */
  baton?: GrokBatonContext;
  conversationId?: string;
  cwd?: string;
  executionMode?: ExecutionMode;
  persona?: GrokPersonaMeta;
  workspaceName?: string;
  threadId?: string;
  signal?: AbortSignal;
  metadata?: Record<string, unknown>;
  /** Required for `edit` mode on real CLIs: commits made by the agent use this identity. */
  gitIdentity?: GitIdentity;
  /** CLI model id or alias for this turn (`--model`). Unset = the adapter's selection or CLI default. */
  model?: string;
  /** Reasoning effort for this turn (`--effort`). Undefined inherits the saved pick; null omits the flag. */
  effort?: EffortLevel | null;
  /**
   * Antigravity only (ADR 0013): when the CLI refuses to resume `conversationId` (unknown
   * on the account this turn runs on), rerun the turn once in a fresh conversation with
   * this context (a handoff brief) instead of failing.
   */
  resumeFallbackContext?: string;
  /**
   * A quick `/btw` side question answered from the prompt alone: Claude runs with no
   * tools and no saved session; Antigravity runs in its read-only ask mode.
   */
  sideQuestion?: boolean;
  /**
   * Extra folders the agent may read and write besides `cwd` (agy `--add-dir`), e.g. an
   * autonomous run's own run folder (ADR 0026). Ignored by CLIs that don't list the flag.
   */
  addDirs?: string[];
  /**
   * A persona turn (ADR 0041): only these read-only tools, no connectors and no
   * saved session. Claude enforces the list; Antigravity runs in its read-only ask mode.
   */
  personaTools?: readonly ("read" | "web")[];
  /**
   * Claude only: a file appended to the system prompt (`--append-system-prompt-file`). The hub
   * passes the compiled brain core here (ADR 0051 decision 5), so it sits in the system prompt
   * and the context bundle leaves it out.
   */
  systemPromptFile?: string;
  /**
   * Claude only, and only with `sideQuestion`: text that replaces Claude Code's default system
   * prompt for this call (`--system-prompt`, ADR 0061 decision 2). The call keeps the personal
   * sign-in, the env scrub and the no-tools flags; it never runs `--bare`. Other adapters ignore it.
   */
  systemPrompt?: string;
  /**
   * The prompt carries file contents (ADR 0064): Claude and Antigravity get it over stdin, so it
   * never shows in the process list and no argument size limit cuts it. Codex always does.
   */
  promptOverStdin?: boolean;
  /** Upright, metadata-stripped picture copies that travel next to the prompt for this turn only (never stored or logged). */
  images?: readonly PreparedAttachmentImage[];
  /** Server-side tool evidence for non-streaming sends. */
  onToolEvent?: (event: AgentEvent) => void;
}

/** Reasoning effort levels shared by `claude --effort` and `agy --effort`. */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === "string" && (EFFORT_LEVELS as readonly string[]).includes(value);
}

/** The model/effort a user picked for one agent; empty fields mean "CLI default". */
export interface ModelSelection {
  model?: string;
  effort?: EffortLevel;
}

/** One subscription quota window, as the provider itself reported it. */
export interface QuotaWindow {
  window: "5h" | "week";
  /** 0..1 of the window already used. */
  usedFraction: number;
  /** ISO time the window resets; null when the provider reports none (unused window). */
  resetsAt: string | null;
  /** Provider status for this window, e.g. allowed / allowed_warning / rejected. */
  status?: string;
}

export interface ContextWindowUsage {
  /** Current context tokens occupied in the active turn/session (input + cache read + cache creation). */
  usedTokens: number;
  /** Total context window reported by the CLI/provider, when known. */
  contextWindow?: number;
  /** Output tokens produced on the latest step/turn, when reported. */
  outputTokens?: number;
  /** Cached input tokens read on the latest step/turn, when reported. */
  cacheReadTokens?: number;
  /** Cache creation input tokens on the latest step/turn, when reported. */
  cacheCreationTokens?: number;
  /** Model id associated with this usage snapshot, when reported. */
  model?: string;
  /** Provider that reported the reading. */
  source: string;
}

export interface PlanTodoItem {
  content: string;
  status: "pending" | "in_progress" | "completed";
  activeForm?: string;
}

export interface RunSummaryCheck {
  label: string;
  status: "passed" | "failed";
}

export interface RunSummaryData {
  summary: string;
  source: "flash" | "rules";
  files: Array<{ path: string; additions: number; deletions: number; label?: string | null }>;
  checks: RunSummaryCheck[];
  stepCount: number;
}

export interface AgentActivityItem {
  historyTruncated?: boolean;
  /** First preview item only. Failed check scopes whose output rolled off. */
  earlierFailedChecks?: string[];
  id?: string;
  kind: "thinking" | "tool";
  title: string;
  detail?: string;
  status?: "running" | "done" | "error";
  durationMs?: number;
  outputPreview?: string;
  /** Thinking only: when the first chunk arrived (ms), so `durationMs` can say "Thought for Ns". */
  startedAt?: number;
}

export interface AgentResponse {
  agent: string;
  text: string;
  conversationId?: string;
  pending?: boolean;
  resultPath?: string;
  raw?: unknown;
  error?: string;
  usage?: UsageSignal;
  contextUsage?: ContextWindowUsage;
  /** The turn's model requests, the first one apart; absent when the engine did not show them. */
  requests?: TurnRequestUsage;
  sessionCompacted?: boolean;
  activity?: AgentActivityItem[];
  changedFiles?: FileChangeSummary[];
  worktreePath?: string;
  worktreeBranch?: string;
  packedPrompt?: string;
  persona?: GrokPersonaMeta;
  webhookTriggered?: boolean;
  requestPath?: string;
  transcriptMode?: GrokTranscriptMode;
}

export type AgentEventType =
  | "start"
  | "thinking"
  | "delta"
  | "message"
  | "tool"
  | "todos"
  | "pending"
  | "done"
  | "error";

export type HandoffIntentMode = "continue" | "critique" | "unstick";

export interface AgentEvent {
  type: AgentEventType;
  agent: string;
  text?: string;
  toolDetail?: string;
  toolId?: string;
  toolStatus?: "running" | "done" | "error";
  toolDurationMs?: number;
  toolOutput?: string;
  toolPath?: string;
  toolCommand?: string;
  toolExitCode?: number;
  rawToolOutput?: string;
  todos?: PlanTodoItem[];
  model?: string;
  contextWindow?: number;
  conversationId?: string;
  resultPath?: string;
  error?: string;
  raw?: unknown;
  usage?: UsageSignal;
  contextUsage?: ContextWindowUsage;
  /** One model request of this turn; the same id again replaces the earlier reading. */
  request?: ModelRequestUsage;
  /** What decides this turn's cached prefix, sent once as the engine starts. */
  promptPrefix?: PromptPrefix;
  sessionCompacted?: boolean;
  /** The engine refused the saved session, so this turn started a new one on `resumeFallbackContext`. */
  resumedFresh?: boolean;
  changedFiles?: FileChangeSummary[];
  worktreePath?: string;
  worktreeBranch?: string;
  packedPrompt?: string;
  persona?: GrokPersonaMeta;
  webhookTriggered?: boolean;
  requestPath?: string;
  transcriptMode?: GrokTranscriptMode;
}

export interface HandoffPayload {
  output: string;
  instruction?: string;
  context?: string;
  conversationId?: string;
  cwd?: string;
  executionMode?: ExecutionMode;
  persona?: GrokPersonaMeta;
  workspaceName?: string;
  metadata?: Record<string, unknown>;
  gitIdentity?: GitIdentity;
}

export interface AgentAdapter {
  readonly id: string;
  readonly displayName: string;
  readonly capabilities: readonly AgentCapability[];
  readonly stub: boolean;
  readonly mode: string;
  available(): Promise<boolean>;
  /** Optional human-readable reason why the adapter is unavailable or misconfigured. */
  diagnose?(): Promise<string | undefined>;
  /** Problems Luka must act on even while the adapter works (the Claude `--bare` alarm). */
  guardAlerts?(): AgentAlert[];
  send(req: AgentRequest): Promise<AgentResponse>;
  stream(req: AgentRequest): AsyncIterable<AgentEvent>;
  handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse>;
  /**
   * Starts the engine for this thread's next turn ahead of time (Codex, ADR 0057 slice b2).
   * The turn takes it over only when it would have started the same process; otherwise it
   * starts as usual. Sends no prompt. False when there is nothing to start.
   */
  startAhead?(inputs: Pick<AgentRequest, "threadId" | "cwd" | "executionMode" | "gitIdentity">): boolean;
  /** Whether something started ahead waits for this thread's next turn. */
  hasAhead?(threadId: string): boolean;
}

/** A hub-wide problem from an adapter, shown in Needs you and on the Health line. */
export interface AgentAlert {
  id: string;
  level: "warn" | "error";
  title: string;
  line: string;
  since: string;
}

export interface AgentSummary {
  id: string;
  displayName: string;
  capabilities: readonly string[];
  stub: boolean;
  mode: string;
  available: boolean;
  /** Why the agent is unavailable or misconfigured, when known. */
  unavailableReason?: string;
  /** Guard alerts (ADR 0051 decision 4); absent when there are none. */
  alerts?: AgentAlert[];
}

export interface SessionSummary {
  done: string[];
  inFlight: string[];
  next: string[];
  openQuestions: string[];
}

export interface IdeaInput {
  agent: string;
  title: string;
  body: string;
  date?: Date;
}

export interface IdeaEntry {
  filename: string;
  path: string;
  title: string;
  date: string;
  agent: string;
  content: string;
}

export interface AdrInput {
  title: string;
  context: string;
  decision: string;
  consequences: string;
}

export interface AdrResult {
  number: number;
  filename: string;
  path: string;
}

export interface TurnRecord {
  timestamp: string;
  agent: string;
  prompt: string;
  output: string;
  error?: string;
}

export interface RepoStoreLayout {
  ideasDir?: string;
  adrDir?: string;
  decisionsDir?: string;
  lessonsDir?: string;
  statePath?: string;
  /** Where Done entries go once they leave the active state (ADR 0042 decision 7). */
  stateArchivePath?: string;
  handoffPath?: string | null;
  decisionsFilePath?: string;
  lessonsFilePath?: string;
}

export type DecisionStatus = "current" | "superseded";

export interface DecisionRecord {
  id: string;
  topic: string;
  topicSlug: string;
  decision: string;
  why: string;
  date: string;
  status: DecisionStatus;
  supersedes: string | null;
  supersededBy: string | null;
  changeSummary: string | null;
  source: string | null;
  filename: string;
  path: string;
}

export interface CreateDecisionInput {
  id?: string;
  topic: string;
  decision: string;
  why: string;
  date?: string;
  supersedes?: string | null;
  changeSummary?: string | null;
  source?: string | null;
}

export interface AddDecisionResult {
  record: DecisionRecord;
  superseded?: DecisionRecord;
}

export interface LessonRecord {
  id: string;
  title: string;
  lesson: string;
  context: string | null;
  date: string;
  source: string | null;
  filename: string;
  path: string;
}

export interface CreateLessonInput {
  id?: string;
  title: string;
  lesson: string;
  context?: string | null;
  date?: string;
  source?: string | null;
}

export interface AdrEntry {
  number: number;
  filename: string;
  path: string;
  title: string;
  date: string;
  content: string;
}

export interface PersonaEntry {
  id: string;
  handle: string;
  name: string;
  role: string;
  filename: string;
  path: string;
  content: string;
}

export interface ContextBundleSource {
  layer: "global" | "project";
  kind:
    | "core"
    | "killed-ideas"
    | "rules"
    | "profile"
    | "state"
    | "handoff"
    | "ideas"
    | "adrs"
    | "decisions"
    | "lessons"
    | "personas"
    | "turns";
  label: string;
  path: string;
  chars: number;
  truncated: boolean;
}

export interface ContextBundleResult {
  bundle: string;
  usedChars: number;
  maxChars: number;
  truncated: boolean;
  sources: ContextBundleSource[];
  /** Brain problems found while building (a refused or over-cap file). Shown to Luka. */
  brainIssues?: Array<{ id: string; level: "warn" | "error"; title: string; line: string }>;
}

export interface WorkspaceContextSummary {
  stateHeadline: string;
  openQuestionsCount: number;
  ideasCount: number;
  adrsCount: number;
  decisionsCount: number;
  lessonsCount: number;
  lastUpdated: string | null;
}

export interface ParsedStateSections {
  updated: string | null;
  done: string[];
  inFlight: string[];
  next: string[];
  openQuestions: string[];
}

export interface SeedGlobalBrainResult {
  brainDir: string;
  created: string[];
  skipped: string[];
}

export interface Step {
  agent: AgentId | "auto";
  prompt: string;
}

export interface Plan {
  steps: Step[];
}

export interface StepResult {
  stepIndex: number;
  requestedAgent: AgentId | "auto";
  resolvedAgent: string;
  reason?: string;
  prompt: string;
  response?: AgentResponse;
  error?: string;
}

export interface PlanResult {
  ok: boolean;
  results: StepResult[];
  finalOutput: string;
  failedStepIndex?: number;
  error?: string;
}

export interface RouteDecision {
  agentId: string;
  reason: string;
  scores: Record<string, number>;
  explicitOverride: boolean;
  personaId?: string;
  personaHandle?: string;
}
