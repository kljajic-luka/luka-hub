import { describe, expect, it } from "vitest";
import {
  COMPANION_CURSOR_START,
  companionCursorFor,
  companionEvents,
  type CompanionCursor,
  type CompanionSnapshot
} from "../src/utils/companionEvents.ts";
import {
  COMPANION_TIMING,
  createCompanionPolicy,
  flushCompanion,
  nextCompanionWake,
  offerCompanionEvent,
  type CompanionMode,
  type CompanionPill
} from "../src/utils/companionPolicy.ts";
import { BUDDY_VERB_POOLS } from "../src/utils/buddyVerbs.ts";
import type { AgentActivityItem } from "../src/types.ts";

let seq = 0;
const tool = (title: string, detail: string, status: AgentActivityItem["status"] = "done"): AgentActivityItem =>
  ({ id: `a${++seq}`, kind: "tool", title, detail, status }) as AgentActivityItem;
const thinking = (): AgentActivityItem => ({ id: `a${++seq}`, kind: "thinking", title: "Thinking", status: "done" }) as AgentActivityItem;

const idle: CompanionSnapshot = { streaming: false, activity: [], hasError: false, pendingQuestions: 0, isPendingGrok: false, recentlyFinished: false, changedFiles: 0 };
const snap = (over: Partial<CompanionSnapshot>): CompanionSnapshot => ({ ...idle, ...over });

function texts(steps: CompanionSnapshot[], start: CompanionCursor = COMPANION_CURSOR_START) {
  let cursor = start;
  const out: string[] = [];
  for (const s of steps) {
    const res = companionEvents(cursor, s, 0);
    cursor = res.cursor;
    out.push(...res.events.map((e) => `${e.kind}: ${e.text}`));
  }
  return out;
}

describe("companion events (ADR 0048 E5)", () => {
  it("turns a run into started, steps, and done, in plain words from the events", () => {
    const read = tool("Read", "src/auth.ts");
    const edit = tool("Edit", "src/auth.ts");
    const test = tool("Bash", "npm test");
    expect(
      texts([
        idle,
        snap({ streaming: true }),
        snap({ streaming: true, activity: [read] }),
        snap({ streaming: true, activity: [read, tool("Read", "src/login.ts")] }),
        snap({ streaming: true, activity: [read, edit] }),
        snap({ streaming: true, activity: [read, edit, test] }),
        snap({ recentlyFinished: true, activity: [read, edit, test], changedFiles: 2 })
      ])
    ).toEqual(["started: On it", "phase: Reading src/auth.ts", "phase: Editing src/auth.ts", "phase: Running npm test", "done: Done · 2 files changed"]);
  });

  it("says needs you, with the count when there is more than one question", () => {
    expect(texts([snap({ streaming: true }), snap({ pendingQuestions: 1 })])).toEqual(["started: On it", "needs-you: Needs you"]);
    expect(texts([snap({ pendingQuestions: 3 })])).toEqual(["needs-you: Needs you · 3 questions"]);
    // A finished run that waits on an answer is not "done".
    expect(texts([snap({ pendingQuestions: 1, recentlyFinished: true })])).toEqual(["needs-you: Needs you"]);
  });

  it("names the failed step in plain words, with no joke", () => {
    const failed = tool("Bash", "npm test", "error");
    expect(texts([snap({ streaming: true }), snap({ hasError: true, activity: [failed] })])).toEqual(["started: On it", "failed: Bash failed · npm test"]);
    expect(texts([snap({ hasError: true })])).toEqual(["failed: The run failed"]);
  });

  it("has no news for a thread that comes into view mid-run or already waiting", () => {
    const running = snap({ streaming: true, activity: [tool("Edit", "a.ts")] });
    expect(texts([running], companionCursorFor(running))).toEqual([]);
    const waiting = snap({ pendingQuestions: 1 });
    expect(texts([waiting], companionCursorFor(waiting))).toEqual([]);
  });

  it("never uses a word from the old whimsical lists", () => {
    // "Done" and the two plain waiting labels were never whimsical.
    const old = new Set(Object.values(BUDDY_VERB_POOLS).flat().filter((v) => v !== "Done" && !v.startsWith("Waiting on")));
    const said = texts([
      snap({ streaming: true }),
      snap({ streaming: true, activity: [thinking()] }),
      snap({ streaming: true, activity: [tool("Grep", "TODO")] }),
      snap({ streaming: true, activity: [tool("Bash", "npm run build")] }),
      snap({ isPendingGrok: true }),
      snap({ recentlyFinished: true })
    ]);
    expect(said.length).toBeGreaterThanOrEqual(4);
    for (const line of said) {
      expect(old.has(line.split(": ")[1]!)).toBe(false);
      expect(line).not.toMatch(/!/);
    }
  });
});

/** A busy five-minute run: a new step every 2 s, Luka typing for 20 s in the middle. */
function fiveMinuteRun(mode: CompanionMode) {
  const kinds: Array<[string, string]> = [["Read", "src/a.ts"], ["Edit", "src/a.ts"], ["Bash", "npm test"], ["Grep", "useState"], ["Bash", "npm run build"]];
  const activity: AgentActivityItem[] = [];
  let cursor = COMPANION_CURSOR_START;
  let policy = createCompanionPolicy(mode);
  const pills: CompanionPill[] = [];
  const eventTexts = new Set<string>();
  const typing = (t: number) => t >= 100_000 && t < 120_000;
  const take = (pill: CompanionPill | null, now: number) => {
    if (!pill) return;
    expect(typing(now)).toBe(false);
    pills.push(pill);
  };
  for (let now = 0; now <= 305_000; now += 250) {
    const ctx = { now, lastKeystrokeAt: typing(now) ? now : null };
    let s: CompanionSnapshot;
    if (now < 300_000) {
      if (now > 0 && now % 2000 === 0) {
        const [title, detail] = kinds[(now / 2000) % kinds.length]!;
        activity.push(tool(title, detail));
      }
      s = snap({ streaming: true, activity: [...activity] });
    } else s = snap({ recentlyFinished: true, activity: [...activity], changedFiles: 4 });
    const res = companionEvents(cursor, s, now);
    cursor = res.cursor;
    for (const event of res.events) {
      eventTexts.add(event.text);
      const step = offerCompanionEvent(policy, event, ctx);
      policy = step.policy;
      take(step.pill, now);
    }
    const wake = nextCompanionWake(policy, ctx);
    if (wake !== null && wake <= now) {
      const step = flushCompanion(policy, ctx);
      policy = step.policy;
      take(step.pill, now);
    }
  }
  return { pills, eventTexts };
}

describe("companion on a recorded five-minute run (report slice 24)", () => {
  it("On: at most 12 pills, each built from an event, none while typing", () => {
    const { pills, eventTexts } = fiveMinuteRun("on");
    expect(pills.length).toBeLessThanOrEqual(12);
    expect(pills.length).toBeGreaterThanOrEqual(8);
    for (const p of pills) expect(eventTexts.has(p.text)).toBe(true);
    expect(pills[0]!.text).toBe("On it");
    expect(pills.at(-1)!.text).toBe("Done · 4 files changed");
    const quiet = pills.filter((p) => p.kind === "phase" || p.kind === "started");
    for (let i = 1; i < quiet.length; i++) expect(quiet[i]!.shownAt - quiet[i - 1]!.shownAt).toBeGreaterThanOrEqual(COMPANION_TIMING.minGapMs);
    // VoiceOver hears only the last one.
    expect(pills.filter((p) => p.announce).map((p) => p.kind)).toEqual(["done"]);
  });

  it("Quiet: only Needs you, Done and Failed; Off: nothing", () => {
    expect(fiveMinuteRun("quiet").pills.map((p) => p.kind)).toEqual(["done"]);
    expect(fiveMinuteRun("off").pills).toEqual([]);
  });
});
