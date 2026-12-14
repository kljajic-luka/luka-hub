import { describe, expect, it } from "vitest";
import type { AutoRunPickOption, AutoRunState, AutoRunView } from "../src/types.ts";
import {
  actionReducer,
  createAttentionTimer,
  elapsed,
  foundLine,
  noteProblem,
  NOTE_MAX,
  pendingTitle,
  pickChip,
  pickFor,
  pickLine,
  queueNoteFrom,
  runFrom,
  runsKey,
  tookLine,
  VERDICT_OPTIONS
} from "../src/utils/autoRun.ts";
import { composerPlaceholder } from "../src/utils/composerPlaceholder.ts";

/** ADR 0065, look B: the helpers behind the Auto-runs card and a job's page. */

const PICKS: AutoRunPickOption[] = [
  { agent: "claude", name: "Claude", models: [{ id: "sonnet", label: "Sonnet 5.5" }, { id: "opus", label: "Opus 5.5" }], defaultModel: "sonnet", defaultEffort: "high" },
  { agent: "antigravity", name: "Gemini", models: [{ id: "gemini-4-hydrogen", label: "4 Hydrogen" }], defaultModel: "gemini-4-hydrogen", defaultEffort: "high" },
  { agent: "codex", name: "Codex", models: [{ id: "gpt-6.2-sol", label: "Default" }], defaultModel: "gpt-6.2-sol", defaultEffort: "high" }
];

const gemini = { engine: "antigravity" as const, family: "Gemini", model: "Gemini 4 Hydrogen", effort: "high" };

function run(over: Partial<AutoRunView> = {}): AutoRunView {
  return { id: "a1-x", slot: 1, status: "running", phase: "checking", startedAt: "2026-12-14T18:00:00Z", agent: gemini, end: null, ...over } as AutoRunView;
}

describe("the hub's own finds", () => {
  it("says how many problems the hub found itself", () => {
    expect(foundLine(1)).toBe("1 problem found");
    expect(foundLine(4)).toBe("4 problems found");
  });
});

describe("the pick behind Auto", () => {
  it("says Auto until Luka picks, then the agent's name", () => {
    expect(pickChip(null, PICKS)).toBe("Auto");
    expect(pickChip({ agent: "antigravity" }, PICKS)).toBe("Gemini");
  });

  it("shows each agent with what it would run on", () => {
    expect(PICKS.map((o) => pickLine(o, null))).toEqual(["Sonnet 5.5 · High", "4 Hydrogen · High", "Default · High"]);
    expect(pickLine(PICKS[0], { agent: "claude", model: "opus", effort: "low" })).toBe("Opus 5.5 · Low");
    // Another agent's pick does not leak into this row, and an unknown model falls back.
    expect(pickLine(PICKS[1], { agent: "claude", model: "opus", effort: "low" })).toBe("4 Hydrogen · High");
    expect(pickFor(PICKS[0], { agent: "claude", model: "nope" })).toEqual({ agent: "claude", model: "sonnet", effort: "high" });
  });
});

describe("adding a job", () => {
  it("shows the note's first words at once, cut at a word", () => {
    expect(pendingTitle("Resume takes a scroll")).toBe("Resume takes a scroll");
    const t = pendingTitle("The input box stays tall after I clear it, on the phone and on the Mac");
    expect(t).toBe("The input box stays tall after I clear…");
    expect(t.length).toBeLessThanOrEqual(40);
  });

  it("refuses an empty note and one past the limit, in plain words", () => {
    expect(noteProblem(" a ")).toMatch(/few words/);
    expect(noteProblem("x".repeat(NOTE_MAX + 1))).toMatch(/4,000/);
    expect(noteProblem("Resume takes a scroll")).toBeNull();
  });

  it("Queue as Auto Run starts from the selection, else from the message's first 280 characters, on one line", () => {
    expect(queueNoteFrom("  the Resume button\n is hidden ", "whole message")).toBe("the Resume button is hidden");
    expect(queueNoteFrom("", "Short reply.\n\nSecond paragraph.")).toBe("Short reply. Second paragraph.");
    const long = queueNoteFrom("", "word ".repeat(200));
    expect(long.length).toBeLessThanOrEqual(280);
    expect(long.endsWith("word…")).toBe(true);
    expect(queueNoteFrom("", "x".repeat(400))).toHaveLength(280);
  });
});

describe("a job's page", () => {
  const state = (runs: AutoRunView[], findings = { queued: 1, claimed: 0, needsLuka: 0, resolved: 4 }) => ({ runs, findings }) as unknown as AutoRunState;

  it("says how long it took, or has been at it", () => {
    const now = Date.parse("2026-12-14T18:06:10Z");
    expect(tookLine("2026-12-14T18:00:00Z", undefined, now)).toBe("6 min");
    expect(tookLine("2026-12-14T18:06:00Z", undefined, now)).toBe("now");
    expect(tookLine("2026-12-14T17:00:00Z", "2026-12-14T17:14:20Z", now)).toBe("14 min");
    expect(tookLine("2026-12-14T17:00:00Z", "2026-12-14T17:00:20Z", now)).toBe("under 1 min");
  });

  it("takes its run from the stream, and knows when an older one may have moved on", () => {
    const one = run();
    expect(runFrom(state([one]), "a1-x")).toBe(one);
    expect(runFrom(state([one]), "a1-old")).toBeNull();
    expect(runFrom(null, "a1-x")).toBeNull();
    expect(runFrom(state([one]), null)).toBeNull();
    // A narrator's new line is not news; an ending, an undo or the queue is.
    expect(runsKey(state([run({ now: { text: "x", source: "step", at: "" } })]))).toBe(runsKey(state([one])));
    expect(runsKey(state([run({ status: "merged" })]))).not.toBe(runsKey(state([one])));
    expect(runsKey(state([run({ revert: { status: "running", at: "" } })]))).not.toBe(runsKey(state([one])));
    expect(runsKey(state([one], { queued: 2, claimed: 0, needsLuka: 0, resolved: 4 }))).not.toBe(runsKey(state([one])));
  });

  it("the message box says what the server says it is for", () => {
    const p = { busy: true, persona: false, agentName: "Claude", editMode: true, workspaceName: "Hub" };
    expect(composerPlaceholder({ ...p, job: "Your answer…" })).toBe("Your answer…");
    expect(composerPlaceholder({ ...p, job: null })).toMatch(/^Queue a follow-up/);
  });
});

describe("shared helpers", () => {
  it("formats elapsed time calmly", () => {
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T09:00:30.000Z")).toBe("now");
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T09:04:10.000Z")).toBe("4 min");
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T10:12:00.000Z")).toBe("1 h 12 min");
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T11:00:00.000Z")).toBe("2 h");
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

  it("keeps the four verdict labels of the morning brief", () => {
    expect(VERDICT_OPTIONS.map((v) => v.label)).toEqual(["Kept & noticed", "Kept, no difference noticed", "Undo / dislike", "Haven't seen yet"]);
  });

  it("accumulates visible active owner attention while ignoring hidden tabs and long idle gaps", () => {
    let clock = 10_000;
    let isVis = true;
    const timer = createAttentionTimer({ now: () => clock, idleMs: 60_000, visible: () => isVis });
    timer.start();
    clock += 20_000;
    timer.touch();
    // Hidden gap of 5 minutes is paused on visibilitychange and ignored.
    isVis = false;
    timer.pause();
    clock += 300_000;
    isVis = true;
    timer.touch();
    // Idle gap of 5 minutes caps at idleMs (60_000).
    clock += 300_000;
    expect(timer.take()).toBe(80_000);
    expect(timer.take()).toBe(0);
  });
});
