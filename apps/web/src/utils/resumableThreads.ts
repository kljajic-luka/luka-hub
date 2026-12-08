import type { ThreadRecord, ThreadWorktreeSummary } from "../types.ts";

export type ResumeReason =
  | "Needs reply"
  | "Stopped"
  | "Review update"
  | "Running"
  | "Uncommitted"
  | "Ready to merge"
  | "Unsent draft";

export interface ResumableThread {
  thread: ThreadRecord;
  reason: ResumeReason;
  headline?: string;
  worktree?: ThreadWorktreeSummary;
}

const priority: Record<ResumeReason, number> = {
  "Needs reply": 0,
  "Stopped": 1,
  "Review update": 2,
  "Running": 3,
  "Uncommitted": 4,
  "Ready to merge": 5,
  "Unsent draft": 6
};

export function formatWorktreeHeadline(wt: ThreadWorktreeSummary): string {
  if (wt.changedCount > 0) {
    const files = `${wt.changedCount} ${wt.changedCount === 1 ? "file" : "files"} changed`;
    const diff =
      wt.totalAdditions > 0 || wt.totalDeletions > 0
        ? ` (+${wt.totalAdditions} −${wt.totalDeletions})`
        : "";
    return `${files}${diff} on ${wt.branch}`;
  }
  const commits = `${wt.aheadCommits} ${wt.aheadCommits === 1 ? "commit" : "commits"} ahead of ${wt.targetBranch}`;
  return `${commits} on ${wt.branch}`;
}

export function getResumableThreads(
  threads: readonly ThreadRecord[],
  signals: {
    drafts: Readonly<Record<string, string>>;
    awaitingReply: ReadonlySet<string>;
    unread: ReadonlySet<string>;
    running: ReadonlySet<string>;
    unseen?: Readonly<Record<string, { kind: "review" | "stopped"; headline: string }>>;
    worktrees?: Readonly<Record<string, ThreadWorktreeSummary>>;
  }
): ResumableThread[] {
  const result: ResumableThread[] = [];
  for (const thread of threads) {
    const id = thread.id;
    const unseen = signals.unseen?.[id];
    const rawWt = signals.worktrees?.[id];
    const wt = rawWt && (rawWt.changedCount > 0 || rawWt.aheadCommits > 0) ? rawWt : undefined;

    if (signals.running.has(id)) {
      result.push({ thread, reason: "Running" });
    } else if (signals.awaitingReply.has(id)) {
      result.push({ thread, reason: "Needs reply", ...(wt ? { worktree: wt } : {}) });
    } else if (unseen?.kind === "stopped") {
      result.push({ thread, reason: "Stopped", headline: unseen.headline, ...(wt ? { worktree: wt } : {}) });
    } else if (unseen?.kind === "review" || signals.unread.has(id)) {
      result.push({
        thread,
        reason: "Review update",
        ...(unseen?.headline ? { headline: unseen.headline } : {}),
        ...(wt ? { worktree: wt } : {})
      });
    } else if (wt && wt.changedCount > 0) {
      result.push({
        thread,
        reason: "Uncommitted",
        headline: formatWorktreeHeadline(wt),
        worktree: wt
      });
    } else if (wt && wt.aheadCommits > 0) {
      result.push({
        thread,
        reason: "Ready to merge",
        headline: formatWorktreeHeadline(wt),
        worktree: wt
      });
    } else if (signals.drafts[id]?.trim()) {
      result.push({ thread, reason: "Unsent draft" });
    }
  }
  return result.sort(
    (a, b) => priority[a.reason] - priority[b.reason] || b.thread.updatedAt.localeCompare(a.thread.updatedAt)
  );
}