// Adapter from the hub's mascot mood (deriveMascotMood) to the pixel buddy's
// inputs. The inputs mirror the Rive view model in design/mascot/rive:
//   state          enum MascotState
//   stateChanged   trigger: play the enter clip for the new state
//   reducedMotion  boolean: static pose per state, no loops or bursts
//
// Activity can flip states several times a second (a Grep, then a Read, then
// an Edit). The driver holds each state for a minimum time so the buddy does
// not twitch; the latest wanted state wins when the hold ends. A snag or a
// finished run shows at once.
import type { MascotState } from "../types.ts";
import type { MascotMood } from "./mascot.ts";

export const RIG_MIN_DWELL_MS = 700;
export const RIG_URGENT_STATES: readonly MascotState[] = ["dizzy", "celebrating"];

export interface RigInputs {
  state: MascotState;
  /** True when this update should fire the stateChanged trigger. */
  stateChanged: boolean;
  reducedMotion: boolean;
}

export interface RigDriver {
  /** The state the buddy shows. */
  shown: MascotState;
  /** When `shown` was applied (ms, any monotonic clock). */
  shownAt: number;
  /** The latest wanted state, waiting for the hold to end. */
  pending: MascotState | null;
}

export function createRigDriver(initial: MascotState, now: number): RigDriver {
  return { shown: initial, shownAt: now - RIG_MIN_DWELL_MS, pending: null };
}

export interface RigDriverStep {
  driver: RigDriver;
  /** Apply this now (fire stateChanged), or null to keep what shows. */
  apply: MascotState | null;
  /** Call step again after this many ms to apply a pending state, or null. */
  retryInMs: number | null;
}

/** Feed the latest wanted state; returns what to apply now and when to check again. */
export function stepRigDriver(
  driver: RigDriver,
  wanted: MascotState,
  now: number,
  minDwellMs = RIG_MIN_DWELL_MS
): RigDriverStep {
  if (wanted === driver.shown) {
    return { driver: { ...driver, pending: null }, apply: null, retryInMs: null };
  }
  const held = now - driver.shownAt;
  if (held >= minDwellMs || RIG_URGENT_STATES.includes(wanted)) {
    return { driver: { shown: wanted, shownAt: now, pending: null }, apply: wanted, retryInMs: null };
  }
  return { driver: { ...driver, pending: wanted }, apply: null, retryInMs: minDwellMs - held };
}

/** The buddy's inputs for a mood. `previous` is the state already showing, if any. */
export function rigInputsFromMood(
  mood: Pick<MascotMood, "state">,
  opts: { previous: MascotState | null; reducedMotion: boolean }
): RigInputs {
  return {
    state: mood.state,
    // A first mount shows the state without the enter clip, and reduced
    // motion never plays it.
    stateChanged: opts.previous !== null && opts.previous !== mood.state && !opts.reducedMotion,
    reducedMotion: opts.reducedMotion
  };
}

/** The canvas size for a sprite box: whole multiples of the 32 px art, centred in the box. */
export function rigDisplaySize(size: number): { px: number; offset: number } {
  const scale = Math.max(1, Math.round(size / 32));
  const px = scale * 32;
  return { px, offset: Math.floor((size - px) / 2) };
}

/**
 * Crisp scaling only when every art pixel covers a whole number of device
 * pixels. Below 1:1 (a 32 px buddy on a 1x screen) or at fractional ratios
 * (1.25x, 1.5x screens) nearest-neighbour drops or doubles rows unevenly,
 * and a 1 px move then flickers; a smooth resample stays steady.
 */
export function rigImageRendering(px: number, devicePixelRatio: number): "pixelated" | "auto" {
  const ratio = (px * devicePixelRatio) / 64;
  return ratio >= 1 && Math.abs(ratio - Math.round(ratio)) < 1e-6 ? "pixelated" : "auto";
}
