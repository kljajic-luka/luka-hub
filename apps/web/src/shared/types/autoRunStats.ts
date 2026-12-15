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
