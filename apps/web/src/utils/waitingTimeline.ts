/**
 * The waiting timeline (ADR 0048 C4, report 5.5, after Nielsen's thresholds): what the one
 * live status line of a running turn says at a given moment, and when that changes next.
 *
 *   0–1 s                nothing (the message and an empty turn are the feedback)
 *   1 s, no model event  "Starting Claude Code…" (shimmer); once shown it stays ≥ 0.5 s
 *   1–10 s               the running step: "Reading package.json"; nothing while reply text
 *                        or thinking is visibly arriving (that is the indicator)
 *   > 10 s               "Working · 0:42 · Reading package.json · 12 steps" (no ETA, no %)
 *   60 s, no model event "Still waiting on the model · 1m 02s"
 *
 * Pure: the component asks again at `nextAt`, so transitions land on time (±1 frame), not
 * on a polling tick. Only model events count (a step, thinking, text); the hub's own run and
 * narration events don't, so a stalled model is named even while the hub is chatty.
 */

export const WAIT_QUIET_MS = 1000;
export const WAIT_MIN_SHOW_MS = 500;
export const WAIT_CLOCK_MS = 10_000;
export const WAIT_STALL_MS = 60_000;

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
  stepCount: number;
  agentName: string;
}

export type WaitingKind = "none" | "starting" | "step" | "working" | "stalled";

export interface WaitingLine {
  kind: WaitingKind;
  text: string;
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function waitingLine(input: WaitingInput): WaitingLine {
  const { sentAt, now, firstEventAt, stepCount, agentName } = input;
  const elapsed = now - sentAt;
  const nextSecond = (base: number) => base + (Math.floor((now - base) / 1000) + 1) * 1000;
  const soonest = (...at: (number | null)[]) => {
    const future = at.filter((t): t is number => t !== null && t > now);
    return future.length ? Math.min(...future) : null;
  };

  if (elapsed < WAIT_QUIET_MS) {
    return { kind: "none", text: "", shimmer: false, nextAt: sentAt + WAIT_QUIET_MS };
  }

  const quietSince = input.lastEventAt ?? firstEventAt ?? sentAt;
  const stallAt = quietSince + WAIT_STALL_MS;
  if (now >= stallAt) {
    return { kind: "stalled", text: `Still waiting on the model · ${stallSpan(now - quietSince)}`, shimmer: false, nextAt: nextSecond(quietSince) };
  }

  const shownAt = sentAt + WAIT_QUIET_MS;
  const starting = firstEventAt === undefined || firstEventAt > now || (firstEventAt >= shownAt && now < shownAt + WAIT_MIN_SHOW_MS);
  const clocked = elapsed >= WAIT_CLOCK_MS;
  if (starting) {
    const text = `Starting ${agentName}…${clocked ? ` · ${clock(elapsed)}` : ""}`;
    return {
      kind: "starting",
      text,
      shimmer: true,
      nextAt: soonest(clocked ? nextSecond(sentAt) : sentAt + WAIT_CLOCK_MS, firstEventAt !== undefined ? shownAt + WAIT_MIN_SHOW_MS : null, stallAt)
    };
  }

  const step = input.step || null;
  if (!clocked) {
    if (!step && input.progressVisible) return { kind: "none", text: "", shimmer: false, nextAt: soonest(sentAt + WAIT_CLOCK_MS, stallAt) };
    return { kind: "step", text: step ?? "Working", shimmer: false, nextAt: soonest(sentAt + WAIT_CLOCK_MS, stallAt) };
  }
  const parts = ["Working", clock(elapsed), step, stepCount > 0 ? plural(stepCount, "step") : null].filter(Boolean);
  return { kind: "working", text: parts.join(" · "), shimmer: false, nextAt: soonest(nextSecond(sentAt), stallAt) };
}
