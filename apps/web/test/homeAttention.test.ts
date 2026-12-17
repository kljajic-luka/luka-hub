/**
 * Phone Home and the shared attention list (ADR 0073 NavA, ADR 0075 F14, F16, F17, F23, F24, F65):
 * one direct action, the View all count, two unique recents, running work and the tools.
 */
import { describe, expect, it } from "vitest";
import type { ThreadStatusView } from "../src/api.ts";
import type { RunSnapshot, ThreadRecord } from "../src/types.ts";
import { homeState, type HomeInputs } from "../src/utils/homeSources.ts";
import { ago, phoneHome, type PhoneHomeNames } from "../src/utils/homeAttention.ts";
import { attentionEntries, emptyLine, inboxEntries, toolMatches } from "../src/utils/macInbox.ts";

const T0 = Date.parse("2026-12-17T09:00:00.000Z");
const iso = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const thread = (id: string, minutes: number, extra: Partial<ThreadRecord> = {}): ThreadRecord => ({
  id, title: `Title ${id}`, workspaceId: "rhythm", mode: "edit", activeAgent: "claude", worktreePath: null, worktreeBranch: null,
  createdAt: iso(-600), updatedAt: iso(minutes), ...extra
});
const status = (threadId: string, s: ThreadStatusView["status"], since: string, reason: string | null = null, failed?: string): [string, ThreadStatusView] =>
  [threadId, { threadId, status: s, reason, since, ...(failed ? { failed } : {}) }];
const run = (threadId: string, startedAt: string): RunSnapshot => ({ id: `r-${threadId}`, threadId, workspaceId: "rhythm", agent: "claude", status: "running", startedAt, lastSeq: 1 });

function inputs(threads: ThreadRecord[], activity: Partial<HomeInputs["activity"]> = {}, over: Partial<HomeInputs> = {}): HomeInputs {
  return {
    threads: { freshness: "current", list: threads },
    activity: { freshness: "current", statuses: new Map(), runs: [], awaitingReply: new Set(), unseen: [], pendingReviews: [], ...activity },
    unreadDone: new Set(),
    drafts: {},
    worktrees: { freshness: "current", byThread: {} },
    autoRuns: { freshness: "current", state: null },
    health: { freshness: "current", alerts: [] },
    usage: { freshness: "current", accounts: [] },
    now: T0,
    ...over
  };
}
const names: PhoneHomeNames = {
  project: (id) => (id === "rhythm" ? "Rhythm" : id === "studio" ? "Studio" : null),
  thread: (id) => (id ? `Title ${id}` : null),
  agent: (id) => (id === "claude" ? "Claude" : null),
  day: (d) => d
};

describe("phone Home (NavA)", () => {
  it("with nothing waiting: no action, and the two newest threads, unique", () => {
    const threads = [thread("old", -300), thread("new", -1), thread("mid", -60), thread("new", -1), thread("gone", 0, { archivedAt: iso(0) })];
    const home = phoneHome(homeState(inputs(threads)), threads, names, undefined, T0);
    expect(home.primary).toBeNull();
    expect(home.running).toBeNull();
    expect(home.recents.map((r) => r.thread.id)).toEqual(["new", "mid"]);
    expect(home.recents[0]!.context).toBe("Rhythm · 1 min ago");
  });

  it("one direct action: a plan says Review plan and opens its thread to answer", () => {
    const threads = [thread("plan", -10), thread("a", -2), thread("b", -3)];
    const home = phoneHome(homeState(inputs(threads, { statuses: new Map([status("plan", "needs-you", iso(-5), "plan")]) })), threads, names, undefined, T0);
    expect(home.primary).toMatchObject({ title: "Review plan", context: "Rhythm · Title plan", tone: "needs", route: { to: "thread", threadId: "plan", focus: "answer" } });
    // The card's thread is not repeated among the recents (F16).
    expect(home.recents.map((r) => r.thread.id)).toEqual(["a", "b"]);
  });

  it("a question shows the question itself", () => {
    const threads = [thread("q", -10)];
    const p = homeState(inputs(threads, { statuses: new Map([status("q", "needs-you", iso(-5), "question")]), questions: new Map([["q", { question: "Allow a rest day?", askedAt: iso(-5) }]]) }));
    expect(phoneHome(p, threads, names).primary?.title).toBe("Allow a rest day?");
  });

  it("multiple failures: the oldest leads, each can be dismissed, and View all counts them all", () => {
    const threads = [thread("f1", -30), thread("f2", -20)];
    const p = homeState(inputs(threads, { statuses: new Map([status("f1", "error", iso(-30), "Claude could not sign in"), status("f2", "error", iso(-20), "Timed out")]) }));
    const home = phoneHome(p, threads, names);
    expect(home.primary).toMatchObject({ title: "See why it failed", context: "Rhythm · Title f1 · Claude could not sign in", tone: "failed", failure: { threadId: "f1" } });
    expect(attentionEntries(inboxEntries(p, [], threads, [], null)).map((e) => e.key)).toEqual(["thread:f1", "thread:f2"]);
  });

  it("a draft and a failure on one thread: one row that says both, and the card is the failure (F14)", () => {
    const threads = [thread("t", -5)];
    const p = homeState(inputs(threads, { statuses: new Map([status("t", "error", iso(-6), "The run failed")]) }, { drafts: { t: "ok" } }));
    const rows = attentionEntries(inboxEntries(p, [], threads, [], null));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.note).toBe("Failed · Unsent draft");
    expect(phoneHome(p, threads, names).primary?.title).toBe("See why it failed");
  });

  it("a retry keeps its failure on Home while it runs (F14)", () => {
    const threads = [thread("t", -5)];
    const p = homeState(inputs(threads, { statuses: new Map([status("t", "working", iso(-1), null, "Claude could not sign in")]), runs: [run("t", iso(-1))] }));
    const home = phoneHome(p, threads, names);
    expect(home.primary).toMatchObject({ title: "See why it failed", failure: { threadId: "t" } });
    expect(home.running?.threadId).toBe("t");
  });

  it("a running task: one line with the project and the real step, even when a decision leads (F65)", () => {
    const threads = [thread("run", -1, { workspaceId: "studio" }), thread("q", -9), thread("r", -20)];
    const p = homeState(inputs(threads, { statuses: new Map([status("q", "needs-you", iso(-9), "question")]), runs: [run("run", iso(-1))] }));
    const home = phoneHome(p, threads, names, (id) => (id === "run" ? "Editing cache/key.ts" : null), T0);
    expect(home.primary?.route).toMatchObject({ to: "thread", threadId: "q" });
    expect(home.running).toMatchObject({ threadId: "run", text: "Studio · Editing cache/key.ts", since: Date.parse(iso(-1)) });
    // Neither the card's thread nor the running one repeats among the recents.
    expect(home.recents.map((r) => r.thread.id)).toEqual(["r"]);
    // Without a reported step the line names the thread, never invented progress.
    expect(phoneHome(p, threads, names).running?.text).toBe("Studio · Title run");
  });

  it("recents never list a thread that needs Luka as a plain row: it is in View all with its state", () => {
    // A plan leads; two failed threads wait behind it and are the newest threads.
    const threads = [thread("plan", -30), thread("f1", 0), thread("f2", -1, { workspaceId: "studio" }), thread("quiet", -40), thread("older", -50)];
    const p = homeState(
      inputs(threads, { statuses: new Map([status("plan", "needs-you", iso(-30), "plan"), status("f1", "error", iso(-2), "Timed out"), status("f2", "error", iso(-3), "Timed out")]) })
    );
    const home = phoneHome(p, threads, names, undefined, T0);
    expect(home.primary?.title).toBe("Review plan");
    expect(home.recents.map((r) => r.thread.id)).toEqual(["quiet", "older"]);
    // Both failures are in View all, each with its own Dismiss (F14).
    const rows = attentionEntries(inboxEntries(p, [], threads, [], null));
    expect(rows.filter((r) => r.failure).map((r) => r.failure!.threadId).sort()).toEqual(["f1", "f2"]);
    expect(rows.find((r) => r.key === "thread:plan")!.failure).toBeUndefined();
  });

  it("a draft alone is quiet: that thread may still be a recent", () => {
    const threads = [thread("d", -1), thread("e", -2)];
    const p = homeState(inputs(threads, {}, { drafts: { d: "half a thought" } }));
    expect(phoneHome(p, threads, names, undefined, T0).recents.map((r) => r.thread.id)).toEqual(["d", "e"]);
  });

  it("work in progress alone is the line, not a card", () => {
    const threads = [thread("run", -1)];
    const home = phoneHome(homeState(inputs(threads, { runs: [run("run", iso(-1))] })), threads, names);
    expect(home.primary).toBeNull();
    expect(home.running?.threadId).toBe("run");
  });

  it("no projects and no threads: nothing at all, never a broken card", () => {
    const home = phoneHome(homeState(inputs([])), [], names);
    expect(home).toEqual({ primary: null, running: null, recents: [] });
    expect(phoneHome(null, [], names)).toEqual({ primary: null, running: null, recents: [] });
  });

  it("speaks of time plainly", () => {
    expect(ago(iso(0), T0)).toBe("Just now");
    expect(ago(iso(-12), T0)).toBe("12 min ago");
    expect(ago(iso(-180), T0)).toBe("3 h ago");
    expect(ago(iso(-30 * 60), T0)).toBe("Yesterday");
    expect(ago(iso(-4 * 24 * 60), T0)).toBe("4 days ago");
  });
});

describe("View all and the Mac Inbox hold work and fresh reports (F24)", () => {
  const threads = [thread("q", -10)];
  const p = homeState(inputs(threads, { statuses: new Map([status("q", "needs-you", iso(-5), "question")]) }));

  it("tools with no news stay out of the list and in More tools", () => {
    const entries = inboxEntries(p, [], threads, [], null);
    expect(attentionEntries(entries).map((e) => e.key)).toEqual(["thread:q"]);
    expect(entries.filter((e) => e.group === "tool").map((e) => e.key)).toEqual(["ci", "jobs", "update", "brief", "health", "usage", "digest", "tidy"]);
  });

  it("news brings a report into the list: failed checks, a ready update, an unread brief", () => {
    const entries = inboxEntries(p, [], threads, [], null, ["2026-12-17"], { ciFailures: 2, updateReady: true });
    expect(attentionEntries(entries).map((e) => [e.key, e.note])).toEqual([
      ["thread:q", "Needs you"],
      ["brief:2026-12-17", "2026-12-17"],
      ["ci", "2 failed"],
      ["update", "Update ready"]
    ]);
    // A brief with a date replaces the latest-plan tool; nothing is listed twice.
    const keys = entries.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain("brief");
  });

  it("each work row carries its direct route (F23)", () => {
    expect(inboxEntries(p, [], threads, [], null)[0]!.route).toEqual({ to: "thread", threadId: "q", workspaceId: "rhythm", focus: "answer" });
  });

  it("an empty list says Checking, never all clear, while a source loads or is offline (CU16)", () => {
    const none = (freshness: "loading" | "offline" | "current") =>
      homeState(inputs([], {}, { threads: { freshness, list: [] }, activity: { freshness, statuses: new Map(), runs: [], awaitingReply: new Set(), unseen: [], pendingReviews: [] } }));
    expect(emptyLine(none("loading"), null)).toBe("Checking threads and activity…");
    expect(emptyLine(none("offline"), "Reviews")).toBe("Checking threads and activity…");
    expect(emptyLine(none("current"), null)).toBe("Nothing needs you.");
    expect(emptyLine(none("current"), "Reviews")).toBe("Nothing in Reviews.");
    expect(emptyLine(null, null)).toBe("Loading…");
  });

  it("finds a tool by its name or a familiar word", () => {
    const tools = inboxEntries(p, [], threads, [], null).filter((e) => e.group === "tool");
    expect(tools.filter((t) => toolMatches(t, "quota")).map((t) => t.key)).toEqual(["usage"]);
    expect(tools.filter((t) => toolMatches(t, "pull")).map((t) => t.key)).toEqual(["ci"]);
    expect(tools.filter((t) => toolMatches(t, "")).length).toBe(tools.length);
  });
});
