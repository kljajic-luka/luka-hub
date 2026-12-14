/**
 * Native haptics through the iPhone app's `lukaApp` bridge (ADR 0023; map v2 in ADR 0048 E3,
 * report 4.8).
 *
 * Inside the Luka Hub iPhone app the page sees `window.webkit.messageHandlers.lukaApp`;
 * `postMessage({ cmd: "haptic", kind })` plays a UIKit feedback generator, gated by the
 * app's own Haptics switch. In a browser or the Mac app there is no bridge and this is a
 * no-op: the page never falls back to `navigator.vibrate`.
 *
 * What each kind means (Apple's documented meanings; a haptic that means nothing is noise):
 *   selection   a value is changing: moving through options, tabs, menu items
 *   light       a small thing left or snapped: send, a sheet crossing its threshold, copy
 *   medium      something popped open or is about to be destroyed: a long press, a destructive confirm
 *   rigid       a hard stop: Stop on a run
 *   soft        a drag snapping into a slot (no drag-reorder exists yet)
 *   success     the outcome of a task you were waiting for: a foreground run over ~5 s, a commit
 *   warning     a recoverable state: a rate limit, a full context, a pause
 *   error       a failed run or action
 * Never for streaming, typing, scrolling, hover or anything in the background.
 *
 * Rate limit: at most one non-selection haptic per 100 ms, so one action never buzzes twice.
 * A warning or an error carries news: only another warning or error holds it back.
 *
 * The success tap for a finished run is the one optional haptic: with Calm UI it asks the
 * flourish limits first (ADR 0066 slice 02). The rest answer Luka's own finger and never ask.
 */

import HAPTIC_MAP from "../craft/haptics.json";

export type HapticKind = "light" | "medium" | "rigid" | "soft" | "selection" | "success" | "warning" | "error";

export const HAPTIC_KINDS: HapticKind[] = ["light", "medium", "rigid", "soft", "selection", "success", "warning", "error"];

/** Impact strength for a few moments (0–1); the rest play at full strength. Send is a small thing leaving. */
const HAPTIC_INTENSITY: Partial<Record<string, number>> = { send: 0.7 };

/** No two non-selection haptics closer than this. */
export const HAPTIC_MIN_GAP_MS = 100;
/** A finished run only earns "success" when it took longer than this in the foreground. */
export const RUN_DONE_MIN_MS = 5_000;

let lastImpactAt = Number.NEGATIVE_INFINITY;
let lastAlertAt = Number.NEGATIVE_INFINITY;
const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Tests: forget the last haptic. */
export function resetHapticLimiter(): void {
  lastImpactAt = Number.NEGATIVE_INFINITY;
  lastAlertAt = Number.NEGATIVE_INFINITY;
}

/** Whether this haptic may play now; a non-selection one that may also starts the 100 ms gap. */
export function allowHaptic(kind: HapticKind, at: number = clock()): boolean {
  if (kind === "selection") return true;
  const alert = kind === "warning" || kind === "error";
  if (at - (alert ? lastAlertAt : lastImpactAt) < HAPTIC_MIN_GAP_MS) return false;
  lastImpactAt = at;
  if (alert) lastAlertAt = at;
  return true;
}

/** Named moments that play a haptic; the kind for each lives in `craft/haptics.json` (ADR 0048 A6). */
export type HapticEvent = keyof typeof HAPTIC_MAP;

export const HAPTIC_EVENTS = Object.keys(HAPTIC_MAP) as HapticEvent[];

/** The Craft Lab tries kinds live; null restores the saved map. Never persisted here. */
let overrides: Partial<Record<HapticEvent, HapticKind>> | null = null;

export function setHapticOverrides(next: Partial<Record<HapticEvent, HapticKind>> | null): void {
  overrides = next;
}

export function hapticKindFor(event: HapticEvent): HapticKind {
  return overrides?.[event] ?? (HAPTIC_MAP[event] as HapticKind);
}

interface MessageHandler {
  postMessage: (message: unknown) => Promise<unknown> | void;
}

type WebkitWindow = Window & { webkit?: { messageHandlers?: Record<string, MessageHandler | undefined> } };

function bridge(win: Window | undefined): MessageHandler | null {
  return (win as WebkitWindow | undefined)?.webkit?.messageHandlers?.lukaApp ?? null;
}

/** True when the page runs inside the iPhone app with the general app bridge. */
export function hasNativeApp(win: Window | undefined = typeof window === "undefined" ? undefined : window): boolean {
  return bridge(win) !== null;
}

function post(handler: MessageHandler, message: Record<string, unknown>): void {
  try {
    const res = handler.postMessage(message);
    if (res && typeof (res as Promise<unknown>).catch === "function") {
      (res as Promise<unknown>).catch(() => undefined);
    }
  } catch {
    // An old app build without the handler: haptics are a nicety, never an error.
  }
}

/** Plays a haptic when the native bridge is present; silently does nothing otherwise. */
export function haptic(
  kind: HapticKind,
  win: Window | undefined = typeof window === "undefined" ? undefined : window,
  opts: { intensity?: number; at?: number } = {}
): void {
  const handler = bridge(win);
  if (!handler) return;
  if (!allowHaptic(kind, opts.at)) return;
  post(handler, { cmd: "haptic", kind, ...(opts.intensity !== undefined ? { intensity: opts.intensity } : {}) });
}

/** Plays the haptic tuned for this moment. */
export function hapticFor(
  event: HapticEvent,
  win: Window | undefined = typeof window === "undefined" ? undefined : window
): void {
  haptic(hapticKindFor(event), win, { intensity: HAPTIC_INTENSITY[event] });
}

/**
 * Wakes the Taptic Engine for the haptic this moment will play (report 4.8: `prepare()` at
 * touch-down hides the bridge's latency). Call it on pointer down; the haptic itself plays on
 * commit. Costs nothing when it never comes.
 */
export function prepareHaptic(
  event: HapticEvent,
  win: Window | undefined = typeof window === "undefined" ? undefined : window
): void {
  const handler = bridge(win);
  if (!handler) return;
  post(handler, { cmd: "hapticPrepare", kind: hapticKindFor(event) });
}

/**
 * The haptic for a run that ended, or null for none (report 4.8). Success only when Luka was
 * waiting for it: the page was in front and the run took over ~5 s. A failure is "error";
 * a state he can recover from (rate limit, quota, full context, a pause) is "warning".
 */
export function runEndHaptic(input: { outcome: "done" | "failed"; runMs: number; foreground: boolean; recoverable?: boolean }): HapticEvent | null {
  if (!input.foreground) return null;
  if (input.outcome === "failed") return input.recoverable ? "run-warning" : "run-error";
  return input.runMs > RUN_DONE_MIN_MS ? "run-done" : null;
}
