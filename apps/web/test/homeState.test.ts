import { inboxEntries, reviewLink, scopedThread } from "../src/utils/macInbox.ts";
import { describe, expect, it } from "vitest";
import type { ThreadStatusView, UnseenThreadUpdate } from "../src/api.ts";
import type { AccountSnapshot, AgentAlert, AutoRunGlance, AutoRunState, PendingReviewSummary, RunSnapshot, ThreadRecord, ThreadWorktreeSummary } from "../src/types.ts";
import {
  acceptGeneration,
  dedupeFacts,
  HOME_STALE_AFTER_MS,
  homeStateSummary,
  nextFreshness,
  type projectHome,
  reconcileSelection,
  type Freshness,
  type HomeFact
} from "../src/utils/homeState.ts";
import { collectHomeFacts, HOME_SOURCE_OWNERS, homeState, type HomeInputs } from "../src/utils/homeSources.ts";
import { statusQueues } from "../src/utils/needsYou.ts";
import { getResumableThreads } from "../src/utils/resumableThreads.ts";

const T0 = Date.parse("2026-12-15T09:00:00.000Z");
const iso = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

function thread(id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id,
    title: id,
    workspaceId: "hub",
    mode: "edit",
    activeAgent: "claude",
    worktreePath: null,
    worktreeBranch: null,
    createdAt: iso(-600),
    updatedAt: iso(-60),
    ...extra
  };
}
const status = (threadId: string, s: ThreadStatusView["status"], since: string, reason: string | null = null): [string, ThreadStatusView] => [threadId, { threadId, status: s, reason, since }];
const run = (threadId: string, startedAt: string, extra: Partial<RunSnapshot> = {}): RunSnapshot => ({ id: `r-${threadId}`, threadId, workspaceId: "hub", agent: "claude", status: "running", startedAt, lastSeq: 1, ...extra });
const wt = (threadId: string, changed: number, ahead = 0): ThreadWorktreeSummary => ({ threadId, branch: `feat/${threadId}`, targetBranch: "main", changedCount: changed, totalAdditions: changed * 3, totalDeletions: changed, aheadCommits: ahead });
const proposal = (id: string, threadId: string | null, createdAt: string, workspaceId = "hub"): PendingReviewSummary => ({ id, workspaceId, threadId, kind: "decision", source: "retro", title: `Proposal ${id}`, createdAt });

function quota(week: number, fiveHour = 0.1, observedAt: string | null = iso(0)): AccountSnapshot["quota"] {
  return {
    source: "live",
    observedAt,
    activeGroup: "all",
    groups: [{ name: "all", windows: [{ window: "5h", usedFraction: fiveHour, resetsAt: iso(120) }, { window: "week", usedFraction: week, resetsAt: iso(3000) }] }]
  };
}
const account = (agent: AccountSnapshot["agent"], q: AccountSnapshot["quota"]): AccountSnapshot => ({ agent, displayName: agent, quota: q, models: [], selection: { model: "m", effort: null }, cliDefault: null });

function glance(over: Partial<AutoRunGlance> = {}): AutoRunGlance {
  return { pill: { state: "idle", label: "", short: "" }, calm: null, paused: false, running: [], moreRunning: 0, waiting: [], moreWaiting: 0, needsYou: [], moreNeedYou: 0, otherNeeds: [], found: 0, days: [], picks: [], ...over };
}
const autoState = (g: AutoRunGlance): AutoRunState => ({ enabled: true, at: iso(-5), runs: [], glance: g });

function inputs(over: Partial<HomeInputs> = {}, threads: ThreadRecord[] = []): HomeInputs {
  return {
    threads: { freshness: "current", list: threads },
    activity: { freshness: "current", statuses: new Map(), runs: [], awaitingReply: new Set(), unseen: [], pendingReviews: [] },
    unreadDone: new Set(),
    drafts: {},
    worktrees: { freshness: "current", byThread: {} },
    autoRuns: { freshness: "current", state: autoState(glance()) },
    health: { freshness: "current", alerts: [] },
    usage: { freshness: "current", accounts: [account("claude", quota(0.2))] },
    now: T0,
    ...over
  };
}
const activity = (over: Partial<HomeInputs["activity"]>): HomeInputs["activity"] => ({ freshness: "current", statuses: new Map(), runs: [], awaitingReply: new Set(), unseen: [], pendingReviews: [], ...over });

/** Every fact appears on exactly one row, and no key twice: the slice's stop conditions. */
function assertIntegrity(p: ReturnType<typeof projectHome>) {
  const keys = p.rows.flatMap((r) => r.facts.map((f) => f.key));
  expect(new Set(keys).size).toBe(keys.length);
  expect(new Set(p.rows.map((r) => r.key)).size).toBe(p.rows.length);
  for (const filter of ["followUp", "reviews", "autoRuns"] as const) for (const k of p.filters[filter]) expect(p.filters.all).toContain(k);
  if (p.headline === "clear") {
    expect(p.checking).toEqual([]);
    expect(p.primary).toBeNull();
    expect(p.warning).toBeNull();
  }
}

describe("Home state (ADR 0067, Calm slice 10a)", () => {
  it("names one owner for every source", () => {
    const { sources } = collectHomeFacts(inputs());
    expect(sources.map((s) => s.id).sort()).toEqual(Object.keys(HOME_SOURCE_OWNERS).sort());
    for (const s of sources) expect(s.owner).toMatch(/←/);
    expect(sources.find((s) => s.id === "usage")?.required).toBe(false);
    expect(sources.find((s) => s.id === "brief")).toMatchObject({ freshness: "unavailable", required: false });
  });

  it("is clear only when nothing waits and every required source is current", () => {
    const p = homeState(inputs({}, [thread("a"), thread("b")]));
    expect(p.headline).toBe("clear");
    expect(homeStateSummary(p)).toBe("headline=clear;primary=none;warning=none;urgent=0;needsYou=0;all=0;followUp=0;reviews=0;autoRuns=0;checking=none;inline=none;pending=0;brief=none;briefSlot=free");
    assertIntegrity(p);
  });

  describe("urgency", () => {
    const threads = [thread("q-old"), thread("q-new"), thread("plan"), thread("err"), thread("run")];
    const base = inputs(
      {
        activity: activity({
          statuses: new Map([
            status("q-new", "needs-you", iso(-5), "question"),
            status("q-old", "needs-you", iso(-50), "question"),
            status("plan", "needs-you", iso(-20), "plan"),
            status("err", "error", iso(-90), "The run failed")
          ]),
          runs: [run("run", iso(-2))]
        })
      },
      threads
    );

    it("leads with the oldest decision, then counts the other urgent kinds", () => {
      const p = homeState(base);
      expect(p.primary).toMatchObject({ kind: "wait", key: "wait:q-old" });
      expect(p.otherUrgent).toEqual([
        { kind: "wait", count: 2 },
        { kind: "failure", count: 1 }
      ]);
      expect(p.counts.urgent).toBe(4);
      expect(p.counts.needsYou).toBe(3);
      expect(p.filters.all.slice(0, 4)).toEqual(["thread:q-old", "thread:plan", "thread:q-new", "thread:err"]);
      assertIntegrity(p);
    });

    it("gives a wait words, never the status store's kind, when it has no question text (Calm 10e)", () => {
      const facts = collectHomeFacts(base).facts.filter((f) => f.kind === "wait");
      expect(facts.find((f) => f.key === "wait:plan")?.detail).toBe("A plan is waiting for your approval");
      expect(facts.find((f) => f.key === "wait:q-old")?.detail).toBe("A question is waiting for you");
      for (const f of facts) expect(["plan", "question"]).not.toContain(f.detail);
    });

    it("an agent that cannot run leads even over a waiting question", () => {
      const alert: AgentAlert = { id: "bare", level: "error", title: "Claude runs bare", line: "", since: iso(-1) };
      const p = homeState({ ...base, health: { freshness: "current", alerts: [alert] } });
      expect(p.primary?.kind).toBe("health-blocker");
      expect(p.otherUrgent[0]).toEqual({ kind: "wait", count: 3 });
    });

    it("a failure leads when nothing waits; work leads when nothing failed", () => {
      const failed = homeState({ ...base, activity: activity({ statuses: new Map([status("err", "error", iso(-90))]), runs: [run("run", iso(-2))] }) });
      expect(failed.primary?.kind).toBe("failure");
      const working = homeState({ ...base, activity: activity({ runs: [run("run", iso(-2))] }) });
      expect(working.primary).toMatchObject({ kind: "working", target: { threadId: "run", runId: "r-run" } });
      expect(working.otherUrgent).toEqual([]);
    });

    it("a brief yields to urgent work and to typing", () => {
      const offer = { date: "2026-12-15", headline: "h", level: "warn" as const, status: "pending" as const, revision: 0, lines: [], state: "shown" as const, claimant: "me", presentedAt: iso(0), laterAt: null, readAt: null };
      const brief = { freshness: "current" as Freshness, offer, recent: [], shown: { date: "2026-12-15", headline: "h", level: "warn" as const, lines: [], stale: false } };
      expect(homeState({ ...base, brief }).primary?.kind).toBe("wait");
      expect(homeState(inputs({ brief })).primary?.kind).toBe("brief");
      const typing = homeState(inputs({ brief, editing: true }));
      expect(typing.primary).toBeNull();
      expect(typing.headline).toBe("busy");
    });

    it("auto-run attention is a decision of its own, never merged into a thread", () => {
      const g = glance({ needsYou: [{ key: "job-7", title: "Fix the login", why: "It asks which port", action: "answer", label: "Answer", runId: "ar-7", jobId: 7 }] });
      const p = homeState({ ...base, autoRuns: { freshness: "current", state: autoState(g) } });
      const fact = p.rows.flatMap((r) => r.facts).find((f) => f.kind === "auto-run-needs-you");
      expect(fact).toMatchObject({ key: "auto:job-7", target: { runId: "ar-7", jobId: 7 }, actions: ["inspect-auto-run"] });
      expect(p.filters.autoRuns).toEqual(["auto:job-7"]);
      expect(p.filters.followUp).not.toContain("auto:job-7");
    });
  });

  it("puts reviews next, then follow-ups and reading", () => {
    const threads = [thread("diff", { updatedAt: iso(-10) }), thread("merge", { updatedAt: iso(-9) }), thread("stop"), thread("draft"), thread("upd")];
    const p = homeState(
      inputs(
        {
          activity: activity({ unseen: [{ threadId: "stop", kind: "stopped", headline: "Stopped by you", finishedAt: iso(-30) }, { threadId: "upd", kind: "review", headline: "Done", finishedAt: iso(-3) }], pendingReviews: [proposal("p1", null, iso(-40))] }),
          worktrees: { freshness: "current", byThread: { diff: wt("diff", 2), merge: wt("merge", 0, 3) } },
          drafts: { draft: "half a thought", __hub__: "home draft" }
        },
        threads
      )
    );
    expect(p.filters.all).toEqual(["thread:merge", "thread:diff", "proposal:p1", "thread:stop", "thread:upd", "thread:draft"]);
    expect(p.filters.reviews).toEqual(["thread:diff", "proposal:p1"]);
    expect(p.filters.followUp).toEqual(["thread:merge", "thread:stop", "thread:upd"]);
    expect(p.primary).toBeNull();
    expect(p.headline).toBe("clear");
    assertIntegrity(p);
  });

  it("breaks equal timestamps by key, the same way every time", () => {
    const threads = ["b", "a", "c"].map((id) => thread(id));
    const statuses = new Map(["b", "a", "c"].map((id) => status(id, "needs-you", iso(-10))));
    const p = homeState(inputs({ activity: activity({ statuses }) }, threads));
    expect(p.filters.all).toEqual(["thread:a", "thread:b", "thread:c"]);
    expect(p.primary?.key).toBe("wait:a");
    const shuffled = homeState(inputs({ activity: activity({ statuses: new Map([...statuses].reverse()) }) }, [...threads].reverse()));
    expect(shuffled.filters.all).toEqual(p.filters.all);
  });

  describe("racing revisions", () => {
    it("drops an older report of the same thing that lands late", () => {
      const f = (revision: number, detail: string): HomeFact => ({ source: "activity", key: "wait:t", kind: "wait", revision, since: 1, freshness: "current", actions: ["answer-in-thread"], detail });
      expect(dedupeFacts([f(2, "new"), f(1, "old")]).map((x) => x.detail)).toEqual(["new"]);
      expect(dedupeFacts([f(1, "old"), f(2, "new")]).map((x) => x.detail)).toEqual(["new"]);
      expect(dedupeFacts([f(2, "first"), f(2, "second")]).map((x) => x.detail)).toEqual(["first"]);
    });

    it("accepts only a newer generation of a polled source", () => {
      expect(acceptGeneration(4, 5)).toBe(true);
      expect(acceptGeneration(5, 4)).toBe(false);
      expect(acceptGeneration(5, 5)).toBe(false);
    });

    it("keeps one review update however many sources report the finished turn", () => {
      const threads = [thread("t")];
      const p = homeState(
        inputs({ activity: activity({ statuses: new Map([status("t", "done-unreviewed", iso(-4))]), unseen: [{ threadId: "t", kind: "review", headline: "Done", finishedAt: iso(-4) }] }), unreadDone: new Set(["t"]) }, threads)
      );
      expect(p.rows).toHaveLength(1);
      expect(p.rows[0]!.facts.map((f) => f.key)).toEqual(["update:t"]);
    });
  });

  it("keeps a wait for a thread the list has not loaded yet (late hydration)", () => {
    const p = homeState(inputs({ activity: activity({ statuses: new Map([status("new-one", "needs-you", iso(-1))]) }) }, [thread("old")]));
    expect(p.primary?.key).toBe("wait:new-one");
    expect(p.rows[0]).toMatchObject({ key: "thread:new-one", hydrated: false });
    const later = homeState(inputs({ activity: activity({ statuses: new Map([status("new-one", "needs-you", iso(-1))]) }) }, [thread("old"), thread("new-one", { workspaceId: "mali" })]));
    expect(later.rows[0]).toMatchObject({ key: "thread:new-one", hydrated: true, target: { workspaceId: "mali", threadId: "new-one" } });
  });

  describe("missing provider", () => {
    it("a provider with no reading is unavailable, never a warning and never a gate", () => {
      const none = account("codex", { source: "none", observedAt: null, groups: [], activeGroup: null });
      const p = homeState(inputs({ usage: { freshness: "current", accounts: [account("claude", quota(0.2)), none] } }));
      expect(p.providers).toEqual([
        { agent: "claude", freshness: "current" },
        { agent: "codex", freshness: "unavailable" }
      ]);
      expect(p.warning).toBeNull();
      expect(p.headline).toBe("clear");
    });

    it("an auto-run hub that is off is unavailable, not loading forever", () => {
      expect(homeState(inputs({ autoRuns: { freshness: "unavailable", state: null } })).headline).toBe("clear");
      expect(homeState(inputs({ autoRuns: { freshness: "loading", state: null } }))).toMatchObject({ headline: "checking", checking: ["autoRuns"] });
    });

    it("a brief that is not wired yet is unavailable and not required", () => {
      const p = homeState(inputs());
      expect(p.sources.find((s) => s.id === "brief")).toMatchObject({ freshness: "unavailable", required: false });
    });
  });

  it("leaves archived threads out, keeps their proposals, and merges duplicate rows", () => {
    const threads = [thread("gone", { archivedAt: iso(-1) }), thread("t")];
    const p = homeState(
      inputs(
        {
          activity: activity({
            statuses: new Map([status("gone", "needs-you", iso(-30)), status("t", "needs-you", iso(-3))]),
            unseen: [{ threadId: "gone", kind: "stopped", headline: "x", finishedAt: iso(-2) }],
            awaitingReply: new Set(["t", "gone"]),
            pendingReviews: [proposal("p-gone", "gone", iso(-20)), proposal("p-t", "t", iso(-10))]
          }),
          worktrees: { freshness: "current", byThread: { gone: wt("gone", 4), t: wt("t", 1) } },
          drafts: { gone: "text" }
        },
        threads
      )
    );
    expect(p.filters.all).toEqual(["thread:t", "proposal:p-gone"]);
    expect(p.rows[0]!.facts.map((f) => f.kind)).toEqual(["wait", "proposal", "uncommitted"]);
    expect(p.rows[1]!.target).toEqual({ workspaceId: "hub", reviewId: "p-gone" });
    expect(p.counts.needsYou).toBe(1);
    assertIntegrity(p);
  });

  it("keeps independent actions when one thread has several reasons", () => {
    const threads = [thread("t")];
    const p = homeState(
      inputs(
        {
          activity: activity({ statuses: new Map([status("t", "needs-you", iso(-3))]), pendingReviews: [proposal("p1", "t", iso(-9)), proposal("p2", "t", iso(-8))] }),
          worktrees: { freshness: "current", byThread: { t: wt("t", 2) } },
          drafts: { t: "draft" }
        },
        threads
      )
    );
    expect(p.rows).toHaveLength(1);
    const row = p.rows[0]!;
    expect(row.facts.map((f) => [f.key, f.actions[0]])).toEqual([
      ["wait:t", "answer-in-thread"],
      ["proposal:p2", "review-proposals"],
      ["proposal:p1", "review-proposals"],
      ["diff:t", "review-diff"],
      ["draft:t", "resume-draft"]
    ]);
    expect(row.facts.find((f) => f.key === "proposal:p1")?.target?.reviewId).toBe("p1");
    // The row is in every filter one of its facts belongs to.
    expect(p.filters.followUp).toEqual(["thread:t"]);
    expect(p.filters.reviews).toEqual(["thread:t"]);
    expect(p.counts).toMatchObject({ all: 1, followUp: 1, reviews: 1, urgent: 1 });
  });

  describe("freshness: stale, offline, reconnect", () => {
    it("stale or offline data never renders all clear", () => {
      for (const freshness of ["loading", "stale", "offline"] as const) {
        const p = homeState(inputs({ activity: activity({ freshness }) }));
        expect(p.headline).toBe("checking");
        expect(p.checking).toEqual(["activity"]);
      }
      // Waits from a stale poll still show, and say they are being checked.
      const p = homeState(inputs({ activity: activity({ freshness: "stale", statuses: new Map([status("t", "needs-you", iso(-3))]) }) }, [thread("t")]));
      expect(p.headline).toBe("busy");
      expect(p.primary?.freshness).toBe("stale");
      expect(p.checking).toEqual(["activity"]);
    });

    it("moves stale to current only on an answer, and a reconnect is stale until then", () => {
      expect(nextFreshness("loading", { type: "failed", online: true })).toBe("loading");
      expect(nextFreshness("loading", { type: "ok" })).toBe("current");
      expect(nextFreshness("current", { type: "failed", online: true })).toBe("stale");
      expect(nextFreshness("current", { type: "failed", online: false })).toBe("offline");
      expect(nextFreshness("current", { type: "offline" })).toBe("offline");
      expect(nextFreshness("offline", { type: "online" })).toBe("stale");
      expect(nextFreshness("stale", { type: "online" })).toBe("stale");
      expect(nextFreshness("stale", { type: "ok" })).toBe("current");
      expect(nextFreshness("current", { type: "resume", idleMs: HOME_STALE_AFTER_MS - 1 })).toBe("current");
      expect(nextFreshness("current", { type: "resume", idleMs: HOME_STALE_AFTER_MS })).toBe("stale");
      expect(nextFreshness("unavailable", { type: "offline" })).toBe("unavailable");
    });

    it("settles once on reconnect: one fresh snapshot, then current, with the resolved wait gone", () => {
      const threads = [thread("t")];
      let fr: Freshness = "current";
      const waiting = activity({ statuses: new Map([status("t", "needs-you", iso(-3))]) });
      fr = nextFreshness(fr, { type: "offline" });
      const offline = homeState(inputs({ activity: { ...waiting, freshness: fr } }, threads));
      expect(offline).toMatchObject({ headline: "busy", checking: ["activity"] });
      fr = nextFreshness(fr, { type: "online" });
      expect(homeState(inputs({ activity: { ...waiting, freshness: fr } }, threads)).checking).toEqual(["activity"]);
      fr = nextFreshness(fr, { type: "ok" });
      const settled = homeState(inputs({ activity: activity({ freshness: fr }) }, threads));
      expect(settled).toMatchObject({ headline: "clear", checking: [] });
    });
  });

  it("mixed busy states: work, a decision, a diff and auto-runs together", () => {
    const threads = [thread("run"), thread("ask"), thread("auto-thread", { autoRunId: "a1" })];
    const g = glance({
      running: [{ key: "j1", title: "Job", runId: "ar-1", startedAt: iso(-8), now: "Testing", step: 1, steps: ["a", "b", "c"] }],
      moreRunning: 2,
      needsYou: [{ key: "j2", title: "Other", why: "Pick", action: "answer", label: "Answer" }],
      moreNeedYou: 2,
      otherNeeds: [{ key: "j3", title: "Third", why: "Look", action: "look", label: "Look" }]
    });
    const p = homeState(
      inputs(
        {
          activity: activity({
            statuses: new Map([status("ask", "needs-you", iso(-6)), status("auto-thread", "needs-you", iso(-20))]),
            runs: [run("run", iso(-4)), run("auto-thread", iso(-8), { id: "ar-1" })]
          }),
          worktrees: { freshness: "current", byThread: { run: wt("run", 3) } },
          autoRuns: { freshness: "current", state: autoState(g) }
        },
        threads
      )
    );
    expect(p.primary?.key).toBe("wait:ask");
    // The auto-run's own thread is the supervisor's: no second "working" for it.
    expect(p.rows.some((r) => r.key === "thread:auto-thread")).toBe(false);
    expect(p.rows.find((r) => r.key === "thread:run")!.facts.map((f) => f.kind)).toEqual(["working", "uncommitted"]);
    // Listed 2 of 3 needs, listed 1 running and 2 more: the count keeps all of them.
    expect(p.filters.autoRuns).toHaveLength(3);
    expect(p.counts.autoRuns).toBe(3 + 1 + 2);
    expect(p.counts.urgent).toBe(1 + 2 + 1);
    expect(p.otherUrgent).toEqual([{ kind: "auto-run-needs-you", count: 2 }]);
    assertIntegrity(p);
  });

  describe("usage warns at 80% in either window and never blocks (P14)", () => {
    const at = (week: number, fiveHour = 0.1, observedAt: string | null = iso(0)) => homeState(inputs({ usage: { freshness: "current", accounts: [account("claude", quota(week, fiveHour, observedAt))] } }));
    it("79, 80 and 100", () => {
      expect(at(0.79).warning).toBeNull();
      expect(at(0.8).warning).toMatchObject({ kind: "usage-warning", detail: "week 80%" });
      expect(at(0.2, 0.8).warning).toMatchObject({ kind: "usage-warning", detail: "5h 80%" });
      expect(at(1).warning).toMatchObject({ kind: "usage-exhausted", detail: "week 100%" });
      expect(at(0.8).primary).toBeNull();
    });
    it("an old reading is stale, not a warning and not a false all clear for that provider", () => {
      const p = at(0.2, 0.1, iso(-60 * 25));
      expect(p.providers).toEqual([{ agent: "claude", freshness: "stale" }]);
      expect(p.warning).toBeNull();
    });
    it("a warning survives running, waiting and failure", () => {
      const p = homeState(
        inputs(
          {
            activity: activity({ statuses: new Map([status("a", "needs-you", iso(-2)), status("b", "error", iso(-1))]), runs: [run("c", iso(-1))] }),
            usage: { freshness: "current", accounts: [account("claude", quota(0.9)), account("codex", quota(1))] }
          },
          [thread("a"), thread("b"), thread("c")]
        )
      );
      expect(p.primary?.kind).toBe("wait");
      expect(p.warning).toMatchObject({ kind: "usage-exhausted", target: { agent: "codex" } });
    });
  });

  describe("selection", () => {
    it("stays on its item while rows arrive, and moves to the next survivor when it resolves", () => {
      expect(reconcileSelection(["a", "b", "c"], ["new", "a", "b", "c"], "b")).toBe("b");
      expect(reconcileSelection(["a", "b", "c"], ["a", "c"], "b")).toBe("c");
      expect(reconcileSelection(["a", "b", "c"], ["a"], "c")).toBe("a");
      expect(reconcileSelection(["a"], [], "a")).toBeNull();
      expect(reconcileSelection(["a"], ["a"], null)).toBeNull();
    });
    it("a projection carries the selection forward", () => {
      const threads = [thread("a"), thread("b")];
      const first = homeState(inputs({ activity: activity({ statuses: new Map([status("a", "needs-you", iso(-9)), status("b", "needs-you", iso(-5))]) }) }, threads));
      const next = homeState(inputs({ activity: activity({ statuses: new Map([status("b", "needs-you", iso(-5))]) }) }, threads), { keys: first.filters.all, selectedKey: "thread:a" });
      expect(next.selectedKey).toBe("thread:b");
    });
  });

  it("a deleted notification target keeps its fact visible until the hub drops it (P01)", () => {
    // The thread list no longer has it, but the hub still says it waits: the fact stays.
    const p = homeState(inputs({ activity: activity({ statuses: new Map([status("deleted", "needs-you", iso(-3))]) }) }, [thread("other")]));
    expect(p.rows).toEqual([expect.objectContaining({ key: "thread:deleted", hydrated: false })]);
  });

  it("the DOM summary carries kinds and counts, never titles, IDs or words", () => {
    const p = homeState(inputs({ activity: activity({ statuses: new Map([status("secret-id", "needs-you", iso(-3), "a private question")]) }) }, [thread("secret-id", { title: "Private title" })]));
    const summary = homeStateSummary(p);
    expect(summary).not.toMatch(/secret|private/i);
  });
});

/** A small seeded generator so the parity sweep is the same on every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("parity with the old Home lists: nothing they show disappears", () => {
  it("holds over 400 seeded mixes of statuses, runs, worktrees, proposals and drafts", () => {
    const states: ThreadStatusView["status"][] = ["working", "needs-you", "done-unreviewed", "error", "idle"];
    for (let seed = 1; seed <= 400; seed += 1) {
      const r = rng(seed);
      const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
      const ids = Array.from({ length: 3 + Math.floor(r() * 6) }, (_, i) => `t${i}`);
      const threads = ids.map((id) =>
        thread(id, {
          updatedAt: iso(-Math.floor(r() * 4) * 10),
          ...(r() < 0.15 ? { archivedAt: iso(-1) } : {}),
          ...(r() < 0.1 ? { autoRunId: `a-${id}` } : {})
        })
      );
      const statuses = new Map<string, ThreadStatusView>();
      const runs: RunSnapshot[] = [];
      const awaiting = new Set<string>();
      const unseen: UnseenThreadUpdate[] = [];
      const pending: PendingReviewSummary[] = [];
      const worktrees: Record<string, ThreadWorktreeSummary> = {};
      const drafts: Record<string, string> = {};
      const unread = new Set<string>();
      for (const id of ids) {
        const s = pick(states);
        // Equal timestamps on purpose: only three distinct times.
        if (s !== "idle") statuses.set(id, { threadId: id, status: s, reason: null, since: iso(-Math.floor(r() * 3) * 10) });
        if (r() < 0.2) runs.push(run(id, iso(-Math.floor(r() * 3))));
        if (r() < 0.2) awaiting.add(id);
        if (r() < 0.2) unseen.push({ threadId: id, kind: r() < 0.5 ? "stopped" : "review", headline: "h", finishedAt: iso(-2) });
        if (r() < 0.2) pending.push(proposal(`p-${id}-${seed}`, id, iso(-Math.floor(r() * 3))));
        if (r() < 0.25) worktrees[id] = wt(id, r() < 0.5 ? 1 : 0, r() < 0.5 ? 1 : 0);
        if (r() < 0.2) drafts[id] = "draft";
        if (r() < 0.15) unread.add(id);
      }
      // A late report of an unknown thread, sometimes.
      if (r() < 0.3) statuses.set("late", { threadId: "late", status: "needs-you", reason: null, since: iso(-1) });
      // Duplicate reports of the same thing.
      const dupUnseen = unseen.length ? [...unseen, unseen[0]!] : unseen;
      const freshness: Freshness = pick(["current", "current", "stale", "loading", "offline"] as const);

      const input = inputs(
        {
          activity: { freshness, statuses, runs, awaitingReply: awaiting, unseen: dupUnseen, pendingReviews: pending },
          worktrees: { freshness: "current", byThread: worktrees },
          drafts,
          unreadDone: unread
        },
        threads
      );
      const p = homeState(input);
      assertIntegrity(p);
      if (freshness !== "current") expect(p.headline).not.toBe("clear");

      const rowOf = new Set(p.rows.map((row) => row.key));
      // The old Needs you list and the badge: every wait is a wait fact, and nothing extra but late arrivals.
      const visible = threads.filter((t) => !t.autoRunId);
      const runningMap = new Map(runs.filter((x) => x.threadId).map((x) => [x.threadId!, x]));
      const q = statusQueues(visible, { running: runningMap, statuses });
      const waitKeys = p.rows.flatMap((row) => row.facts).filter((f) => f.kind === "wait").map((f) => f.target!.threadId!);
      for (const row of q.needsYou) expect(waitKeys).toContain(row.thread.id);
      expect(waitKeys.filter((id) => id !== "late").sort()).toEqual(q.needsYou.map((row) => row.thread.id).sort());
      for (const row of q.running) expect(rowOf.has(`thread:${row.thread.id}`)).toBe(true);

      // The old Inbox (one reason per thread, minus the lists above): every thread still has a row.
      const awaitingMinusRunning = new Set([...awaiting].filter((id) => !runningMap.has(id)));
      const unseenMap: Record<string, { kind: "review" | "stopped"; headline: string }> = {};
      for (const u of unseen) unseenMap[u.threadId] = { kind: u.kind, headline: u.headline };
      const byThread: Record<string, PendingReviewSummary[]> = {};
      for (const item of pending) if (item.threadId) (byThread[item.threadId] ??= []).push(item);
      const legacy = getResumableThreads(visible, {
        drafts,
        awaitingReply: awaitingMinusRunning,
        unread,
        running: new Set(runs.map((x) => x.threadId ?? "")),
        unseen: unseenMap,
        worktrees,
        pendingReviews: byThread
      });
      const shown = new Set([...q.needsYou, ...q.running].map((row) => row.thread.id));
      for (const item of legacy.filter((x) => !shown.has(x.thread.id) && !x.thread.archivedAt)) {
        expect(rowOf.has(`thread:${item.thread.id}`), `seed ${seed}: ${item.thread.id} (${item.reason})`).toBe(true);
      }
      // Each proposal is a fact of its own, archived thread or not.
      for (const item of pending) {
        expect(p.rows.some((row) => row.facts.some((f) => f.key === `proposal:${item.id}`))).toBe(true);
      }
      // Errors: the old lists dropped them; the projection never does.
      for (const [id, s] of statuses) {
        const t = threads.find((x) => x.id === id);
        if (s.status === "error" && !runningMap.has(id) && t && !t.archivedAt && !t.autoRunId) expect(rowOf.has(`thread:${id}`)).toBe(true);
      }
    }
  });
});

describe("Mac Inbox (Calm 10f)", () => {
  it("P04/P13 keeps every joined fact and overlaps, even when a late snapshot reorders the list", () => {
    const threads = [thread("one"),thread("two"),thread("failed"),thread("merge")];
    const initial=inputs({
      activity:activity({statuses:new Map([status("one","needs-you",iso(-10),"plan"),status("two","needs-you",iso(-5),"question"),status("failed","error",iso(-20))]),pendingReviews:[proposal("review","two",iso(-2))]}),
      worktrees:{freshness:"current",byThread:{two:wt("two",2),merge:wt("merge",0,1)}},
      drafts:{two:"Keep me"},
      usage:{freshness:"current",accounts:[account("claude", quota(0.82))]},
      autoRuns:{freshness:"current",state:autoState(glance({running:[{key:"j1",title:"Job",runId:"ar-1",startedAt:iso(-8),now:"Testing",step:1,steps:["a","b","c"]}]}))}
    },threads);
    const rows=(input:HomeInputs)=>inboxEntries(homeState(input),[],threads,[],"2026-12-15",["2026-12-14","2026-12-15"]);
    const all=rows(initial);
    expect(new Set(all.map(r=>r.key)).size).toBe(all.length);
    expect(all.slice(0,3).map(r=>r.key)).toEqual(["thread:one","thread:two","thread:failed"]);
    expect(all[1].row?.facts.map(f=>f.kind).sort()).toEqual(["proposal","uncommitted","unsent-draft","wait"]);
    expect(all[1].filters).toEqual(["followUp","reviews"]);
    // Checks with no failures are a tool, not Inbox news (ADR 0075 F24).
    expect(all.filter(r=>r.filters.includes("reviews")).map(r=>r.key)).toEqual(["thread:two","thread:merge"]);
    expect(all.filter(r=>r.filters.includes("autoRuns")).map(r=>r.key)).toEqual(["auto-run:ar-1"]);
    expect(all.filter(r=>r.date)).toHaveLength(2);
    expect(all.some(r=>r.key==="usage:claude")).toBe(true);
    const next=rows({...initial,health:{freshness:"current",alerts:[{id:"blocked",level:"error",title:"Offline",line:"Unavailable",since:iso(-1)}]}});
    const keys=(list:typeof all)=>list.map(r=>r.key);
    expect(next[0].key).toBe("alert:blocked");
    expect(reconcileSelection(keys(all),keys(next),"thread:two")).toBe("thread:two");
    expect(reconcileSelection(keys(all),keys(next).filter(k=>k!=="thread:two"),"thread:two")).toBe("thread:failed");
    expect(homeState({...initial,activity:{...initial.activity,freshness:"offline"}}).checking).toContain("activity");
  });

  it("P08 never resolves a deleted, archived or moved target by display title",()=>{
    const original=thread("one",{title:"Same"});
    const row=homeState(inputs({drafts:{one:"Preserve"}},[original])).rows[0];
    expect(scopedThread(row,[original])).toBe(original);
    expect(scopedThread(row,[thread("two",{title:"Same"})])).toBeUndefined();
    expect(scopedThread(row,[{...original,archivedAt:iso(-1)}])).toBeUndefined();
    expect(scopedThread(row,[{...original,workspaceId:"other"}])).toBeUndefined();
  });

  it("P20 pins links to repository and number, never grants merge from a cached check",()=>{
    const pr={subject:"pr:org/repo#2",lastSeenAt:iso(-5),data:{repo:"org/repo",number:2,checks:"passing",headSha:"old",url:"https://other.invalid"}};
    expect(reviewLink(pr)).toBe("https://github.com/org/repo/pull/2");
    expect(reviewLink({...pr,data:{...pr.data,headSha:"new",checks:"failing"}})).toBe(reviewLink(pr));
    expect(reviewLink({...pr,data:{repo:"org/repo",runId:7}})).toBe("https://github.com/org/repo/actions/runs/7");
    for(const repo of ["org/..","org/ab?c","org/repo/extra"]) expect(reviewLink({...pr,data:{...pr.data,repo}})).toBeNull();
  });
});
