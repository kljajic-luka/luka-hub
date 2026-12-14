// Soot's life at rest (ADR 0066 decision 4, slice 07): the poses and the numbers of the approved
// mock, Board 1 Idle C (docs/ideas/2026-12-13-calm-and-fun/calm-and-fun-01.html, `idleFrame` and
// `ambient`). Each pose is named the way the mock draws it, as arguments to `soot()` in
// design/mascot/v2/soot.mjs, so the art is the mock's own.
//
// Erasable TypeScript only and no imports: design/mascot/v2/build-rig.mjs reads this file to cut
// the parts, and apps/web/test/idleLife.test.ts replays the mock's script against it.

/** One tick of the shared clock (rig/motion.ts TICK_MS). Every number below is a multiple of it or is rounded up to one. */
export const IDLE_TICK_MS = 125;

export const IDLE_TIMING = {
  /** The first blink, then one every 3 to 7 s, counted from the start of the last. */
  firstBlinkMs: 3800,
  blinkGapMs: [3000, 7000],
  /** Lids half, shut, half: one tick each. */
  blinkTicks: 3,
  /** The first glance, then one every 20 to 40 s. The eyes look left for 1.5 s. */
  firstGlanceMs: 26_500,
  glanceGapMs: [20_000, 40_000],
  glanceMs: 1500,
  /** The first fidget, then one every 2 to 4 minutes. Each is 10 ticks, 1.25 s. */
  firstFidgetMs: 145_000,
  fidgetGapMs: [120_000, 240_000],
  fidgetTicks: 10,
  /** A breath: one pixel taller for 750 ms in every 6 s. */
  breathEveryMs: 6000,
  breathMs: 750,
  /** Asleep after 10 idle minutes, or 3 between 23:00 and 06:00 local time. */
  sleepAfterMs: 600_000,
  sleepAfterNightMs: 180_000,
  nightFromHour: 23,
  nightToHour: 6,
  /** Asleep, a Z drifts up in the first 24 ticks of every 80 (10 s). */
  sleepCycleTicks: 80,
  sleepZTicks: 24,
  /** The eyes follow the pointer inside this radius, read at most this often (CSS pixels, ms). */
  cursorRadiusPx: 120,
  cursorDeadPx: 9,
  cursorEveryMs: 250
} as const;

/** The eight fidgets, in the mock's order. The names are the flourish limits' variants. */
export const FIDGETS = ["tuft", "stretch", "yawn", "look-up", "scratch", "sway", "hop", "wave"] as const;
export type Fidget = (typeof FIDGETS)[number];

/** What the mock calls each one (its "Try a fidget" list). */
export const FIDGET_LABELS: Record<Fidget, string> = {
  tuft: "Tuft wiggle",
  stretch: "Stretch",
  yawn: "Yawn",
  "look-up": "Look up",
  scratch: "Scratch",
  sway: "Sway",
  hop: "Little hop",
  wave: "Wave"
};

export type SootHands = "low" | "step" | "rest" | "wave1" | "wave2" | "cheer";
export type SootEyes = "open" | "half" | "blink" | "happy";

/** One drawn frame: `soot()`'s arguments, where the whole character stands, and the sleep Z. */
export interface IdlePose {
  a: number;
  b: number;
  tufts: "up" | "droop";
  hands: SootHands;
  eyes: SootEyes;
  eyeDx: number;
  eyeDy: number;
  /** The whole character, in art pixels: right and up. */
  x: number;
  y: number;
  /** The Z's step, 0 to 7, or null. */
  z: number | null;
}

export const REST_POSE: IdlePose = { a: 12, b: 10.5, tufts: "up", hands: "low", eyes: "open", eyeDx: 0, eyeDy: 0, x: 0, y: 0, z: null };
/** The breath: half a unit taller, which the grid draws as one pixel. */
export const BREATH_B = 11;
/** Asleep: sitting, eyes shut. */
export const SLEEP_POSE: IdlePose = { ...REST_POSE, a: 13.5, b: 8.5, hands: "rest", eyes: "blink" };

const PULSE = [0, 1, 2, 3, 3, 3, 3, 2, 1, 0] as const;
const SWAY_X = [0, 1, 1, 2, 1, 0, -1, -2, -1, 0] as const;
const HOP_Y = [0, 0, 2, 4, 5, 5, 3, 1, 0, 0] as const;

/** A fidget's pose on tick `g` (0 to 9), as the mock draws it. */
export function fidgetPose(fidget: Fidget, g: number): IdlePose {
  const pulse = PULSE[g] ?? 0;
  const a = g % 4 < 2;
  const base = REST_POSE;
  switch (fidget) {
    case "tuft":
      return { ...base, tufts: a ? "droop" : "up", eyeDy: -1 };
    case "stretch":
      return { ...base, a: 11.5, b: 10.5 + pulse * 0.5, hands: "cheer", eyes: "happy" };
    case "yawn":
      return { ...base, eyes: pulse > 1 ? "blink" : "half", hands: "rest", b: 10.5 + pulse * 0.5 };
    case "look-up":
      return { ...base, eyeDy: -2, eyeDx: a ? 0 : 1 };
    case "scratch":
      return { ...base, eyeDx: 2, hands: a ? "wave1" : "wave2", tufts: a ? "droop" : "up" };
    case "sway":
      return { ...base, eyeDx: a ? 1 : -1, hands: "step", x: SWAY_X[g] ?? 0 };
    case "hop":
      return { ...base, hands: "cheer", eyes: "happy", y: HOP_Y[g] ?? 0 };
    case "wave":
      return { ...base, hands: a ? "wave2" : "wave1", eyes: "happy" };
  }
}

/** The lids on tick `b` of a blink, or open once it is over. */
export function blinkEyes(b: number): SootEyes {
  return b === 0 || b === 2 ? "half" : b === 1 ? "blink" : "open";
}

/** The Z on tick `t` of the sleep cycle: two Zs, the second cut short, then still. */
export function sleepZ(t: number): number | null {
  return t < IDLE_TIMING.sleepZTicks && t % 20 < 8 ? t % 20 : null;
}

/** Where the Z's top-left pixel is on step `u`, in art pixels on Soot's 32 grid. */
export function zPlace(u: number): { x: number; y: number } {
  return { x: 29 + Math.floor(u / 3), y: 11 - u };
}

/** The key of a body with its hands: what the builder cuts once. */
export const baseKey = (p: Pick<IdlePose, "a" | "b" | "tufts" | "hands">): string => `${p.a}:${p.b}:${p.tufts}:${p.hands}`;

/** Every body with hands that Idle C draws. */
export function idleBases(): Pick<IdlePose, "a" | "b" | "tufts" | "hands">[] {
  const seen = new Map<string, Pick<IdlePose, "a" | "b" | "tufts" | "hands">>();
  const add = (p: IdlePose) => seen.set(baseKey(p), { a: p.a, b: p.b, tufts: p.tufts, hands: p.hands });
  add(REST_POSE);
  add({ ...REST_POSE, b: BREATH_B });
  add(SLEEP_POSE);
  for (const fidget of FIDGETS) for (let g = 0; g < IDLE_TIMING.fidgetTicks; g += 1) add(fidgetPose(fidget, g));
  return [...seen.values()];
}

export const IDLE_EYES: readonly SootEyes[] = ["open", "half", "blink", "happy"];
