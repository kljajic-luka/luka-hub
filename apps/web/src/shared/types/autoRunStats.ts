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
  /** An account Luka paused by hand: Resume on the card lifts it. */
  byLuka?: true;
}
