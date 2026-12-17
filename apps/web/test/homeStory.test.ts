import { describe, expect, it } from "vitest";
import { projectHome, type Freshness, type HomeFact, type HomeSource, type HomeSourceId } from "../src/utils/homeState.ts";
import { briefDay, homeStory, type HomeStoryNames } from "../src/utils/homeStory.ts";
import type { HomeCommandState } from "../src/utils/homeCommands.ts";
import type { HomeAnswerOffer, HomeRetryOffer } from "../src/shared/types/homeActions.ts";
import type { OfferShown } from "../src/utils/morningOffer.ts";

const T0 = Date.parse("2026-12-15T09:00:00.000Z");
const REQUIRED: HomeSourceId[] = ["threads", "activity", "worktrees", "drafts", "autoRuns", "health", "brief"];

function sources(over: Partial<Record<HomeSourceId, Freshness>> = {}): HomeSource[] {
  return [...REQUIRED, "usage" as const].map((id) => ({ id, owner: "test", freshness: over[id] ?? "current", required: id !== "usage" }));
}

const names: HomeStoryNames = {
  project: (id) => ({ rhythm: "MaliRitam", hub: "Luka Hub" })[id ?? ""] ?? null,
  thread: (id) => ({ t1: "One-tap logging", t2: "Night feed timer", t3: "Inbox shortcuts" })[id ?? ""] ?? null,
  agent: (id) => ({ claude: "Claude", codex: "Codex" })[id ?? ""] ?? null
};

const answer: HomeAnswerOffer = {
  threadId: "t1",
  workspaceId: "rhythm",
  messageId: "m1",
  questionId: "q1",
  question: "How long should Undo stay visible?",
  options: [{ id: "a", label: "5 seconds" }, { id: "b", label: "10 seconds" }],
  revision: "r1",
  effect: "reply-only"
};
const retry: HomeRetryOffer = {
  threadId: "t2",
  workspaceId: "rhythm",
  failedMessageId: "f1",
  agent: "claude",
  diagnosis: "The simulator disconnected.",
  unit: "turn",
  sideEffects: "none-recorded",
  revision: "r2"
};

function fact(kind: HomeFact["kind"], key: string, extra: Partial<HomeFact> = {}): HomeFact {
  return { source: "activity", key, kind, revision: 1, since: T0, freshness: "current", actions: [], ...extra };
}
const wait = (extra: Partial<HomeFact> = {}) =>
  fact("wait", "wait:t1", { target: { workspaceId: "rhythm", threadId: "t1" }, actions: ["answer-on-home", "answer-in-thread"], answer, detail: answer.question, ...extra });
const failure = (extra: Partial<HomeFact> = {}) =>
  fact("failure", "failed:t2", { target: { workspaceId: "rhythm", threadId: "t2" }, actions: ["retry-turn", "inspect-failure"], retry, detail: "Simulator gone", since: T0 + 1, ...extra });
const working = fact("working", "run:t3", { target: { workspaceId: "hub", threadId: "t3", runId: "r3" }, actions: ["open-thread"], since: T0 + 2 });
const usage = fact("usage-warning", "usage:claude", { source: "usage", target: { agent: "claude" }, actions: ["open-usage"], detail: "Weekly 82%" });
const shown: OfferShown = {
  date: "2026-12-14",
  headline: "Two projects moved",
  level: "info",
  lines: [{ project: "MaliRitam", projectId: "rhythm", action: "Verify Undo on iPhone" }, { project: "Luka Hub", projectId: "hub", action: "Review Inbox shortcuts" }],
  stale: false
};
const brief = fact("brief", "brief:2026-12-14", { source: "brief", target: { briefDate: shown.date }, actions: ["open-brief", "brief-later"], brief: { headline: shown.headline, lines: shown.lines, stale: false }, since: T0 - 3600_000 });

const project = (facts: HomeFact[], extra: Partial<Parameters<typeof projectHome>[0]> = {}) => projectHome({ facts, sources: sources(), ...extra });

describe("Home B's story (Calm 10e)", () => {
  it("says nothing only when healthy, and checking while a required source is not current", () => {
    const clear = homeStory(project([]), null, names);
    expect(clear.kind).toBe("clear");
    expect([clear.eyebrow, clear.title, clear.line, clear.actions.length]).toEqual([null, null, null, 0]);
    for (const f of ["loading", "stale", "offline"] as const) {
      const s = homeStory(projectHome({ facts: [], sources: sources({ activity: f }) }), null, names);
      expect(s.kind).toBe("checking");
      expect(s.line?.text).toBe("Checking");
    }
    // Before the first projection there is no state at all: never clear.
    expect(homeStory(null, null, names).kind).toBe("checking");
  });

  it("leads with the hub's one-tap answer: both options and Context, nothing chosen on load", () => {
    const s = homeStory(project([wait()]), null, names);
    expect(s.kind).toBe("needs");
    expect(s.eyebrow).toBe("Needs you · MaliRitam / One-tap logging");
    expect(s.title).toBe("How long should Undo stay visible?");
    expect(s.actions.map((a) => [a.label, a.tone, a.disabled ?? false, a.pressed ?? false])).toEqual([
      ["5 seconds", "option", false, false],
      ["10 seconds", "option", false, false],
      ["Context", "quiet", false, false]
    ]);
    expect(s.actions[2]!.command).toEqual({ type: "context", threadId: "t1", workspaceId: "rhythm" });
    expect(s.pose).toBe("needs");
    expect(s.announce).toBe("Needs you · How long should Undo stay visible?");
  });

  it("keeps the question in view and the options locked while this device's answer is out", () => {
    const pending: HomeCommandState = {
      key: "answer:t1:m1",
      command: { kind: "answer", offer: answer, optionId: "b" },
      clientSendId: "s1",
      phase: "pending",
      notice: "Sending your answer"
    };
    const s = homeStory(project([wait()], { commands: [pending] }), null, names);
    expect(s.title).toBe(answer.question);
    expect(s.actions.filter((a) => a.tone === "option").every((a) => a.disabled)).toBe(true);
    expect(s.actions.find((a) => a.pressed)?.label).toBe("10 seconds");
    expect(s.notice).toBe("Sending your answer");
    // Context is never locked: the thread is always one tap away.
    expect(s.actions.find((a) => a.id === "context")?.disabled).toBeUndefined();
  });

  it("a wait the hub did not offer gets the thread, never invented options", () => {
    const s = homeStory(project([wait({ answer: undefined, actions: ["answer-in-thread"], detail: "Approve the plan?" })]), null, names);
    expect(s.title).toBe("Approve the plan?");
    expect(s.actions.map((a) => a.label)).toEqual(["Open thread"]);
  });

  it("a failure offers Retry only with the hub's verified retry, always Inspect, and Dismiss (F14)", () => {
    const safe = homeStory(project([failure()]), null, names);
    expect(safe.kind).toBe("failed");
    expect(safe.eyebrow).toBe("Failed · MaliRitam / Night feed timer");
    expect(safe.title).toBe("The simulator disconnected.");
    expect(safe.detail).toMatch(/retry safely/);
    expect(safe.actions.map((a) => [a.label, a.tone])).toEqual([["Retry", "primary"], ["Inspect failure", "quiet"], ["Dismiss", "quiet"]]);
    // Only an explicit dismissal settles a failure: opening or retrying it does not.
    expect(safe.actions.at(-1)?.command).toMatchObject({ type: "dismiss" });

    const unsafe = homeStory(project([failure({ retry: undefined, actions: ["inspect-failure"] })]), null, names);
    expect(unsafe.actions.map((a) => a.label)).toEqual(["Inspect failure", "Dismiss"]);
    expect(unsafe.detail).not.toMatch(/safely/);
    expect(unsafe.title).toBe("Simulator gone");
  });

  it("running work is one line beside Soot that opens the thread", () => {
    const s = homeStory(project([working]), null, names);
    expect(s.kind).toBe("running");
    expect([s.eyebrow, s.title, s.actions.length]).toEqual([null, null, 0]);
    expect(s.line).toEqual({ text: "Running · Luka Hub / Inbox shortcuts", command: { type: "open-thread", threadId: "t3", workspaceId: "hub" } });
    expect(s.pose).toBe("working");
  });

  it("the brief leads only as this surface showed it, with two lines, Review plan and Later", () => {
    const s = homeStory(project([brief]), shown, names);
    expect(s.kind).toBe("morning");
    expect(s.eyebrow).toBe("Morning brief · Monday, 14 December");
    expect(s.lines).toEqual([{ project: "MaliRitam", action: "Verify Undo on iPhone" }, { project: "Luka Hub", action: "Review Inbox shortcuts" }]);
    expect(s.actions.map((a) => a.command.type)).toEqual(["review-plan", "later"]);
    // Not shown here (another device has it, or it was put off): no interruption.
    expect(homeStory(project([brief]), null, names).kind).toBe("clear");
  });

  it("P04: two waits, a failure, running work, a brief and 82% usage: one lead, the rest counted, the warning kept", () => {
    const second = wait({ key: "wait:t9", target: { workspaceId: "hub", threadId: "t9" }, since: T0 + 5, answer: undefined, actions: ["answer-in-thread"] });
    const p = project([wait(), second, failure(), working, brief, usage]);
    const s = homeStory(p, shown, names);
    expect(s.kind).toBe("needs");
    expect(s.title).toBe(answer.question);
    expect(s.more).toEqual({ text: "1 needs you · 1 failed", command: { type: "inbox" } });
    expect(s.warning).toEqual({ text: "Claude usage · Weekly 82%", command: { type: "usage", agent: "claude" } });
  });

  it("every action a lead offers has a control: a command never vanishes", () => {
    const cases: Array<[HomeFact[], OfferShown | null]> = [[[wait()], null], [[failure()], null], [[brief], shown], [[wait({ answer: undefined, actions: ["answer-in-thread"] })], null]];
    for (const [facts, offer] of cases) {
      const s = homeStory(project(facts), offer, names);
      const lead = facts[0]!;
      const types = new Set(s.actions.map((a) => a.command.type));
      if (lead.actions.includes("answer-on-home")) expect(types.has("answer")).toBe(true);
      if (lead.actions.includes("answer-in-thread")) expect(types.has("context")).toBe(true);
      if (lead.actions.includes("retry-turn")) expect(types.has("retry")).toBe(true);
      if (lead.actions.includes("inspect-failure")) expect(types.has("inspect")).toBe(true);
      if (lead.actions.includes("open-brief")) expect(types.has("review-plan")).toBe(true);
      if (lead.actions.includes("brief-later")) expect(types.has("later")).toBe(true);
    }
  });

  it("a usage warning alone is said without taking the lead", () => {
    const s = homeStory(project([usage]), null, names);
    expect(s.kind).toBe("clear");
    expect(s.warning?.text).toBe("Claude usage · Weekly 82%");
  });

  it("names the brief's own date whatever the device's zone", () => {
    expect(briefDay("2026-12-14")).toBe("Monday, 14 December");
    expect(briefDay("2027-03-28")).toBe("Sunday, 28 March");
  });
});
