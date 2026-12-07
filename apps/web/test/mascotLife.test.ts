import { describe, expect, it } from "vitest";
import {
  ALL_IDLE_BEHAVIOURS,
  createLifeDirector,
  createSeededRandom,
  createShuffleBag,
  drawFromShuffleBag,
  nextBehaviourGapFrames,
  nextBlinkSchedule,
  stepLifeDirector
} from "../src/mascot/rig/life.ts";

describe("pixel buddy idle life director", () => {
  it("generates organic blink gaps (4-9 s, occasional 12-16 s pauses and double blinks)", () => {
    const rand = createSeededRandom(12345);
    let longPauses = 0;
    let doubles = 0;
    const total = 400;

    for (let i = 0; i < total; i += 1) {
      const sched = nextBlinkSchedule(rand);
      if (sched.gapFrames >= 720) {
        expect(sched.gapFrames).toBeLessThanOrEqual(960);
        longPauses += 1;
      } else {
        expect(sched.gapFrames).toBeGreaterThanOrEqual(240);
        expect(sched.gapFrames).toBeLessThanOrEqual(540);
      }
      if (sched.double) doubles += 1;
    }

    expect(longPauses).toBeGreaterThan(20);
    expect(longPauses).toBeLessThan(85);
    expect(doubles).toBeGreaterThan(20);
    expect(doubles).toBeLessThan(85);
  });

  it("uses 6-14 s gaps when idle and 10-20 s gaps while working", () => {
    const rand = createSeededRandom(42);
    for (let i = 0; i < 100; i += 1) {
      const idleGap = nextBehaviourGapFrames("idle", rand);
      expect(idleGap).toBeGreaterThanOrEqual(360);
      expect(idleGap).toBeLessThanOrEqual(840);

      const workGap = nextBehaviourGapFrames("typing", rand);
      expect(workGap).toBeGreaterThanOrEqual(600);
      expect(workGap).toBeLessThanOrEqual(1200);
    }
  });

  it("draws from a shuffle bag with no repeats until empty or across refill boundaries", () => {
    const rand = createSeededRandom(99);
    let bag = createShuffleBag(ALL_IDLE_BEHAVIOURS, rand);

    for (let cycle = 0; cycle < 5; cycle += 1) {
      const seen = new Set<string>();
      for (let i = 0; i < ALL_IDLE_BEHAVIOURS.length; i += 1) {
        const prevLast = bag.lastPicked;
        const draw = drawFromShuffleBag(bag, rand);
        bag = draw.bag;
        expect(draw.item).not.toBeNull();
        expect(seen.has(draw.item!)).toBe(false);
        if (i === 0 && prevLast !== null) {
          expect(draw.item).not.toBe(prevLast);
        }
        seen.add(draw.item!);
      }
      expect(seen.size).toBe(ALL_IDLE_BEHAVIOURS.length);
    }
  });

  it("is deterministic for the same seed and quiet under reduced motion", () => {
    const r1 = createSeededRandom(777);
    const r2 = createSeededRandom(777);
    let d1 = createLifeDirector("idle", { frame: 0, random: r1 });
    let d2 = createLifeDirector("idle", { frame: 0, random: r2 });
    const events1: string[] = [];
    const events2: string[] = [];

    for (let f = 0; f <= 3000; f += 60) {
      const s1 = stepLifeDirector(d1, f, r1);
      const s2 = stepLifeDirector(d2, f, r2);
      d1 = s1.director;
      d2 = s2.director;
      if (s1.event?.behaviour) events1.push(s1.event.behaviour);
      if (s2.event?.behaviour) events2.push(s2.event.behaviour);
    }

    expect(events1.length).toBeGreaterThan(2);
    expect(events1).toEqual(events2);

    const reducedRand = createSeededRandom(777);
    const reducedDir = createLifeDirector("idle", { frame: 0, reducedMotion: true, random: reducedRand });
    const reducedStep = stepLifeDirector(reducedDir, 5000, reducedRand);
    expect(reducedStep.event).toBeNull();
  });
});
