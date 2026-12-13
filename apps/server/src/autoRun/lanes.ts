import { CODEX_DEFAULT_MODEL } from "@luka-ai-hub/core";
import { AGY_ACCOUNT_SLOTS, agyAccountLabel } from "../agyAccounts.js";
import { AUTO_RUN_EFFORT, AUTO_RUN_MODEL } from "./guardrails.js";

/**
 * The auto-run seats (ADR 0053, ADR 0057 slice e): one run at a time per seat. A seat is a
 * Google account (A1, A3, on Antigravity), Luka's personal Claude subscription (on Claude
 * Code, Sonnet) or, only while its switch is on, his ChatGPT plan (on Codex).
 *
 * The ledger, the finding queue and the outcome table all store the seat as a number, so the
 * Claude and Codex seats are numbers too. They sit away from the Google slots on purpose: 2
 * was a Google account once, and its old runs must keep reading as A2.
 */
export const CLAUDE_SLOT = 9;
export const CODEX_SLOT = 8;

/** Every seat a run can be on, in the order the supervisor listed them before the chain. */
export const AUTO_RUN_SLOTS: readonly number[] = [...AGY_ACCOUNT_SLOTS, CLAUDE_SLOT, CODEX_SLOT];

/**
 * The default chain (decision 8 of the agents plan, ADR 0057): Claude Sonnet, then the
 * Google accounts, then Codex when its switch is on. Luka's own order is stored with the
 * ledger settings; `seatOrder` reads it.
 */
export const SEAT_ORDER: readonly number[] = [CLAUDE_SLOT, ...AGY_ACCOUNT_SLOTS, CODEX_SLOT];

/**
 * The chain a run looks for a seat in. The stored order wins for the seats it names; a seat
 * it leaves out keeps its default place after them, so a new seat never vanishes from an
 * old setting. Codex is in the chain only while its switch is on.
 */
export function seatOrder(stored: readonly unknown[] | undefined, o: { codex: boolean }): number[] {
  const known = (slot: unknown): slot is number => typeof slot === "number" && SEAT_ORDER.includes(slot);
  const order = [...new Set([...(stored ?? []).filter(known), ...SEAT_ORDER])];
  return o.codex ? order : order.filter((slot) => slot !== CODEX_SLOT);
}

/** What a stored order must be: every default seat exactly once. Returns the reason it is not. */
export function seatOrderProblem(order: unknown): string | null {
  if (!Array.isArray(order)) return "The order must be a list of seats.";
  const sorted = (list: readonly unknown[]) => [...list].map(String).sort().join(",");
  if (new Set(order).size !== order.length || sorted(order) !== sorted(SEAT_ORDER)) {
    return `The order must name each seat once: ${SEAT_ORDER.map(laneLabel).join(", ")}.`;
  }
  return null;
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
 * the reviewer wrote none of the change: the reviewer is always a Claude model, so Opus
 * reviews as soon as Claude Sonnet wrote any part, and Sonnet reviews otherwise.
 */
export function reviewPlan(authorSlots: readonly number[]): { author: string; reviewModel: string } {
  const engines = [...new Map(authorSlots.map((slot) => [laneEngine(slot).author, laneEngine(slot)])).values()];
  if (engines.length === 0) engines.push(GOOGLE);
  return {
    author: engines.map((e) => e.author).join(" and "),
    reviewModel: engines.some((e) => e.agent === "claude") ? CLAUDE.reviewModel : "sonnet"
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
