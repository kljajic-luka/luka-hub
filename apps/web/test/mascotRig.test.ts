import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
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
import { RIG_ART } from "../src/mascot/rig/parts.ts";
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
// Dependency-free PNG codec from the art tools.
// @ts-expect-error plain JS module without types
import { decodePng } from "../../../design/mascot/rive/tools/png.mjs";

interface Raster {
  width: number;
  height: number;
  data: Uint8Array;
}

const repo = (rel: string) => fileURLToPath(new URL(`../../../${rel}`, import.meta.url));
const atlas: Raster = decodePng(readFileSync(repo("apps/web/src/mascot/rig/atlas.png")));
const packManifest = JSON.parse(readFileSync(repo("design/mascot/pixel-pack/manifest.json"), "utf8")) as {
  states: { key: string; composite: string }[];
  palette: Record<string, string>;
};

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
  it("rebuilds each pack composite from the layered parts at rest", () => {
    // Differences are the documented derivations: S4, S6, S7 and S8 stand on
    // the S1 body (ADR 0016); the other states match the pack pixel for pixel.
    const expected: Record<string, number> = {
      idle: 0,
      thinking: 0,
      typing: 0,
      terminal: 73,
      searching: 0,
      waiting: 31,
      celebrating: 300,
      dizzy: 240
    };
    for (const s of packManifest.states) {
      const composite: Raster = decodePng(readFileSync(repo(`design/mascot/pixel-pack/${s.composite}`)));
      const still = raster(drawOps(timeline(s.key as RigTimeline["state"], { reducedMotion: true })));
      expect(diffCount(still, composite), s.key).toBe(expected[s.key]);
    }
  });

  it("holds a static pose with reduced motion", () => {
    for (const s of RIG_STATES) {
      const t = timeline(s, { reducedMotion: true, entered: true, boopStart: 0, gaze: "left" });
      expect(nextChange(t)).toBeNull();
      expect(drawOps({ ...t, frame: 500 })).toEqual(drawOps(timeline(s, { reducedMotion: true })));
    }
  });

  it("places every part on whole pixels and never off the art palette", () => {
    const palette = new Set(Object.values(packManifest.palette).map((h) => h.toLowerCase()));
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
          const hex = `#${[0, 1, 2].map((c) => img.data[i + c]!.toString(16).padStart(2, "0")).join("")}`;
          if (!palette.has(hex)) problems.push(`${s}@${t.frame} ${hex}`);
        }
        const next = nextChange(t);
        if (next === null) break;
        t = { ...t, frame: next };
      }
    }
    expect(problems).toEqual([]);
  });

  it("presses typing keys by showing the keyboard outline under them", () => {
    const keys = RIG_ART.states.typing.keys!;
    const lit = raster(drawOps(timeline("typing", { reducedMotion: true })));
    const left = RIG_ART.parts[keys.l]!;
    // Find a frame of the typing loop with the left keys pressed.
    let t = timeline("typing");
    while (drawOps(t).some((op) => op.part === keys.l)) t = { ...t, frame: nextChange(t)! };
    const pressed = raster(drawOps(t));
    const outline = packManifest.palette.outline!.toLowerCase();
    let changed = 0;
    for (let y = left.y; y < left.y + left.h; y++) {
      for (let x = left.x; x < left.x + left.w; x++) {
        const i = (y * 64 + x) * 4;
        if (lit.data.subarray(i, i + 4).join() === pressed.data.subarray(i, i + 4).join()) continue;
        changed++;
        const hex = `#${[0, 1, 2].map((c) => pressed.data[i + c]!.toString(16).padStart(2, "0")).join("")}`;
        expect(hex).toBe(outline);
      }
    }
    expect(changed).toBeGreaterThan(0);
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
