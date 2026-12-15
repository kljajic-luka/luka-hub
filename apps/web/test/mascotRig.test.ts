import { fullerReference } from "./fullerReference.ts";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  BLINK_CLIPS,
  BLINK_SLOW_CLIP,
  BOOP,
  ENTER,
  LOOPS,
  MOMENT_CLIPS,
  RIG_STATES,
  fxLoopFrames,
  fxTracks,
  type Clip,
  type Key
} from "../src/mascot/rig/motion.ts";
import { HOME_ART, RIG_ART } from "../src/mascot/rig/parts.ts";
import { drawOps, nextChange, type RigTimeline } from "../src/mascot/rig/pose.ts";
import { deriveMascotMood, MASCOT_STATES } from "../src/utils/mascot.ts";
import {
  RIG_MIN_DWELL_MS,
  createRigDriver,
  rigDisplaySize,
  rigImageRendering,
  rigInputsFromMood,
  stepRigDriver
} from "../src/utils/mascotRig.ts";
import { PixelBuddy } from "../src/mascot/rig/renderer.ts";
// Dependency-free PNG codec from the art tools.
// @ts-expect-error plain JS module without types
import { decodePng } from "../../../design/mascot/rive/tools/png.mjs";
// The companion's art source (Soot v2, ADR 0049).
// @ts-expect-error plain JS module without types
import { INK32, RIG_BODIES, RIG_POSES, soot } from "../../../design/mascot/v2/soot.mjs";

interface Raster {
  width: number;
  height: number;
  data: Uint8Array;
}

const repo = (rel: string) => fileURLToPath(new URL(`../../../${rel}`, import.meta.url));
const atlas: Raster = decodePng(readFileSync(repo("apps/web/src/mascot/rig/atlas.png")));

interface SootPose {
  body: string;
  hands: string;
  eyes: string;
  eye: "lilac" | "amber" | "dim";
  eyeDx?: number;
  eyeDy?: number;
}
const ink = INK32 as { b: string; s: string; l: string; W: string; eyes: Record<SootPose["eye"], [string, string]> };
const poses = RIG_POSES as Record<string, SootPose>;
const AMBER = ink.eyes.amber[0].toLowerCase();
const artPalette = new Set([ink.b, ink.s, ink.l, ink.W, ...Object.values(ink.eyes).flat()].map((h) => h.toLowerCase()));

/** The state's rest pose straight from the art source: 32 grid at 2x, feet on the rig's ground line. */
function sootComposite(state: string, home = false): Raster {
  const pose = poses[state]!;
  const original = soot({ ...(RIG_BODIES as Record<string, object>)[pose.body], hands: pose.hands, eyes: pose.eyes, eyeDx: pose.eyeDx ?? 0, eyeDy: pose.eyeDy ?? 0 }) as string[];
  const grid = home ? fullerReference({ g: original, eye: pose.eye }, pose.body === "sit", soot) : original;
  const out: Raster = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
  const dy = RIG_ART.baselineY - 64;
  const [eye, eyeShade] = home && pose.eye === "amber" ? ["#ffae85", "#c87b5b"] as const : ink.eyes[pose.eye];
  grid.forEach((row, y) =>
    row.split("").forEach((c, x) => {
      if (c === ".") return;
      const hex = c === "E" ? eye : c === "e" ? eyeShade : ink[c as "b" | "s" | "l" | "W"];
      const px = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const ty = y * 2 + j + dy;
        if (ty >= 0) out.data.set([...px, 255], (ty * 64 + x * 2 + i) * 4);
      }
    })
  );
  return out;
}

const hexAt = (img: Raster, i: number) => `#${[0, 1, 2].map((c) => img.data[i + c]!.toString(16).padStart(2, "0")).join("")}`;

function raster(ops: ReturnType<typeof drawOps>): Raster {
  const out: Raster = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
  for (const op of ops) {
    const p = RIG_ART.parts[op.part]!;
    const row = op.row ?? 0;
    const rows = op.rows ?? p.h;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < p.w; x++) {
        const s = ((p.sy + row + y) * atlas.width + p.sx + x) * 4;
        if (atlas.data[s + 3] === 0) continue;
        const tx = op.x + x;
        const ty = op.y + y;
        if (tx < 0 || ty < 0 || tx >= 64 || ty >= 64) continue;
        out.data.set(atlas.data.subarray(s, s + 4), (ty * 64 + tx) * 4);
      }
    }
  }
  return out;
}

function diffCount(a: Raster, b: Raster): number {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const aOn = a.data[i + 3]! > 0;
    const bOn = b.data[i + 3]! > 0;
    if (aOn !== bOn || (aOn && (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]))) n++;
  }
  return n;
}

const timeline = (state: RigTimeline["state"], extra: Partial<RigTimeline> = {}): RigTimeline => ({
  state,
  frame: 0,
  stateStart: 0,
  entered: false,
  blink: null,
  boopStart: null,
  gaze: "centre",
  reducedMotion: false,
  ...extra
});

describe("pixel rig adapter", () => {
  it("covers every hub mascot state", () => {
    expect([...RIG_STATES].sort()).toEqual([...MASCOT_STATES].sort());
    for (const s of MASCOT_STATES) expect(RIG_ART.states[s]).toBeDefined();
  });

  it("maps a mood to rig inputs and fires stateChanged only on a real change", () => {
    const mood = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Grep", detail: "MascotSprite" }],
      elapsedSec: 3
    });
    expect(rigInputsFromMood(mood, { previous: null, reducedMotion: false })).toEqual({
      state: "searching",
      stateChanged: false,
      reducedMotion: false
    });
    expect(rigInputsFromMood(mood, { previous: "idle", reducedMotion: false }).stateChanged).toBe(true);
    expect(rigInputsFromMood(mood, { previous: "searching", reducedMotion: false }).stateChanged).toBe(false);
    // Reduced motion shows the new pose without the enter clip.
    expect(rigInputsFromMood(mood, { previous: "idle", reducedMotion: true })).toEqual({
      state: "searching",
      stateChanged: false,
      reducedMotion: true
    });
  });

  it("holds a state for the minimum dwell, then applies the latest wanted state", () => {
    let d = createRigDriver("idle", 0);
    let step = stepRigDriver(d, "thinking", 1000);
    expect(step.apply).toBe("thinking");
    d = step.driver;

    step = stepRigDriver(d, "searching", 1100);
    expect(step.apply).toBeNull();
    expect(step.retryInMs).toBe(RIG_MIN_DWELL_MS - 100);
    d = step.driver;

    // A newer wish replaces the pending one.
    step = stepRigDriver(d, "typing", 1200);
    expect(step.driver.pending).toBe("typing");
    d = step.driver;

    step = stepRigDriver(d, "typing", 1000 + RIG_MIN_DWELL_MS);
    expect(step.apply).toBe("typing");
    expect(step.driver.shown).toBe("typing");
  });

  it("shows a snag or a finished run at once", () => {
    const d = stepRigDriver(createRigDriver("idle", 0), "terminal", 5000).driver;
    expect(stepRigDriver(d, "dizzy", 5010).apply).toBe("dizzy");
    expect(stepRigDriver(d, "celebrating", 5010).apply).toBe("celebrating");
  });

  it("settles back to the shown state without a trigger", () => {
    const d = stepRigDriver(createRigDriver("idle", 0), "terminal", 5000).driver;
    const pending = stepRigDriver(d, "typing", 5100).driver;
    const back = stepRigDriver(pending, "terminal", 5200);
    expect(back.apply).toBeNull();
    expect(back.retryInMs).toBeNull();
    expect(back.driver.pending).toBeNull();
  });

  it("sizes the canvas in whole multiples of 32 px, centred in the existing box", () => {
    // Every MascotSprite call site: status 26, dock 28, /btw 32, Lab grid 40, empty thread 52, Lab stage.
    const expected: Record<number, number> = { 26: 32, 28: 32, 32: 32, 40: 32, 52: 64, 64: 64, 128: 128, 256: 256 };
    for (const [size, px] of Object.entries(expected)) {
      const out = rigDisplaySize(Number(size));
      expect(out.px).toBe(px);
      expect(out.px % 32).toBe(0);
      expect(Number.isInteger(out.offset)).toBe(true);
    }
  });

  it("scales crisply only at whole device pixels per art pixel", () => {
    expect(rigImageRendering(32, 2)).toBe("pixelated");
    expect(rigImageRendering(64, 1)).toBe("pixelated");
    expect(rigImageRendering(128, 3)).toBe("pixelated");
    expect(rigImageRendering(32, 1)).toBe("auto");
    expect(rigImageRendering(64, 1.25)).toBe("auto");
    expect(rigImageRendering(64, 1.5)).toBe("auto");
    expect(rigImageRendering(128, 1.5)).toBe("pixelated");
  });
});

describe("pixel rig motion spec", () => {
  const clips: [string, Clip][] = [
    ["enter", ENTER],
    ["boop", BOOP],
    ["moment:sigh", MOMENT_CLIPS.sigh],
    ["moment:settle", MOMENT_CLIPS.settle],
    ["moment:wave", MOMENT_CLIPS.wave],
    ...RIG_STATES.map((s) => [`loop:${s}`, LOOPS[s]] as [string, Clip])
  ];

  it("keys whole pixels in order, inside each clip", () => {
    for (const [name, clip] of clips) {
      for (const [channel, keys] of Object.entries(clip.tracks) as [string, readonly Key[]][]) {
        expect(keys[0]?.[0], `${name} ${channel} starts at frame 0`).toBe(0);
        for (let i = 0; i < keys.length; i++) {
          const [frame, value] = keys[i]!;
          expect(Number.isInteger(frame) && Number.isInteger(value), `${name} ${channel}`).toBe(true);
          expect(frame).toBeLessThan(clip.duration);
          expect(Math.abs(value)).toBeLessThanOrEqual(2);
          if (i > 0) expect(frame).toBeGreaterThan(keys[i - 1]![0]);
        }
      }
    }
  });

  it("starts and ends every loop at rest so it repeats without a jump", () => {
    for (const s of RIG_STATES) {
      for (const [channel, keys] of Object.entries(LOOPS[s].tracks) as [string, readonly Key[]][]) {
        const rest = channel.startsWith("keys.") ? 1 : 0;
        if (channel === "body.squash" && s === "celebrating") continue; // the crouch before the hop
        if (channel === "face.y" && s === "celebrating") continue;
        expect(keys[0]![1], `${s} ${channel} first`).toBe(rest);
        expect(keys[keys.length - 1]![1], `${s} ${channel} last`).toBe(rest);
      }
    }
  });

  it("gives every effect piece a valid track", () => {
    for (const s of RIG_STATES) {
      const count = RIG_ART.states[s].fx.length;
      const pattern = LOOPS[s].fx;
      const tracks = fxTracks(pattern, count);
      const length = fxLoopFrames(pattern, count) || LOOPS[s].duration;
      for (const keys of Object.values(tracks)) {
        for (const [frame, value] of keys) {
          expect(frame).toBeLessThan(length);
          expect([0, 1]).toContain(value);
        }
      }
      expect([...RIG_ART.states[s].fxReveal].sort((a, b) => a - b)).toEqual([...Array(count).keys()]);
    }
  });

  it("blinks with a single blink four times as often as a double and defines slow blink", () => {
    expect(BLINK_CLIPS[0].weight / BLINK_CLIPS[1].weight).toBe(4);
    expect(BLINK_SLOW_CLIP.duration).toBeGreaterThan(BLINK_CLIPS[0].duration);
  });
});

describe("pixel rig poses", () => {
  it("rebuilds each state's Soot v2 art from the layered parts at rest", () => {
    for (const s of RIG_STATES) {
      const still = raster(drawOps(timeline(s, { reducedMotion: true })));
      expect(diffCount(still, sootComposite(s)), s).toBe(0);
    }
  });

  it("rebuilds all Home poses from Workspace B, with apricot only on Needs you", () => {
    for (const s of RIG_STATES) {
      const still = raster(drawOps(timeline(s, { reducedMotion: true }), HOME_ART));
      expect(diffCount(still, sootComposite(s, true)), s).toBe(0);
    }
  });

  it("has no sparkles or other effect pieces", () => {
    for (const s of RIG_STATES) {
      expect(RIG_ART.states[s].fx, s).toEqual([]);
      expect(RIG_ART.states[s].keys, s).toBeNull();
    }
  });

  it("keeps amber for the eyes of the state that needs you", () => {
    for (const s of RIG_STATES) {
      const img = raster(drawOps(timeline(s, { reducedMotion: true })));
      let amber = 0;
      for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3] && hexAt(img, i) === AMBER) amber++;
      if (s === "waiting") expect(amber, s).toBeGreaterThan(0);
      else expect(amber, s).toBe(0);
    }
  });

  it("sits still on a long run: one slow breath, no hand or gaze motion", () => {
    expect(Object.keys(LOOPS.sitting.tracks).sort()).toEqual(["body.squash", "face.y"]);
    expect(LOOPS.sitting.duration).toBeGreaterThanOrEqual(300);
  });

  it("holds a static pose with reduced motion", () => {
    for (const s of RIG_STATES) {
      const t = timeline(s, { reducedMotion: true, entered: true, boopStart: 0, gaze: "left" });
      expect(nextChange(t)).toBeNull();
      expect(drawOps({ ...t, frame: 500 })).toEqual(drawOps(timeline(s, { reducedMotion: true })));
    }
  });

  it("places every part on whole pixels and never off the art palette", () => {
    const palette = artPalette;
    const problems: string[] = [];
    for (const s of RIG_STATES) {
      let t = timeline(s, { entered: true });
      for (let guard = 0; guard < 80; guard++) {
        const ops = drawOps(t);
        for (const op of ops) {
          if (!Number.isInteger(op.x) || !Number.isInteger(op.y)) problems.push(`${s}@${t.frame} ${op.part} ${op.x},${op.y}`);
        }
        const img = raster(ops);
        for (let i = 0; i < img.data.length; i += 4) {
          if (!img.data[i + 3]) continue;
          const hex = hexAt(img, i);
          if (!palette.has(hex)) problems.push(`${s}@${t.frame} ${hex}`);
        }
        const next = nextChange(t);
        if (next === null) break;
        t = { ...t, frame: next };
      }
    }
    expect(problems).toEqual([]);
  });

  it("stops redrawing while the window is not focused and picks up again after", () => {
    vi.useFakeTimers();
    try {
      let now = 0;
      const ctx = { clearRect() {}, drawImage() {}, imageSmoothingEnabled: true } as unknown as CanvasRenderingContext2D;
      const buddy = new PixelBuddy(ctx, {} as CanvasImageSource, { state: "idle", reducedMotion: false, now: () => now, random: () => 0.5 });
      const advance = (ms: number) => {
        for (let step = 0; step < ms; step += 50) {
          now += 50;
          vi.advanceTimersByTime(50);
        }
      };
      advance(4000);
      const moving = buddy.draws;
      expect(moving).toBeGreaterThan(1);
      buddy.setWindowFocused(false);
      advance(8000);
      expect(buddy.draws).toBe(moving);
      expect(vi.getTimerCount()).toBe(0);
      buddy.setWindowFocused(true);
      advance(4000);
      expect(buddy.draws).toBeGreaterThan(moving);
      buddy.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("schedules the next change strictly in the future", () => {
    for (const s of RIG_STATES) {
      let t = timeline(s, { entered: true });
      for (let i = 0; i < 40; i++) {
        const next = nextChange(t);
        expect(next).not.toBeNull();
        expect(next!).toBeGreaterThan(t.frame);
        t = { ...t, frame: next! };
      }
    }
  });
});
