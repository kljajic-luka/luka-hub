import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BURST_MAX_MS, createRigClock } from "../src/mascot/rig/scheduler.ts";
import { ScenePlayer, sceneMs, type SceneFrame } from "../src/mascot/scenes/player.ts";
import type { SceneKind, SootScene } from "../src/utils/sootScene.ts";

/** ADR 0077: one event, one movement, never longer than five seconds, and nothing drawn at rest. */

const FRAME = 1000 / 60;
const scene = (kind: SceneKind, subject = "a", event = `${subject}:start`): SootScene => ({ kind, subject, event });

describe("the scene player", () => {
  let frames: (SceneFrame & { time: number })[] = [];
  let player: ScenePlayer;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    vi.stubGlobal("requestAnimationFrame", (fn: () => void) => setTimeout(fn, FRAME));
    vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
    frames = [];
    player = new ScenePlayer(createRigClock(), (frame) => frames.push({ ...frame, time: performance.now() }), null);
  });
  afterEach(() => {
    player.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const moving = () => frames.filter((frame) => frame.at !== null);
  const bursts = () => moving().filter((frame, i, all) => i === 0 || frame.at! < all[i - 1]!.at!).length;

  it("plays an event once, smoothly, and ends on the still pose with nothing scheduled", () => {
    player.show(scene("build"));
    vi.advanceTimersByTime(4000);
    expect(moving().length).toBeGreaterThan((sceneMs(scene("build")) / FRAME) * 0.9);
    expect(moving().length).toBeLessThanOrEqual(Math.ceil(sceneMs(scene("build")) / 16) + 1);
    expect(frames.at(-1)!.at).toBeNull();
    const drawn = frames.length;
    player.show(scene("build"));
    vi.advanceTimersByTime(60_000);
    expect(frames).toHaveLength(drawn);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows what was already there without playing it, and does not play it later", () => {
    player.show(scene("edit"), true);
    player.show(scene("edit"));
    vi.advanceTimersByTime(5000);
    expect(moving()).toHaveLength(0);
    expect(frames.length).toBeGreaterThan(0);
  });

  it("every scene fits under the ceiling", () => {
    for (const kind of ["read", "edit", "build", "terminal", "ci", "background", "needs", "success"] as const) {
      expect(sceneMs(scene(kind))).toBeLessThan(BURST_MAX_MS);
    }
  });

  it("turns a minute of constant output into a few sprints with growing rests", () => {
    for (let i = 0; i < 600; i++) {
      player.show(scene("terminal", "a", `a:output:${i}`));
      vi.advanceTimersByTime(100);
    }
    expect(bursts()).toBeGreaterThan(1);
    expect(bursts()).toBeLessThanOrEqual(6);
    const drawnMs = moving().length * FRAME;
    expect(drawnMs).toBeLessThan(10_000);
  });

  it("never draws for more than five seconds in a row, even when the work changes all the time", () => {
    for (let i = 0; i < 100; i++) {
      player.show(scene((["read", "edit", "build", "terminal"] as const)[i % 4]!, `t${i}`));
      vi.advanceTimersByTime(300);
    }
    let from = frames[0]!.time;
    let last = from;
    for (const frame of moving()) {
      if (frame.time - last > 500) from = frame.time;
      last = frame.time;
      expect(frame.time - from).toBeLessThanOrEqual(BURST_MAX_MS + FRAME);
    }
  });

  it("a hold ends the movement on its last pose, and the release does not resume it", () => {
    player.show(scene("edit"));
    vi.advanceTimersByTime(500);
    player.setHold("still");
    expect(frames.at(-1)!.at).toBeNull();
    const drawn = frames.length;
    vi.advanceTimersByTime(5000);
    player.setHold(null);
    vi.advanceTimersByTime(5000);
    expect(frames).toHaveLength(drawn);
  });

  it("news during a hold is shown still; out of sight nothing is drawn until it is back", () => {
    player.setHold("still");
    player.show(scene("read"));
    expect(frames.at(-1)).toMatchObject({ at: null, scene: { kind: "read" } });
    player.setHold("unseen");
    const drawn = frames.length;
    player.show(scene("edit", "b"));
    expect(frames).toHaveLength(drawn);
    player.setHold(null);
    expect(frames.at(-1)).toMatchObject({ at: null, scene: { kind: "edit" } });
    vi.advanceTimersByTime(5000);
    expect(moving()).toHaveLength(0);
  });

  it("other work takes over at once, and a thought in between waits for the movement to end", () => {
    player.show(scene("read"));
    vi.advanceTimersByTime(500);
    player.show(scene("working", "working", "working"));
    expect(frames.at(-1)!.scene.kind).toBe("read");
    player.show(scene("build", "b"));
    vi.advanceTimersByTime(100);
    expect(frames.at(-1)).toMatchObject({ scene: { kind: "build" } });
    expect(frames.at(-1)!.at).not.toBeNull();
  });

  it("repeats of one scene do not cut it, and the last thing shown is the newest", () => {
    player.show(scene("edit", "a"));
    vi.advanceTimersByTime(200);
    player.show(scene("edit", "b"));
    player.show(scene("edit", "c"));
    vi.advanceTimersByTime(60_000);
    expect(bursts()).toBe(2);
    expect(frames.at(-1)).toMatchObject({ at: null, scene: { subject: "c" } });
  });

  it("leaves no frame or timer behind", () => {
    player.show(scene("build"));
    vi.advanceTimersByTime(300);
    player.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
