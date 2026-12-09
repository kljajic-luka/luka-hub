import { describe, expect, it } from "vitest";
import type { AutoRunState, AutoRunView } from "../src/types.ts";
import {
  actionReducer,
  diffBudget,
  elapsed,
  repairLine,
  shotCaption,
  shotUrl,
  phaseIndex,
  frictionReply,
  pillSummary,
  queueLine,
  receiptLines,
  runTopic,
  seenIds,
  statusWords,
  steerCopy,
  sweepLine,
  timeline
} from "../src/utils/autoRunSupervisor.ts";

function run(overrides: Partial<AutoRunView> = {}): AutoRunView {
  return {
    id: "a1-x",
    slot: 1,
    startedAt: "2026-12-08T09:00:00.000Z",
    status: "running",
    phase: "building",
    day: "today",
    live: true,
    external: false,
    hasWorktree: true,
    canStop: true,
    canSteer: true,
    canDiscard: false,
    canRevert: false,
    needsYou: false,
    ...overrides
  };
}

function state(runs: AutoRunView[], overrides: Partial<AutoRunState> = {}): AutoRunState {
  return {
    enabled: true,
    at: "2026-12-08T10:00:00.000Z",
    killSwitch: false,
    cap: 3,
    capSource: "default",
    usedToday: runs.length,
    accounts: [],
    runs,
    ...overrides
  };
}

describe("auto-run pill", () => {
  it("says how many agents are building, and breathes only then", () => {
    const s = pillSummary(state([run(), run({ id: "a2", slot: 2 }), run({ id: "a3", slot: 3, phase: "waiting-ci" })]))!;
    expect(s).toMatchObject({ tone: "building", label: "3 agents building", short: "3", breathing: true });
  });

  it("does not breathe when every run only waits on CI", () => {
    const s = pillSummary(state([run({ phase: "waiting-ci" })]))!;
    expect(s).toMatchObject({ label: "A1 waiting for CI", breathing: false });
  });

  it("says a run is in review while Claude reads its diff (ADR 0032)", () => {
    expect(pillSummary(state([run({ phase: "reviewing" })]))).toMatchObject({ label: "A1 in review", breathing: false });
  });

  it("puts what needs Luka ahead of running work", () => {
    const s = pillSummary(state([run(), run({ id: "a2", slot: 2, status: "ready", needsYou: true })]))!;
    expect(s).toMatchObject({ tone: "attention", label: "A2 needs you", short: "A2", breathing: false });
  });

  it("counts today's merges when nothing runs, and ignores dry runs", () => {
    const s = pillSummary(
      state([
        run({ status: "merged", phase: undefined }),
        run({ id: "a2", slot: 2, status: "merged", phase: undefined }),
        run({ id: "d", slot: 3, status: "merged", dryRun: true, phase: undefined }),
        run({ id: "y", status: "merged", day: "yesterday", phase: undefined })
      ])
    )!;
    expect(s).toMatchObject({ tone: "calm", label: "2 merged today" });
  });

  it("shows the kill switch first, and a quiet label when nothing happened", () => {
    expect(pillSummary(state([run()], { killSwitch: true }))!.label).toBe("Auto-runs stopped");
    expect(pillSummary(state([]))).toMatchObject({ tone: "idle", label: "Auto-runs", short: "" });
    expect(pillSummary(null)).toBeNull();
  });
});

describe("auto-run timeline and receipts", () => {
  it("groups finished runs by day, newest first, and leaves live ones to the cards", () => {
    const groups = timeline(
      state([
        run({ id: "live" }),
        run({ id: "old", status: "held", startedAt: "2026-12-08T08:00:00.000Z" }),
        run({ id: "new", status: "merged", startedAt: "2026-12-08T09:30:00.000Z" }),
        run({ id: "y", status: "failed", day: "yesterday" })
      ])
    );
    expect(groups.map((g) => [g.label, g.runs.map((r) => r.id)])).toEqual([
      ["Today", ["new", "old"]],
      ["Yesterday", ["y"]]
    ]);
  });

  it("writes a phone-sized receipt with the PR, commit, notice and promise", () => {
    const lines = receiptLines(
      run({
        status: "merged",
        prUrl: "https://github.com/kljajic-luka/luka-hub/pull/41",
        mergeCommit: "abcdef1234",
        notice: "You can now resume from the brief.",
        claim: { topic: "Resume", promise: "Today, when I open the hub, I have to scroll." },
        steers: [{ at: "x", message: "y" }]
      })
    );
    expect(lines).toEqual([
      "Merged as PR #41, commit abcdef1.",
      "You can now resume from the brief.",
      "Today, when I open the hub, I have to scroll.",
      "Steered 1 time."
    ]);
  });

  it("explains held, failed and reverted runs in plain words", () => {
    expect(receiptLines(run({ status: "held", reasons: ["STATE.md is off limits."] }))).toEqual(["Held: nothing pushed.", "STATE.md is off limits."]);
    expect(receiptLines(run({ status: "held", dryRun: true }))[0]).toBe("Dry run: checked, nothing pushed.");
    expect(statusWords(run({ status: "merged", revert: { status: "merged", at: "x", mergeCommit: "1234567890" } })).label).toBe("Reverted");
    expect(statusWords(run({ status: "ready" }))).toEqual({ label: "PR ready", tone: "warn" });
  });

  it("names the topic from the claim, then the title, then the finding", () => {
    const finding = { id: 4, fence: 1, title: "Resume takes a scroll" };
    expect(runTopic(run({ claim: { topic: "Claimed" }, title: "Title", finding }))).toBe("Claimed");
    expect(runTopic(run({ title: "Title", finding }))).toBe("Title");
    expect(runTopic(run({ finding }))).toBe("Resume takes a scroll");
    expect(runTopic(run())).toBe("Reading its finding");
    expect(runTopic(run({ status: "held", lane: "day-one" }))).toBe("Auto-run");
  });

  it("sums up the finding queue and the QA kit's last sweep", () => {
    const findings = { queued: 4, waitingForBrowser: 3, needsLuka: 1, claimed: 2, resolved: 5, next: [], needsYou: [] };
    expect(queueLine(state([], { findings }))).toBe("1 ready to claim · 2 being fixed · 1 needs you · 3 wait for browser proofs");
    expect(queueLine(state([], { findings: { ...findings, queued: 0, waitingForBrowser: 0, needsLuka: 0, claimed: 0 } }))).toBe("Nothing to claim");
    expect(queueLine(state([]))).toBe("");
    const now = new Date("2026-12-08T10:00:00.000Z");
    expect(sweepLine(state([], { sweep: { status: "done", at: "2026-12-08T09:48:00.000Z", issues: 2, created: 1 } }), now)).toBe("The QA kit checked main 12 min ago: 2 issues, 1 new.");
    expect(sweepLine(state([], { sweep: { status: "running", at: "2026-12-08T09:59:00.000Z" } }), now)).toBe("The QA kit is checking main…");
    expect(sweepLine(state([], { sweep: { status: "failed", at: "2026-12-08T07:00:00.000Z", reason: "no Chrome" } }), now)).toBe("The QA kit could not check main 3 h ago: no Chrome");
    expect(sweepLine(state([]), now)).toBeNull();
  });

  it("marks only runs that wait on Luka as seen", () => {
    expect(seenIds(state([run({ id: "a", needsYou: true, status: "ready" }), run({ id: "b" })]))).toEqual(["a"]);
  });
});

describe("auto-run helpers", () => {
  it("formats elapsed time calmly", () => {
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T09:00:30.000Z")).toBe("now");
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T09:04:10.000Z")).toBe("4 min");
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T10:12:00.000Z")).toBe("1 h 12 min");
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T11:00:00.000Z")).toBe("2 h");
  });

  it("orders phases from getting ready to merging", () => {
    expect(phaseIndex("preparing")).toBe(0);
    expect(phaseIndex("reviewing")).toBe(5);
    expect(phaseIndex("merging")).toBe(6);
    expect(phaseIndex(undefined)).toBe(-1);
  });

  it("tells Luka what a steer does, live or resumed", () => {
    expect(steerCopy(run()).hint).toMatch(/pauses, reads this, and carries on/);
    expect(steerCopy(run({ status: "stopped" })).hint).toMatch(/picks up where it stopped/);
  });

  it("tracks each button as pending, then done or failed with a reason", () => {
    let s = actionReducer({}, { type: "start", key: "stop:a1" });
    expect(s["stop:a1"]).toEqual({ status: "pending" });
    s = actionReducer(s, { type: "fail", key: "stop:a1", error: "Network down" });
    expect(s["stop:a1"]).toEqual({ status: "failed", error: "Network down" });
    s = actionReducer(s, { type: "start", key: "stop:a1" });
    s = actionReducer(s, { type: "done", key: "stop:a1" });
    expect(s).toEqual({});
  });
});

describe("merge train and budget (ADR 0028)", () => {
  it("measures the fullest budget and warns from 80 %", () => {
    expect(diffBudget(run())).toBeNull();
    // Runs from before the production split show the total against 600 lines and 40 files.
    expect(diffBudget(run({ diff: { lines: 300, files: 3 } }))).toEqual({ label: "300 of 600 lines · 3 of 40 files", ratio: 0.5, tone: "ok" });
    expect(diffBudget(run({ diff: { lines: 100, files: 33 } }))?.tone).toBe("warn");
    expect(diffBudget(run({ diff: { lines: 891, files: 4 } }))).toMatchObject({ ratio: 1, tone: "over" });
    expect(diffBudget(run({ diff: { lines: 50, files: 2 } }), { lines: 60, files: 40 })?.tone).toBe("warn");
  });

  it("shows the production budget first (ADR 0032)", () => {
    const d = (productionLines: number, productionFiles: number, lines: number, files: number) => run({ diff: { lines, files, productionLines, productionFiles } });
    expect(diffBudget(d(120, 2, 300, 4))).toEqual({ label: "120 of 300 production lines · 2 of 6 files · 300 of 600 in total", ratio: 0.5, tone: "ok" });
    expect(diffBudget(d(250, 2, 300, 4))?.tone).toBe("warn");
    expect(diffBudget(d(100, 7, 300, 9))).toMatchObject({ ratio: 1, tone: "over" });
    // An older server sends no production limits: the total only.
    expect(diffBudget(d(120, 2, 300, 4), { lines: 800, files: 40 })?.label).toBe("300 of 800 lines · 4 of 40 files");
  });

  it("names the repair turn", () => {
    expect(repairLine(run())).toBeNull();
    const repairing = run({ repairing: "Fixing a red check: npm run lint failed", repairs: [{ at: "x", kind: "checks", summary: "Fixing a red check: npm run lint failed" }] });
    expect(repairLine(repairing)).toBe("Repair 1 of 2: Fixing a red check: npm run lint failed");
  });

  it("puts the diff and the repairs in the receipt", () => {
    const merged = run({
      status: "merged",
      phase: undefined,
      prUrl: "https://github.com/o/r/pull/42",
      diff: { lines: 547, files: 4 },
      repairs: [{ at: "x", kind: "conflict", summary: "Resolving conflicts with main in App.tsx", endedAt: "y" }]
    });
    expect(receiptLines(merged)).toEqual([
      "Merged as PR #42.",
      "Changed 547 lines in 4 files.",
      "The runner sent it back once: Resolving conflicts with main in App.tsx."
    ]);
  });

  it("captions and links screenshots", () => {
    expect(shotCaption({ file: "home-390-dark.png", width: 390, theme: "dark" })).toBe("390 px, dark");
    expect(shotCaption({ file: "sheet open.png" })).toBe("sheet open");
    expect(shotUrl("a1-x", "home 390.png")).toBe("/api/auto-runs/a1-x/shots/home%20390.png");
  });
});

describe("this got in my way", () => {
  it("says where the note went", () => {
    expect(frictionReply({ label: "F3", status: "queued", frequency: 1 }, true)).toBe("Added as F3. The next auto-run batch can take it.");
    expect(frictionReply({ label: "F3", status: "queued", frequency: 2 }, false)).toBe("Already in the queue as F3; now seen 2 times, so it moves up.");
    expect(frictionReply({ label: "F3", status: "declined", frequency: 4 }, false)).toMatch(/already declined.*stays closed/);
    expect(frictionReply({ label: "F9", status: "needs-luka", frequency: 1 }, true)).toMatch(/decision you declined/);
  });
});
