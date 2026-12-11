import { describe, expect, it } from "vitest";
import {
  COMPANION_TIMING,
  companionShouldSit,
  createCompanionPolicy,
  flushCompanion,
  nextCompanionWake,
  offerCompanionEvent,
  parseCompanionMode,
  setCompanionMode,
  type CompanionEvent,
  type CompanionPill,
  type CompanionPolicy
} from "../src/utils/companionPolicy.ts";

const ctx = (now: number, lastKeystrokeAt: number | null = null) => ({ now, lastKeystrokeAt });
const ev = (kind: CompanionEvent["kind"], at: number, text = kind, phase?: string): CompanionEvent => ({ kind, at, text, phase });

/** Runs events through the policy on a 250 ms clock, as the lane's timer would. */
function play(events: CompanionEvent[], endAt: number, start: CompanionPolicy = createCompanionPolicy(), typingAt: number[] = []) {
  let policy = start;
  const pills: CompanionPill[] = [];
  const queue = [...events].sort((a, b) => a.at - b.at);
  for (let now = 0; now <= endAt; now += 250) {
    const lastKey = typingAt.filter((t) => t <= now).pop() ?? null;
    while (queue.length && queue[0]!.at <= now) {
      const step = offerCompanionEvent(policy, queue.shift()!, ctx(now, lastKey));
      policy = step.policy;
      if (step.pill) pills.push(step.pill);
    }
    const wake = nextCompanionWake(policy, ctx(now, lastKey));
    if (wake !== null && wake <= now) {
      const step = flushCompanion(policy, ctx(now, lastKey));
      policy = step.policy;
      if (step.pill) pills.push(step.pill);
    }
  }
  return { pills, policy };
}

describe("companion policy (ADR 0048 E5)", () => {
  it("shows at most 12 pills in a busy five-minute run, each built from an event", () => {
    const phases = ["plan", "read", "edit", "test"];
    const events: CompanionEvent[] = [ev("started", 0, "On it · planning")];
    // A step every 3 s, changing phase every time: far more than anyone should read.
    for (let t = 3000, i = 0; t < 300_000; t += 3000, i++) events.push(ev("phase", t, `Step ${i}`, `${phases[i % 4]}-${i}`));
    events.push(ev("done", 300_000, "Done · 2 files, tests green"));
    const { pills } = play(events, 301_000);
    expect(pills.length).toBeLessThanOrEqual(12);
    expect(pills.length).toBeGreaterThanOrEqual(8);
    const texts = new Set(events.map((e) => e.text));
    for (const p of pills) expect(texts.has(p.text)).toBe(true);
    expect(pills[0]!.kind).toBe("started");
    expect(pills.at(-1)!.kind).toBe("done");
    // Quiet pills keep their distance.
    const quiet = pills.filter((p) => p.kind === "phase");
    for (let i = 1; i < quiet.length; i++) expect(quiet[i]!.shownAt - quiet[i - 1]!.shownAt).toBeGreaterThanOrEqual(COMPANION_TIMING.minGapMs);
  });

  it("folds a burst into one pill with the latest text", () => {
    const events = [ev("started", 0), ev("phase", 1000, "Reading a.ts", "read"), ev("phase", 2000, "Editing a.ts", "edit"), ev("phase", 3000, "Edited 6 files", "edit-more"), ev("phase", 4000, "Running tests", "test")];
    const { pills } = play(events, 40_000);
    expect(pills.map((p) => [p.text, p.shownAt])).toEqual([["started", 0], ["Running tests", COMPANION_TIMING.minGapMs]]);
  });

  it("says nothing new for the same phase twice", () => {
    const { pills } = play([ev("started", 0), ev("phase", 40_000, "Reading a.ts", "read"), ev("phase", 80_000, "Reading b.ts", "read")], 120_000);
    expect(pills.map((p) => p.text)).toEqual(["started", "Reading a.ts"]);
  });

  it("never shows a pill while Luka types, then shows the urgent one first", () => {
    const typing = [];
    for (let t = 9000; t <= 14_000; t += 500) typing.push(t);
    const events = [ev("started", 0), ev("phase", 10_000, "Editing", "edit"), ev("needs-you", 11_000, "Needs you · approve npm install?")];
    const { pills } = play(events, 30_000, createCompanionPolicy(), typing);
    for (const p of pills) {
      const lastKey = typing.filter((t) => t <= p.shownAt).pop();
      if (lastKey !== undefined) expect(p.shownAt - lastKey).toBeGreaterThanOrEqual(COMPANION_TIMING.typingHoldMs);
    }
    expect(pills.map((p) => p.kind)).toEqual(["started", "needs-you"]);
    expect(pills[1]!.shownAt).toBe(14_000 + COMPANION_TIMING.typingHoldMs);
  });

  it("shows needs-you, failed and done at once, past the rate limit, and announces only those", () => {
    const { pills } = play([ev("started", 0), ev("phase", 1000, "Editing", "edit"), ev("needs-you", 2000), ev("failed", 3000)], 10_000);
    expect(pills.map((p) => [p.kind, p.shownAt, p.announce])).toEqual([
      ["started", 0, false],
      ["needs-you", 2000, true],
      ["failed", 3000, true]
    ]);
    expect(pills[1]!.until - pills[1]!.shownAt).toBe(COMPANION_TIMING.urgentPillMs);
  });

  it("Quiet keeps only the pills that matter and Off shows none", () => {
    const events = [ev("started", 0), ev("phase", 35_000, "Editing", "edit"), ev("needs-you", 40_000), ev("done", 50_000)];
    expect(play(events, 60_000, createCompanionPolicy("quiet")).pills.map((p) => p.kind)).toEqual(["needs-you", "done"]);
    expect(play(events, 60_000, createCompanionPolicy("off")).pills).toEqual([]);
    expect(setCompanionMode({ ...createCompanionPolicy(), pending: ev("phase", 0) }, "off").pending).toBeNull();
    expect(parseCompanionMode("quiet")).toBe("quiet");
    expect(parseCompanionMode("loud")).toBe("on");
    expect(parseCompanionMode(null)).toBe("on");
  });

  it("sits once a run is a long run and stands again when it ends", () => {
    let policy = offerCompanionEvent(createCompanionPolicy(), ev("started", 1000), ctx(1000)).policy;
    expect(companionShouldSit(policy, 1000 + COMPANION_TIMING.sitAfterMs - 1)).toBe(false);
    expect(companionShouldSit(policy, 1000 + COMPANION_TIMING.sitAfterMs)).toBe(true);
    policy = offerCompanionEvent(policy, ev("done", 90_000), ctx(90_000)).policy;
    expect(companionShouldSit(policy, 200_000)).toBe(false);
    expect(companionShouldSit(createCompanionPolicy(), 200_000)).toBe(false);
  });
});
