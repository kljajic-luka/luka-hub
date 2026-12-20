import { describe, expect, it } from "vitest";
import type { BranchPrInfo } from "../src/shared/types/branchPr.ts";
import { confirmKey, finishPlan, mergeRequest, prMergeRequest, singleFlight, type FinishFacts } from "../src/utils/changesFinish.ts";
import { publication, row, uncommitted } from "./changesFixture.ts";

/**
 * Review through merge (iPhone audit F48): Changes owns commit, discard, merge and the pull request.
 * Each guard here was written to fail before the plan existed.
 */
const HEAD = "a".repeat(40);
const clean = (extra: Parameters<typeof uncommitted>[1] = {}) => publication({
  uncommitted: uncommitted([], { head: HEAD, ...extra }), targetBranch: "main", aheadCommits: 2
});
const facts = (extra: Partial<FinishFacts> = {}): FinishFacts => ({
  changes: clean(), main: false, threadId: "t", pending: false, writable: true, pr: null, ...extra
});
const pr = (extra: Partial<BranchPrInfo> = {}): BranchPrInfo => ({
  number: 7, url: "https://example.invalid/pull/7", title: "Ship", state: "OPEN", isDraft: false, mergeable: "MERGEABLE",
  headRefOid: HEAD, headRefName: "feat/x", baseRefName: "main", checkStatus: "passing", failingChecks: [], totalChecks: 1, passedChecks: 1,
  ...extra
});

describe("finishing inside Changes", () => {
  it("offers commit and discard for uncommitted work, merge and a pull request once it is committed", () => {
    const dirty = finishPlan(facts({ changes: publication({ targetBranch: "main", aheadCommits: 0 }) }));
    expect(dirty).toMatchObject({ show: true, wait: null, commit: true, discard: true, merge: null, pr: null });
    const done = finishPlan(facts());
    expect(done).toMatchObject({ show: true, commit: false, discard: false, merge: { head: HEAD, targetBranch: "main", ahead: 2 }, pr: { kind: "open" } });
    expect(finishPlan(facts({ pr: pr() })).pr).toMatchObject({ kind: "push" });
  });

  it("is absent for the main folder, a thread without its own folder and an expired turn", () => {
    expect(finishPlan(facts({ main: true })).show).toBe(false);
    expect(finishPlan(facts({ changes: publication({ folder: "main" }) })).show).toBe(false);
    expect(finishPlan(facts({ threadId: null })).show).toBe(false);
    expect(finishPlan(facts({ changes: clean({ isWorktree: false, worktreeBranch: null }) })).show).toBe(false);
  });

  it("wrong branch: refuses when the folder is not on the thread's branch or the branch is the target", () => {
    const moved = finishPlan(facts({ changes: clean({ branch: "main" }) }));
    expect(moved.wait).toMatch(/on main, not feat\/x/);
    expect([moved.commit, moved.merge, moved.pr, moved.mergePr]).toEqual([false, null, null, null]);
    const same = finishPlan(facts({ changes: { ...clean({ branch: "main", worktreeBranch: "main" }), targetBranch: "main" } }));
    expect(same.merge).toBeNull();
    expect(same.wait).toMatch(/main/);
  });

  it("works on the newest files only: a held update and a running agent stop every action", () => {
    const held = finishPlan(facts({ pending: true }));
    expect(held.wait).toMatch(/newer/i);
    expect(held.merge).toBeNull();
    const running = finishPlan(facts({ writable: false }));
    expect(running.wait).toMatch(/agent|finish/i);
    expect(running.merge).toBeNull();
  });

  it("failing checks, conflicts, drafts and an unchecked head block the pull request merge with the reason", () => {
    expect(finishPlan(facts({ pr: pr({ checkStatus: "failing", failingChecks: ["verify"] }) })).mergePr).toEqual({ blocked: "Checks failed: verify." });
    expect(finishPlan(facts({ pr: pr({ mergeable: "CONFLICTING" }) })).mergePr).toEqual({ blocked: "Conflicts with main. Resolve them on feat/x first." });
    expect(finishPlan(facts({ pr: pr({ mergeable: "UNKNOWN" }) })).mergePr).toEqual({ blocked: "GitHub is still checking for conflicts." });
    expect(finishPlan(facts({ pr: pr({ isDraft: true }) })).mergePr).toEqual({ blocked: "Draft pull request." });
    expect(finishPlan(facts({ pr: pr({ headRefOid: undefined }) })).mergePr).toEqual({ blocked: "GitHub is still checking for conflicts." });
    expect(finishPlan(facts({ pr: pr({ headRefName: "feat/other" }) })).mergePr).toEqual({ blocked: "Pull request #7 is for feat/other, not feat/x." });
    expect(finishPlan(facts({ pr: pr() })).mergePr).toEqual({ label: "Squash and merge", reviewed: { head: HEAD, base: "main", checks: "passing" } });
    expect(finishPlan(facts({ pr: pr({ checkStatus: "pending" }) })).mergePr).toMatchObject({ label: "Merge when checks pass" });
  });

  it("a merged pull request is done: no second merge, no new pull request", () => {
    const plan = finishPlan(facts({ pr: pr({ state: "MERGED" }) }));
    expect([plan.merge, plan.pr, plan.mergePr]).toEqual([null, null, null]);
    expect(plan.done).toBe("Pull request #7 is merged.");
  });

  it("names files nobody can review here before a commit", () => {
    const hidden = { ...row("secret.env"), label: "Protected" as const };
    const plan = finishPlan(facts({ changes: publication({ uncommitted: uncommitted([row("a"), hidden]), targetBranch: "main" }) }));
    expect(plan.unread).toEqual(["secret.env"]);
  });

  it("sends exactly what was confirmed", () => {
    const plan = finishPlan(facts({ pr: pr() }));
    expect(mergeRequest("t", plan.merge!)).toEqual({ threadId: "t", cleanupWorktree: true, expected: { head: HEAD, targetBranch: "main" } });
    expect(prMergeRequest("t", 7, plan.mergePr as { reviewed: { head: string; base: string; checks: string } }))
      .toEqual({ threadId: "t", prNumber: 7, reviewed: { head: HEAD, base: "main", checks: "passing" }, waitForChecks: true });
  });

  it("a confirmation belongs to the revision it was given for, so a new head drops it", () => {
    const a = confirmKey("merge", finishPlan(facts()));
    const b = confirmKey("merge", finishPlan(facts({ changes: clean({ head: "b".repeat(40) }) })));
    expect(a).not.toBe(b);
    expect(confirmKey("merge", finishPlan(facts()))).toBe(a);
    const before = confirmKey("mergePr", finishPlan(facts({ pr: pr() })));
    expect(confirmKey("mergePr", finishPlan(facts({ pr: pr({ checkStatus: "pending" }) })))).not.toBe(before);
    const dirty = (id: string) => confirmKey("discard", finishPlan(facts({ changes: publication({ uncommitted: { ...uncommitted([row("a")]), id } }) })));
    expect(dirty("one")).not.toBe(dirty("two"));
    expect(confirmKey("merge", finishPlan(facts({ pending: true })))).toBeNull();
  });

  it("duplicate tap: a second tap while one action runs does nothing", async () => {
    const flight = singleFlight();
    let calls = 0;
    let release!: () => void;
    const work = () => { calls++; return new Promise<void>((r) => { release = r; }); };
    const first = flight.run(work);
    const second = flight.run(work);
    expect(flight.busy()).toBe(true);
    expect(await second).toBe(false);
    release();
    expect(await first).toBe(true);
    expect(calls).toBe(1);
    expect(flight.busy()).toBe(false);
    await flight.run(async () => { calls++; });
    expect(calls).toBe(2);
  });

  it("a failed action frees the button again", async () => {
    const flight = singleFlight();
    await expect(flight.run(async () => { throw new Error("409"); })).rejects.toThrow("409");
    expect(flight.busy()).toBe(false);
  });
});
