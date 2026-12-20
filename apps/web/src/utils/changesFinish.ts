import type { BranchPrInfo } from "../shared/types/branchPr.ts";
import type { ChangesPublication } from "../shared/types/changes.ts";
import { isUnread } from "./reviewRows.ts";

/**
 * Finishing inside Changes (iPhone audit F48): commit, discard, merge and the pull request are
 * offered on the same screen as the review, each for exactly the revision on screen. The server
 * checks every pin again; this plan only decides what is offered and why something waits.
 */
export interface FinishFacts {
  changes: ChangesPublication | null;
  /** Changes shows the main folder, which is never finished from here. */
  main: boolean;
  threadId: string | null;
  /** A newer capture is held behind what is being read. */
  pending: boolean;
  /** No run, auto-run or Git error on this thread. */
  writable: boolean;
  pr: BranchPrInfo | null;
}

export interface Reviewed { head: string; base: string; checks: string }
export type PrMerge = { label: "Squash and merge" | "Merge when checks pass"; reviewed: Reviewed } | { blocked: string };

export interface FinishPlan {
  show: boolean;
  /** One reason every action waits, said once. */
  wait: string | null;
  branch: string;
  target: string;
  /** The capture a commit or discard is pinned to. */
  id: string | null;
  commit: boolean;
  discard: boolean;
  merge: { head: string; targetBranch: string; ahead: number } | null;
  pr: { kind: "open" | "push" } | null;
  mergePr: PrMerge | null;
  /** Files a commit takes that nobody can read here. */
  unread: string[];
  /** The work already landed through its pull request: nothing more to offer. */
  done: string | null;
}

const NONE: FinishPlan = { show: false, wait: null, branch: "", target: "", id: null, commit: false, discard: false, merge: null, pr: null, mergePr: null, unread: [], done: null };
const BASES = new Set(["main", "master", "HEAD"]);

export function finishPlan({ changes, main, threadId, pending, writable, pr }: FinishFacts): FinishPlan {
  const u = changes?.uncommitted;
  if (main || !threadId || !changes || changes.folder !== "thread" || !u?.isWorktree || !u.worktreeBranch) return NONE;
  const branch = u.worktreeBranch;
  const target = changes.targetBranch ?? "";
  const base = { ...NONE, show: true, branch, target, id: u.id, unread: u.files.filter(isUnread).map((f) => f.path) };
  const wait = u.branch !== branch ? `The thread's folder is on ${u.branch || "a detached HEAD"}, not ${branch}. Reload Changes.`
    : BASES.has(branch) || branch === target ? `This thread works on ${branch} itself, so there is nothing to merge into it.`
    : pending ? "Newer changes arrived. Show them before you commit or merge."
    : !writable ? "Wait for the agent to finish before you commit or merge."
    : null;
  if (wait) return { ...base, wait };
  const ahead = changes.aheadCommits ?? 0;
  const open = pr?.state === "OPEN" ? pr : null;
  // A squash merge leaves this branch ahead of the local target, so ahead alone would offer it again.
  const landed = pr?.state === "MERGED" && pr.headRefName === branch && u.clean;
  if (landed) return { ...base, done: `Pull request #${pr.number} is merged.` };
  return {
    ...base,
    commit: !u.clean,
    discard: !u.clean,
    merge: u.clean && ahead > 0 && target && /^[0-9a-f]{40}$/i.test(u.head) ? { head: u.head, targetBranch: target, ahead } : null,
    pr: open ? { kind: "push" } : ahead > 0 ? { kind: "open" } : null,
    mergePr: open ? prMerge(open, branch) : null
  };
}

function prMerge(pr: BranchPrInfo, branch: string): PrMerge {
  if (pr.headRefName !== branch) return { blocked: `Pull request #${pr.number} is for ${pr.headRefName}, not ${branch}.` };
  if (pr.isDraft) return { blocked: "Draft pull request." };
  if (pr.checkStatus === "failing") return { blocked: `Checks failed: ${pr.failingChecks.join(", ") || "CI"}.` };
  if (pr.mergeable === "CONFLICTING") return { blocked: `Conflicts with ${pr.baseRefName}. Resolve them on ${branch} first.` };
  if (pr.mergeable !== "MERGEABLE" || !pr.headRefOid) return { blocked: "GitHub is still checking for conflicts." };
  const reviewed = { head: pr.headRefOid, base: pr.baseRefName, checks: pr.checkStatus };
  return { label: pr.checkStatus === "passing" ? "Squash and merge" : "Merge when checks pass", reviewed };
}

export type FinishStep = "discard" | "merge" | "mergePr";

/** What a confirmation was given for. A new head, capture or check state makes it a different one. */
export function confirmKey(step: FinishStep, plan: FinishPlan): string | null {
  if (plan.wait || !plan.show) return null;
  if (step === "discard") return plan.discard && plan.id ? `discard:${plan.id}` : null;
  if (step === "merge") return plan.merge ? `merge:${plan.merge.head}:${plan.merge.targetBranch}` : null;
  const m = plan.mergePr;
  return m && "reviewed" in m ? `pr:${m.reviewed.head}:${m.reviewed.base}:${m.reviewed.checks}` : null;
}

export const mergeRequest = (threadId: string, merge: NonNullable<FinishPlan["merge"]>) => ({
  threadId, cleanupWorktree: true, expected: { head: merge.head, targetBranch: merge.targetBranch }
});

export const prMergeRequest = (threadId: string, prNumber: number, m: { reviewed: Reviewed }) => ({
  threadId, prNumber, reviewed: m.reviewed, waitForChecks: true
});

/** One action at a time: a tap while another runs is dropped, synchronously, before any request. */
export function singleFlight() {
  let running = false;
  return {
    busy: () => running,
    async run(fn: () => Promise<unknown>): Promise<boolean> {
      if (running) return false;
      running = true;
      try {
        await fn();
        return true;
      } finally {
        running = false;
      }
    }
  };
}
