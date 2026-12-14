import type { MessageAttachmentReceipt } from "@luka-ai-hub/core/attachments";

export interface AuthIdentity {
  authenticated: boolean;
  authMethod: "tailscale" | "token" | "open";
  user?: string;
}

export type WorkspaceKind = "brain" | "repo" | "scratch";
export type ThreadMode = "ask" | "edit";
export type UsageStatus = "ok" | "rate_limited" | "error" | "pending";

export interface WorkspaceContextSummary {
  stateHeadline: string;
  openQuestionsCount: number;
  ideasCount: number;
  adrsCount: number;
  decisionsCount: number;
  lessonsCount: number;
  lastUpdated: string | null;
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
  historyCount?: number;
  supersededCount?: number;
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

export type ReviewItemKind = "decision" | "idea" | "lesson";
export type ReviewItemOrigin = "distill" | "after_turn";
export type ReviewItemStatus = "pending" | "approved" | "dropped";

export type LessonForm = "lesson" | "agents-rule";
export type LessonVersionStatus = "active" | "superseded" | "rolled_back";

export interface LessonProvenance {
  source: "retro" | "distill" | "auto-run-outcomes";
  findingIds: number[];
  runIds: string[];
  retroKey?: string;
  regressionFixtureRef?: string;
  scope: string;
  lessonKey: string;
  trigger: string;
  rule: string;
  form: LessonForm;
  createdAt: string;
}

export interface LessonEvalCaseResult {
  caseId: string;
  kind: "regression" | "control";
  title: string;
  passed: boolean;
  reason: string;
}

export interface ActiveRuleSummary {
  versionId: string;
  version: number;
  versionLabel: string;
  lessonKey: string;
  trigger: string;
  rule: string;
  form: LessonForm;
  scope: string;
  tokens: number;
}

export interface LessonEvaluation {
  passed: boolean;
  evaluatedAt: string;
  summary: string;
  blockerReason?: string;
  deltaCheck: { ok: boolean; reason?: string };
  budgetCheck: {
    ok: boolean;
    activeRules: number;
    maxRules: number;
    activeTokens: number;
    maxTokens: number;
    reason?: string;
  };
  regressionTotal: number;
  regressionPassed: number;
  controlTotal: number;
  controlPassed: number;
  beforeRules: ActiveRuleSummary[];
  afterRules: ActiveRuleSummary[];
  beforeDiff: string[];
  afterDiff: string[];
  cases: LessonEvalCaseResult[];
}

export interface LessonVersionRecord {
  id: string;
  workspaceId: string;
  version: number;
  versionLabel: string;
  lessonKey: string;
  reviewItemId: string | null;
  status: LessonVersionStatus;
  trigger: string;
  rule: string;
  form: LessonForm;
  scope: string;
  provenance: LessonProvenance;
  evaluation: LessonEvaluation;
  previousVersionId: string | null;
  priorActiveIds: string[];
  activatedAt: string;
  supersededAt: string | null;
  rolledBackAt: string | null;
  rollbackReason: string | null;
  rollbackRecommendedReason: string | null;
  hits: number;
  misses: number;
  contradictions: number;
}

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

export interface PendingReviewSummary {
  id: string;
  workspaceId: string;
  threadId: string | null;
  kind: ReviewItemKind;
  source: "retro" | ReviewItemOrigin;
  title: string;
  createdAt: string;
}

/** Session retro (ADR 0025). */
export type SessionRetroStatus = "skipped" | "waiting_capacity" | "done" | "error";

export interface SessionRetroRecord {
  id: string;
  threadId: string;
  workspaceId: string;
  trigger: "idle" | "manual";
  status: SessionRetroStatus;
  reason: string | null;
  signals: unknown[];
  triage: Record<string, unknown> | null;
  lessonCount: number;
  lastMessageId: string | null;
  retryAfter: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RetroReceipt {
  id: string;
  kind: string;
  messageId: string;
  summary: string;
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

/** Repo-relative paths for each role in a project's own loop (ADR 0014). */
export interface WorkspaceRolePaths {
  state: string;
  handoff: string | null;
  decisions: string;
  lessons: string;
}

export type WorkspaceRolesSource = "saved" | "preset" | "default";

/** Where decisions or lessons live: one Markdown file in the repo, or a folder of records. */
export type RoleSourceView =
  | {
      kind: "file";
      role: string;
      path: string;
      exists: boolean;
      markdown: string;
      truncated: boolean;
    }
  | { kind: "dir"; role: string; path: string };

export interface ThreadWorktreeSummary {
  threadId: string;
  branch: string;
  targetBranch: string;
  changedCount: number;
  totalAdditions: number;
  totalDeletions: number;
  aheadCommits: number;
  /** A file was not read, so the totals leave it out. */
  partial?: boolean;
}

/** Project dot colours (tokens `--color-project-*`); never amber, which means "Needs you". */
export const PROJECT_COLORS = ["iris", "blue", "teal", "green", "rose", "slate"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

export interface WorkspaceWithMeta {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  defaultAgent: string;
  createdAt: string;
  updatedAt: string;
  /** Effective role map (saved, preset or defaults). */
  roles?: WorkspaceRolePaths;
  rolesSource?: WorkspaceRolesSource;
  /** Optional 6 px sidebar dot (ADR 0048 B1). */
  color?: ProjectColor | null;
  summary: WorkspaceContextSummary;
  pendingGrokCount: number;
  gitChangedCount: number;
  unmergedWorktreeCount?: number;
  worktrees?: ThreadWorktreeSummary[];
}

export interface DiscoveredRepo {
  name: string;
  path: string;
  registered: boolean;
  workspaceId?: string;
}

/** Why a resumed turn did not find its conversation in the engine's cache (agents plan, slice c). */
export interface CacheBreak {
  cause: "compaction" | "idle" | "model" | "prefix" | "unknown";
  changes: Array<{ part: string; before: string | null; after: string | null }>;
}

/** The last turn's first request, and how long the cache it left lives. */
export interface ThreadCacheState {
  lastRequestAt: string;
  /** 0 when the hub counts on no cache for this engine. */
  windowSec: number;
  first: { promptTokens: number; cacheReadTokens: number; cacheWriteTokens: number | null };
  resumed: boolean;
  cacheBreak: CacheBreak | null;
}

export interface ThreadContextUsage {
  /** Absent or null: the engine did not show the turn's first request. */
  cache?: ThreadCacheState | null;
  usedTokens: number;
  contextWindow?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheCreationTokens?: number | null;
  model?: string | null;
  agent: string;
  updatedAt: string;
}

export interface ThreadRecord {
  id: string;
  workspaceId: string;
  title: string;
  /** Pinned to the sidebar's Pinned section (ADR 0048 B4). */
  pinnedAt?: string | null;
  /** Archived: out of the sidebar, still found by the filter (ADR 0048 B4). */
  archivedAt?: string | null;
  /** Luka had to re-explain a preference in this thread (ADR 0042 decision 14). */
  preferenceCorrectionAt?: string | null;
  activeAgent: string;
  mode: ThreadMode;
  worktreePath: string | null;
  worktreeBranch: string | null;
  modelSelections?: Partial<Record<AccountAgentId, AccountSnapshot["selection"]>>;
  agentSessions?: Record<string, string>;
  contextUsage?: ThreadContextUsage | null;
  agentContextUsage?: Record<string, ThreadContextUsage>;
  compactedSummary?: string | null;
  compactedAt?: string | null;
  /** Set on the hidden thread of an autonomous run (ADR 0027). */
  autoRunId?: string;
  /**
   * Who wrote the title (ADR 0038): `prompt` = the instant placeholder, `model` = the
   * fast model's name, `manual` = Luka. Null on older threads.
   */
  titleSource?: "prompt" | "model" | "manual" | null;
  branchSource?: "derived" | "model" | "manual" | null;
  suggestedBranch?: string | null;
  personaEngine?: PersonaEngine | null;
  /** `brainstorm`: a walk, with the End-of-Walk Say-Back (ADR 0042). */
  threadKind?: "execution" | "council" | "brainstorm";
  createdAt: string;
  updatedAt: string;
}

// ---- Auto-run supervisor (ADR 0027) ----

export type AutoRunStatus = "running" | "merged" | "ready" | "held" | "failed" | "stopped";
export type AutoRunPhase = "preparing" | "building" | "checking" | "publishing" | "waiting-ci" | "reviewing" | "merging";

/** How a run ended (ADR 0065). The server decides it and writes the sentence; the app only draws it. */
export type AutoRunEndKind =
  | "merged"
  | "already-fixed"
  | "second-opinion"
  | "cant-reproduce"
  | "protected"
  | "decision"
  | "too-large"
  | "pr-open"
  | "retry"
  | "interrupted"
  | "waiting-usage"
  | "stopped"
  | "closed"
  | "undone"
  | "tries-used"
  | "dry-run"
  | "superseded";

export interface AutoRunEndView {
  kind: AutoRunEndKind;
  /** One plain sentence for Luka. */
  sentence: string;
  /** The longer text: the diagnosis, the question, what was checked. */
  detail?: string;
  /** "#248", for "Already fixed in #248". */
  fixedBy?: string;
  /** When the job can start again (out of usage). */
  until?: string;
  /** Where it belongs: a fixed line, Needs you, nothing (the hub goes on by itself), or a quiet line. */
  group: "fixed" | "needs-you" | "again" | "quiet";
  /** The one thing Luka can do about it. */
  action?: "still-happens" | "add-detail" | "fix" | "answer" | "look" | "try-again";
}

/** The agent and model a run really ran on. */
export interface AutoRunAgentView {
  engine: "claude" | "antigravity" | "codex";
  /** "Claude", "Gemini", "Codex". */
  family: string;
  /** "Sonnet 5.5", "Gemini 4 Hydrogen". */
  model: string;
  effort?: string;
}

export interface AutoRunView {
  id: string;
  slot: number;
  /** Null while the run is going. */
  end: AutoRunEndView | null;
  agent: AutoRunAgentView;
  /** The job in at most 40 characters. */
  jobTitle?: string;
  /** What is better now, in one line the agent wrote. */
  line?: string;
  /** Runs from before the finding queue (ADR 0032, slice 2) had a fixed lane. */
  lane?: string;
  /** The finding the run claimed from the queue. */
  finding?: { id: number; fence: number; title: string; route?: string };
  startedAt: string;
  finishedAt?: string;
  status: AutoRunStatus;
  phase?: AutoRunPhase;
  dryRun?: boolean;
  noMerge?: boolean;
  branch?: string;
  title?: string;
  notice?: string;
  prUrl?: string;
  mergeCommit?: string;
  reasons?: string[];
  threadId?: string;
  conversationId?: string;
  claim?: { topic: string; promise?: string };
  filesTouched?: string[];
  steers?: { at: string; message: string }[];
  revert?: { status: "running" | "merged" | "ready" | "failed"; at: string; prUrl?: string; mergeCommit?: string; reasons?: string[] };
  seenAt?: string;
  /** The one move to another seat at a quota wall (ADR 0057, slice e); `slot` is the seat it is on now. */
  failover?: { at: string; from: number; to: number; reason: string; wip: "committed" | "uncommitted" | "none"; commit?: string };
  /** A quota wall ended the run with no seat to move to. */
  stranded?: { at: string; why: string };
  /** The restart that waits for the reset after such a stop, or why none does. */
  restart?: AutoRunRestartView;
  day: "today" | "yesterday" | "earlier";
  live: boolean;
  external: boolean;
  hasWorktree: boolean;
  hubRunId?: string;
  now?: { text: string; source: "narrator" | "step" | "phase"; at: string };
  canStop: boolean;
  canSteer: boolean;
  canDiscard: boolean;
  canRevert: boolean;
  needsYou: boolean;
  /** Runner repair turns (ADR 0028): conflicts, red checks or guardrails sent back. */
  repairs?: { at: string; kind: "conflict" | "checks" | "guardrails" | "proof" | "review" | "result"; summary: string; endedAt?: string }[];
  /** The repair running now, in one line. */
  repairing?: string;
  /** Changed lines and files against main, for the budget meter (production split since ADR 0032). */
  diff?: AutoRunDiffSize;
  /** In the merge queue: 1 is publishing now, 2 is next. */
  queuePosition?: number;
  /** Screenshots the run left as its visual receipt. */
  shots?: { file: string; width?: number; theme?: "light" | "dark" }[];
  /** What the agent turns used (ADR 0032, slice 3). `now` is the turn running. */
  usage?: AutoRunUsageView;
  /** The stage budget the run ran into, and what the runner made of it. */
  breach?: { stage: string; limit: "time" | "input" | "output" | "tools"; ceiling: number; used: number; triage: "released" | "held" | "wrap-up" | "continued"; why: string; autopsy?: string };
  /** The account's quota windows when the run started and ended (account-wide: other use shows up too). */
  quota?: { before?: AutoRunQuotaReading; after?: AutoRunQuotaReading };
  /** Joined outcome, exposures, active owner time and quota deltas (ADR 0032 slice 5). */
  outcome?: AutoRunOutcomeView;
}

export type OutcomeVerdict = "kept_noticed" | "kept_unnoticed" | "undo_dislike" | "not_seen";
export type QuotaDeltaStatus = "measured" | "reset" | "unknown";

export interface AutoRunOutcomeView {
  findingId: number;
  stage: string;
  exposures: number;
  activeOwnerMs: number;
  verdict: OutcomeVerdict | null;
  verdictLabel: string | null;
  verdictAt: string | null;
  verdictVia: "receipt" | "brief" | "override" | null;
  partialReversal: boolean;
  mature: boolean;
  ageDays: number;
  qgPoints: number | null;
  qgStatus: QuotaDeltaStatus;
  qcPoints: number | null;
  qcStatus: QuotaDeltaStatus;
  claudeUsage?: { input: number; output: number; cacheRead: number; durationMs: number };
  timing?: {
    fixMs: number;
    proofMs: number;
    proofRuns: number;
    trainWaitMs: number;
    trainServiceMs: number;
    ciWaitMs: number;
    ciExecutions: number;
    mainCiExecutions: number;
    ciWallMs: number;
    ciBilledMinutes: number;
  };
}

export interface AutoRunTimingDistribution {
  count: number;
  totalMinutes: number;
  avgMinutes: number;
  p50Minutes: number;
  p90Minutes: number;
}

export interface AutoRunThroughputSummary {
  candidatesProduced: number;
  mergedCount: number;
  fixMinutes: AutoRunTimingDistribution;
  trainServiceMinutes: AutoRunTimingDistribution & { occupiedPerMergeMinutes: number | null };
  queueWaitMinutes: {
    count: number;
    waitedRuns: number;
    totalMinutes: number;
    p50Minutes: number;
    p90Minutes: number;
    maxWaitMinutes: number;
    maxQueueDepth: number;
  };
  proofMinutes: {
    count: number;
    totalMinutes: number;
    p50Minutes: number;
    p90Minutes: number;
  };
  ci: {
    prExecutions: number;
    mainExecutions: number;
    wallMinutes: number;
    prBilledMinutes: number;
    estimatedMainBilledMinutes: number;
    totalBilledMinutes: number;
    p50PrRunMinutes: number;
    p90PrRunMinutes: number;
    monthlyProjectedMinutes: number | null;
  };
  saturation: {
    workersObserved: number;
    fMinutes: number | null;
    tMinutes: number | null;
    maxMergesPerHour: number | null;
    bottleneck: "no-train-wait" | "train-bound" | "worker-wait" | "insufficient-data";
    recommendAreaLeases: boolean;
    note: string;
  };
}

export interface AutoRunVerdictCandidate {
  findingId: number;
  label: string;
  runId: string;
  title: string;
  route: string | null;
  prUrl: string | null;
  mergeCommit: string | null;
  mergedAt: string;
  ageDays: number;
  mature: boolean;
  exposures: number;
  verdict: OutcomeVerdict | null;
  verdictLabel: string | null;
  verdictAt: string | null;
}

export interface AutoRunCohortSummary {
  at: string;
  maturityDays: number;
  k14: {
    confirmed: number;
    matureLabeled: number;
    unknownMature: number;
    lowerBound: number;
    upperBound: number;
    pendingCensored: number;
    earlyNoticed: number;
    revertedOrDisliked: number;
    keptNoDifference: number;
    notSeenMature: number;
    smoothedPrecision: number;
    smoothedNumerator: number;
    smoothedDenominator: number;
  };
  slots: {
    requested: number;
    started: number;
    emptyQueue: number;
    skipped: number;
  };
  yield: {
    k14PerRequestedSlot: number | null;
    k14PerDay: number | null;
    cohortDays: number;
  };
  costs: {
    activeOwnerMinutes: number;
    activeMinutesPerK14: number | null;
    qgKnownPoints: number;
    qgStatus: "measured" | "partial" | "unknown";
    qgPerK14: number | null;
    qg5hPoints: number;
    qcKnownPoints: number;
    qcStatus: "measured" | "partial" | "unknown";
    qcPerK14: number | null;
    qc5hPoints: number;
    googleTokens: { input: number; output: number; thinking: number; cacheRead: number };
    claudeTokens: { input: number; output: number; cacheRead: number };
    codexTokens?: { input: number; output: number; cacheRead: number };
  };
  throughput?: AutoRunThroughputSummary;
}

export interface AutoRunCohortView {
  summary: AutoRunCohortSummary;
  awaitingVerdict: AutoRunVerdictCandidate[];
}

export interface AutoRunTokenCounts {
  input: number;
  output: number;
  thinking: number;
  cacheRead: number;
}

export interface AutoRunUsageView {
  turns: { stage: "agent" | "repair" | "wrap-up"; tokens: AutoRunTokenCounts; toolCalls: number; durationMs: number }[];
  total: AutoRunTokenCounts;
  toolCalls: number;
  now?: {
    stage: "agent" | "repair" | "wrap-up";
    startedAt: string;
    tokens: AutoRunTokenCounts;
    toolCalls: number;
    ceilings: { inputTokens?: number; outputTokens?: number; toolCalls?: number; timeMs: number };
  };
}

export interface AutoRunQuotaReading {
  at: string;
  group: string;
  windows: { window: "5h" | "week"; usedFraction: number; resetsAt: string | null }[];
  headroom: number;
  limiting: "5h" | "week" | null;
}

export interface AutoRunDiffSize {
  lines: number;
  files: number;
  productionLines?: number;
  productionFiles?: number;
}

/** Older servers send only `lines` and `files`. */
export interface AutoRunLimits {
  lines: number;
  files: number;
  productionLines?: number;
  productionFiles?: number;
}

export interface AutoRunAccountView {
  slot: number;
  label: string;
  email: string | null;
  signedIn: boolean;
  /** The finding the account's live run claimed. */
  finding: { id: number; label: string; title: string } | null;
  pausedUntil: string | null;
  pauseReason: "quota" | "luka" | null;
  liveRunId: string | null;
  /** The newest quota reading for the auto-run model: what is left in the limiting window. */
  quota: { at: string; headroomPercent: number; limiting: "5h" | "week" | null; resetsAt: string | null; belowMinimum: boolean; neededPercent?: number } | null;
}

export type FindingStatus = "queued" | "claimed" | "building" | "resolved" | "declined" | "reverted" | "needs-luka";

/** One finding in the auto-run queue (ADR 0032, slice 2). */
export interface AutoRunJobPick {
  agent: "claude" | "antigravity" | "codex";
  model?: string;
  effort?: "low" | "medium" | "high";
}

export interface AutoRunWaitingView {
  kind: "paused" | "cap" | "usage" | "sign-in" | "picked-wait" | "github";
  sentence: string;
  until?: string;
  agent?: string;
}

// ---- The card under the pill (ADR 0065, look B). The server decides every line of it. ----

export interface AutoRunGlanceJob {
  key: string;
  title: string;
  threadId?: string;
  agent?: AutoRunAgentView;
}

export interface AutoRunGlanceRunning extends AutoRunGlanceJob {
  runId: string;
  startedAt: string;
  now: string;
  step: 0 | 1 | 2;
  steps: [string, string, string];
}

export interface AutoRunGlanceNeed extends AutoRunGlanceJob {
  why: string;
  action: "fix" | "answer" | "look" | "add-detail" | "try-again" | "still-happens";
  label: string;
  jobId?: number;
}

export interface AutoRunGlanceDone extends AutoRunGlanceJob {
  at: string;
  /** "Stopped", "Undone": how a job that was not fixed ended. */
  word?: string;
}

export interface AutoRunGlanceDay {
  day: "today" | "yesterday";
  label: string;
  jobs: AutoRunGlanceDone[];
}

export interface AutoRunPickOption {
  agent: AutoRunJobPick["agent"];
  name: string;
  models: { id: string; label: string }[];
  defaultModel: string;
  defaultEffort: NonNullable<AutoRunJobPick["effort"]>;
}

export interface AutoRunGlance {
  pill: { state: "needs-you" | "building" | "paused" | "fixed" | "idle"; label: string; short: string };
  calm: { title: string; sub: string; button?: "resume" | "sign-in" } | null;
  paused: boolean;
  running: AutoRunGlanceRunning[];
  moreRunning?: number;
  waiting: AutoRunGlanceJob[];
  moreWaiting: number;
  needsYou: AutoRunGlanceNeed[];
  moreNeedYou: number;
  otherNeeds?: AutoRunGlanceNeed[];
  found: number;
  days: AutoRunGlanceDay[];
  picks: AutoRunPickOption[];
}

export interface AutoRunFindingView {
  id: number;
  label: string;
  title: string;
  route: string | null;
  source: "luka" | "qa-kit";
  status: FindingStatus;
  /** `browser` findings wait for browser proofs (slice 4). */
  proofKind: "vitest" | "browser";
  score: number;
  frequency: number;
  outcome: string | null;
  claimSlot: number | null;
  updatedAt: string;
  /** At most 40 characters, for a list. */
  shortTitle: string;
  /** How its last run ended. */
  end: AutoRunEndKind | null;
  pick?: AutoRunJobPick | null;
  autoStart?: boolean;
}

export interface AutoRunFindingsView {
  queued: number;
  waitingForBrowser: number;
  needsLuka: number;
  claimed: number;
  resolved: number;
  next: AutoRunFindingView[];
  needsYou: AutoRunFindingView[];
  qaFound?: AutoRunFindingView[];
}

/** The QA kit's last sweep of main. */
export interface AutoRunSweep {
  status: "running" | "done" | "failed";
  at: string;
  sha?: string;
  issues?: number;
  created?: number;
  reason?: string;
}

export type AutoRunStartReasonCode = "not_signed_in" | "paused_by_luka" | "paused_for_quota" | "working" | "low_quota" | "cap" | "empty_queue";

/** Why a seat did not start (agents plan, slice a): a code the sheet can act on, and the server's sentence. */
export interface AutoRunStartReason {
  slot: number;
  code: AutoRunStartReasonCode;
  text: string;
  /** When it ends: the pause, or the reset of the window that is low. */
  until?: string;
  quota?: { leftPercent: number; neededPercent: number; window: "5h" | "week" | null };
}

export type AutoRunStartStepId = "kill_switch" | "identity" | "seats" | "quota" | "main" | "claim";

export interface AutoRunStartStep {
  id: AutoRunStartStepId;
  status: "pending" | "ok" | "failed";
  detail?: string;
}

/** The last Start click: its checklist, then the runs it started or the reason each seat did not. */
export interface AutoRunStartView {
  at: string;
  status: "checking" | "done";
  /** Set when Run was tapped on one finding. */
  findingId?: number;
  steps: AutoRunStartStep[];
  reasons: AutoRunStartReason[];
  runIds: string[];
}

/** Where "Run next" would go, or why no seat can take it. */
export type AutoRunNextSeat = { slot: number } | { slot: null; reason: string };

/** The reset clock's restart of a stopped queue. `missed` and `unknown` are never tried again. */
export interface AutoRunRestartView {
  state: "waiting" | "running" | "done" | "failed" | "missed" | "cancelled" | "unknown" | "none";
  at?: string;
  slot?: number;
  text: string;
}

export interface AutoRunState {
  enabled: true;
  at: string;
  killSwitch: boolean;
  cap: number;
  capSource: "app" | "env" | "default";
  usedToday: number;
  /** The size policy's limits (ADR 0032), for the budget meter. */
  limits?: AutoRunLimits;
  accounts: AutoRunAccountView[];
  runs: AutoRunView[];
  /** The finding queue (ADR 0032, slice 2); older servers don't send it. */
  findings?: AutoRunFindingsView;
  sweep?: AutoRunSweep | null;
  /** The last Start click (agents plan, slice a); older servers don't send it. */
  start?: AutoRunStartView | null;
  nextSeat?: AutoRunNextSeat;
  /** The Codex seat's switch (ADR 0057, slice e); older servers don't send it. */
  codexSeat?: { available: boolean; on: boolean };
  /** Every start on this hub is a dry run (a scratch hub that rehearses the supervisor). */
  dryRunOnly?: boolean;
  paused?: boolean;
  waiting?: AutoRunWaitingView | null;
  /** The card under the pill; a hub from before it does not send it. */
  glance?: AutoRunGlance;
  /** Cohort K14 yield, quota/attention denominators and pending verdicts (ADR 0032 slice 5). */
  outcomes?: AutoRunCohortView;
}

/** The one-tap hub update (ADR 0028): what merged on main since this build. */
export interface HubUpdateState {
  enabled: true;
  boot: string;
  running: string | null;
  latest: string | null;
  behind: number;
  changes: { sha: string; subject: string; pr?: number }[];
  checkedAt: string | null;
  native: { mac: boolean; ios: boolean };
  supervisor: "mac-app" | "launchd" | null;
  blockers: string[];
  canApply: boolean;
  status: "idle" | "updating" | "restarting" | "failed";
  step?: string;
  error?: string;
  /** What the last update or rollback did (ADR 0046). */
  last?: { kind: "update" | "rollback"; status: "ok" | "failed" | "rolled-back" | "rollback-failed"; to: string; reason?: string };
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

export interface MessageMetadata {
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
  /** Client only (ADR 0048 C4): first and latest model event (thinking, a step, reply text), for the waiting line. */
  firstModelEventAt?: number;
  lastModelEventAt?: number;
  activityDurationMs?: number;
  /** Saved with the reply: how long the run took (ADR 0048 C1 run footer). */
  durationMs?: number;
  error?: string;
  cancelled?: boolean;
  bridge?: string;
  chainStep?: string;
  outputs?: RunOutputRecord[];
  proposedLessonsCount?: number;
  questions?: InteractiveQuestion[];
  narrations?: RunNarrationEntry[];
  todos?: PlanTodoItem[];
  runSummary?: RunSummaryData;
  kickoffPlan?: KickoffPlanData;
  questionAnswers?: Record<string, string | string[]>;
  questionAnsweredAt?: string;
  questionSupersededBy?: string;
  /** On Luka's message: it only carries the answers of this question card. */
  questionReplyTo?: string;
  clientSendId?: string;
  /** On Luka's message: the files it carried, in order (ADR 0064). */
  attachments?: MessageAttachmentReceipt[];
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

export type ResearchRunStatus = "sent" | "researching" | "ready" | "failed";
export type ResearchPrStatus = "pending" | "open" | "auto_merge" | "merged" | "failed";

export interface ResearchRunRecord {
  id: string;
  threadId: string | null;
  workspaceId: string;
  messageId: string | null;
  sentBy: string;
  depth: "standard" | "max";
  title: string;
  area: string;
  topic: string;
  parent: string | null;
  agentPrompt: string;
  sentPrompt: string;
  briefIncluded: boolean;
  status: ResearchRunStatus;
  note: string | null;
  chatUrl: string | null;
  planSeen: boolean;
  planText: string | null;
  startedAt: string | null;
  retryAnchorAt: string | null;
  researchSeenAt: string | null;
  nextCollectAt: string | null;
  finishedAt: string | null;
  folder: string | null;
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

export interface ResearchRunsResponse {
  enabled: boolean;
  runs: ResearchRunRecord[];
  weeklyRuns: number;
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

export interface AgentSummary {
  id: string;
  displayName: string;
  capabilities: string[];
  stub: boolean;
  mode: string;
  available: boolean;
  unavailableReason?: string;
  /** Guard alarms Luka must act on (the Claude `--bare` alarm, a lost sign-in; ADR 0051). */
  alerts?: AgentAlert[];
}

export interface AgentAlert {
  id: string;
  level: "warn" | "error";
  title: string;
  line: string;
  since: string;
}

export interface AgentTelemetry extends AgentSummary {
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
  lastUsedAt: string | null;
  pendingCount: number;
  statusLabel: string;
}

/** Where a thread's persona turns run (ADR 0041). Null = the fast local default. */
export type PersonaEngine = "claude" | "antigravity" | "grok";

/** A role card. `id` is the role without an engine prefix (`pm`). */
export interface PersonaInfo {
  id: string;
  handle: string;
  name: string;
  role: string;
  voice?: string | null;
  duties?: string[];
  tools?: Array<"read" | "web">;
  webhookConfigured?: boolean;
}

export type BatonStatus =
  | "idle"
  | "running"
  | "waiting_grok"
  | "paused_luka"
  | "budget_exhausted"
  | "stopped"
  | "error";

/** Shared thread state written by turn-card ops (ADR 0041). */
export interface ThreadStateView {
  version: number;
  holder: string;
  goal: string | null;
  decisions: { id: string; text: string; by: string }[];
  plan: string[];
  openQuestions: { id: string; text: string; by: string }[];
  lastSpeaker: string | null;
  next: string | null;
  updatedAt: string;
}

export interface ThreadBatonState {
  threadId: string;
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
  updatedAt: string;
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
  requestPath?: string | null;
  transcriptMode?: "drop_pointer" | "inline" | null;
  status: "pending" | "replied";
  replyText: string | null;
  webhookTriggered: boolean;
  createdAt: string;
  repliedAt: string | null;
}

export interface ContextBundleSource {
  layer: "global" | "project";
  kind:
    | "rules"
    | "profile"
    | "state"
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

export interface ContextBudgetMeta {
  usedChars: number;
  maxChars: number;
  truncated: boolean;
  sources: ContextBundleSource[];
  injected?: boolean;
  injectionMode?: "none" | "global-only" | "full";
  rootHasAgentsMd?: boolean;
}

export type ToolHealthStatus = "ok" | "blocked" | "unauthenticated" | "unconfigured" | "missing";

export interface PersonalToolsSnapshot {
  checkedAt: string;
  gh: {
    id: "gh";
    name: string;
    installed: boolean;
    status: ToolHealthStatus;
    expectedAccount: string;
    activeAccount: string | null;
    accounts: string[];
    version: string | null;
    detail: string;
  };
  cloudflare: {
    id: "cloudflare";
    name: string;
    cliInstalled: boolean;
    mcpConfigured: boolean;
    authConfigured: boolean;
    status: ToolHealthStatus;
    version: string | null;
    mcpUrl: string | null;
    detail: string;
  };
  git: {
    id: "git";
    name: string;
    installed: boolean;
    status: ToolHealthStatus;
    userName: string | null;
    userEmail: string | null;
    version: string | null;
    detail: string;
  };
}

export interface TelemetryPayload {
  workspaceId: string;
  agents: AgentTelemetry[];
  contextBudget: ContextBudgetMeta;
  grok: {
    pendingCount: number;
    personas: PersonaInfo[];
  };
  tools: PersonalToolsSnapshot;
}

export interface IdeaEntry {
  filename: string;
  path: string;
  title: string;
  date: string;
  agent: string;
  content: string;
}

export interface AdrEntry {
  number: number;
  filename: string;
  path: string;
  title: string;
  date: string;
  content: string;
}

export interface ContextPayload {
  workspaceId: string;
  workspace: WorkspaceWithMeta;
  rules: string;
  profile: string;
  state: string;
  ideas: IdeaEntry[];
  adrs: AdrEntry[];
  decisions?: DecisionRecord[];
  lessons?: LessonRecord[];
  personas: PersonaInfo[];
  summary: WorkspaceContextSummary;
  bundle: string;
  bundleMeta: ContextBudgetMeta;
}

export interface GitStatusResult {
  workspaceId?: string;
  threadId?: string | null;
  branch: string;
  clean: boolean;
  ahead: number;
  behind: number;
  worktreePath: string | null;
  worktreeBranch: string | null;
  isWorktree: boolean;
  aheadCommits?: number;
  targetBranch?: string;
  files: FileChangeSummary[];
  changedCount: number;
  totalAdditions?: number;
  totalDeletions?: number;
}

export interface GitDiffResult {
  workspaceId: string;
  threadId: string | null;
  worktreePath: string | null;
  worktreeBranch: string | null;
  diff: string;
  files: FileChangeSummary[];
  truncated: boolean;
  branchDiff?: {
    baseBranch: string;
    aheadCommits: number;
    diff: string;
    files: FileChangeSummary[];
    truncated: boolean;
  };
}

export interface BrainSyncStatus {
  brainDir: string;
  isGitRepo: boolean;
  branch: string;
  remoteConfigured: boolean;
  remoteName: string | null;
  remoteUrl: string | null;
  remoteOwnerAllowed: boolean;
  ahead: number;
  behind: number;
  markdownChanges: FileChangeSummary[];
  blockedNonMarkdown: string[];
  clean: boolean;
}

export interface BrainSyncResult {
  action: "status" | "pull" | "push" | "sync";
  pulled: boolean;
  committed: boolean;
  commitSha?: string;
  pushed: boolean;
  pushSkippedReason?: string;
  status: BrainSyncStatus;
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

export interface StreamEvent {
  type:
    | "route"
    | "handoff.seam.prepared"
    | "start"
    | "thinking"
    | "delta"
    | "message"
    | "tool"
    | "todos"
    | "context"
    | "outputs"
    | "git_dirty"
    | "narration"
    | "pending"
    | "done"
    | "error"
    | "run"
    | "end"
    | "ping"
    | "reconnecting";
  data: Record<string, unknown>;
}

export interface RunAccumulatedState {
  partialText: string;
  activity: AgentActivityItem[];
  model?: string;
  effort?: string;
  contextUsage?: ContextWindowUsage;
  worktreeBranch?: string;
  gitDirty?: boolean;
  pending?: boolean;
  error?: string;
  done?: boolean;
  messageId?: string;
  outputs?: RunOutputRecord[];
  questions?: InteractiveQuestion[];
  narrations?: RunNarrationEntry[];
  todos?: PlanTodoItem[];
}

export interface RunSnapshot {
  id: string;
  threadId?: string | null;
  workspaceId: string;
  agent: string;
  userMessageId?: string | null;
  status: "running" | "done" | "error" | "cancelled";
  startedAt: string;
  finishedAt?: string;
  lastSeq: number;
  latestNarration?: RunNarrationEntry;
  latestStep?: { kind: "thinking" | "tool"; title: string; detail?: string };
  todos?: PlanTodoItem[];
}

export interface RunSnapshotWithState extends RunSnapshot {
  state: RunAccumulatedState;
}

export interface TwoStepChainPreset {
  id: string;
  label: string;
  description: string;
  step1Agent: string;
  step1Persona?: string;
  step1Instruction: string;
  step2Agent: string;
  step2Persona?: string;
  step2Instruction: string;
  step2NeedsEdit?: boolean;
}

export interface ActiveChainState {
  presetId: string;
  label: string;
  workspaceId: string;
  threadId: string;
  phase: "step1_running" | "awaiting_approval" | "step2_running" | "done" | "error";
  step1Agent: string;
  step1Persona?: string;
  step1Prompt: string;
  step1Output: string;
  step2Agent: string;
  step2Persona?: string;
  step2Prompt: string;
  step2NeedsEdit?: boolean;
  error?: string;
}

// ---- Subscription accounts (usage windows + model/thinking pickers) ----

export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max";
export type AccountAgentId = "claude" | "antigravity" | "codex";

export interface QuotaWindow {
  window: "5h" | "week";
  /** 0..1 of the window used, as the provider reported it. */
  usedFraction: number;
  resetsAt: string | null;
  status?: string;
}

export interface AccountModelOption {
  id: string;
  label: string;
  detail?: string;
  efforts: EffortLevel[];
  defaultEffort?: EffortLevel;
  quotaGroup?: string;
}

export interface AccountQuota {
  readOnlyRefresh?: boolean;
  source: "live" | "last_run" | "none";
  observedAt: string | null;
  groups: Array<{ name: string; windows: QuotaWindow[] }>;
  activeGroup: string | null;
  note?: string;
  error?: string;
  refreshCost?: string;
}

export interface AccountSnapshot {
  resetCheck?: { history?: { at: string; event: string }[]; recovering?: boolean; intervalMinutes?: number; automatic: boolean; enabled: boolean; lastReset: string | null; checkAt: string | null; result: string | null; available: boolean };
  agent: AccountAgentId;
  displayName: string;
  quota: AccountQuota;
  models: AccountModelOption[];
  selection: { model: string; effort: EffortLevel | null; revision?: number };
  cliDefault: { model: string; label: string; effort: EffortLevel | null } | null;
  modelsError?: string;
  /**
   * Antigravity only (ADR 0013): Luka's Google accounts, one row per set-up slot.
   * `quota` above is the active account's (or the host login's when none is active).
   */
  agyAccounts?: AgyAccountInfo[];
  /** Slot agy turns run on; null = the host's own login. */
  activeAccount?: number | null;
}

export interface AgyAccountInfo {
  slot: number;
  /** A1 or A3. */
  label: string;
  email: string | null;
  signedIn: boolean;
  active: boolean;
  quota: AccountQuota;
}

export interface AddAgyAccountResult {
  slot: number;
  label: string;
  /** Run this in a terminal if the hub could not open Terminal. */
  command: string;
  opened: boolean;
  snapshot: AccountSnapshot;
}

export interface SwitchCapacityResult {
  switchType: "pool_hop" | "account_switch" | "cross_agent";
  fromAgent: string;
  thread: ThreadRecord;
  account: AccountSnapshot | null;
  summary: string | null;
  message: ThreadMessage | null;
}

// ---- Obsidian Soot-Sprite Mascot & Side-Channel /btw ----

export type MascotState =
  | "idle"
  | "thinking"
  | "typing"
  | "terminal"
  | "searching"
  | "waiting"
  | "celebrating"
  | "dizzy"
  | "sitting";

export type BtwPreset = "doing" | "stuck" | "summary";
export type BtwVerdict = "active" | "slow" | "idle" | "error";
export type BtwStepKind = "command" | "read" | "edit" | "search" | "web" | "plan" | "agent" | "other";

/** One tool step in plain English: "Reading `ios/CHANGELOG.md`". */
export interface BtwStep {
  kind: BtwStepKind;
  verb: string;
  target?: string;
  state: "running" | "done" | "error";
  repeat?: number;
}

/** A structured instant answer. */
export interface BtwCard {
  verdict: BtwVerdict;
  headline: string;
  body?: string;
  facts: string[];
  steps: BtwStep[];
}

export interface BtwRequest {
  threadId?: string | null;
  runId?: string | null;
  workspaceId?: string;
  agent?: string | null;
  /** Which agent answers a model question; defaults to the run's agent. */
  answerAgent?: string | null;
  preset?: BtwPreset;
  question?: string;
  activity?: AgentActivityItem[];
  partialText?: string;
  startedAt?: string;
  forceModel?: boolean;
}

export interface BtwResponse {
  mode: "instant" | "model";
  preset?: BtwPreset;
  status: BtwVerdict;
  /** Markdown answer (the model's reply, or the card as Markdown). */
  answer: string;
  /** Instant answer card; also sent as the fallback when a model question fails. */
  card?: BtwCard;
  agent: string | null;
  agentName?: string;
  /** "Haiku 5.5 · low" */
  modelLabel?: string;
  /** Set when the requested agent was unavailable and another one answered. */
  requestedAgent?: string;
  durationMs?: number;
  /** A model question failed: a short, human reason. */
  error?: string;
  errorDetail?: string;
  /** The model answered but also reported a problem. */
  warning?: string;
}

/** ADR 0024: the 07:15 morning brief (Mac mini watch loop). */
export type BriefLevel = "ok" | "info" | "warn" | "fail";
export type BriefStatus = "pending" | "approved" | "edited" | "rejected";

export interface MorningBriefSection {
  id: string;
  title: string;
  level: BriefLevel;
  lines: string[];
  /** A project's section (ADR 0046): which project, and the hub path of its screenshot. */
  projectId?: string;
  image?: string;
  /** The hub update section: the commit one tap can roll back from. */
  rollback?: string;
}

/** The project card on Home (ADR 0045): proposals waiting for Go, Later or Never, and the runs. */
export interface ProjectProposal {
  id: number;
  title: string;
  isNew: boolean;
  note?: string;
  shot?: string;
  lastRun?: ProjectRun;
}

export interface ProjectRun {
  id: string;
  findingId: number;
  title: string;
  status: "working" | "ready" | "merged" | "failed" | "closed" | "resolved";
  step?: string;
  startedAt: string;
  prUrl?: string;
  prNumber?: number;
  reason?: string;
  summary?: string;
  checks?: {
    gate: "passed" | "failed";
    tests: "passed" | "failed";
    stillFailing: number;
    retried?: string;
    screens: {
      compared: number;
      added: number;
      missing: number;
      changed: { name: string; changed: number; before?: string; after?: string; diff?: string }[];
    };
  };
}

export interface ProjectCompany {
  id: string;
  name: string;
  repo: string;
  sweep: { status: "running" | "done" | "failed"; at: string; sha?: string; reason?: string } | null;
  proposals: ProjectProposal[];
  more: number;
  queued: { id: number; title: string }[];
  waiting: string | null;
  runs: ProjectRun[];
  canRun: boolean;
}

export interface MorningBriefRecord {
  date: string;
  createdAt: string;
  headline: string;
  level: BriefLevel;
  markdown: string;
  data: {
    sections?: MorningBriefSection[];
    snapshot?: {
      autoRuns?: {
        verdictDue?: AutoRunVerdictCandidate[];
        cohort?: {
          confirmedK14: number;
          pendingCensored: number;
          unknownMature: number;
          revertedOrDisliked: number;
        };
      };
    };
  } | null;
  status: BriefStatus;
  editedMarkdown: string | null;
  reason: string | null;
  verdictAt: string | null;
  outboxPath: string | null;
  pushStatus: "pending" | "sending" | "sent" | "skipped" | "failed";
  pushError: string | null;
  pushedAt: string | null;
}

/** A command Luka ran from a code block (ADR 0054). */
export interface CommandRunRecord {
  id: string;
  threadId: string;
  /** The code block it came from, word for word. */
  source: string;
  command: string;
  folder: string;
  branch: string | null;
  status: "running" | "exited" | "stopped" | "failed";
  exitCode: number | null;
  error?: string;
  startedAt: string;
  endedAt: string | null;
  dropped: number;
}

/** Why a command needs Luka's eye before it runs. */
export interface CommandIssue {
  kind: "placeholder" | "risky" | "terminal";
  reason: string;
}

/** End-of-Walk Say-Back (ADR 0042 decision 8); mirrors `apps/server/src/walkCaptureStore.ts`. */
export type SayBackRecordType = "principle" | "decision" | "killed_idea" | "goal" | "open_question";

export interface SayBackItem {
  key: string;
  type: SayBackRecordType;
  stance: "confirmed" | "exploring";
  title: string;
  statement: string;
  yes?: string;
  no?: string;
  quote: string;
  matchScore: number;
  confidence: number;
  sensitivity: "local_only" | "cloud_safe";
  provenance: "owner_voice" | "owner_text";
  turnId: string;
  filed?: { id: string; relPath: string; expires: string; commit?: string; revertedAt?: string };
  /** Stage 5 (BELIEFMEM): how it relates to the brain. DUP and DROP are not filed by themselves. */
  resolution?: RecordResolution;
}

export type ResolutionClass = "EXP" | "REV" | "DUP" | "CON" | "TENSION" | "DROP";

export interface RecordResolution {
  class: ResolutionClass;
  target?: string;
  reason: string;
  escalate?: boolean;
}

export interface SayBackCard {
  threadId: string;
  status: "running" | "ready" | "empty" | "failed";
  upToMessageId: string | null;
  startedAt: string;
  finishedAt?: string;
  model?: string;
  items: SayBackItem[];
  stats: {
    ownerTurns: number;
    words: number;
    voiceMinutes: number;
    chunks: number;
    localOnlyChunks: number;
    rejected: Partial<Record<string, number>>;
    seconds?: number;
  };
  escalationEligible?: boolean;
  error?: string;
}

export interface SayBackState {
  card: SayBackCard | null;
  /** When the Say-Back starts by itself (10 quiet minutes after Luka's last turn). */
  autoAt?: string;
  model: { available: boolean; running: boolean; model: string; reason?: string } | null;
  filing: boolean;
}

// ---------------------------------------------------------------------------
// The Sunday review: Weekly Diff Digest and lint (ADR 0042 decisions 8 and 10)

export type DigestCardKind = "conflict" | "revision" | "tension" | "new" | "duplicate";

export interface DigestCard {
  id: string;
  kind: DigestCardKind;
  type: SayBackRecordType;
  title: string;
  quote: string;
  prior?: { id: string; text: string; source: "core" | "record" };
  proposed: string;
  statement: string;
  yes?: string;
  no?: string;
  created: string;
  expires: string;
  sensitivity: "local_only" | "cloud_safe";
  resolution?: RecordResolution;
  needsClick: boolean;
  editsCore?: string;
}

export interface DigestDone {
  actionId: string;
  recordId: string;
  title: string;
  action: "accept" | "edit" | "drop";
  at: string;
  undone: boolean;
}

export interface DigestView {
  week: string;
  cards: DigestCard[];
  waiting: number;
  visible: boolean;
  writable: boolean;
  done: DigestDone[];
  lint?: Record<string, number>;
  openedAt?: string;
  finishedAt?: string;
  /** The Sunday 3-number health check as one line (ADR 0042 decision 14). */
  health?: { line: string; alarm: boolean };
}

export interface ReviewRow extends FileChangeSummary {
  side: "net" | "staged" | "work" | "thread" | "turn" | "branch";
  bodyKey: string;
  size: number;
  oldPath: string | null;
  label: string | null;
}
export interface Uncommitted extends GitStatusResult {
  workspaceId: string;
  threadId: string | null;
  scope: "Uncommitted";
  id: string;
  generation: string;
  revision: number;
  checkout: string;
  index: string;
  head: string;
  target: string;
  capturedAt: number;
  files: ReviewRow[];
  staged: ReviewRow[];
  work: ReviewRow[];
}

/** One frozen comparison. Its bodies are read with the same id. */
export interface ComparisonView {
  id: string;
  capturedAt: number;
  files: ReviewRow[];
  totalAdditions: number;
  totalDeletions: number;
}
export interface ThreadScope {
  state: "ready" | "none" | "legacy" | "failed" | "expired" | "armed" | "moved" | "replaced" | "stale";
  reason?: string;
  since?: number;
  view: ComparisonView | null;
  preview?: ComparisonView | null;
}
export interface TurnScope {
  state: "ready" | "none" | "unavailable";
  reason?: string;
  runId?: string;
  status?: "completed" | "cancelled" | "error";
  startedAt?: number;
  endedAt?: number;
  moved?: boolean;
  interrupted?: boolean;
  view: ComparisonView | null;
}
export interface BranchScope {
  state: "ready" | "unavailable";
  reason?: string;
  target?: string;
  view: ComparisonView | null;
}
/** Every comparison of one thread (or of the main folder), from one capture (ADR 0058, slice 3). */
export interface ChangesPublication {
  workspaceId: string;
  threadId: string | null;
  folder: "thread" | "main";
  generation: string;
  revision: number;
  capturedAt: number;
  error: string | null;
  /** The error is a lost race with a writer: what is on screen stays, and the next try follows. */
  raced?: boolean;
  uncommitted: Uncommitted | null;
  thread: ThreadScope | null;
  last: TurnScope | null;
  branch: BranchScope | null;
  targetBranch?: string;
  aheadCommits?: number;
  writer: { label: string } | null;
}
