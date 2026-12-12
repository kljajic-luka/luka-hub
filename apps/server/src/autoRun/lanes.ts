import { AGY_ACCOUNT_SLOTS, agyAccountLabel } from "../agyAccounts.js";
import { AUTO_RUN_EFFORT, AUTO_RUN_MODEL } from "./guardrails.js";

/**
 * The auto-run lanes (ADR 0053): one run at a time per lane. A lane is a Google account
 * (A1, A3, on Antigravity) or Luka's personal Claude subscription (on Claude Code, Sonnet).
 *
 * The ledger, the finding queue and the outcome table all store the lane as a number, so the
 * Claude lane is a number too. It sits away from the Google slots on purpose: 2 was a Google
 * account once, and its old runs must keep reading as A2.
 */
export const CLAUDE_SLOT = 9;

/** Every lane a run can start on, in the order the supervisor shows them. */
export const AUTO_RUN_SLOTS: readonly number[] = [...AGY_ACCOUNT_SLOTS, CLAUDE_SLOT];

/**
 * The order a single run looks for a seat in (decision 8 of the agents plan, ADR 0055):
 * Claude Sonnet, then the Google accounts. Slice e stores this chain with the ledger settings.
 */
export const SEAT_ORDER: readonly number[] = [CLAUDE_SLOT, ...AGY_ACCOUNT_SLOTS];

export interface LaneEngine {
  agent: "antigravity" | "claude";
  model: string;
  effort: "low" | "medium" | "high";
  /** The model that reviews this lane's changes before a merge: never the one that wrote them. */
  reviewModel: string;
}

const GOOGLE: LaneEngine = { agent: "antigravity", model: AUTO_RUN_MODEL, effort: AUTO_RUN_EFFORT, reviewModel: "sonnet" };
const CLAUDE: LaneEngine = { agent: "claude", model: "sonnet", effort: "high", reviewModel: "opus" };

export function laneEngine(slot: number): LaneEngine {
  return slot === CLAUDE_SLOT ? CLAUDE : GOOGLE;
}

/** What Luka reads: "A1", "A3", "Claude". */
export function laneLabel(slot: number): string {
  return slot === CLAUDE_SLOT ? "Claude" : agyAccountLabel(slot);
}

/** The lane inside run ids and branch names: "a1", "claude". */
export function laneKey(slot: number): string {
  return laneLabel(slot).toLowerCase();
}

/** Reads "a1", "A3", "3", "claude" or 9; undefined for anything that is not a lane today. */
export function parseLane(value: unknown): number | undefined {
  const text = String(value).trim().toLowerCase();
  return AUTO_RUN_SLOTS.find((slot) => text === laneKey(slot) || text === String(slot));
}
