// Motion spec for the pixel buddy, shared by the TS renderer (renderer.ts) and
// the Rive project generator (design/mascot/rive/tools/build-rml.mjs).
//
// Erasable TypeScript only (no enums, namespaces or parameter properties):
// Node imports this file directly with type stripping.
//
// The art is Soot v2 (design/mascot/v2, ADR 0049), drawn on a 32 grid and placed
// at 2x, so one art pixel is 2 x 2 rig pixels.
//
// Units: frames at 60 fps and whole pixels on the 64 x 64 art grid. Every key
// is a hold key: a value lasts until the next key, so nothing is resampled
// between frames and the art never lands on a half pixel.

export const RIG_STATES = [
  "idle",
  "thinking",
  "typing",
  "terminal",
  "searching",
  "waiting",
  "celebrating",
  "dizzy",
  // A long run: it sits down and only blinks (ADR 0048 decision 7).
  "sitting"
] as const;
export type RigState = (typeof RIG_STATES)[number];

export const FPS = 60;
export const FRAME_MS = 1000 / FPS;

// --- the shared clock's grid (ADR 0066 slice 03) -------------------------------------
// With Calm UI on, every buddy draws on one 8 fps clock. A tick is 125 ms, 7.5 of the frames
// above, and every key sits on a tick, so a short key (a 2-frame half blink) can't fall
// between two draws and vanish.
export const TICK_MS = 125;
export const TICK_FRAMES = 7.5;

/** Moves hold keys to the nearest tick. Each key keeps at least one tick to itself. */
export function snapKeys<K extends readonly [number, unknown]>(keys: readonly K[]): K[] {
  let at = -1;
  return keys.map(([frame, value]) => {
    at = Math.max(at + 1, Math.round(frame / TICK_FRAMES));
    return [at * TICK_FRAMES, value] as unknown as K;
  });
}

/** A clip's length on the grid: long enough for its last key to show. */
export function snapLength(duration: number, lists: readonly (readonly (readonly [number, unknown])[])[], loop: boolean): number {
  const last = Math.max(0, ...lists.map((keys) => keys[keys.length - 1]?.[0] ?? 0));
  // A loop's last key is its rest value, the same as its first, so the wrap can stand in for it.
  return Math.max(Math.round(duration / TICK_FRAMES) * TICK_FRAMES, last + (loop ? 0 : TICK_FRAMES));
}

export function snapTracks(tracks: Tracks): Tracks {
  return Object.fromEntries(Object.entries(tracks).map(([name, keys]) => [name, snapKeys(keys as readonly Key[])]));
}

/**
 * Channels a clip can key. Offsets are added to the part's rest position.
 * body.squash: the body's height change in pixels about the ground line
 *   (-1 = one pixel shorter). The renderer cuts the body at BODY_CUT_Y and
 *   moves the upper slice, so the outline stays two pixels thick elsewhere.
 * fx.N: visibility (1 shown, 0 hidden) of the state's Nth effect piece.
 * keys.l / keys.r: typing key lights (1 lit, 0 pressed).
 */
export type Channel =
  | "body.squash"
  | "face.x"
  | "face.y"
  | "handL.x"
  | "handL.y"
  | "handR.x"
  | "handR.y"
  | "rig.x"
  | "rig.y"
  | "fx.x"
  | "fx.y"
  | "keys.l"
  | "keys.r"
  | `fx.${number}`;

export type Key = readonly [frame: number, value: number];
export type EyeFrame = "open" | "half" | "line";
export type EyeKey = readonly [frame: number, eye: EyeFrame];
export type Tracks = Partial<Record<Channel, readonly Key[]>>;

/** How a state's effect pieces show over time; expanded by fxTracks(). */
export type FxPattern =
  | { kind: "still" }
  /** Pieces appear one by one, left to right, then all clear (waiting dots). */
  | { kind: "sequence"; step: number; hold: number; gap: number }
  /** Each piece blinks off once per period, at its own pseudo-random time. */
  | { kind: "twinkle"; period: number; off: number }
  /** Pieces blink off in turn, like a light running around a ring. */
  | { kind: "chase"; step: number; off: number };

export interface Clip {
  duration: number;
  loop: boolean;
  tracks: Tracks;
  eyes?: readonly EyeKey[];
  fx?: FxPattern;
}

/** Rows above this line move when the body squashes or stretches. */
export const BODY_CUT_Y = 40;

/** Bodies, hands and eyes stay at rest unless a clip keys them. */
export const REST: Readonly<Record<string, number>> = { "keys.l": 1, "keys.r": 1 };
export const restValue = (channel: string): number => (channel.startsWith("fx.") && channel !== "fx.x" && channel !== "fx.y" ? 1 : (REST[channel] ?? 0));

// --- state change -------------------------------------------------------------
// Anticipation, stretch and settle, about 200 ms. The new art shows from the
// first frame; hands follow the body a frame or two late.
const ENTER_TRACKS: Tracks = {
  "body.squash": [[0, -1], [4, 1], [8, -1], [12, 0]],
  "face.y": [[0, 1], [4, -1], [8, 1], [12, 0]],
  "handL.y": [[0, 0], [2, 1], [6, -1], [10, 0]],
  "handR.y": [[0, 0], [3, 1], [7, -1], [11, 0]]
};
export const ENTER_FRAMES = 14;
/** Effect pieces pop in during the enter clip, nearest the body first. */
export const FX_REVEAL = { start: 2, step: 2 } as const;

// --- loops ------------------------------------------------------------------------
// Breathing: the top of the body sinks one pixel, the eyes follow 6 frames late.
const breathe = (start: number, length: number): Tracks => ({
  "body.squash": [[0, 0], [start, -1], [start + length, 0]],
  "face.y": [[0, 0], [start + 6, 1], [start + length + 6, 0]]
});

// Detached mittens float a pixel, out of step with each other.
const floatHands = (l: number, r: number, length: number): Tracks => ({
  "handL.y": [[0, 0], [l, -1], [l + length, 0]],
  "handR.y": [[0, 0], [r, -1], [r + length, 0]]
});

export const LOOPS: Record<RigState, Clip> = {
  idle: {
    duration: 144,
    loop: true,
    tracks: { ...breathe(60, 36), ...floatHands(30, 48, 50) },
    fx: { kind: "still" }
  },
  thinking: {
    duration: 192,
    loop: true,
    tracks: {
      ...breathe(72, 40),
      // A finger taps the chin twice; the thought spark drifts up a pixel.
      "handR.y": [[0, 0], [120, -1], [128, 0], [136, -1], [144, 0]],
      "fx.y": [[0, 0], [40, -1], [112, 0]]
    },
    fx: { kind: "still" }
  },
  typing: {
    duration: 96,
    loop: true,
    tracks: {
      ...breathe(48, 30),
      // The mittens tap in turn, a pixel down and back.
      "handL.y": [[0, 0], [6, 1], [11, 0], [30, 1], [34, 0], [60, 1], [65, 0], [80, 1], [84, 0]],
      "handR.y": [[0, 0], [16, 1], [21, 0], [42, 1], [47, 0], [70, 1], [74, 0], [88, 1], [92, 0]]
    },
    fx: { kind: "still" }
  },
  terminal: {
    duration: 120,
    loop: true,
    tracks: { ...breathe(54, 34), ...floatHands(24, 40, 44) },
    // Sparks crackle; the pieces are listed left to right.
    fx: { kind: "twinkle", period: 120, off: 6 }
  },
  searching: {
    duration: 216,
    loop: true,
    tracks: {
      ...breathe(90, 40),
      // Eyes scan left, centre, right, centre.
      "face.x": [[0, 0], [30, -2], [78, 0], [108, 2], [156, 0]],
      ...floatHands(60, 140, 40)
    },
    fx: { kind: "chase", step: 18, off: 10 }
  },
  waiting: {
    duration: 180,
    loop: true,
    tracks: { ...breathe(80, 50), ...floatHands(40, 100, 60) },
    fx: { kind: "sequence", step: 20, hold: 50, gap: 40 }
  },
  celebrating: {
    duration: 72,
    loop: true,
    tracks: {
      // Crouch, hop two pixels, land with a squash. Effects stay put.
      "body.squash": [[0, -1], [6, 1], [20, 0], [30, -1], [36, 0]],
      "face.y": [[0, 1], [6, -1], [20, 0], [30, 1], [36, 0]],
      "rig.y": [[0, 0], [6, -1], [10, -2], [20, -1], [26, 0]],
      "handL.y": [[0, 0], [8, -1], [24, 1], [32, 0]],
      "handR.y": [[0, 0], [9, -1], [25, 1], [33, 0]]
    },
    fx: { kind: "twinkle", period: 72, off: 8 }
  },
  dizzy: {
    duration: 96,
    loop: true,
    tracks: {
      // Sway one pixel each way; stars and hands lag behind the body.
      "rig.x": [[0, 0], [12, -1], [36, 0], [60, 1], [84, 0]],
      "fx.x": [[0, 0], [16, -1], [40, 0], [64, 1], [88, 0]],
      "handL.y": [[0, 0], [20, 1], [44, 0]],
      "handR.y": [[0, 0], [68, 1], [92, 0]]
    },
    fx: { kind: "chase", step: 12, off: 8 }
  },
  sitting: {
    // One slow breath every six seconds and nothing else: progress lives in the status text.
    duration: 360,
    loop: true,
    tracks: breathe(150, 70),
    fx: { kind: "still" }
  }
};

/** No ambient burst outlasts this (ADR 0066, WCAG 2.2.2). */
export const BURST_FRAMES = 5 * FPS;
/** States where an agent is at work: their loop says so and plays for as long as it is true. */
export const WORKING_STATES: readonly RigState[] = ["thinking", "typing", "terminal", "searching", "sitting"];

/**
 * On the shared clock, how long a state's loop plays: nothing at rest, whole loops within one
 * burst for news (a question, a failure), then the still pose, which says the same.
 */
export function loopPlayFrames(state: RigState, loopLength: number): number {
  if (WORKING_STATES.includes(state)) return Number.POSITIVE_INFINITY;
  // A finish is one clip the flourish limits allow (idleSpec.ts `finishPose`), never a loop.
  if (state === "idle" || state === "celebrating") return 0;
  return Math.floor(BURST_FRAMES / loopLength) * loopLength;
}

export const ENTER: Clip = { duration: ENTER_FRAMES, loop: false, tracks: ENTER_TRACKS };

// --- blinks -----------------------------------------------------------------------
// Waits are picked at random by weight; most blinks are single, one in five is
// a double. No blinks while celebrating or dizzy (their eyes are drawn shut or
// spinning) or with reduced motion.
export const BLINK_WAITS: readonly (readonly [frames: number, weight: number])[] = [
  [120, 2],
  [200, 3],
  [320, 2]
];
export const BLINK_SINGLE: readonly EyeKey[] = [[0, "open"], [2, "half"], [4, "line"], [7, "half"], [9, "open"]];
export const BLINK_DOUBLE: readonly EyeKey[] = [
  ...BLINK_SINGLE,
  [14, "half"],
  [16, "line"],
  [19, "half"],
  [21, "open"]
];
export const BLINK_SLOW: readonly EyeKey[] = [
  [0, "open"],
  [4, "half"],
  [8, "line"],
  [14, "half"],
  [18, "open"]
];
export const BLINK_CLIPS = [
  { eyes: BLINK_SINGLE, duration: 10, weight: 4 },
  { eyes: BLINK_DOUBLE, duration: 24, weight: 1 }
] as const;
export const BLINK_SLOW_CLIP = { eyes: BLINK_SLOW, duration: 20 } as const;

export interface BlinkClip {
  eyes: readonly EyeKey[];
  duration: number;
}
const T = TICK_FRAMES;
/** The same blinks on the 8 fps clock: the lids are down for one tick, so a blink is two draws. */
export const TICK_BLINKS: Record<"single" | "double" | "slow", BlinkClip> = {
  single: { eyes: [[0, "line"], [T, "open"]], duration: 2 * T },
  double: { eyes: [[0, "line"], [T, "open"], [2 * T, "line"], [3 * T, "open"]], duration: 4 * T },
  slow: { eyes: [[0, "half"], [T, "line"], [3 * T, "half"], [4 * T, "open"]], duration: 5 * T }
};

// --- gaze ---------------------------------------------------------------------------
// The pack's glance frames are the open eyes moved two pixels (rig/eyes/
// glance_*), so a look is an eye offset, not new art.
export type Gaze = "centre" | "left" | "right" | "up";
export const GAZE_OFFSET: Record<Gaze, readonly [x: number, y: number]> = {
  centre: [0, 0],
  left: [-2, 0],
  right: [2, 0],
  up: [0, -2]
};
/** States whose eyes wander on their own when the host does not set a gaze. */
export const GAZE_WANDER_STATES: readonly RigState[] = ["idle", "waiting"];
/** States that accept a gaze at all (the rest have their own eye motion). */
export const GAZE_STATES: readonly RigState[] = ["idle", "thinking", "typing", "terminal", "waiting"];
export const GAZE_WANDER = {
  /** Frames looking somewhere, then frames back at centre. */
  look: [40, 100],
  centre: [150, 420],
  targets: ["left", "right", "up", "left", "right"] as readonly Gaze[]
} as const;

// --- boop -----------------------------------------------------------------------------
// Played on press: a hard squash with a squint, then a bounce. Adds to the
// state's own motion and restarts if pressed again.
export const BOOP: Clip = {
  duration: 22,
  loop: false,
  tracks: {
    "body.squash": [[0, -2], [5, 1], [10, -1], [14, 0]],
    "face.y": [[0, 2], [5, -1], [10, 1], [14, 0]],
    "handL.x": [[0, -1], [5, 0]],
    "handR.x": [[0, 1], [5, 0]],
    "handL.y": [[0, 1], [6, -1], [12, 0]],
    "handR.y": [[0, 1], [7, -1], [13, 0]]
  },
  eyes: [[0, "half"], [2, "line"], [10, "half"], [13, "open"]]
};

// --- mood and idle moments ------------------------------------------------------------
export type MomentKind = "sigh" | "settle" | "wave";

export const SIGH_CLIP: Clip = {
  duration: 56,
  loop: false,
  tracks: {
    "body.squash": [[0, 0], [8, -1], [34, -1], [52, 0]],
    "face.y": [[0, 0], [12, 1], [38, 1], [54, 0]]
  }
};

export const SETTLE_CLIP: Clip = {
  duration: 14,
  loop: false,
  tracks: {
    "body.squash": [[0, 0], [4, -1], [10, 0]],
    "handL.y": [[0, 0], [6, 1], [12, 0]],
    "handR.y": [[0, 0], [7, 1], [13, 0]]
  }
};

export const WAVE_CLIP: Clip = {
  duration: 30,
  loop: false,
  tracks: {
    "handR.y": [[0, 0], [4, -2], [10, -1], [16, -2], [22, -1], [28, 0]],
    "handR.x": [[0, 0], [4, 1], [10, 0], [16, 1], [22, 0]]
  }
};

export const MOMENT_CLIPS: Record<MomentKind, Clip> = {
  sigh: SIGH_CLIP,
  settle: SETTLE_CLIP,
  wave: WAVE_CLIP
};

// --- sampling -----------------------------------------------------------------------------

/** Value of a hold-keyed track at a frame (keys sorted by frame). */
export function sampleKeys(keys: readonly Key[] | undefined, frame: number, fallback: number): number {
  if (!keys || keys.length === 0) return fallback;
  let value = keys[0]![1];
  for (const [f, v] of keys) {
    if (f > frame) break;
    value = v;
  }
  return value;
}

export function sampleEyes(keys: readonly EyeKey[] | undefined, frame: number): EyeFrame {
  if (!keys || keys.length === 0) return "open";
  let value: EyeFrame = keys[0]![1];
  for (const [f, v] of keys) {
    if (f > frame) break;
    value = v;
  }
  return value;
}

/** The first key frame after `frame` in any of the key lists, or null. */
export function nextKeyFrame(lists: readonly (readonly (readonly [number, unknown])[] | undefined)[], frame: number): number | null {
  let best: number | null = null;
  for (const keys of lists) {
    for (const [f] of keys ?? []) {
      if (f > frame && (best === null || f < best)) best = f;
    }
  }
  return best;
}

/** Deterministic 0..1 noise so twinkles look random but repeat exactly. */
function hash01(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Visibility keys for each effect piece. `count` pieces are listed left to
 * right; `revealOrder` lists them nearest the body first and drives the
 * enter pop-in.
 */
export function fxTracks(pattern: FxPattern | undefined, count: number): Record<`fx.${number}`, readonly Key[]> {
  const out: Record<`fx.${number}`, readonly Key[]> = {};
  if (!pattern || pattern.kind === "still") return out;
  for (let i = 0; i < count; i++) {
    if (pattern.kind === "sequence") {
      const on = i * pattern.step;
      const clear = (count - 1) * pattern.step + pattern.hold;
      out[`fx.${i}`] = [[0, 0], [on, 1], [clear, 0]];
    } else if (pattern.kind === "twinkle") {
      const at = 1 + Math.floor(hash01(i + 1) * (pattern.period - pattern.off - 1));
      out[`fx.${i}`] = [[0, 1], [at, 0], [at + pattern.off, 1]];
    } else {
      const at = i * pattern.step + 1;
      out[`fx.${i}`] = [[0, 1], [at, 0], [at + pattern.off, 1]];
    }
  }
  return out;
}

/** Loop length for an effect pattern that needs more time than the state loop. */
export function fxLoopFrames(pattern: FxPattern | undefined, count: number): number {
  if (!pattern) return 0;
  if (pattern.kind === "sequence") return (count - 1) * pattern.step + pattern.hold + pattern.gap;
  if (pattern.kind === "chase") return count * pattern.step + pattern.off + 1;
  if (pattern.kind === "twinkle") return pattern.period;
  return 0;
}

/**
 * Enter keys for the effect pieces: they pop in nearest the body first
 * (`revealOrder`), except a sequence, which starts empty and builds up in
 * its loop.
 */
export function fxEnterTracks(pattern: FxPattern | undefined, revealOrder: readonly number[]): Record<`fx.${number}`, readonly Key[]> {
  const out: Record<`fx.${number}`, readonly Key[]> = {};
  revealOrder.forEach((piece, rank) => {
    const at = FX_REVEAL.start + rank * FX_REVEAL.step;
    out[`fx.${piece}`] = pattern?.kind === "sequence" ? [[0, 0]] : [[0, 0], [at, 1]];
  });
  return out;
}

/** Enter clip length: the body settle, or longer if many pieces pop in. */
export function enterFrames(pattern: FxPattern | undefined, fxCount: number): number {
  if (pattern?.kind === "sequence") return ENTER_FRAMES;
  return Math.max(ENTER_FRAMES, FX_REVEAL.start + fxCount * FX_REVEAL.step);
}

/** Pick an entry by weight with a 0..1 random number. */
export function pickWeighted<T>(items: readonly (readonly [T, number])[], r: number): T {
  const total = items.reduce((sum, [, w]) => sum + w, 0);
  let acc = 0;
  for (const [item, w] of items) {
    acc += w / total;
    if (r < acc) return item;
  }
  return items[items.length - 1]![0];
}
