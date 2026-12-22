/**
 * A failed run with Calm UI on (ADR 0066 decision 2). The failure shows in two places only: the
 * recovery card in the thread and the status line on the message bar's edge. Pure rules, so the
 * card, the banner and the footer agree.
 */
import type { FriendlyRunError, RunErrorAction } from "./runErrors.ts";

export type CalmRecoveryAction =
  | { kind: "run"; action: RunErrorAction }
  /** Opens the hand-off details inside the card: who continues, how, and the brief. */
  | { kind: "handoff"; label: string; primary?: boolean }
  /** Opens Health, where the engine's state on the Mac is explained (a fix this page cannot make). */
  | { kind: "fix"; label: string; primary?: boolean };

/** The card's one lead action and the rest, in a stable order behind More (ADR 0075 F41). */
export interface CalmRecovery {
  primary: CalmRecoveryAction | null;
  more: CalmRecoveryAction[];
}

/**
 * The card leads with the one step most likely to work (F41 A); every other way on waits under
 * More, in a stable order: the failure's own fix, Continue, Retry, Hand off, Open Health.
 *
 * - A fix only this failure has (another signed-in account, compacting a full context) leads.
 * - A paused run leads with Continue.
 * - A sign-in, a setup or a missing command fails the same way again: Hand off leads where an
 *   engine is ready to take the turn, else Open Health.
 * - `canRun` false: the hub says the engine cannot run now (F42). Continue and Retry are not
 *   offered at all, so no tap can dispatch to it.
 */
export function calmRecoveryActions(
  parsed: FriendlyRunError,
  opts: { canHandOff: boolean; canRun?: boolean; canFix?: boolean }
): CalmRecovery {
  const canRun = opts.canRun !== false;
  const stuck = parsed.kind === "binary_missing" || parsed.kind === "setup";
  const own = parsed.actions.filter((a) => a.id === "switch_account" || a.id === "compact").map((a): CalmRecoveryAction => ({ kind: "run", action: a }));
  const runs: CalmRecoveryAction[] = canRun && !stuck && parsed.kind !== "context_full"
    ? [
        { kind: "run", action: { id: "continue_session", label: "Continue" } },
        { kind: "run", action: { id: "retry", label: "Retry" } }
      ]
    : [];
  const handoff: CalmRecoveryAction[] = opts.canHandOff ? [{ kind: "handoff", label: "Hand off" }] : [];
  const fix: CalmRecoveryAction[] = opts.canFix && (!canRun || stuck || parsed.kind === "auth") ? [{ kind: "fix", label: "Open Health" }] : [];
  const all = [...own, ...runs, ...handoff, ...fix];
  const find = (id: string) => all.find((a) => a.kind === "run" && a.action.id === id);
  const lead =
    own[0] ??
    (parsed.kind === "interrupted" ? find("continue_session") : undefined) ??
    ((parsed.kind === "auth" || stuck || !canRun) ? handoff[0] : undefined) ??
    find("retry") ??
    handoff[0] ??
    fix[0] ??
    null;
  const mark = (a: CalmRecoveryAction): CalmRecoveryAction =>
    a.kind === "run" ? { kind: "run", action: { ...a.action, primary: true } } : { ...a, primary: true };
  return {
    primary: lead ? mark(lead) : null,
    more: all.filter((a) => a !== lead).map((a) => (a.kind === "run" ? { kind: "run", action: { ...a.action, primary: false } } : { ...a, primary: false }))
  };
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
 * still has something to offer: prose to copy, files to review, steps to open, or what the
 * hub's own check says about the code (ADR 0081), which has no other place.
 */
export function showCalmFailedFooter(turn: { hasProse: boolean; files: number; steps: number; proof?: boolean }): boolean {
  return turn.hasProse || turn.files > 0 || turn.steps > 0 || Boolean(turn.proof);
}

/** What a failed turn's engine can do now, and who else can take the turn (F42, S10). */
export interface RecoveryCapability {
  /** False only when the hub says the engine cannot run: no Continue or Retry then. */
  canRun: boolean;
  /** Ready engines by name, the stopped one left out. */
  alternatives: string[];
}

/**
 * A failure the hub holds for a thread whose last message got no saved reply (F47): the run
 * threw before it saved one, or the hub stopped under it before its first checkpoint.
 */
export interface HeldFailure {
  /** The hub's line for the thread (`thread_status.reason`). */
  reason: string | null;
  /** The engine the thread is on now: the one Retry would use. */
  agent: string | null;
}

/** The id of the card drawn for a held failure: one per request, so its retry has one send id. */
export const heldFailureId = (requestId: string) => `held-failure:${requestId}`;

/**
 * The words of a held failure's card. Never an invented cause: the hub's own line goes to
 * Details unless it only repeats an earlier turn's failure (a failure a retry carried), and no
 * engine is blamed. A restart is named because the hub said so.
 */
export function heldFailureCopy(reason: string | null | undefined, opts: { repeatsEarlier: boolean }): { headline: string; summary: string; detail: string } {
  const line = (reason ?? "").trim();
  const restarted = /hub restarted/i.test(line);
  return {
    headline: restarted ? "The run stopped when the hub restarted" : "The run stopped before replying",
    summary: "No reply was saved for this message.",
    detail: !line || opts.repeatsEarlier ? "The hub saved no reply for this message." : line
  };
}

/**
 * A failed turn can be acted on only while it is the thread's latest turn (S11): any later
 * message (a retry, a hand-off, a new request, another device's turn) makes its card a record.
 */
export function supersededFailures(messages: ReadonlyArray<{ id: string; role: string; metadata?: { error?: unknown; interrupted?: unknown } | null }>): Set<string> {
  const lastTurn = messages.findLastIndex((m) => m.role === "user" || m.role === "assistant");
  const out = new Set<string>();
  messages.forEach((m, i) => {
    if (i < lastTurn && m.role === "assistant" && (m.metadata?.error || m.metadata?.interrupted)) out.add(m.id);
  });
  return out;
}

/**
 * Whether a failure card may still act, read from the thread at the tap (S11): its reply is the
 * thread's latest turn, or, for a held failure (F47), the message it stands for still is.
 */
export function failureIsCurrent(messages: ReadonlyArray<{ id: string; role: string }>, failedId: string): boolean {
  const latest = messages.findLast((m) => m.role === "user" || m.role === "assistant");
  const prefix = heldFailureId("");
  if (failedId.startsWith(prefix)) return latest?.role === "user" && latest.id === failedId.slice(prefix.length);
  return latest?.id === failedId;
}

/**
 * Whether the failure the hub holds for a thread shows as a card (F47). Not while a turn runs
 * there: another device's run that this page has not attached to yet is not a stopped run.
 */
export function showsHeldFailure(status: { status: string; failed?: string | null } | undefined, runActive: boolean): boolean {
  if (!status || runActive || status.status === "working") return false;
  return status.status === "error" || Boolean(status.failed);
}
