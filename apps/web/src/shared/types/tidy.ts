import type { TidyAmbition, TidyClashChip, TidyKind, TidyRefs } from "@luka-ai-hub/core/tidyFrame";

/** Tidy up's wire shapes (ADR 0061): what `/api/prompt/tidy/*` sends and takes. */

/** The guard's findings, as `/api/prompt/tidy/stream` sends them (`apps/server/src/tidy/guard.ts`). */
export type TidyGuardHit =
  | { kind: "literal"; token: string; sentence: string; replaces: string | null }
  | { kind: "negation"; token: string; missing: number; sentence: string; replaces: string | null }
  | { kind: "shortened"; ratio: number }
  | { kind: "unknown_path"; token: string };

export interface TidyTrailer {
  kind: TidyKind;
  ambition: TidyAmbition;
  parsed: boolean;
  questions?: TidyAskedQuestion[];
}

/** A question of the trailer (`apps/server/src/tidy/cleanPrompt.ts`). */
export interface TidyAskedQuestion {
  id: string;
  question: string;
  options: string[];
  defaultIndex: number;
}

export interface TidyDone {
  status: "done" | "failed_open" | "cancelled";
  text: string;
  runId?: string;
  agentName?: string;
  modelLabel?: string;
  firstWordMs?: number;
  totalMs: number;
  error?: string;
}

export type TidyStreamEvent =
  | { event: "runner"; data: { agent: string; agentName: string; modelLabel?: string; attempt: number } }
  | { event: "delta"; data: { text: string } }
  | { event: "refs"; data: TidyRefs }
  | { event: "trailer"; data: TidyTrailer }
  | { event: "clash"; data: { clashes: TidyClashChip[] } }
  | { event: "guard"; data: { hits: TidyGuardHit[] } }
  | { event: "done"; data: TidyDone };

export type TidyRunOutcome = "sent_as_is" | "edited" | "undone";

export interface TidyOutcomeReport {
  outcome: TidyRunOutcome;
  /** What he sent, when he sent something. The server masks secrets before it stores it. */
  sentText?: string;
  detail?: Record<string, unknown>;
}
