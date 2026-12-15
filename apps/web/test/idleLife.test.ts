import { fullerReference } from "./fullerReference.ts";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceIdleLife,
  createIdleLife,
  cursorGaze,
  idleOps,
  idlePoseAt,
  isNight,
  msToNightChange,
  nextFidgetInTurn,
  nextIdleChange,
  resetIdleLife,
  type IdleLife
} from "../src/mascot/rig/idle.ts";
import { FIDGETS, FIDGET_LABELS, IDLE_TIMING, PLEASED_POSE, REST_POSE, SLEEP_POSE, fidgetPose, finishPose, finishTicks, type Fidget, type FinishClip, type IdlePose } from "../src/mascot/rig/idleSpec.ts";
import { createSeededRandom } from "../src/mascot/rig/life.ts";
import { TICK_MS, type RigState } from "../src/mascot/rig/motion.ts";
import { HOME_ART, RIG_ART } from "../src/mascot/rig/parts.ts";
import type { DrawOp } from "../src/mascot/rig/pose.ts";
import { PixelBuddy, HOME_PAD, RIG_PAD, type BuddyHold, type PixelBuddyOptions } from "../src/mascot/rig/renderer.ts";
import { createRigClock, type RigClock } from "../src/mascot/rig/scheduler.ts";
import { createFlourishBook, decideFlourish, FLOURISHES, type FlourishContext } from "../src/utils/companionPolicy.ts";
// Dependency-free PNG codec from the art tools.
// @ts-expect-error plain JS module without types
import { decodePng } from "../../../design/mascot/rive/tools/png.mjs";

/**
 * ADR 0066 slice 07, life at rest. The approved mock is the reference: its own script (Board 1,
 * Idle C) runs here against a canvas that records pixels, and the rig must draw the same picture
 * on every tick. The mock file is never edited, so the cuts below are stable.
 */

const repo = (rel: string) => fileURLToPath(new URL(`../../../${rel}`, import.meta.url));
const SECOND = 1000;
const MINUTE = 60 * SECOND;

// ---- the mock, running ----------------------------------------------------------------------

const MOCK = readFileSync(repo("docs/ideas/2026-12-13-calm-and-fun/calm-and-fun-01.html"), "utf8");
const cut = (from: string, to: string): string => {
  const start = MOCK.indexOf(from);
  const end = MOCK.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`the mock no longer has "${from}"`);
  return MOCK.slice(start, end);
};
const MOCK_SCRIPT = [
  "Math.random = () => __random();",
  "let scene=3, fast=false, clockMode='Day', now=0, idleTime=0, gesture='', gestureAt=-2000, gestureNo=0, nextFidget=145000, nextBlink=3800, nextLook=26500, blinkAt=-2000, lookAt=-2000, pointer=[-999,-999];",
  "const reduce={matches:false};",
  /const motions=\[.*?\];/.exec(MOCK)![0],
  cut("const N = 32;", "/** Body shapes the rig uses"),
  cut("const art=new Map();", "function idleFrame(el,fancy){"),
  cut("function idleFrame(el,fancy){", "function runPose(el,i,t){"),
  cut("function resetIdle(){", "function setText(el,s)"),
  "function __set(name, value){ eval(name + ' = value'); }",
  "function __get(name){ return eval(name); }",
  "function __step(){ now+=125; ambient(125); idleFrame(__el,2); }",
  "function __draw(){ idleFrame(__el,2); }",
  // Finish A is mode 0 (the card), a finish in view mode 2 (the plain hop), Finish C the nod.
  "function __finish(kind, f){ if(kind==='nod') nod(__el,f); else hop(__el,f,kind==='card'?0:2); }"
].join("\n");

/** Art pixels by "x,y" on Soot's 32 grid (it may leave the grid: a hop, a sway, the Z). */
type Picture = Map<string, string>;

interface Mock {
  set(name: string, value: unknown): void;
  get(name: string): unknown;
  step(): void;
  draw(): void;
  /** Its `hop()` or `nod()` on frame `f`; `card` is Finish A, whose return starts on frame -2. */
  finish(kind: "card" | "hop" | "nod", f: number): void;
  picture(): Picture;
  /** The mock's own name for the frame on its canvas. */
  frame(): string;
}

/** The mock's bar canvas: 56 x 48, one canvas pixel per art pixel, feet on the bottom edge. */
function runMock(random: () => number = Math.random, home = false): Mock {
  const pixels = new Map<string, string>();
  const ctx = {
    fillStyle: "",
    clearRect: () => pixels.clear(),
    fillRect(x: number, y: number, w: number, h: number) {
      for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) pixels.set(`${x + i - 12},${y + j - 16}`, this.fillStyle.toLowerCase());
    }
  };
  const el = { width: 56, height: 48, dataset: {} as Record<string, string>, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 56, height: 48, bottom: 48, right: 56 }) };
  const sandbox: Record<string, unknown> = { __random: random, __el: el };
  if (home) {
    // Apply Idle C's stretch, breath and tuft changes to the Fuller silhouette.
    sandbox.__home = (frame: { g: string[]; eye: string }, pose: Partial<IdlePose> | string, draw: (shape: object) => string[]) => {
      const seated = pose === "sit" || pose === "sitBlink";
      const g = fullerReference(frame, seated, (shape) => typeof pose === "string" ? draw(shape) :
        draw({ ...shape, a: (pose.a ?? 12) + 2, b: (pose.b ?? 10.5) + 2, tufts: pose.tufts }));
      return { ...frame, g };
    };
  }
  const frame = "p||art.get(JSON.stringify(pose))";
  vm.runInNewContext(home ? MOCK_SCRIPT.replace(frame, `__home(${frame},pose,soot)`) : MOCK_SCRIPT, sandbox);
  const call = (name: string) => sandbox[name] as (...args: unknown[]) => unknown;
  return {
    set: (name, value) => void call("__set")(name, value),
    get: (name) => call("__get")(name),
    step: () => void call("__step")(),
    draw: () => void call("__draw")(),
    finish: (kind, f) => void call("__finish")(kind, f),
    picture: () => new Map(pixels),
    frame: () => el.dataset.frame ?? ""
  };
}

// ---- the rig, rasterised ----------------------------------------------------------------------

const atlas = decodePng(readFileSync(repo("apps/web/src/mascot/rig/atlas.png"))) as { width: number; height: number; data: Uint8Array };

/** The parts as art pixels. Every art pixel must be one flat 2 x 2 block, or it is reported as "torn". */
function rigPicture(ops: readonly DrawOp[]): Picture {
  const rig = new Map<string, string>();
  for (const op of ops) {
    const p = RIG_ART.parts[op.part]!;
    for (let y = 0; y < p.h; y += 1) {
      for (let x = 0; x < p.w; x += 1) {
        const s = ((p.sy + y) * atlas.width + p.sx + x) * 4;
        if (atlas.data[s + 3] === 0) continue;
        rig.set(`${op.x + x},${op.y + y}`, `#${[0, 1, 2].map((c) => atlas.data[s + c]!.toString(16).padStart(2, "0")).join("")}`);
      }
    }
  }
  const out: Picture = new Map();
  const dy = RIG_ART.baselineY - 64;
  for (const [key, colour] of rig) {
    const [x, y] = key.split(",").map(Number) as [number, number];
    const ax = Math.floor(x / 2);
    const ay = Math.floor((y - dy) / 2);
    const block = [0, 1].flatMap((j) => [0, 1].map((i) => rig.get(`${ax * 2 + i},${ay * 2 + dy + j}`)));
    out.set(`${ax},${ay}`, block.every((c) => c === colour) ? colour : "torn");
  }
  return out;
}

function differences(a: Picture, b: Picture): number {
  let n = 0;
  for (const [key, colour] of a) if (b.get(key) !== colour) n += 1;
  for (const key of b.keys()) if (!a.has(key)) n += 1;
  return n;
}

describe.each([["Thread", RIG_ART], ["Home", HOME_ART]] as const)("%s poses of Idle C, pixel for pixel", (surface, art) => {
  const render = (pose: IdlePose) => idleOps(pose, art);
  it("draws all eight fidgets as the mock does, on each of their ten ticks", () => {
    const mock = runMock(Math.random, surface === "Home");
    for (const fidget of FIDGETS) {
      for (let g = 0; g < IDLE_TIMING.fidgetTicks; g += 1) {
        mock.set("gesture", FIDGET_LABELS[fidget]);
        mock.set("gestureAt", 0);
        mock.set("now", g * 125);
        mock.draw();
        const ours = rigPicture(render(fidgetPose(fidget, g)));
        expect(ours.size, `${fidget} ${g}`).toBeGreaterThan(300);
        expect(differences(ours, mock.picture()), `${fidget}, tick ${g}`).toBe(0);
      }
    }
  });

  it.each([6000, 6125, 6625, 6750, 9000])("matches rest, blink, breath, glance and pointer at %i ms", (now) => {
    const mock = runMock(Math.random, surface === "Home");
    const life = (extra: Partial<IdleLife>): IdleLife => ({ ...createIdleLife(0), ...extra });
    let checked = 0;
    // Several pointer positions map to one gaze. Rasterise each distinct pose once,
    // but still compare every input against the board at this clock sample.
    const pictures = new Map<string, Picture>();
    for (const blinkTick of [-1, 0, 1, 2, 3]) {
      for (const glance of [false, true]) {
        for (const [px, py] of [[-999, -999], [0, 0], [-40, 0], [40, 0], [0, -40], [0, 40], [60, -60], [-8, 8], [9, -9], [84, 84], [85, 85], [119, 0], [0, 120]] as const) {
          const blinkAt = blinkTick < 0 ? -2000 : now - blinkTick * 125;
          const lookAt = glance ? now - 500 : -2000;
          mock.set("gesture", "");
          mock.set("gestureAt", -2000);
          mock.set("idleTime", 5000);
          mock.set("now", now);
          mock.set("blinkAt", blinkAt);
          mock.set("lookAt", lookAt);
          // The mock measures from the middle of its canvas, a quarter up from the bottom.
          mock.set("pointer", [28 + px, 36 + py]);
          mock.draw();
          const pose = idlePoseAt(life({ blinkAt, glanceAt: lookAt, cursor: cursorGaze(px, py) }), now);
          const key = JSON.stringify(pose);
          if (!pictures.has(key)) pictures.set(key, rigPicture(render(pose)));
          expect(differences(pictures.get(key)!, mock.picture()), `now ${now}, blink ${blinkTick}, glance ${glance}, pointer ${px},${py}`).toBe(0);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(5 * 2 * 13);
  });

  it("draws sleep as the mock does on all 80 ticks of its cycle: the pose and each step of the Z", () => {
    const mock = runMock(Math.random, surface === "Home");
    const seen = new Set<string>();
    for (let t = 0; t < 2 * IDLE_TIMING.sleepCycleTicks; t += 1) {
      mock.set("idleTime", IDLE_TIMING.sleepAfterMs + t * 125);
      mock.draw();
      const pose = idlePoseAt({ ...createIdleLife(0), asleepAt: 0 }, t * 125);
      expect(differences(rigPicture(render(pose)), mock.picture()), `asleep, tick ${t}`).toBe(0);
      seen.add(String(pose.z));
    }
    expect([...seen].sort()).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "null"]);
  });

  it("draws Finish A as the mock does: the hop, the nod, and the return with its wake and its card", () => {
    const mock = runMock(Math.random, surface === "Home");
    const check = (clip: FinishClip, kind: "card" | "hop" | "nod", first: number) => {
      for (let g = 0; g <= finishTicks(clip); g += 1) {
        // After its nod the mock goes back to rest; ours stays pleased, as its Status A does.
        if (clip === "nod" && g === finishTicks(clip)) continue;
        mock.finish(kind, first + g);
        const ours = rigPicture(render(finishPose(clip, g)));
        expect(ours.size, `${clip} ${g}`).toBeGreaterThan(300);
        expect(differences(ours, mock.picture()), `${clip}, tick ${g}`).toBe(0);
      }
    };
    check("hop", "hop", 0);
    check("return", "card", -2);
    check("nod", "nod", 0);
    // Two ticks awake, twelve in the hop, one second of card. Under five seconds in all.
    expect([finishTicks("hop"), finishTicks("return"), finishTicks("nod")]).toEqual([12, 22, 4]);
    const cards = Array.from({ length: 23 }, (_, g) => Boolean(finishPose("return", g).card));
    expect([cards.indexOf(true), cards.filter(Boolean).length * TICK_MS]).toEqual([14, SECOND]);
    for (let g = 0; g <= 12; g += 1) expect(finishPose("hop", g).card, "no card for a finish in view").toBeFalsy();
  });

  it("keeps every piece inside the padded canvas, on whole art pixels", () => {
    const poses: IdlePose[] = [REST_POSE, SLEEP_POSE, ...[0, 1, 2, 3, 4, 5, 6, 7].map((z) => ({ ...SLEEP_POSE, z }))];
    for (const fidget of FIDGETS) for (let g = 0; g < 10; g += 1) poses.push(fidgetPose(fidget, g));
    for (const clip of ["hop", "nod", "return"] as const) for (let g = 0; g <= finishTicks(clip); g += 1) poses.push(finishPose(clip, g));
    for (const pose of poses) {
      const ops = render(pose);
      const pad = surface === "Home" ? HOME_PAD : RIG_PAD;
      expect(ops.length).toBeGreaterThanOrEqual(surface === "Home" ? 2 : 3);
      for (const op of ops) {
        const p = RIG_ART.parts[op.part]!;
        expect(op.x % 2 === 0 && op.y % 2 === 0, `${op.part} on whole art pixels`).toBe(true);
        expect(op.x >= -pad && op.y >= -pad && op.x + p.w <= 64 + pad && op.y + p.h <= 64 + pad, `${op.part} at ${op.x},${op.y}`).toBe(true);
      }
      expect([...rigPicture(ops).values()].includes("torn")).toBe(false);
    }
  });
});

// ---- the schedule -------------------------------------------------------------------------------

describe("the schedule of Idle C", () => {
  const env = (random: () => number, night = false, pickFidget = nextFidgetInTurn) => ({ random, night, pickFidget });

  it("starts each blink, glance and fidget on the mock's tick, with the same random numbers, waking only when something is due", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const mock = runMock(createSeededRandom(seed));
      const random = createSeededRandom(seed);
      let life = createIdleLife(0);
      let wake = 0;
      let wakes = 0;
      // Up to the tick before sleep, where the mock goes on rolling its dice unseen.
      for (let now = 125; now < IDLE_TIMING.sleepAfterMs; now += 125) {
        mock.step();
        if (now >= wake) {
          life = advanceIdleLife(life, now, env(random));
          wake = nextIdleChange(life, now, Number.POSITIVE_INFINITY);
          wakes += 1;
        }
        const ours = [life.blinkAt, life.glanceAt, life.fidgetAt].map((at) => (Number.isFinite(at) ? at : -2000));
        expect([mock.get("blinkAt"), mock.get("lookAt"), mock.get("gestureAt")], `at ${now}, seed ${seed}`).toEqual(ours);
        expect(mock.get("gesture")).toBe(life.fidget ? FIDGET_LABELS[life.fidget] : "");
      }
      expect(life.fidget).not.toBeNull();
      // An alarm, not a loop: far fewer wake-ups than the 4,800 ticks.
      expect(wakes).toBeLessThan(1200);
    }
  });

  /** Eight hours with Luka at the keyboard every nine minutes, so Soot never sleeps. */
  const awakeDay = (random: () => number, pickFidget: (last: Fidget | null, now: number) => Fidget | null) => {
    const gaps = { blink: [] as number[], glance: [] as number[], fidget: [] as number[] };
    const played: Fidget[] = [];
    let life = createIdleLife(0);
    for (let from = 0; from < 8 * 60 * MINUTE; from += 9 * MINUTE) {
      life = resetIdleLife(life, from);
      const last = { blink: NaN, glance: NaN, fidget: NaN };
      for (let now = from; now < from + 9 * MINUTE; now = nextIdleChange(life, now, Number.POSITIVE_INFINITY)) {
        const before = life;
        life = advanceIdleLife(life, now, { random, night: false, pickFidget: (l) => pickFidget(l, now) });
        for (const [kind, at] of [["blink", life.blinkAt], ["glance", life.glanceAt], ["fidget", life.fidgetAt]] as const) {
          if (at === before[`${kind}At`]) continue;
          if (!Number.isNaN(last[kind])) gaps[kind].push(now - last[kind]);
          else expect(now - from, `the first ${kind}`).toBe({ blink: 3875, glance: 26_500, fidget: 145_000 }[kind]);
          last[kind] = now;
          if (kind === "fidget") played.push(life.fidget!);
        }
      }
    }
    return { gaps, played };
  };

  it("keeps ADR 0066's gaps: a blink every 3 to 7 s, a glance every 20 to 40 s, a fidget every 2 to 4 minutes", () => {
    const { gaps } = awakeDay(createSeededRandom(11), nextFidgetInTurn);
    const within = (list: number[], min: number, max: number) => list.every((g) => g >= min && g <= max + TICK_MS);
    expect(gaps.blink.length).toBeGreaterThan(4000);
    expect(within(gaps.blink, 3000, 7000)).toBe(true);
    expect(gaps.glance.length).toBeGreaterThan(600);
    expect(within(gaps.glance, 20_000, 40_000)).toBe(true);
    expect(gaps.fidget.length).toBeGreaterThan(50);
    expect(within(gaps.fidget, 120_000, 240_000)).toBe(true);
    // They spread over the range, not one fixed beat.
    expect(Math.max(...gaps.blink) - Math.min(...gaps.blink)).toBeGreaterThan(3500);
  });

  it("never plays the same fidget twice in a row, in turn or picked by the flourish limits", () => {
    expect(FLOURISHES.fidget.variants).toEqual(FIDGETS);
    const context: FlourishContext = { now: 0, companion: "on", reducedMotion: false, hidden: false, focused: true, powerSaving: false, lastTypedAt: null, lastScrolledAt: null, selecting: false, keyboard: false };
    for (const limits of [false, true]) {
      const random = createSeededRandom(5);
      let book = createFlourishBook();
      const { played } = awakeDay(random, (last, now) => {
        if (!limits) return nextFidgetInTurn(last);
        const verdict = decideFlourish(book, "fidget", FLOURISHES.fidget, { ...context, now }, { random });
        book = verdict.book;
        return verdict.variant as Fidget | null;
      });
      expect(played.length).toBeGreaterThan(100);
      expect(played.every((f, i) => f !== played[i - 1]), limits ? "limits" : "in turn").toBe(true);
      expect(new Set(played).size).toBe(8);
    }
  });

  it("knows the night: 23:00 to 06:00 local time, and how long until that changes", () => {
    const at = (h: number, m = 0, s = 0) => new Date(2026, 11, 14, h, m, s);
    expect([at(22, 59, 59), at(23), at(0), at(5, 59, 59), at(6), at(12)].map(isNight)).toEqual([false, true, true, true, false, false]);
    expect(msToNightChange(at(22, 59, 59))).toBe(SECOND);
    expect(msToNightChange(at(23))).toBe(7 * 60 * MINUTE);
    expect(msToNightChange(at(5, 59))).toBe(MINUTE);
    expect(msToNightChange(at(6))).toBe(17 * 60 * MINUTE);
  });

  it("reads the pointer in three positions each way, inside 120 px only", () => {
    expect(cursorGaze(0, 0)).toEqual({ dx: 0, dy: 0 });
    expect(cursorGaze(8, -8)).toEqual({ dx: 0, dy: 0 });
    expect(cursorGaze(9, -9)).toEqual({ dx: 2, dy: -1 });
    expect(cursorGaze(-119, 0)).toEqual({ dx: -2, dy: 0 });
    expect(cursorGaze(0, 119.9)).toEqual({ dx: 0, dy: 1 });
    expect(cursorGaze(120, 0)).toBeNull();
    expect(cursorGaze(85, 85)).toBeNull();
    const seen = new Set<string>();
    for (let x = -130; x <= 130; x += 1) for (let y = -130; y <= 130; y += 1) seen.add(JSON.stringify(cursorGaze(x, y)));
    expect(seen.size).toBe(10);
  });
});

// ---- Soot on the shared clock -------------------------------------------------------------------

describe("Soot at rest on the shared clock", () => {
  let clock: RigClock;
  let buddies: PixelBuddy[];
  let draws: number[];
  let shown: DrawOp[];
  /** 14 December 2026, local time. */
  const at = (h: number, m = 0, s = 0) => new Date(2026, 11, 14, h, m, s).getTime();

  const start = (wall: number) => {
    // The clock rings 1 ms into each tick, so the tests stand 1 ms into theirs.
    vi.useFakeTimers({ now: wall + 1 });
    clock = createRigClock(() => Date.now());
    buddies = [];
    draws = [];
    shown = [];
  };
  beforeEach(() => start(at(10)));
  afterEach(() => {
    for (const b of buddies) b.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  const make = (state: RigState = "idle", opts: Partial<PixelBuddyOptions> = {}) => {
    const ctx = {
      clearRect: () => {
        draws.push(Date.now());
        shown = [];
      },
      drawImage: (_a: unknown, _sx: number, _sy: number, _w: number, _h: number, x: number, y: number) => void shown.push({ part: "", x, y })
    } as unknown as CanvasRenderingContext2D;
    // The old blink director takes random numbers as it is made; Idle C starts on a fresh run of them.
    let random: () => number = () => 0.5;
    const { random: seeded = createSeededRandom(7), ...rest } = opts;
    const buddy = new PixelBuddy(ctx, {} as CanvasImageSource, { state, reducedMotion: false, clock, wallNow: () => new Date(Date.now()), ...rest, random: () => random() });
    random = seeded;
    buddies.push(buddy);
    return buddy;
  };
  const during = (ms: number) => {
    const before = draws.length;
    vi.advanceTimersByTime(ms);
    return draws.length - before;
  };

  it("shows the mock's picture on every tick of 11 minutes by day and 4 by night, through falling asleep", () => {
    for (const [night, minutes] of [[false, 11], [true, 4]] as const) {
      for (const b of buddies.splice(0)) b.dispose();
      vi.useRealTimers();
      start(night ? at(23, 30) : at(10));
      const mock = runMock(createSeededRandom(3));
      mock.set("clockMode", night ? "Night" : "Day");
      const buddy = make("idle", { random: createSeededRandom(3) });
      const same = new Map<string, boolean>();
      let mismatches = 0;
      for (let tick = 1; tick <= minutes * 480; tick += 1) {
        vi.advanceTimersByTime(TICK_MS);
        mock.step();
        const pose = buddy.idlePose!;
        const key = `${mock.frame()}=${JSON.stringify(pose)}`;
        if (!same.has(key)) same.set(key, differences(rigPicture(idleOps(pose)), mock.picture()) === 0);
        if (!same.get(key)) mismatches += 1;
      }
      expect(mismatches, night ? "night" : "day").toBe(0);
      expect(buddy.idlePose!.a, "asleep at the end").toBe(SLEEP_POSE.a);
      // Many different pictures were compared, not one.
      expect(same.size).toBeGreaterThan(night ? 12 : 40);
    }
  });

  it("draws only on a tick, only a changed picture, and what it draws is the pose it reports", () => {
    const buddy = make();
    let last = "";
    for (let tick = 0; tick < 10 * 480; tick += 1) {
      const n = during(TICK_MS);
      expect(n).toBeLessThanOrEqual(1);
      const now = JSON.stringify(buddy.idlePose);
      if (n) expect(now).not.toBe(last);
      else expect(now).toBe(last || now);
      last = now;
    }
    expect(draws.every((t) => t % TICK_MS <= 1)).toBe(true);
    expect(shown.length).toBeGreaterThanOrEqual(3);
  });

  it("stays inside the rest limit: 2.05 draws a second in any minute awake, 1.4 asleep, and each motion inside its own share", () => {
    // Slice 03 allowed 0.3 draws a second at rest, for one 2-draw blink every 7 to 12 s.
    // Luka's calls of 2026-12-14: ADR 0066's blink every 3 to 7 s stays, drawn as the mock draws
    // it (half, shut, half: 4 draws, so at most 83 in a minute), and the mock's breath stays
    // (2 draws every 6 s: 20 in a minute). Slice 07's glance (2 draws, at most 7 in a minute) and
    // fidget (at most 11 draws, once in 2 minutes) come on top: 121 draws, 2.05 a second.
    // Asleep the mock's Z loops: 14 draws in every 10 s, 1.4 a second.
    const share = { blink: 83, breath: 20, glance: 7, fidget: 11 };
    const most = { blink: 0, breath: 0, glance: 0, fidget: 0, all: 0 };
    let total = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const buddy = make("idle", { random: createSeededRandom(seed) });
      let was = buddy.idlePose!;
      for (let minute = 0; minute < 60; minute += 1) {
        // Luka is at the keyboard now and then, so Soot stays awake for the hour.
        if (minute % 9 === 8) buddy.noteInput();
        const n = { blink: 0, breath: 0, glance: 0, fidget: 0 };
        let all = 0;
        for (let tick = 0; tick < 480; tick += 1) {
          const drew = during(TICK_MS);
          const pose = buddy.idlePose!;
          const fidgeting = (p: IdlePose) => p.hands !== "low" || p.tufts !== "up" || p.eyeDy !== 0 || p.eyes === "happy" || p.eyeDx > 0;
          if (drew) {
            all += drew;
            if (fidgeting(pose) || fidgeting(was)) n.fidget += drew;
            else if (pose.eyeDx !== was.eyeDx) n.glance += drew;
            else if (pose.eyes !== was.eyes) n.blink += drew;
            else n.breath += drew;
          }
          was = pose;
        }
        for (const kind of ["blink", "breath", "glance", "fidget"] as const) {
          expect(n[kind], `${kind}, minute ${minute}, seed ${seed}`).toBeLessThanOrEqual(share[kind]);
          most[kind] = Math.max(most[kind], n[kind]);
        }
        expect(n.blink).toBeGreaterThan(0);
        expect(all / 60, `minute ${minute}, seed ${seed}`).toBeLessThanOrEqual(2.05);
        most.all = Math.max(most.all, all);
        total += all;
      }
      buddy.dispose();
    }
    // Every kind of motion was in the sample, and a usual minute is far below the limit.
    expect(Object.values(most).every((n) => n > 0)).toBe(true);
    expect(total / (5 * 60 * 60)).toBeLessThan(1.3);
    const sleeper = make();
    sleeper.sleepNow();
    for (let minute = 0; minute < 60; minute += 1) {
      const n = during(MINUTE);
      expect(n / 60).toBeLessThanOrEqual(1.4);
      expect(n).toBeGreaterThan(60);
    }
  });

  it("never moves for longer than five seconds at a stretch", () => {
    for (const seed of [1, 2, 3]) {
      const buddy = make("idle", { random: createSeededRandom(seed) });
      let run = 0;
      let longest = 0;
      // 25 minutes: awake with every kind of motion, then asleep.
      for (let tick = 0; tick < 25 * 480; tick += 1) {
        run = during(TICK_MS) ? run + 1 : 0;
        longest = Math.max(longest, run);
      }
      expect(longest * TICK_MS).toBeLessThanOrEqual(5000);
      expect(longest).toBeGreaterThan(3);
      buddy.dispose();
    }
    // Each fidget alone: ten ticks, then at rest.
    for (const fidget of FIDGETS) {
      const buddy = make();
      during(SECOND);
      buddy.playFidget(fidget);
      expect(buddy.idlePose).toEqual(fidgetPose(fidget, 0));
      during(9 * TICK_MS);
      expect(buddy.idlePose, fidget).toEqual(fidgetPose(fidget, 9));
      during(TICK_MS);
      expect(buddy.idlePose!.hands, `${fidget} is over after 1.25 s`).toBe("low");
      buddy.dispose();
    }
  });

  it("falls asleep after 10 idle minutes by day and 3 by night, on the tick", () => {
    const asleep = (b: PixelBuddy) => b.idlePose!.a === SLEEP_POSE.a;
    const day = make();
    during(10 * MINUTE - TICK_MS);
    expect(asleep(day)).toBe(false);
    during(TICK_MS);
    expect(asleep(day)).toBe(true);
    day.dispose();

    vi.useRealTimers();
    start(at(23, 30));
    const night = make();
    during(3 * MINUTE - TICK_MS);
    expect(asleep(night)).toBe(false);
    during(TICK_MS);
    expect(asleep(night)).toBe(true);
  });

  it("uses the clock on the wall at both ends of the night", () => {
    const asleep = (b: PixelBuddy) => b.idlePose!.a === SLEEP_POSE.a;
    // 22:55, five idle minutes at 23:00: asleep as the night starts, not a tick before.
    vi.useRealTimers();
    start(at(22, 55));
    let buddy = make();
    during(5 * MINUTE - TICK_MS);
    expect(asleep(buddy)).toBe(false);
    during(TICK_MS);
    expect(asleep(buddy)).toBe(true);
    buddy.dispose();
    // 22:58: two idle minutes at 23:00, so asleep at 23:01.
    vi.useRealTimers();
    start(at(22, 58));
    buddy = make();
    during(3 * MINUTE - TICK_MS);
    expect(asleep(buddy)).toBe(false);
    during(TICK_MS);
    expect(asleep(buddy)).toBe(true);
    buddy.dispose();
    // 05:58:30: 90 idle seconds at 06:00, and then it is day: awake until 06:08:30.
    vi.useRealTimers();
    start(at(5, 58, 30));
    buddy = make();
    during(10 * MINUTE - TICK_MS);
    expect(asleep(buddy)).toBe(false);
    during(TICK_MS);
    expect(asleep(buddy)).toBe(true);
    buddy.dispose();
    // 05:56: asleep at 05:59, and morning alone does not wake it.
    vi.useRealTimers();
    start(at(5, 56));
    buddy = make();
    during(3 * MINUTE);
    expect(asleep(buddy)).toBe(true);
    during(30 * MINUTE);
    expect(asleep(buddy)).toBe(true);
  });

  it("wakes on input, and starts the idle time again", () => {
    const buddy = make();
    during(10 * MINUTE);
    expect(buddy.idlePose!.a).toBe(SLEEP_POSE.a);
    buddy.noteInput();
    expect(buddy.idlePose!.a).toBe(REST_POSE.a);
    during(10 * MINUTE - TICK_MS);
    expect(buddy.idlePose!.a).toBe(REST_POSE.a);
    during(TICK_MS);
    expect(buddy.idlePose!.a).toBe(SLEEP_POSE.a);
    // Input every few minutes: never asleep.
    buddy.noteInput();
    for (let i = 0; i < 20; i += 1) {
      during(9 * MINUTE);
      expect(buddy.idlePose!.a).toBe(REST_POSE.a);
      buddy.noteInput();
    }
  });

  it("never sleeps or fidgets during work, and is wide awake when the work ends", () => {
    const buddy = make("typing");
    expect(buddy.idlePose).toBeNull();
    during(30 * MINUTE);
    expect(buddy.idlePose).toBeNull();
    buddy.playFidget("hop");
    buddy.sleepNow();
    expect(buddy.idlePose).toBeNull();
    buddy.setState("idle", false);
    expect(buddy.idlePose).toMatchObject({ hands: "low", a: 12 });
    during(10 * MINUTE - TICK_MS);
    expect(buddy.idlePose!.a).toBe(REST_POSE.a);
    // A question is not rest either.
    buddy.setState("waiting", true);
    during(30 * MINUTE);
    expect(buddy.idlePose).toBeNull();
  });

  it.each([false, true])("stands still under every hold, awake or asleep, with no timer left (Home %s)", (home) => {
    for (const hold of ["still", "unseen"] as BuddyHold[]) {
      for (const sleeping of [false, true]) {
        const buddy = make("idle", { home });
        if (sleeping) buddy.sleepNow();
        // A changing picture first, or "nothing drew" would prove nothing.
        expect(during(20 * SECOND), `moves before ${hold}`).toBeGreaterThan(3);
        buddy.setHold(hold);
        expect(clock.waiting).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
        const held = draws.length;
        buddy.playFidget("wave");
        buddy.blink();
        buddy.setCursor({ dx: 2, dy: 1 });
        buddy.noteInput();
        expect(during(60 * MINUTE)).toBe(0);
        expect(draws.length).toBe(held);
        buddy.setHold(null);
        // No burst to catch up on the hour: the next ten seconds look like any others.
        expect(during(10 * SECOND)).toBeLessThanOrEqual(20);
        expect(during(20 * SECOND)).toBeGreaterThan(0);
        buddy.dispose();
      }
    }
  });

  it("freezes mid-fidget with its eyes open and its hands down, and does not finish the fidget later", () => {
    const buddy = make();
    during(SECOND);
    buddy.playFidget("yawn");
    during(4 * TICK_MS);
    expect(buddy.idlePose!.eyes).toBe("blink");
    buddy.setHold("still");
    expect(buddy.idlePose).toEqual(REST_POSE);
    expect(during(MINUTE)).toBe(0);
    buddy.setHold(null);
    expect(buddy.idlePose!.hands).toBe("low");
    // Asleep it stays asleep, without the Z.
    buddy.sleepNow();
    expect(buddy.idlePose!.z).toBe(0);
    buddy.setHold("still");
    expect(buddy.idlePose).toEqual(SLEEP_POSE);
    // Typing wakes it, but nothing is drawn for that until the hold ends.
    const before = draws.length;
    buddy.noteInput();
    expect(draws.length).toBe(before);
    buddy.setHold(null);
    expect(buddy.idlePose!.a).toBe(REST_POSE.a);
  });

  it("moves its eyes to the pointer on the next tick, and back when the pointer leaves", () => {
    const buddy = make();
    during(SECOND);
    buddy.setCursor(cursorGaze(60, -60));
    expect(buddy.idlePose).toMatchObject({ eyeDx: 0, eyeDy: 0 });
    during(TICK_MS);
    expect(buddy.idlePose).toMatchObject({ eyeDx: 2, eyeDy: -1 });
    // The same position again is no draw.
    const before = draws.length;
    buddy.setCursor(cursorGaze(70, -50));
    during(TICK_MS);
    expect(draws.length).toBe(before);
    buddy.setCursor(cursorGaze(200, 0));
    during(TICK_MS);
    expect(buddy.idlePose).toMatchObject({ eyeDx: 0, eyeDy: 0 });
  });

  it("with Reduce Motion, small or still, it does not live: one draw and no timer", () => {
    for (const opts of [{ reducedMotion: true }, { mode: "mini" as const }, { mode: "still" as const }]) {
      const buddy = make("idle", opts);
      expect(buddy.idlePose).toBeNull();
      expect(draws.length).toBe(1);
      if (opts.mode !== "mini") {
        expect(during(30 * MINUTE)).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
      }
      buddy.dispose();
      draws = [];
    }
    // Turned on while it lives: it stops at once.
    const buddy = make();
    during(20 * SECOND);
    buddy.setReducedMotion(true);
    expect(buddy.idlePose).toBeNull();
    expect(during(30 * MINUTE)).toBe(0);
  });

  // ---- A finish (slice 09) ----

  const looks = (pose: IdlePose) => {
    const want = idleOps(pose);
    expect(shown.map((o) => [o.x, o.y])).toEqual(want.map((o) => [o.x + RIG_PAD, o.y + RIG_PAD]));
  };

  it("plays a finish once, on every tick, then stands pleased without another draw", () => {
    for (const clip of ["hop", "nod", "return"] as const) {
      const buddy = make("celebrating", { pad: RIG_PAD });
      looks(PLEASED_POSE);
      expect(during(10 * SECOND), "a finish never loops on its own").toBe(0);
      expect(buddy.playFinish(clip)).toBe(true);
      for (let g = 0; g < finishTicks(clip); g += 1) {
        looks(finishPose(clip, g));
        expect(buddy.finishing).toBe(clip);
        vi.advanceTimersByTime(TICK_MS);
      }
      looks(PLEASED_POSE);
      expect(buddy.finishing).toBeNull();
      expect(during(MINUTE)).toBe(0);
      buddy.dispose();
    }
  });

  it("waits for the state of a finish that is asked for first, and never shows it on another", () => {
    for (const other of ["waiting", "dizzy", "typing"] as const) {
      const buddy = make("typing", { pad: RIG_PAD });
      expect(buddy.playFinish("hop")).toBe(true);
      expect(buddy.finishing, "not while he still works").toBeNull();
      buddy.setState("celebrating", true);
      expect(buddy.finishing).toBe("hop");
      vi.advanceTimersByTime(3 * TICK_MS);
      buddy.setState(other, true);
      expect(buddy.finishing, other).toBeNull();

      const asked = make("thinking", { pad: RIG_PAD });
      asked.playFinish("return");
      asked.setState(other, true);
      asked.setState("celebrating", true);
      expect(asked.finishing, `dropped by ${other}`).toBeNull();

      const late = make("thinking", { pad: RIG_PAD });
      late.playFinish("hop");
      vi.advanceTimersByTime(SECOND);
      late.setState("celebrating", true);
      expect(late.finishing, "too late").toBeNull();
      for (const b of [buddy, asked, late]) b.dispose();
    }
  });

  it("drops a finish on a hold, refuses one under Reduce Motion, and goes on living after it", () => {
    const buddy = make("celebrating", { pad: RIG_PAD });
    buddy.playFinish("return");
    vi.advanceTimersByTime(5 * TICK_MS);
    buddy.setHold("still");
    looks(PLEASED_POSE);
    expect(buddy.playFinish("hop")).toBe(false);
    buddy.setHold(null);
    expect(buddy.finishing, "it does not start again").toBeNull();
    looks(PLEASED_POSE);

    const calm = make("celebrating", { reducedMotion: true });
    expect(calm.playFinish("hop")).toBe(false);
    expect(during(5 * SECOND)).toBe(0);

    const rested = make("idle", { pad: RIG_PAD });
    rested.playFinish("return");
    expect(rested.idlePose).toBeNull();
    vi.advanceTimersByTime(finishTicks("return") * TICK_MS);
    expect(rested.idlePose).toEqual(REST_POSE);
  });
});
