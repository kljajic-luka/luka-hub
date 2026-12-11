import { describe, expect, it } from "vitest";
import type { RunSnapshot, ThreadRecord, ThreadWorktreeSummary } from "../src/types.ts";
import {
  agentShortName,
  buildSidebarGroups,
  classifySidebarRow,
  formatElapsed,
  formatShortAge,
  holdSidebarPlacement,
  placementOf,
  planProgress,
  type SidebarSignals
} from "../src/utils/sidebarGroups.ts";
import { applyThreadNameUpdates } from "../src/utils/threadNames.ts";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");

function thread(id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id,
    title: id,
    workspaceId: "hub",
    mode: "edit",
    activeAgent: "claude",
    worktreePath: null,
    worktreeBranch: null,
    createdAt: "2026-12-10T08:00:00.000Z",
    updatedAt: "2026-12-10T11:00:00.000Z",
    ...extra
  };
}

function run(threadId: string, extra: Partial<RunSnapshot> = {}): RunSnapshot {
  return {
    id: `run-${threadId}`,
    threadId,
    workspaceId: "hub",
    agent: "antigravity",
    status: "running",
    startedAt: "2026-12-10T11:58:18.000Z",
    lastSeq: 4,
    ...extra
  };
}

function wt(threadId: string, extra: Partial<ThreadWorktreeSummary> = {}): ThreadWorktreeSummary {
  return {
    threadId,
    branch: `feat/${threadId}`,
    targetBranch: "main",
    changedCount: 0,
    totalAdditions: 0,
    totalDeletions: 0,
    aheadCommits: 0,
    ...extra
  };
}

function signals(extra: Partial<SidebarSignals> = {}): SidebarSignals {
  return { running: new Map(), needsYou: new Set(), now: NOW, ...extra };
}

describe("sidebar groups (ADR 0038)", () => {
  it("puts each thread in one group, in a fixed group order, hiding empty groups", () => {
    const threads = [thread("old"), thread("asks"), thread("work"), thread("merge"), thread("pending")];
    const groups = buildSidebarGroups(threads, signals({
      running: new Map([["work", run("work", { todos: [
        { content: "a", status: "completed" },
        { content: "b", status: "completed" },
        { content: "c", status: "completed" },
        { content: "Run the tests", activeForm: "Running tests", status: "in_progress" }
      ] })]]),
      needsYou: new Set(["asks"]),
      questions: new Map([["asks", { question: "Rotate the old\n secret?", askedAt: "2026-12-10T11:58:00.000Z" }]]),
      worktrees: new Map([["merge", wt("merge", { aheadCommits: 2 })], ["pending", wt("pending", { changedCount: 3, totalAdditions: 120, totalDeletions: 8 })]])
    }));
    expect(groups.map((g) => [g.id, g.label, g.rows.map((r) => r.thread.id)])).toEqual([
      ["needs", "Needs you", ["asks"]],
      ["working", "Working", ["work"]],
      ["done", "Done", ["merge", "pending"]],
      ["earlier", "Earlier", ["old"]]
    ]);
    const [needs, working, done] = groups;
    expect(needs.rows[0]).toMatchObject({ state: "asks", line: "Asks: Rotate the old secret?", stateLabel: "Needs you" });
    expect(working.rows[0]).toMatchObject({
      state: "working",
      line: "Running tests",
      live: true,
      progress: { done: 3, total: 4 },
      agent: "antigravity"
    });
    expect(done.rows.find((r) => r.thread.id === "pending")).toMatchObject({
      state: "changes",
      line: "Changes to commit · 3 files",
      diff: { additions: 120, deletions: 8 }
    });
    expect(done.rows.find((r) => r.thread.id === "merge")).toMatchObject({ state: "ready", line: "Ready to merge · 2 commits" });
    expect(buildSidebarGroups([thread("only")], signals()).map((g) => g.id)).toEqual(["earlier"]);
  });

  it("prefers narration, then the plan step, then the tool step for the live line", () => {
    const t = thread("w");
    const line = (r: RunSnapshot) => classifySidebarRow(t, signals({ running: new Map([["w", r]]) })).line;
    expect(line(run("w", { latestNarration: { text: "Reading the sidebar", at: "x" } as RunSnapshot["latestNarration"], latestStep: { kind: "tool", title: "Bash" } }))).toBe("Reading the sidebar");
    expect(line(run("w", { latestStep: { kind: "tool", title: "Edit WorkspaceSidebar.tsx" } }))).toBe("Edit WorkspaceSidebar.tsx");
    expect(line(run("w"))).toBe("Starting");
  });

  it("sends stopped runs and proposals to Needs you, and unseen results to Done", () => {
    const s = signals({
      unseen: new Map([
        ["stop", { kind: "stopped" as const, headline: "Claude hit its usage limit", finishedAt: "2026-12-10T11:50:00.000Z" }],
        ["fresh", { kind: "review" as const, headline: "Added the HMAC header" }]
      ]),
      unreadDone: new Set(["unread"]),
      reviews: new Map([["lesson", [{ id: "r1", workspaceId: "hub", threadId: "lesson", kind: "lesson" as const, source: "retro" as const, title: "Quote globs", createdAt: "2026-12-10T11:00:00.000Z" }]]])
    });
    expect(classifySidebarRow(thread("stop"), s)).toMatchObject({ group: "needs", state: "stopped", stateLabel: "Stopped" });
    expect(classifySidebarRow(thread("lesson"), s)).toMatchObject({ group: "needs", state: "review", line: "Retro lesson: Quote globs" });
    expect(classifySidebarRow(thread("fresh"), s)).toMatchObject({ group: "done", state: "finished", line: "Added the HMAC header" });
    expect(classifySidebarRow(thread("unread"), s)).toMatchObject({ group: "done", line: "Not opened yet" });
  });

  it("treats a branch with commits but no activity for 3 days as Earlier (likely squash-merged)", () => {
    const old = thread("stale", { updatedAt: "2026-12-06T11:00:00.000Z" });
    expect(classifySidebarRow(old, signals({ worktrees: new Map([["stale", wt("stale", { aheadCommits: 4 })]]) })).group).toBe("earlier");
  });

  it("marks only read-only threads, skips auto-run threads, and caps Earlier when asked", () => {
    expect(classifySidebarRow(thread("a", { mode: "ask" }), signals()).readOnly).toBe(true);
    expect(classifySidebarRow(thread("e"), signals()).readOnly).toBe(false);
    const many = Array.from({ length: 12 }, (_, i) => thread(`t${i}`, { updatedAt: `2026-12-0${(i % 9) + 1}T10:00:00.000Z` }));
    const groups = buildSidebarGroups([...many, thread("auto", { autoRunId: "a1" })], signals({ earlierLimit: 8 }));
    expect(groups[0].rows).toHaveLength(8);
    expect(groups.flatMap((g) => g.rows).some((r) => r.thread.id === "auto")).toBe(false);
  });
});

describe("holding rows in place while pointing at the list", () => {
  it("keeps groups and order, updates contents, adds new rows at the end of their group, drops gone rows", () => {
    const threads = [thread("a"), thread("b", { updatedAt: "2026-12-10T10:00:00.000Z" }), thread("c", { updatedAt: "2026-12-10T09:00:00.000Z" })];
    const before = buildSidebarGroups(threads, signals({ running: new Map([["a", run("a")]]) }));
    const held = placementOf(before);
    // "a" finishes, "b" starts working, "c" is deleted, "d" is new and working.
    const after = buildSidebarGroups([thread("a"), thread("b"), thread("d")], signals({
      running: new Map([["b", run("b")], ["d", run("d")]]),
      unreadDone: new Set(["a"])
    }));
    const shown = holdSidebarPlacement(held, after);
    expect(shown.map((g) => [g.id, g.rows.map((r) => r.thread.id)])).toEqual([
      ["working", ["a", "d"]],
      ["earlier", ["b"]]
    ]);
    // Contents are live even though the place is held.
    expect(shown[0].rows[0].state).toBe("finished");
    expect(shown[1].rows[0].state).toBe("working");
    // Released: the real order returns.
    expect(after.map((g) => g.id)).toEqual(["working", "done"]);
  });
});

describe("row details", () => {
  it("formats ages, elapsed time, progress and agent marks", () => {
    expect(formatShortAge("2026-12-10T11:58:00.000Z", NOW)).toBe("2m");
    expect(formatShortAge("2026-12-10T11:00:00.000Z", NOW)).toBe("1h");
    expect(formatShortAge("2026-12-08T12:00:00.000Z", NOW)).toBe("2d");
    expect(formatShortAge("2026-12-10T11:59:40.000Z", NOW)).toBe("now");
    expect(formatShortAge("garbage", NOW)).toBe("");
    expect(formatElapsed("2026-12-10T11:58:18.000Z", NOW)).toBe("1m 42s");
    expect(formatElapsed("2026-12-10T11:59:18.000Z", NOW)).toBe("42s");
    expect(formatElapsed("2026-12-10T10:55:00.000Z", NOW)).toBe("1h 05m");
    expect(planProgress([])).toBeUndefined();
    expect(planProgress([{ content: "x", status: "completed" }, { content: "y", status: "pending" }])).toEqual({ done: 1, total: 2 });
    expect(agentShortName("antigravity")).toEqual({ short: "AG", name: "Antigravity" });
    expect(agentShortName("claude")?.short).toBe("CL");
    expect(agentShortName(undefined)).toBeUndefined();
  });
});

describe("applying background names", () => {
  it("updates title and branch, keeps the same array when nothing changed, and never beats a manual rename", () => {
    const threads = [thread("a", { title: "When we record in this hub, can you tell me w...", titleSource: "prompt" }), thread("b", { title: "Mine", titleSource: "manual" })];
    const next = applyThreadNameUpdates(threads, [
      { threadId: "a", title: "Voice transcription model", titleSource: "model", worktreeBranch: "docs/voice-transcription-model" },
      { threadId: "b", title: "Model name", titleSource: "model", worktreeBranch: null }
    ]);
    expect(next[0]).toMatchObject({ title: "Voice transcription model", titleSource: "model", worktreeBranch: "docs/voice-transcription-model" });
    expect(next[1]).toBe(threads[1]);
    expect(applyThreadNameUpdates(next, [{ threadId: "a", title: "Voice transcription model", titleSource: "model", worktreeBranch: "docs/voice-transcription-model" }])).toBe(next);
    expect(applyThreadNameUpdates(threads, [])).toBe(threads);
  });
});

describe("hub thread status in the sidebar (ADR 0048 A5)", () => {
  const status = (threadId: string, s: "needs-you" | "done-unreviewed" | "error" | "working", reason: string | null = null) =>
    new Map([[threadId, { threadId, status: s, reason, since: "2026-12-10T11:30:00.000Z" }]]);

  it("a plan waiting for approval is Needs you, never Done", () => {
    const row = classifySidebarRow(thread("p"), signals({ statuses: status("p", "needs-you", "plan") }));
    expect(row).toMatchObject({ group: "needs", state: "asks", line: "Plan waiting for your approval" });
  });

  it("an error shows its reason under Needs you", () => {
    const row = classifySidebarRow(thread("e"), signals({ statuses: status("e", "error", "Rate limited") }));
    expect(row).toMatchObject({ group: "needs", state: "stopped", stateLabel: "Error", line: "Rate limited" });
  });

  it("done-unreviewed is Done even before the client saw the run finish", () => {
    const row = classifySidebarRow(thread("d"), signals({ statuses: status("d", "done-unreviewed") }));
    expect(row).toMatchObject({ group: "done", state: "finished", since: "2026-12-10T11:30:00.000Z" });
  });

  it("a live run still wins over a stored status", () => {
    const row = classifySidebarRow(thread("w"), signals({ running: new Map([["w", run("w")]]), statuses: status("w", "error", "x") }));
    expect(row.group).toBe("working");
  });
});
