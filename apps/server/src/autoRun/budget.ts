import type { TurnCeilings, TurnOverrun } from "./agentTurn.js";
import type { ProofStatus } from "./proof.js";
import { NO_TOKENS, compactCount, type TokenCounts } from "./usage.js";

/**
 * Per-stage budgets for an auto-run (ADR 0032 slice 3, report R5).
 *
 * Two numbers per limit, on purpose:
 *
 * - the **ceiling** (`STAGE_BUDGETS`, `ATTEMPT_BUDGET`) stops the stage. Luka chose to start
 *   it at about 1.3x the worst single turn measured on the 2026-12-08 runs (694k uncached
 *   input, 98k output, 157 tool steps), because the report's numbers are 4-8x below what
 *   every one of those runs used under the old prompt. It is a runaway guard first. Tighten
 *   it after the first real batch with packs; changing a number here is the whole change.
 * - the **target** (`REPORT_TARGETS`) is the report's number. It never stops anything: the
 *   board and the supervisor show use against it, and the overshoot is logged.
 *
 * These constants live next to the runner, which an auto-run cannot edit
 * (`apps/server/src/autoRun/` is a protected path), so a run cannot raise its own budget.
 * Counts are agy's: `input` is uncached input, `output` includes thinking.
 */
export type BudgetStage = "agent" | "repair" | "wrap-up" | "checks" | "proof" | "review";

export interface StageBudget {
  timeMs: number;
  inputTokens?: number;
  outputTokens?: number;
  toolCalls?: number;
}

const MIN = 60_000;

export const STAGE_BUDGETS: Record<BudgetStage, StageBudget> = {
  /** The first agent turn: reproduce, write the red test, fix, check. */
  agent: { timeMs: 45 * MIN, inputTokens: 900_000, outputTokens: 130_000, toolCalls: 200 },
  /** Each repair turn (a conflict, a red check, the proof, the review), inside what is left of the attempt. */
  repair: { timeMs: 20 * MIN, inputTokens: 450_000, outputTokens: 65_000, toolCalls: 120 },
  /** The short turn after a stop that only writes the result file (see `triageBreach`). */
  "wrap-up": { timeMs: 10 * MIN, inputTokens: 60_000, outputTokens: 10_000, toolCalls: 30 },
  /** Per `npm run <script>` of the four local checks. No model runs here. */
  checks: { timeMs: 20 * MIN },
  /** Vitest on one tree of the proof pair. No model runs here. */
  proof: { timeMs: 10 * MIN },
  /** The one Claude call that reviews the whole diff. */
  review: { timeMs: 10 * MIN }
};

/** Every agent turn of one attempt, repairs included. A steer from Luka starts a new attempt. */
export const ATTEMPT_BUDGET = { inputTokens: 1_200_000, outputTokens: 170_000 } as const;

/** A repair turn needs at least this much of the attempt left, or the run is held instead. */
export const MIN_REPAIR_RESIDUAL = { inputTokens: 100_000, outputTokens: 15_000 } as const;

/** The report's R5 numbers, for display and overshoot logging only. */
export const REPORT_TARGETS = {
  /** The fix stage. */
  fix: { inputTokens: 90_000, outputTokens: 14_000, toolCalls: 35, timeMs: 12 * MIN },
  /** A whole attempt, repairs included. */
  attempt: { inputTokens: 160_000, outputTokens: 24_000 },
  review: { inputTokens: 24_000, outputTokens: 3_000, timeMs: 3 * MIN }
} as const;

export type BudgetLimit = "time" | "input" | "output" | "tools";

/** A stage that went over a ceiling. */
export interface BudgetBreach {
  stage: BudgetStage;
  limit: BudgetLimit;
  ceiling: number;
  used: number;
  at: string;
}

/** What a stage may use right now. */
export interface StageCeilings extends TurnCeilings {
  timeMs: number;
}

/**
 * The ceilings for the next agent turn. A repair gets its own ceiling or what is left of the
 * attempt, whichever is smaller (the report: "on repair, spend only the residual envelope");
 * the wrap-up turn is the one exception, with its own small ceiling. A steer is Luka's choice
 * to spend more, so it starts from the full agent ceilings.
 */
export function turnCeilings(stage: "agent" | "repair" | "wrap-up", spent: TokenCounts = NO_TOKENS): StageCeilings {
  const own = STAGE_BUDGETS[stage];
  const rest = (limit: number, used: number) => Math.max(0, limit - used);
  const input = own.inputTokens as number;
  const output = own.outputTokens as number;
  if (stage === "wrap-up") return { timeMs: own.timeMs, inputTokens: input, outputTokens: output, toolCalls: own.toolCalls as number };
  return {
    timeMs: own.timeMs,
    inputTokens: Math.min(input, rest(ATTEMPT_BUDGET.inputTokens, spent.input)),
    outputTokens: Math.min(output, rest(ATTEMPT_BUDGET.outputTokens, spent.output)),
    toolCalls: own.toolCalls as number
  };
}

/** Whether the attempt has enough left for another repair turn. */
export function canRepair(spent: TokenCounts): boolean {
  return (
    ATTEMPT_BUDGET.inputTokens - spent.input >= MIN_REPAIR_RESIDUAL.inputTokens && ATTEMPT_BUDGET.outputTokens - spent.output >= MIN_REPAIR_RESIDUAL.outputTokens
  );
}

/** The breach a finished turn amounts to, or null. A timeout is a time breach. */
export function breachOf(res: { timedOut: boolean; overBudget?: TurnOverrun }, stage: BudgetStage, timeMs: number, at: Date): BudgetBreach | null {
  if (res.overBudget) {
    const { limit, ceiling, used } = res.overBudget;
    return { stage, limit, ceiling, used, at: at.toISOString() };
  }
  if (res.timedOut) return { stage, limit: "time", ceiling: timeMs, used: timeMs, at: at.toISOString() };
  return null;
}

const STAGE_WORDS: Record<BudgetStage, string> = {
  agent: "the agent turn",
  repair: "a repair turn",
  "wrap-up": "the wrap-up turn",
  checks: "the local checks",
  proof: "the proof run",
  review: "the review"
};

export function stageWords(stage: BudgetStage): string {
  return STAGE_WORDS[stage];
}

/** "The agent turn made 201 tool calls (ceiling 200)." */
export function describeBreach(b: BudgetBreach): string {
  const where = stageWords(b.stage);
  const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
  if (b.limit === "time") return sentence(`${where} ran past its ${Math.round(b.ceiling / MIN)} minute ceiling.`);
  if (b.limit === "tools") return sentence(`${where} made ${b.used} tool calls (ceiling ${b.ceiling}).`);
  return sentence(`${where} used ${compactCount(b.used)} ${b.limit === "input" ? "uncached input" : "output"} tokens (ceiling ${compactCount(b.ceiling)}).`);
}

/** What the runner knows after a stop, none of it from a model. */
export interface BreachFacts {
  /** The proof pair's verdict for the committed work. */
  proof: ProofStatus;
  /** The guardrails and the four local checks on the committed work; only read when the proof holds. */
  gate: "ok" | "failed" | "unchecked";
  /** The agent had already written a usable result file. */
  hasResult: boolean;
}

export type Triage =
  /** (a) Not reproduced with a frozen red test within budget: back to the queue, demoted. */
  | { kind: "released"; why: string }
  /** (b) Reproduced, but no passing fix: held with the red test, the finding goes to Luka. */
  | { kind: "held"; why: string }
  /** (c) Proof, checks and size hold but there is no result file: one short turn writes it. */
  | { kind: "wrap-up"; why: string }
  /** (c) Everything holds and the result file exists: the normal gate takes over. */
  | { kind: "continue"; why: string };

/**
 * What an over-budget run becomes (Luka, 2026-12-09: "triage by what the run proved"). The
 * gate is never weakened: a rescued run still needs its proof, green CI and a complete
 * review before anything merges.
 */
export function triageBreach(f: BreachFacts): Triage {
  switch (f.proof) {
    case "proved":
      if (f.gate !== "ok") return { kind: "held", why: "the proof holds, but the committed change does not pass the checks or the size limits" };
      return f.hasResult
        ? { kind: "continue", why: "the proof, the checks and the size limits hold and the result file is there" }
        : { kind: "wrap-up", why: "the proof, the checks and the size limits hold, so one short turn writes the result file" };
    case "head-failed":
    case "frozen-edited":
      return { kind: "held", why: "the red test was frozen and fails on main, but the change does not make it pass" };
    case "untestable":
      return { kind: "held", why: "the run says no test can express this, so it needs you" };
    default:
      return { kind: "released", why: "no valid red test was frozen, so the finding was not reproduced within budget" };
  }
}
