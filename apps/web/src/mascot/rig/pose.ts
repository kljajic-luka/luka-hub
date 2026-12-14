// Pure pose evaluation for the pixel buddy: given where the timelines are,
// which parts to draw and where. No DOM here, so tests can rasterise poses.
import {
  BODY_CUT_Y,
  BOOP,
  ENTER,
  GAZE_OFFSET,
  GAZE_STATES,
  LOOPS,
  MOMENT_CLIPS,
  enterFrames,
  fxEnterTracks,
  fxLoopFrames,
  fxTracks,
  loopPlayFrames,
  nextKeyFrame,
  restValue,
  sampleEyes,
  sampleKeys,
  snapKeys,
  snapLength,
  snapTracks,
  type Clip,
  type EyeFrame,
  type EyeKey,
  type Gaze,
  type Key,
  type MomentKind,
  type RigState
} from "./motion.ts";
import { RIG_ART, type RigArt } from "./parts.ts";

export interface RigTimeline {
  state: RigState;
  /** Current frame on the renderer's clock (60 to the second, only runs while visible). */
  frame: number;
  /** Frame the current state started on. */
  stateStart: number;
  /** Whether the state started with the enter clip (a change, not a mount). */
  entered: boolean;
  blink: { start: number; eyes: readonly EyeKey[]; duration: number } | null;
  boopStart: number | null;
  moment?: { kind: MomentKind; start: number } | null;
  calmPose?: boolean;
  gaze: Gaze;
  reducedMotion: boolean;
  /** Keys sit on the shared clock's 125 ms ticks, and loops end (ADR 0066 slice 03). */
  ticks?: boolean;
  /** The state changed while motion was held: show its still pose until the clock runs again. */
  still?: boolean;
}

/** Draw one part (or a band of its rows) with its top-left at x, y on the grid. */
export interface DrawOp {
  part: string;
  x: number;
  y: number;
  /** Source rows inside the part, for the squashed body. */
  row?: number;
  rows?: number;
}

interface StateClips {
  enterLength: number;
  enter: Record<string, readonly Key[]>;
  loop: Record<string, readonly Key[]>;
  loopLength: number;
  fx: Record<string, readonly Key[]>;
  fxLength: number;
  /** How long the loop plays before the pose rests. */
  loopPlays: number;
}

const clipCache = new Map<string, StateClips>();

function clipsFor(state: RigState, art: RigArt, ticks: boolean): StateClips {
  const cacheKey = `${state}:${art === RIG_ART ? "default" : "custom"}:${ticks ? "ticks" : "frames"}`;
  const cached = clipCache.get(cacheKey);
  if (cached) return cached;
  const stateArt = art.states[state];
  const loop = LOOPS[state];
  const count = stateArt.fx.length;
  const fxLength = fxLoopFrames(loop.fx, count) || loop.duration;
  let clips: StateClips = {
    enterLength: enterFrames(loop.fx, count),
    enter: { ...ENTER.tracks, ...fxEnterTracks(loop.fx, stateArt.fxReveal) } as Record<string, readonly Key[]>,
    loop: loop.tracks as Record<string, readonly Key[]>,
    loopLength: loop.duration,
    fx: fxTracks(loop.fx, count),
    fxLength,
    loopPlays: Number.POSITIVE_INFINITY
  };
  if (ticks) {
    const enter = snapTracks(clips.enter) as Record<string, readonly Key[]>;
    const body = snapTracks(clips.loop) as Record<string, readonly Key[]>;
    const fx = snapTracks(clips.fx) as Record<string, readonly Key[]>;
    const loopLength = snapLength(clips.loopLength, Object.values(body), true);
    clips = {
      enter,
      enterLength: snapLength(clips.enterLength, Object.values(enter), false),
      loop: body,
      loopLength,
      fx,
      fxLength: snapLength(fxLength, Object.values(fx), true),
      loopPlays: loopPlayFrames(state, loopLength)
    };
  }
  clipCache.set(cacheKey, clips);
  return clips;
}

const tickClips = new Map<Clip, Clip>();
/** A one-off clip (a boop, a wave) on the timeline's grid. */
function shortClip(clip: Clip, ticks: boolean | undefined): Clip {
  if (!ticks) return clip;
  let snapped = tickClips.get(clip);
  if (!snapped) {
    const tracks = snapTracks(clip.tracks) as Record<string, readonly Key[]>;
    const eyes = snapKeys(clip.eyes ?? []);
    snapped = { ...clip, tracks, eyes, duration: snapLength(clip.duration, [...Object.values(tracks), eyes], false) };
    tickClips.set(clip, snapped);
  }
  return snapped;
}

interface Phase {
  /** Tracks in effect and the local frame to sample them at. */
  layers: { tracks: Record<string, readonly Key[]>; frame: number }[];
  eyes: EyeFrame;
}

function phaseAt(t: RigTimeline, art: RigArt): Phase {
  if (t.reducedMotion || t.calmPose || t.still) return { layers: [], eyes: "open" };
  const clips = clipsFor(t.state, art, Boolean(t.ticks));
  const local = Math.max(0, t.frame - t.stateStart);
  const layers: Phase["layers"] = [];
  if (t.entered && local < clips.enterLength) {
    layers.push({ tracks: clips.enter, frame: local });
  } else {
    const since = local - (t.entered ? clips.enterLength : 0);
    if (since < clips.loopPlays) {
      layers.push({ tracks: clips.loop, frame: since % clips.loopLength });
      layers.push({ tracks: clips.fx, frame: since % clips.fxLength });
    }
  }
  let eyes: EyeFrame = "open";
  if (t.blink && t.frame - t.blink.start < t.blink.duration) eyes = sampleEyes(t.blink.eyes, t.frame - t.blink.start);
  if (t.moment) {
    const mClip = shortClip(MOMENT_CLIPS[t.moment.kind], t.ticks);
    const mLocal = t.frame - t.moment.start;
    if (mLocal >= 0 && mLocal < mClip.duration) {
      layers.push({ tracks: mClip.tracks as Record<string, readonly Key[]>, frame: mLocal });
    }
  }
  const boop = shortClip(BOOP, t.ticks);
  if (t.boopStart !== null && t.frame - t.boopStart < boop.duration) {
    layers.push({ tracks: boop.tracks as Record<string, readonly Key[]>, frame: t.frame - t.boopStart });
    eyes = sampleEyes(boop.eyes, t.frame - t.boopStart);
  }
  return { layers, eyes };
}

/** Channel value: rest plus every active layer's offset from rest. */
function channel(phase: Phase, name: string): number {
  const rest = restValue(name);
  let value = rest;
  for (const layer of phase.layers) {
    const keys = layer.tracks[name];
    if (keys) value += sampleKeys(keys, layer.frame, rest) - rest;
  }
  return value;
}

export function drawOps(t: RigTimeline, art: RigArt = RIG_ART): DrawOp[] {
  const stateArt = art.states[t.state];
  const phase = phaseAt(t, art);
  const v = (name: string) => channel(phase, name);
  const ops: DrawOp[] = [];
  const rigX = v("rig.x");
  const rigY = v("rig.y");

  // Body, squashed or stretched about the cut line.
  const body = art.parts[stateArt.body]!;
  const squash = v("body.squash");
  const cut = BODY_CUT_Y - body.y;
  const bx = body.x + rigX;
  const by = body.y + rigY;
  if (squash === 0 || cut <= 0 || cut >= body.h) {
    ops.push({ part: stateArt.body, x: bx, y: by });
  } else {
    ops.push({ part: stateArt.body, x: bx, y: by + cut, row: cut, rows: body.h - cut });
    ops.push({ part: stateArt.body, x: bx, y: by - squash, row: 0, rows: cut });
    // Stretching opens a gap under the upper slice: repeat its last row.
    for (let k = 0; k < squash; k++) ops.push({ part: stateArt.body, x: bx, y: by + cut - 1 - k, row: cut - 1, rows: 1 });
  }

  if (stateArt.keys) {
    if (v("keys.l") > 0) ops.push({ part: stateArt.keys.l, x: art.parts[stateArt.keys.l]!.x + rigX, y: art.parts[stateArt.keys.l]!.y + rigY });
    if (v("keys.r") > 0) ops.push({ part: stateArt.keys.r, x: art.parts[stateArt.keys.r]!.x + rigX, y: art.parts[stateArt.keys.r]!.y + rigY });
  }

  for (const [slot, part] of [["handL", stateArt.handL], ["handR", stateArt.handR]] as const) {
    if (!part) continue;
    const p = art.parts[part]!;
    ops.push({ part, x: p.x + rigX + v(`${slot}.x`), y: p.y + rigY + v(`${slot}.y`) });
  }

  const eyePart = stateArt.eyes[phase.eyes] ?? stateArt.eyes.open;
  const eye = art.parts[eyePart]!;
  const gaze = !t.reducedMotion && GAZE_STATES.includes(t.state) ? GAZE_OFFSET[t.gaze] : GAZE_OFFSET.centre;
  ops.push({ part: eyePart, x: eye.x + rigX + v("face.x") + gaze[0], y: eye.y + rigY + v("face.y") + gaze[1] });

  // Effects keep their own place: a hop does not drag the sparkles along.
  const fxX = v("fx.x");
  const fxY = v("fx.y");
  stateArt.fx.forEach((piece, i) => {
    if (v(`fx.${i}`) <= 0) return;
    const p = art.parts[piece]!;
    ops.push({ part: piece, x: p.x + fxX, y: p.y + fxY });
  });
  return ops;
}

/**
 * The next frame after t.frame at which drawOps can change, or null when the
 * pose is static (reduced motion). Blink starts and gaze changes are the
 * renderer's own events and are not included.
 */
export function nextChange(t: RigTimeline, art: RigArt = RIG_ART): number | null {
  if (t.reducedMotion || t.calmPose || t.still) return null;
  const clips = clipsFor(t.state, art, Boolean(t.ticks));
  const local = Math.max(0, t.frame - t.stateStart);
  const candidates: number[] = [];
  const keysOf = (tracks: Record<string, readonly Key[]>) => Object.values(tracks);
  if (t.entered && local < clips.enterLength) {
    const next = nextKeyFrame(keysOf(clips.enter), local);
    candidates.push(t.stateStart + Math.min(next ?? clips.enterLength, clips.enterLength));
  } else {
    const base = t.stateStart + (t.entered ? clips.enterLength : 0);
    const since = t.frame - base;
    if (since < clips.loopPlays) {
      for (const [tracks, length] of [[clips.loop, clips.loopLength], [clips.fx, clips.fxLength]] as const) {
        const cycleStart = base + since - (since % length);
        const next = nextKeyFrame(keysOf(tracks), since % length);
        candidates.push(Math.min(cycleStart + (next !== null && next < length ? next : length), base + clips.loopPlays));
      }
    }
  }
  if (t.blink) {
    const local = t.frame - t.blink.start;
    if (local < t.blink.duration) candidates.push(t.blink.start + (nextKeyFrame([t.blink.eyes], local) ?? t.blink.duration));
  }
  if (t.moment) {
    const mClip = shortClip(MOMENT_CLIPS[t.moment.kind], t.ticks);
    const mLocal = t.frame - t.moment.start;
    if (mLocal < mClip.duration) {
      const next = nextKeyFrame(Object.values(mClip.tracks), mLocal);
      candidates.push(t.moment.start + Math.min(next ?? mClip.duration, mClip.duration));
    }
  }
  if (t.boopStart !== null) {
    const local = t.frame - t.boopStart;
    const boop = shortClip(BOOP, t.ticks);
    if (local < boop.duration) {
      const next = nextKeyFrame([...Object.values(boop.tracks), boop.eyes], local);
      candidates.push(t.boopStart + Math.min(next ?? boop.duration, boop.duration));
    }
  }
  const future = candidates.filter((f) => f > t.frame);
  return future.length ? Math.min(...future) : null;
}

/** True when the state has blink frames (open, half and line). */
export function canBlink(state: RigState, art: RigArt = RIG_ART): boolean {
  const eyes = art.states[state].eyes;
  return Boolean(eyes.half && eyes.line);
}
