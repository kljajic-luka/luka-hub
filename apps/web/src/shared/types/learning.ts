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

/** Lessons become checks (ADR 0072): the rung a retro proposal stands on. */
export type ProposalRung = "design" | "check" | "prose";

export interface ProposedCheck {
  kind: string;
  surface: string;
  surfaceKind: string;
  surfacePath: string;
  rule: string;
  message: string;
  plantedBug: { input: string; expect: string };
}

export type CheckBuildStatus = "building" | "pr-open" | "merged" | "needs-you";

export interface CheckBuildState {
  threadId: string;
  status: CheckBuildStatus;
  reason: string | null;
  prNumber: number | null;
  prUrl: string | null;
  failedHeads: string[];
  startedAt: string;
  checkedAt: string;
}

export interface RetroReceipt {
  id: string;
  kind: string;
  messageId: string;
  summary: string;
}
