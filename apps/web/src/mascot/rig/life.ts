// Pure, seeded idle-life director for the pixel buddy.
// Drives organic blink gaps (4-9 s, 1 in 8 a 12-16 s pause, 1 in 8 double blink)
// and an idle behaviour shuffle bag (6-14 s idle, 10-20 s working) so the buddy
// feels alive without ever repeating the same behaviour twice in a row.

import type { Gaze, RigState } from "./motion.ts";

export type IdleBehaviour =
  | "blink"
  | "double_blink"
  | "slow_blink"
  | "gaze_left"
  | "gaze_right"
  | "gaze_up"
  | "sigh"
  | "settle";

export const ALL_IDLE_BEHAVIOURS: readonly IdleBehaviour[] = [
  "blink",
  "double_blink",
  "slow_blink",
  "gaze_left",
  "gaze_right",
  "gaze_up",
  "sigh",
  "settle"
];

/** Idle behaviour sets by state: states with custom eyes/hands omit conflicting behaviours. */
export function behavioursForState(state: RigState): readonly IdleBehaviour[] {
  if (state === "celebrating" || state === "dizzy") return [];
  // Sitting through a long run: slow blinks only, no looking around.
  if (state === "sitting") return ["slow_blink"];
  if (state === "searching") {
    return ["blink", "double_blink", "slow_blink", "sigh", "settle"];
  }
  if (state === "typing") {
    return ["blink", "double_blink", "slow_blink", "gaze_left", "gaze_right", "gaze_up", "sigh"];
  }
  return ALL_IDLE_BEHAVIOURS;
}

/** Deterministic Mulberry32 PRNG for testable, repeatable idle timing. */
export function createSeededRandom(seed = 0x5f3759df): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BlinkSchedule {
  gapFrames: number;
  double: boolean;
}

/**
 * Picks the next organic blink gap and whether it is a double blink:
 * - Gap: 4-9 s (240-540 frames at 60 fps), with 1 in 8 a 12-16 s pause (720-960 frames).
 * - Kind: 1 in 8 a double blink, 7 in 8 a single blink.
 */
export function nextBlinkSchedule(random: () => number): BlinkSchedule {
  const longPause = random() < 1 / 8;
  const [minF, maxF] = longPause ? [720, 960] : [240, 540];
  const gapFrames = Math.round(minF + random() * (maxF - minF));
  const double = random() < 1 / 8;
  return { gapFrames, double };
}

/** Gap between idle-bag behaviours: 6-14 s while idle, 10-20 s while working. */
export function nextBehaviourGapFrames(state: RigState, random: () => number): number {
  const isIdle = state === "idle";
  const [minF, maxF] = isIdle ? [360, 840] : [600, 1200];
  return Math.round(minF + random() * (maxF - minF));
}

export interface ShuffleBag<T> {
  items: readonly T[];
  remaining: T[];
  lastPicked: T | null;
}

export function createShuffleBag<T>(items: readonly T[], random: () => number): ShuffleBag<T> {
  return refillBag({ items, remaining: [], lastPicked: null }, random);
}

function refillBag<T>(bag: ShuffleBag<T>, random: () => number): ShuffleBag<T> {
  if (bag.items.length === 0) {
    return { ...bag, remaining: [] };
  }
  const pool = [...bag.items];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  // Avoid repeating the previous pick across the refill boundary when multiple items exist.
  if (pool.length > 1 && bag.lastPicked !== null && pool[0] === bag.lastPicked) {
    const swapIdx = 1 + Math.floor(random() * (pool.length - 1));
    const tmp = pool[0]!;
    pool[0] = pool[swapIdx]!;
    pool[swapIdx] = tmp;
  }
  return { ...bag, remaining: pool };
}

export function drawFromShuffleBag<T>(
  bag: ShuffleBag<T>,
  random: () => number
): { item: T | null; bag: ShuffleBag<T> } {
  if (bag.items.length === 0) return { item: null, bag };
  const ready = bag.remaining.length === 0 ? refillBag(bag, random) : bag;
  const [first, ...rest] = ready.remaining;
  if (first === undefined) return { item: null, bag: ready };
  return {
    item: first,
    bag: {
      items: ready.items,
      remaining: rest,
      lastPicked: first
    }
  };
}

export interface GazeHoldRange {
  minFrames: number;
  maxFrames: number;
}

export const IDLE_GAZE_HOLD: GazeHoldRange = { minFrames: 45, maxFrames: 100 };

export function gazeFromBehaviour(b: IdleBehaviour): Gaze | null {
  if (b === "gaze_left") return "left";
  if (b === "gaze_right") return "right";
  if (b === "gaze_up") return "up";
  return null;
}

export interface LifeDirectorState {
  state: RigState;
  reducedMotion: boolean;
  enabled: boolean;
  bag: ShuffleBag<IdleBehaviour>;
  nextBlinkFrame: number;
  nextBehaviourFrame: number;
  gazeUntilFrame: number | null;
  activeGaze: Gaze;
  lastBehaviour: IdleBehaviour | null;
}

export interface LifeTickEvent {
  blink?: "single" | "double" | "slow";
  moment?: "sigh" | "settle";
  gaze?: Gaze;
  behaviour?: IdleBehaviour;
}

export function createLifeDirector(
  state: RigState,
  opts: { frame?: number; reducedMotion?: boolean; enabled?: boolean; random?: () => number } = {}
): LifeDirectorState {
  const random = opts.random ?? Math.random;
  const frame = opts.frame ?? 0;
  const reducedMotion = Boolean(opts.reducedMotion);
  const enabled = opts.enabled ?? true;
  const items = behavioursForState(state);
  const blink = nextBlinkSchedule(random);
  return {
    state,
    reducedMotion,
    enabled,
    bag: createShuffleBag(items, random),
    nextBlinkFrame: frame + blink.gapFrames,
    nextBehaviourFrame: frame + nextBehaviourGapFrames(state, random),
    gazeUntilFrame: null,
    activeGaze: "centre",
    lastBehaviour: null
  };
}

export function resetLifeForState(
  prev: LifeDirectorState,
  nextState: RigState,
  frame: number,
  random: () => number
): LifeDirectorState {
  const items = behavioursForState(nextState);
  const blink = nextBlinkSchedule(random);
  return {
    ...prev,
    state: nextState,
    bag: createShuffleBag(items, random),
    nextBlinkFrame: frame + blink.gapFrames,
    nextBehaviourFrame: frame + nextBehaviourGapFrames(nextState, random),
    gazeUntilFrame: null,
    activeGaze: "centre"
  };
}

export function stepLifeDirector(
  director: LifeDirectorState,
  frame: number,
  random: () => number
): { director: LifeDirectorState; event: LifeTickEvent | null } {
  if (director.reducedMotion || !director.enabled) {
    return { director, event: null };
  }

  let next = director;
  let event: LifeTickEvent | null = null;

  if (next.gazeUntilFrame !== null && frame >= next.gazeUntilFrame) {
    next = { ...next, activeGaze: "centre", gazeUntilFrame: null };
    event = { ...(event ?? {}), gaze: "centre" };
  }

  if (frame >= next.nextBlinkFrame) {
    const sched = nextBlinkSchedule(random);
    next = { ...next, nextBlinkFrame: frame + sched.gapFrames };
    if (next.state !== "celebrating" && next.state !== "dizzy") {
      event = { ...(event ?? {}), blink: sched.double ? "double" : "single" };
    }
  }

  if (frame >= next.nextBehaviourFrame) {
    const gap = nextBehaviourGapFrames(next.state, random);
    if (next.bag.items.length > 0) {
      const drawn = drawFromShuffleBag(next.bag, random);
      next = {
        ...next,
        bag: drawn.bag,
        nextBehaviourFrame: frame + gap,
        lastBehaviour: drawn.item ?? next.lastBehaviour
      };
      if (drawn.item) {
        event = { ...(event ?? {}), behaviour: drawn.item };
        if (drawn.item === "blink") {
          event.blink = "single";
          const sched = nextBlinkSchedule(random);
          next = { ...next, nextBlinkFrame: frame + sched.gapFrames };
        } else if (drawn.item === "double_blink") {
          event.blink = "double";
          const sched = nextBlinkSchedule(random);
          next = { ...next, nextBlinkFrame: frame + sched.gapFrames };
        } else if (drawn.item === "slow_blink") {
          event.blink = "slow";
          const sched = nextBlinkSchedule(random);
          next = { ...next, nextBlinkFrame: frame + sched.gapFrames };
        } else if (drawn.item === "sigh") {
          event.moment = "sigh";
        } else if (drawn.item === "settle") {
          event.moment = "settle";
        } else {
          const gazeTarget = gazeFromBehaviour(drawn.item);
          if (gazeTarget) {
            const hold = Math.round(
              IDLE_GAZE_HOLD.minFrames +
                random() * (IDLE_GAZE_HOLD.maxFrames - IDLE_GAZE_HOLD.minFrames)
            );
            next = { ...next, activeGaze: gazeTarget, gazeUntilFrame: frame + hold };
            event.gaze = gazeTarget;
          }
        }
      }
    } else {
      next = { ...next, nextBehaviourFrame: frame + gap };
    }
  }

  return { director: next, event };
}

export function nextLifeEventFrame(director: LifeDirectorState): number | null {
  if (director.reducedMotion || !director.enabled) return null;
  const candidates = [director.nextBlinkFrame, director.nextBehaviourFrame];
  if (director.gazeUntilFrame !== null) candidates.push(director.gazeUntilFrame);
  return Math.min(...candidates);
}
