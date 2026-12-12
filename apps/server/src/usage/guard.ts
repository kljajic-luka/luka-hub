import type { QuotaWindow } from "@luka-ai-hub/core";
import type { UsageKind } from "./kinds.js";

/**
 * The one gate in front of every turn the hub starts on its own (agents plan, slice c):
 * narration, run summaries, thread names, retros and kickoffs. A turn Luka starts himself is
 * metered but never gated here, and auto runs keep their own gates.
 *
 * ADR 0059 removed percentage reserves, so headroom means "not used up". The one share that
 * stays is the 5% Gemini minimum for extras that have a free fallback.
 */
export type HubTurnRefusal = "paused" | "not_signed_in" | "out_of_quota" | "low_quota";

export interface HubTurnFacts {
  /** The auto-run pause on this account (Luka's, or after the provider pushed back). */
  pausedUntil: Date | null;
  /** Null when the hub has no sign-in reading. */
  signedIn: boolean | null;
  /** The pool this turn would use, from the last reading. */
  windows: readonly QuotaWindow[];
}

export type HubTurnVerdict = { ok: true } | {
  ok: false;
  code: HubTurnRefusal;
  /** One plain sentence. */
  text: string;
  /** When asking again can help; null when the hub cannot tell. */
  retryAt: string | null;
};

const NAMES: Record<string, string> = { claude: "Claude", antigravity: "Antigravity", codex: "Codex" };

/** Extras on Gemini stop at this much used: the hub has a free line for each. */
export const EXTRAS_MAX_USED = 0.95;
const EXTRAS: readonly UsageKind[] = ["narrator", "summary", "retro"];

export function guardHubTurn(input: { agent: string; kind: UsageKind }, facts: HubTurnFacts, now = new Date()): HubTurnVerdict {
  const name = NAMES[input.agent] ?? input.agent;
  const refuse = (code: HubTurnRefusal, text: string, retryAt: string | null = null): HubTurnVerdict => ({ ok: false, code, text, retryAt });
  if (facts.pausedUntil && facts.pausedUntil > now) {
    return refuse("paused", `Automation is paused on this ${name} account.`, facts.pausedUntil.toISOString());
  }
  if (facts.signedIn === false) return refuse("not_signed_in", `${name} is not signed in.`);
  // A window whose reset has passed says nothing about the new one.
  const current = facts.windows.filter((w) => !w.resetsAt || Date.parse(w.resetsAt) > now.getTime());
  const full = current.find((w) => w.usedFraction >= 1 || w.status === "rejected");
  if (full) return refuse("out_of_quota", `${name} has used up its ${full.window === "5h" ? "5-hour" : "weekly"} limit.`, full.resetsAt);
  if (input.agent === "antigravity" && EXTRAS.includes(input.kind) && current.some((w) => w.usedFraction >= EXTRAS_MAX_USED)) {
    return refuse("low_quota", `${name} has less than 5% left, so the hub keeps it for your own turns.`);
  }
  return { ok: true };
}
