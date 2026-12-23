import type { ReplyProgress } from "@luka-ai-hub/core/activity";
import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import type { CiEvidence } from "@luka-ai-hub/core/ciEvidence";
import type { FileMark } from "@luka-ai-hub/core/fileMarks";
import type { ProjectStart } from "@luka-ai-hub/core/tidyFrame";
import type { MessageAttachmentReceipt, MessageFileRequest } from "@luka-ai-hub/core/attachments";
import type { AccountAgentId } from "./accounts.ts";
import type { ResearchRunStatus } from "./hub.ts";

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
  /** While the run works: only the name is known, or the file opens (ADR 0082). */
  state?: "making" | "ready";
  /** The same: its place in the order the run's files started. */
  started?: number;
  /** Which content of the file this is. Missing for a file saved without versions. */
  version?: number;
  width?: number;
  height?: number;
  /** The hub has a small picture of this version, or cannot make one. Not set: not known yet. */
  still?: boolean;
  /** The average colour of that picture, #rrggbb. */
  tint?: string;
}

export interface FileChangeSummary {
  path: string;
  status: "M" | "A" | "D" | "R" | "C" | "U" | "?";
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  additions: number;
  deletions: number;
  /** "Protected" or "Too large" when the file was not read: its counts are unknown, not zero. */
  label?: string | null;
  /** Nothing proves that the unread file changed. It may have. */
  uncertain?: boolean;
}

export interface UsageSignal {
  status: "ok" | "pending" | "rate_limited" | "error";
  code: string;
  label: string;
  retryAfterSeconds?: number;
  cooldownUntil?: string;
  hint?: string;
  suggestedHandoffTo?: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface InteractiveQuestionOption {
  label: string;
  reason?: string;
  recommended?: boolean;
}

export interface InteractiveQuestion {
  id: string;
  question: string;
  multiSelect?: boolean;
  options: InteractiveQuestionOption[];
}

export interface ContextWindowUsage {
  usedTokens: number;
  contextWindow?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  model?: string;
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

export interface KickoffPlanData {
  v1Summary: string | null;
  startingStep: string | null;
  nextSteps: string[];
  /** Where the hub wrote the plan in the project, once it did ("STATE.md"). Absent: not saved. */
  savedTo?: string;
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

export interface RepoGuardCardData {
  repoRoot: string;
  repoName: string;
  items: Array<{ id: string; kind: "hooks" | "mcp"; name: string; files: string[]; lines: string[] }>;
}

export interface MessageMetadata extends ReplyProgress {
  /** The CI this turn waited for, as GitHub reported it (ADR 0078). */
  ci?: CiEvidence;
  /** Live only: the stream to the hub dropped at this time and is not back. */
  lostAt?: number;
  /** The seam of this turn (ADR 0057): what the engine was sent, kept so View brief can open it. */
  handoff?: Pick<HandoffSeamPayload, "syncMode" | "decisionReason" | "intent"> & {
    fromAgent?: string | null;
    toAgent?: string;
    turnSeq?: number;
    estimatedTokens?: number;
    /** The engine refused its saved session, so it got the full brief instead of the delta. */
    fellBack?: boolean;
  };
  /** On Luka's message: the frame Tidy up added after his words, as the agent got it (ADR 0061). */
  tidyFrame?: { kind: string; ambition: string; text: string };
  /** On Luka's message: what he marked in files, and the lines the agent got about it (ADR 0082). */
  fileMarks?: { marks: FileMark[]; text: string };
  projectStart?: ProjectStart;
  routeReason?: string;
  model?: string;
  effort?: string;
  pending?: boolean;
  resultPath?: string;
  grokRequestId?: string;
  packedPrompt?: string;
  personaId?: string;
  personaHandle?: string;
  personaRole?: string;
  /** Set when a persona turn ran on a local engine. */
  personaEngine?: "claude" | "antigravity";
  changedFiles?: FileChangeSummary[];
  /** Which saved turn these files came from (ADR 0058, slice 3). */
  review?: { runId: string; status: "completed" | "cancelled" | "error"; endedAt: number; reason?: string };
  worktreePath?: string;
  worktreeBranch?: string;
  usage?: UsageSignal;
  contextUsage?: ContextWindowUsage;
  activity?: AgentActivityItem[];
  lastEventAt?: number;
  /** Terminal events can precede removal of the streaming message ID. */
  streamEnded?: boolean;
  activityDurationMs?: number;
  /** Saved with the reply: how long the run took (ADR 0048 C1 run footer). */
  durationMs?: number;
  error?: string;
  cancelled?: boolean;
  bridge?: string;
  chainStep?: string;
  outputs?: RunOutputRecord[];
  /** Set when the run has more files than `outputs`: the reply keeps only those it draws (ADR 0082). */
  outputTotals?: OutputTotals;
  proposedLessonsCount?: number;
  questions?: InteractiveQuestion[];
  narrations?: RunNarrationEntry[];
  todos?: PlanTodoItem[];
  runSummary?: RunSummaryData;
  kickoffPlan?: KickoffPlanData;
  questionAnswers?: Record<string, string | string[]>;
  /** Words written beside a picked option, by question (ADR 0079 decision 4). */
  questionAnswerNotes?: Record<string, string>;
  questionAnsweredAt?: string;
  questionSupersededBy?: string;
  /** On Luka's message: it only carries the answers of this question card. */
  questionReplyTo?: string;
  clientSendId?: string;
  /** On Luka's message: the files it carried, in order (ADR 0064). */
  attachments?: MessageAttachmentReceipt[];
  /** Earlier files of the thread this reply asks to read (ADR 0064 decision 15). */
  fileRequest?: MessageFileRequest;
  /** The page's own copy of `attachments`, until the hub's receipts arrive with the saved message. */
  attachmentsPending?: boolean;
  /** The repo preflight card (ADR 0051 decision 4): a repo's hooks and MCP servers the hub has not seen. */
  repoGuard?: RepoGuardCardData;
  repoGuardDecisions?: Record<string, "allow" | "block">;
  interrupted?: boolean;
  interruptedRunId?: string;
  interruptedPrompt?: string;
  compacted?: boolean;
  compactedBy?: string;
  compactedAgent?: string;
  previousUsedTokens?: number;
  requestPath?: string;
  transcriptMode?: "drop_pointer" | "inline";
  /** Turn card (ADR 0041); `version` 1 or missing = an ADR 0040 baton block. */
  baton?: {
    next: string;
    turnsLeft?: number | null;
    note?: string | null;
    version?: 1 | 2;
    act?: TurnCardAct | null;
    confidence?: number | null;
    artifacts?: string[];
    stateOps?: Array<{ op: string; text?: string; id?: string; steps?: string[] }>;
  };
  /** A turn card was present but unreadable; the hub asked for one repair. */
  turnCardInvalid?: { errors: string[] };
  batonHop?: boolean;
  batonNotice?: boolean;
  reason?: string;
  turnsUsed?: number;
  turnBudget?: number;
  researchRun?: string;
  researchEvent?: string;
  researchStatus?: ResearchRunStatus;
  researchDecisionFor?: string;
  /** What a turn that stopped on a usage limit had already done (agents plan, slice d). */
  interruptedWork?: { files: string[]; moreFiles: number; commands: Array<{ command: string; exitCode: number | null }>; earlierCommands: number };
  /** On the failed reply: the reset-clock job that waits to send its request again. */
  resetWait?: { jobId: string };
  /** On a user message: the hub sent it itself after the limit reset, because Luka clicked Wait for reset. */
  sentAfterReset?: { of: string; agent: string };
  /** On a reply: it answers the request the hub sent after the reset. */
  resetWaitOf?: string;
}

export type TurnCardAct = "propose" | "critique" | "approve" | "ask_luka" | "handoff" | "done";

export interface ThreadMessage {
  id: string;
  /** Stable React list key preserved when a `local-*` optimistic ID reconciles to a DB UUID. */
  clientKey?: string;
  threadId: string;
  role: "user" | "assistant" | "system";
  agent: string | null;
  content: string;
  metadata: MessageMetadata | null;
  createdAt: string;
}

export interface RunNarrationEntry {
  text: string;
  phase?: string;
  at: string;
}

export type HandoffIntentMode = "continue" | "critique" | "unstick";

export interface HandoffOptions {
  handoffIntent?: HandoffIntentMode;
  handoffOverrideMarkdown?: string;
}

export interface HandoffSeamPayload {
  syncMode: "fresh_ledger" | "resume_delta";
  decisionReason: string;
  cacheState: "warm_candidate" | "fresh";
  budget: { estimatedTokens: number; maxTokens: number };
  provenance: {
    fromAgent: string | null;
    toAgent: AccountAgentId;
    turnSeq: number;
    ledgerVersion: number;
    synthesisStatus: "deterministic_only";
  };
  invalidatedFiles: string[];
  editableBriefMarkdown: string;
  pointerManifestPath: string;
  suggestedIntent: HandoffIntentMode;
  intent: HandoffIntentMode;
}
