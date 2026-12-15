import { CODEX_DEFAULT_MODEL } from "@luka-ai-hub/core";
import { AGY_ACCOUNT_SLOTS, agyAccountLabel } from "../agyAccounts.js";
import { AUTO_RUN_EFFORT, AUTO_RUN_MODEL } from "./guardrails.js";

/**
 * The auto-run seats (ADR 0053, ADR 0057 slice e): one run at a time per seat. A seat is a
 * Google account (A1, A3, on Antigravity), Luka's personal Claude subscription (on Claude
 * Code, Sonnet) or his ChatGPT plan (on Codex) when a job explicitly picks it.
 *
 * The ledger, the finding queue and the outcome table all store the seat as a number, so the
 * Claude and Codex seats are numbers too. They sit away from the Google slots on purpose: 2
 * was a Google account once, and its old runs must keep reading as A2.
 */
export const CLAUDE_SLOT = 9;
export const CODEX_SLOT = 8;

/** Every seat a run can be on, in the order the supervisor listed them before the chain. */
export const AUTO_RUN_SLOTS: readonly number[] = [...AGY_ACCOUNT_SLOTS, CLAUDE_SLOT, CODEX_SLOT];

/** Automatic runs order: Claude first, then Google accounts (Codex only runs when picked explicitly). */
export const AUTO_CHAIN: readonly number[] = [CLAUDE_SLOT, ...AGY_ACCOUNT_SLOTS];

/** Candidate slots for a per-job engine pick (never swaps across engines). */
export function slotsForPick(pick: { agent: "claude" | "antigravity" | "codex" }): number[] {
  if (pick.agent === "claude") return [CLAUDE_SLOT];
  if (pick.agent === "codex") return [CODEX_SLOT];
  return [...AGY_ACCOUNT_SLOTS];
}

export interface LaneEngine {
  agent: "antigravity" | "claude" | "codex";
  model: string;
  effort: "low" | "medium" | "high";
  /** The name the reviewer is told wrote the change. */
  author: string;
  /** The model that reviews this lane's changes before a merge: never the one that wrote them. */
  reviewModel: string;
}

const GOOGLE: LaneEngine = { agent: "antigravity", model: AUTO_RUN_MODEL, effort: AUTO_RUN_EFFORT, author: "Gemini", reviewModel: "sonnet" };
const CLAUDE: LaneEngine = { agent: "claude", model: "sonnet", effort: "high", author: "Claude Sonnet", reviewModel: "opus" };
/** Luka's Codex default for hub threads, at the effort the other seats build with. */
const CODEX: LaneEngine = { agent: "codex", model: CODEX_DEFAULT_MODEL, effort: "high", author: "Codex", reviewModel: "sonnet" };

export function laneEngine(slot: number): LaneEngine {
  return slot === CLAUDE_SLOT ? CLAUDE : slot === CODEX_SLOT ? CODEX : GOOGLE;
}

/**
 * Who wrote a change and which model reviews it. A run that moved seats has two authors, and
 * the reviewer wrote none of the change: when Claude ran Opus (picked by Luka), Sonnet reviews;
 * when Claude ran Sonnet, Opus reviews; otherwise Sonnet reviews (ADR 0032, ADR 0065).
 */
export function reviewPlan(authors: readonly (number | { slot: number; model?: string })[]): { author: string; reviewModel: string } {
  const normalized = authors.map((a) => {
    const slot = typeof a === "number" ? a : a.slot;
    const base = laneEngine(slot);
    const model = typeof a === "number" ? base.model : (a.model ?? base.model);
    return { engine: base, model };
  });
  const engines = [...new Map(normalized.map((x) => [x.engine.author, x.engine])).values()];
  if (engines.length === 0) engines.push(GOOGLE);
  const claudeOpus = normalized.some((x) => x.engine.agent === "claude" && x.model.toLowerCase().includes("opus"));
  const claudeAny = normalized.some((x) => x.engine.agent === "claude");
  return {
    author: engines.map((e) => e.author).join(" and "),
    reviewModel: claudeOpus ? "sonnet" : claudeAny ? CLAUDE.reviewModel : "sonnet"
  };
}

/** What Luka reads: "A1", "A3", "Claude", "Codex". */
export function laneLabel(slot: number): string {
  return slot === CLAUDE_SLOT ? "Claude" : slot === CODEX_SLOT ? "Codex" : agyAccountLabel(slot);
}

/** The lane inside run ids and branch names: "a1", "claude". */
export function laneKey(slot: number): string {
  return laneLabel(slot).toLowerCase();
}

/** Reads "a1", "A3", "3", "claude", "codex" or 9; undefined for anything that is not a lane today. */
export function parseLane(value: unknown): number | undefined {
  const text = String(value).trim().toLowerCase();
  return AUTO_RUN_SLOTS.find((slot) => text === laneKey(slot) || text === String(slot));
}
