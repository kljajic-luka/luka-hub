/**
 * A failed run with Calm UI on (ADR 0066 decision 2). The failure shows in two places only: the
 * recovery card in the thread and the status line on the message bar's edge. Pure rules, so the
 * card, the banner and the footer agree.
 */
import type { FriendlyRunError, RunErrorAction } from "./runErrors.ts";

export type CalmRecoveryAction =
  | { kind: "run"; action: RunErrorAction }
  /** Opens the hand-off details inside the card: who continues, how, and the brief. */
  | { kind: "handoff"; label: string; primary?: boolean };

/**
 * The card's buttons: Continue, Retry, Hand off. A fix that only this failure has (another
 * signed-in account, compacting a full context) leads; an engine that cannot run again offers
 * the hand-off alone. "Ask Claude" and its like are gone: Hand off says who continues.
 */
export function calmRecoveryActions(parsed: FriendlyRunError, opts: { canHandOff: boolean }): CalmRecoveryAction[] {
  const own = parsed.actions.filter((a) => a.id === "switch_account" || a.id === "compact");
  const handoff = (primary: boolean): CalmRecoveryAction[] => (opts.canHandOff ? [{ kind: "handoff", label: "Hand off", primary }] : []);
  const run = (action: RunErrorAction): CalmRecoveryAction => ({ kind: "run", action });

  if (parsed.kind === "binary_missing") return handoff(true);
  if (parsed.kind === "context_full") {
    return [...own.map((a, i) => run({ ...a, primary: i === 0 })), ...handoff(own.length === 0)];
  }
  // A fresh sign-in is needed: running again fails the same way, so the hand-off leads.
  const lead: "own" | "continue" | "retry" | "handoff" =
    own.length > 0 ? "own" : parsed.kind === "interrupted" ? "continue" : parsed.kind === "auth" && opts.canHandOff ? "handoff" : "retry";
  return [
    ...own.slice(0, 1).map((a) => run({ ...a, primary: true })),
    run({ id: "continue_session", label: "Continue", primary: lead === "continue" }),
    run({ id: "retry", label: "Retry", primary: lead === "retry" }),
    ...handoff(lead === "handoff")
  ];
}

const plain = (text: string) => text.trim().replace(/^Error:\s*/i, "");

/**
 * The banner at the top of the thread repeats the failure the latest reply's recovery card
 * already explains. Any other error (a mode that would not switch, a hand-off the hub refused)
 * has no card and keeps its banner.
 */
export function bannerRepeatsCard(
  error: string | null | undefined,
  lastAssistant: { metadata?: { error?: unknown } | null } | null | undefined
): boolean {
  const failure = lastAssistant?.metadata?.error;
  if (!error || typeof failure !== "string" || !failure.trim()) return false;
  return plain(error) === plain(failure);
}

/**
 * A failed turn's footer never says "Failed after": the card does. The line stays only when it
 * still has something to offer: prose to copy, files to review, or steps to open.
 */
export function showCalmFailedFooter(turn: { hasProse: boolean; files: number; steps: number }): boolean {
  return turn.hasProse || turn.files > 0 || turn.steps > 0;
}
