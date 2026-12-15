import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeededRandom } from "../src/mascot/rig/life.ts";
import {
  BOOP,
  ENTER,
  LOOPS,
  MOMENT_CLIPS,
  RIG_STATES,
  snapKeys,
  snapTracks,
  TICK_BLINKS,
  TICK_FRAMES,
  TICK_MS,
  WORKING_STATES,
  type RigState
} from "../src/mascot/rig/motion.ts";
import { drawOps, nextChange, type RigTimeline } from "../src/mascot/rig/pose.ts";
import { PixelBuddy, type BuddyHold, type PixelBuddyOptions } from "../src/mascot/rig/renderer.ts";
import { createRigClock, type RigClock } from "../src/mascot/rig/scheduler.ts";
import { rigDisplaySize, rigImageRendering } from "../src/utils/mascotRig.ts";
import { powerIsSaving } from "../src/utils/powerState.ts";

/** ADR 0066 slice 03: one 8 fps clock, changed frames only, nothing drawn that can't be seen. */

const SECOND = 1000;

describe("clips on the 8 fps grid", () => {
  const timeline = (state: RigState, extra: Partial<RigTimeline> = {}): RigTimeline => ({
    state, frame: 0, stateStart: 0, entered: false, blink: null, boopStart: null, gaze: "centre", reducedMotion: false, ticks: true, ...extra
  });

  it("puts every key on its own tick and loses none of them", () => {
    const clips = [ENTER, BOOP, ...Object.values(LOOPS), ...Object.values(MOMENT_CLIPS)];
    for (const clip of clips) {
      for (const [name, keys] of Object.entries(clip.tracks)) {
        const snapped = snapTracks({ [name]: keys })[name as "face.y"]!;
        expect(snapped.map(([, v]) => v)).toEqual(keys.map(([, v]) => v));
        snapped.forEach(([frame], i) => {
          expect(Number.isInteger(frame / TICK_FRAMES)).toBe(true);
          if (i) expect(frame).toBeGreaterThan(snapped[i - 1]![0]);
        });
      }
    }
    expect(snapKeys([[0, "a"], [2, "b"], [4, "c"]])).toEqual([[0, "a"], [TICK_FRAMES, "b"], [2 * TICK_FRAMES, "c"]]);
  });

  it("shuts the eyes for at least one tick in every blink and opens them again", () => {
    for (const clip of Object.values(TICK_BLINKS)) {
      const seen = [];
      for (let frame = 0; frame < clip.duration + TICK_FRAMES; frame += TICK_FRAMES) {
        seen.push(drawOps(timeline("idle", { frame, blink: { start: 0, ...clip } })).find((o) => o.part.includes("eye"))!.part);
      }
      expect(new Set(seen).size).toBeGreaterThan(1);
      expect(seen[seen.length - 1]).toBe(drawOps(timeline("idle")).find((o) => o.part.includes("eye"))!.part);
    }
  });

  it("stays on whole pixels, changes only on ticks and lands on the still pose when the loop ends", () => {
    for (const state of RIG_STATES) {
      let t = timeline(state, { entered: true });
      let steps = 0;
      for (; steps < 200; steps += 1) {
        for (const op of drawOps(t)) expect([op.x, op.y].every(Number.isInteger)).toBe(true);
        const next = nextChange(t);
        if (next === null) break;
        expect(next).toBeGreaterThan(t.frame);
        expect(Number.isInteger(next / TICK_FRAMES)).toBe(true);
        t = { ...t, frame: next };
      }
      if (WORKING_STATES.includes(state)) {
        expect(steps, `${state} loops while the work lasts`).toBe(200);
      } else {
        expect(drawOps(t), state).toEqual(drawOps(timeline(state, { reducedMotion: true })));
        // The enter clip is half a second, then at most one burst.
        expect(t.frame / 60, state).toBeLessThanOrEqual(5.5);
      }
    }
  });
});

describe("buddies on the shared clock", () => {
  let clock: RigClock;
  let buddies: PixelBuddy[];
  let draws: number[];

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    clock = createRigClock(() => Date.now());
    buddies = [];
    draws = [];
  });
  afterEach(() => {
    for (const b of buddies) b.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  const make = (state: RigState, opts: Partial<PixelBuddyOptions> = {}) => {
    // `clearRect` opens every draw, so this counts the canvas, not the renderer's own word for it.
    const ctx = { clearRect: () => void draws.push(Date.now()), drawImage() {} } as unknown as CanvasRenderingContext2D;
    const buddy = new PixelBuddy(ctx, {} as CanvasImageSource, { state, reducedMotion: false, random: createSeededRandom(7), clock, ...opts });
    buddies.push(buddy);
    return buddy;
  };
  const during = (ms: number) => {
    const before = draws.length;
    vi.advanceTimersByTime(ms);
    return draws.length - before;
  };

  it.each([false, true])("rests inside its limit in every minute of an hour, and still blinks (Home %s)", (home) => {
    // Slice 03's limit was 0.3 draws a second. Slice 07 raised it for Soot's life at rest, as
    // Luka decided on 2026-12-14: 2.05 awake (the mock's blink every 3 to 7 s is 1.4 of it, the
    // mock's breath 0.33, a glance and a fidget the rest) and 1.4 asleep, after ten idle minutes.
    // `idleLife.test.ts` holds each motion to its share. A question at rest keeps 0.3 (below).
    for (const seed of [1, 2, 3, 4, 5]) {
      const buddy = make("idle", { home, random: createSeededRandom(seed) });
      for (let minute = 0; minute < 60; minute += 1) {
        const n = during(60 * SECOND);
        expect(n).toBeGreaterThan(0);
        expect(n / 60).toBeLessThanOrEqual(minute < 10 ? 2.05 : 1.4);
      }
      buddy.dispose();
    }
  });

  it("asks for no more than one draw per tick and sets one timer for everyone", () => {
    for (const state of ["typing", "searching", "thinking", "idle"] as const) make(state, { home: state === "idle" || state === "typing" });
    draws.length = 0;
    const wakes = new Set<number>();
    for (let t = 0; t < 10 * SECOND; t += 1) {
      const n = during(1);
      expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
      if (n) wakes.add(Math.floor(Date.now() / TICK_MS));
      expect(n).toBeLessThanOrEqual(4);
    }
    expect(wakes.size).toBeGreaterThan(10);
    expect(wakes.size).toBeLessThanOrEqual(10 * 8);
    // Four characters changed more often than the page woke up: they share wake-ups.
    expect(draws.length).toBeGreaterThan(wakes.size);
    // Nothing draws twice in one tick.
    expect(draws.every((at) => at % TICK_MS <= 1)).toBe(true);
  });

  it("stops dead on a hold, with no timer left, and goes on from there after", () => {
    for (const state of ["typing", "idle"] as const) {
      const buddy = make(state);
      expect(during(30 * SECOND), state).toBeGreaterThan(0);
      for (const hold of ["still", "unseen"] as BuddyHold[]) {
        buddy.setHold(hold);
        expect(clock.waiting).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
        expect(during(3600 * SECOND)).toBe(0);
        // Held motion is dropped, not saved up.
        buddy.boop();
        buddy.blink();
        buddy.triggerMoment("wave");
        expect(during(SECOND)).toBe(0);
        buddy.setHold(null);
        // No burst to catch up on the lost hour: the next ten seconds look like any others.
        expect(during(10 * SECOND)).toBeLessThanOrEqual(80);
        expect(during(30 * SECOND), `${state} after ${hold}`).toBeGreaterThan(0);
      }
      buddy.dispose();
    }
  });

  it("never stops with its eyes shut", () => {
    const buddy = make("idle");
    buddy.blink();
    const shut = draws.length;
    buddy.setHold("still");
    expect(draws.length).toBe(shut + 1);
    expect(during(60 * SECOND)).toBe(0);
  });

  it("shows news in an unfocused window with one still draw, and not each step of the work", () => {
    const buddy = make("typing", { hold: "still" });
    expect(draws).toHaveLength(1);
    for (const step of ["thinking", "searching", "terminal", "sitting"] as const) buddy.setState(step, true);
    expect(draws).toHaveLength(1);
    buddy.setState("waiting", true);
    expect(draws).toHaveLength(2);
    expect(during(60 * SECOND)).toBe(0);
    buddy.setState("typing", true);
    buddy.setState("sitting", true);
    expect(draws).toHaveLength(3);
    // Free again: the pose it owes is drawn at once.
    buddy.setHold(null);
    expect(draws).toHaveLength(4);
  });

  it("draws nothing while it can't be seen, then what is true when it can", () => {
    const hidden = make("idle", { hold: "unseen" });
    expect(draws).toHaveLength(0);
    hidden.setState("typing", true);
    hidden.setState("waiting", true);
    hidden.setCalm(true);
    hidden.setGaze("left");
    hidden.setReducedMotion(true);
    expect(during(60 * SECOND)).toBe(0);
    expect(draws).toHaveLength(0);
    // Visible but not focused yet: one draw, still no motion.
    hidden.setHold("still");
    expect(draws).toHaveLength(1);
    hidden.dispose();

    const scrolledAway = make("typing");
    const before = draws.length;
    scrolledAway.setOnScreen(false);
    scrolledAway.setState("waiting", true);
    expect(during(60 * SECOND)).toBe(0);
    expect(draws.length).toBe(before);
    scrolledAway.setOnScreen(true);
    expect(draws.length).toBe(before + 1);

    // The same in a window that is not focused: seen again means up to date, not moving.
    scrolledAway.setHold("still");
    scrolledAway.setOnScreen(false);
    scrolledAway.setState("sitting", true);
    const unseen = draws.length;
    scrolledAway.setOnScreen(true);
    expect(draws.length).toBe(unseen + 1);
    expect(during(60 * SECOND)).toBe(0);
  });

  it("with Reduce Motion each state is one still draw and no timer", () => {
    const buddy = make("typing", { reducedMotion: true });
    buddy.setState("waiting", false);
    expect(draws).toHaveLength(2);
    expect(during(600 * SECOND)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a question moves for one burst, then waits at rest", () => {
    const buddy = make("typing");
    buddy.setState("waiting", true);
    expect(during(6 * SECOND)).toBeGreaterThan(3);
    expect(during(60 * SECOND) / 60).toBeLessThanOrEqual(0.3);
  });
});

it("keeps Soot on whole pixels at every size and screen", () => {
  for (let size = 16; size <= 200; size += 1) {
    const { px, offset } = rigDisplaySize(size);
    expect(px % 32).toBe(0);
    expect(px).toBeGreaterThan(0);
    expect(Number.isInteger(offset)).toBe(true);
    for (const dpr of [1, 1.25, 1.5, 2, 3]) {
      const perArtPixel = (px * dpr) / 64;
      expect(rigImageRendering(px, dpr), `${px}px at ${dpr}x`).toBe(Number.isInteger(perArtPixel) ? "pixelated" : "auto");
    }
  }
});

it("reads Low Power Mode and real heat as a reason to stop, and a warm Mac as none", () => {
  expect([undefined, {}, { lowPower: false, thermal: "nominal" }, { thermal: "fair" }].map((p) => powerIsSaving(p as never))).toEqual([false, false, false, false]);
  expect([{ lowPower: true }, { thermal: "serious" }, { lowPower: false, thermal: "critical" }].map((p) => powerIsSaving(p as never))).toEqual([true, true, true]);
});
