/**
 * The waiting timeline (ADR 0048 C4, report 5.5, after Nielsen's thresholds): what the one
 * live status line of a running turn says at a given moment, and when that changes next.
 *
 *   0–1 s                nothing (the message and an empty turn are the feedback)
 *   1 s, no model event  "Starting Claude Code…" (shimmer); once shown it stays ≥ 0.5 s
 *   1–10 s               the running step: "Reading package.json"; nothing while reply text
 *                        or thinking is visibly arriving (that is the indicator)
 *   > 10 s               "Reading package.json · 2 of 4 · 0:42" (no ETA, no %)
 *   60 s, no model event "No update for 1m 02s"
 *
 * Pure: the component asks again at `nextAt`, so transitions land on time (±1 frame), not
 * on a polling tick. Only model events count (a step, thinking, text); the hub's own run and
 * narration events don't, so a stalled model is named even while the hub is chatty.
 *
 * Calm UI (ADR 0066 decision 5, Board 1 Wait A) keeps the 10 s clock and the 60 s stall and
 * changes the start (`calm`):
 *
 *   0–400 ms             nothing new: no line, no placeholder, Soot as he was
 *   400 ms               the true step, in the slot on the message bar's edge. Before the first
 *                        model event that is "Starting Claude Code…", without the shimmer
 *   3 s, no reply text   one ribbed line where the reply's first line will be. It moves for
 *                        four 1.2 s cycles and then rests (`waitingPlaceholder`)
 *   10 s                 the clock joins the step, and Soot looks at Luka once (`waitingSoot`)
 *   60 s                 Soot sits; "No update for…" when the model has been silent that long
 *
 * The slot is never empty after 400 ms, so a line cannot flash off and on.
 */

export const WAIT_QUIET_MS = 1000;
export const WAIT_MIN_SHOW_MS = 500;
export const WAIT_CLOCK_MS = 10_000;
export const WAIT_STALL_MS = 60_000;
const WRITING_HOLD_MS = 600;
/** Calm UI: nothing new on screen before this. */
export const WAIT_CALM_QUIET_MS = 400;
/** Calm UI: the ribbed line where the reply will start, while no reply text has come. */
export const WAIT_PLACEHOLDER_MS = 3000;
/** One ribbed cycle: the ribs run backwards and slow down (the mock's 1.2 s). */
export const WAIT_RIB_CYCLE_MS = 1200;
/** The cycles of one burst: 4.8 s, inside ADR 0066's five seconds for ambient motion. */
export const WAIT_RIB_CYCLES = 4;
/** Calm UI: Soot looks at Luka once, for seven ticks of his 8 fps clock. */
export const WAIT_GLANCE_MS = WAIT_CLOCK_MS;
export const WAIT_GLANCE_HOLD_MS = 875;
/** Calm UI: Soot sits down. It replaces the 12 s sit of ADR 0048. */
export const WAIT_SIT_MS = 60_000;

export interface WaitingInput {
  /** When Luka sent the message (the turn's createdAt). */
  sentAt: number;
  now: number;
  /** First model event (step, thinking or reply text); undefined while none has come. */
  firstEventAt?: number;
  /** Latest model event. */
  lastEventAt?: number;
  /** The tool step running now, in user words ("Reading package.json"), if any. */
  step?: string | null;
  /** Reply text or thinking is arriving on screen, which says "working" by itself. */
  progressVisible?: boolean;
  textAt?: number;
  active?: boolean;
  lastAction?: string;
  heldStep?: string;
  plan?: string;
  agentName: string;
  /** The line is drawn in Calm UI's status slot: its timeline (ADR 0066 decision 5). */
  calm?: boolean;
}

export type WaitingKind = "none" | "starting" | "step" | "working" | "stalled";

export interface WaitingLine {
  kind: WaitingKind;
  text: string;
  /** Action in reading order, without elapsed time or generic status. */
  action?: string;
  /** Shimmer on the text only (the starting line). */
  shimmer: boolean;
  /** When the line will read differently if nothing else happens; null = never. */
  nextAt: number | null;
}

/** "0:42", "1:02", "12:05", "1:02:09". Floors, so it never runs ahead. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "1m 02s", "12m 00s", "1h 03m". */
export function stallSpan(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}

export function waitingLine(input: WaitingInput): WaitingLine {
  const { sentAt, now, firstEventAt, agentName } = input;
  const elapsed = now - sentAt;
  const nextSecond = (base: number) => base + (Math.floor((now - base) / 1000) + 1) * 1000;
  const soonest = (...at: (number | null)[]) => {
    const future = at.filter((t): t is number => t !== null && t > now);
    return future.length ? Math.min(...future) : null;
  };

  const calm = Boolean(input.calm);
  const quietMs = calm ? WAIT_CALM_QUIET_MS : WAIT_QUIET_MS;
  // Calm UI shows nothing new before 400 ms, a step included: a short turn must not flash.
  if ((calm || !input.step) && elapsed < quietMs) {
    return { kind: "none", text: "", shimmer: false, nextAt: sentAt + quietMs };
  }

  const quietSince = input.lastEventAt ?? firstEventAt ?? sentAt;
  const stallAt = quietSince + WAIT_STALL_MS;
  if (now >= stallAt && (input.progressVisible || input.lastAction)) {
    const minutes = Math.floor((now - quietSince) / 60_000);
    const age = `Last update ${minutes}m ago`;
    const action = [age, input.lastAction].filter(Boolean).join(" · ");
    const text = `${action} · ${clock(elapsed)}`;
    return { kind: "stalled", text, action, shimmer: false, nextAt: soonest(nextSecond(sentAt), quietSince + (minutes + 1) * 60_000) };
  }
  if (now >= stallAt) {
    return { kind: "stalled", text: `${input.step ? input.step + " · " : ""}No update for ${stallSpan(now - quietSince)}`, shimmer: false, nextAt: nextSecond(quietSince) };
  }

  const shownAt = sentAt + quietMs;
  const starting = firstEventAt === undefined || firstEventAt > now || (firstEventAt >= shownAt && now < shownAt + WAIT_MIN_SHOW_MS);
  const clocked = elapsed >= WAIT_CLOCK_MS;
  if (starting && !input.step) {
    const text = `Starting ${agentName}…${clocked ? ` · ${clock(elapsed)}` : ""}`;
    return {
      kind: "starting",
      text,
      // The slot has one motion for a wait, the ribbed line; its text stays still.
      shimmer: !calm,
      nextAt: soonest(clocked ? nextSecond(sentAt) : sentAt + WAIT_CLOCK_MS, firstEventAt !== undefined ? shownAt + WAIT_MIN_SHOW_MS : null, stallAt)
    };
  }

  const step = [input.step, input.plan].filter(Boolean).join(" · ");
  const expires = input.textAt === undefined || step ? null : input.textAt + WRITING_HOLD_MS;
  const writing = calm && expires !== null && now < expires;
  const action = step || (writing ? undefined : input.heldStep);
  const label = action || (writing ? "Writing reply" : "Working");
  if (!clocked) {
    if (!action && input.progressVisible && !calm) return { kind: "none", text: "", shimmer: false, nextAt: soonest(sentAt + WAIT_CLOCK_MS, stallAt, expires) };
    return { kind: "step", text: label, action, shimmer: false, nextAt: soonest(sentAt + WAIT_CLOCK_MS, stallAt, expires) };
  }
  const parts = [label, clock(elapsed)].filter(Boolean);
  return { kind: "working", text: parts.join(" · "), action, shimmer: false, nextAt: soonest(nextSecond(sentAt), stallAt, expires) };
}

export interface WaitingPlaceholder {
  /** The ribbed line is in the reserved reply space. */
  show: boolean;
  /** Its ribs are moving: one bounded burst from the moment it shows. */
  moving: boolean;
  nextAt: number | null;
}

/**
 * Calm UI: the placeholder of a turn that has no reply text yet. The space for it is reserved
 * from the send on, so neither it nor the first words move a line that was already on screen.
 */
export function waitingPlaceholder(sentAt: number, now: number): WaitingPlaceholder {
  const showAt = sentAt + WAIT_PLACEHOLDER_MS;
  const restAt = showAt + WAIT_RIB_CYCLE_MS * WAIT_RIB_CYCLES;
  if (now < showAt) return { show: false, moving: false, nextAt: showAt };
  if (now < restAt) return { show: true, moving: true, nextAt: restAt };
  return { show: true, moving: false, nextAt: null };
}

export interface WaitingSoot {
  /** quiet: as he was before the send. working: the pose of the step. sitting: a long run. */
  phase: "quiet" | "working" | "sitting";
  /** Eyes on Luka instead of the thread: once, at 10 s. */
  glance: boolean;
  nextAt: number | null;
}

/** Calm UI: what Soot does with a run by its age alone. The step picks the working pose. */
export function waitingSoot(sentAt: number, now: number): WaitingSoot {
  const elapsed = now - sentAt;
  if (elapsed < WAIT_CALM_QUIET_MS) return { phase: "quiet", glance: false, nextAt: sentAt + WAIT_CALM_QUIET_MS };
  if (elapsed >= WAIT_SIT_MS) return { phase: "sitting", glance: false, nextAt: null };
  const glanceEnd = WAIT_GLANCE_MS + WAIT_GLANCE_HOLD_MS;
  if (elapsed < WAIT_GLANCE_MS) return { phase: "working", glance: false, nextAt: sentAt + WAIT_GLANCE_MS };
  if (elapsed < glanceEnd) return { phase: "working", glance: true, nextAt: sentAt + glanceEnd };
  return { phase: "working", glance: false, nextAt: sentAt + WAIT_SIT_MS };
}
