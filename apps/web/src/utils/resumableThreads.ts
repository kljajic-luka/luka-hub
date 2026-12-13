import type { PendingReviewSummary, ThreadRecord, ThreadWorktreeSummary } from "../types.ts";

export type ResumeReason =
  | "Needs reply"
  | "Stopped"
  | "Review update"
  | "Needs review"
  | "Running"
  | "Uncommitted"
  | "Ready to merge"
  | "Unsent draft";

export interface ResumableThread {
  thread: ThreadRecord;
  reason: ResumeReason;
  headline?: string;
  worktree?: ThreadWorktreeSummary;
  reviewCount?: number;
  reviewHeadline?: string;
}

const priority: Record<ResumeReason, number> = {
  "Needs reply": 0,
  "Stopped": 1,
  "Review update": 2,
  "Needs review": 3,
  "Running": 4,
  "Uncommitted": 5,
  "Ready to merge": 6,
  "Unsent draft": 7
};

export function formatWorktreeHeadline(wt: ThreadWorktreeSummary): string {
  if (wt.changedCount > 0) {
    const files = `${wt.changedCount} ${wt.changedCount === 1 ? "file" : "files"} changed`;
    const diff =
      wt.totalAdditions > 0 || wt.totalDeletions > 0
        ? ` (+${wt.totalAdditions} −${wt.totalDeletions}${wt.partial ? ", partial" : ""})`
        : "";
    return `${files}${diff} on ${wt.branch}`;
  }
  const commits = `${wt.aheadCommits} ${wt.aheadCommits === 1 ? "commit" : "commits"} ahead of ${wt.targetBranch}`;
  return `${commits} on ${wt.branch}`;
}

export function formatPendingReviewHeadline(items: readonly PendingReviewSummary[]): string {
  if (items.length === 0) return "";
  const first = items[0]!;
  const allRetro = items.every((item) => item.source === "retro");
  if (allRetro) {
    return items.length === 1
      ? `Retro lesson: ${first.title}`
      : `${items.length} retro lessons to review: ${first.title}`;
  }
  if (items.length === 1) {
    const kindLabel =
      first.kind === "decision" ? "Decision" : first.kind === "idea" ? "Idea" : "Lesson";
    return `${kindLabel} to review: ${first.title}`;
  }
  return `${items.length} proposals to review: ${first.title}`;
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
    pendingReviews?: Readonly<Record<string, readonly PendingReviewSummary[]>>;
  }
): ResumableThread[] {
  const result: ResumableThread[] = [];
  for (const thread of threads) {
    const id = thread.id;
    const unseen = signals.unseen?.[id];
    const rawWt = signals.worktrees?.[id];
    const wt = rawWt && (rawWt.changedCount > 0 || rawWt.aheadCommits > 0) ? rawWt : undefined;
    const reviews = signals.pendingReviews?.[id];
    const reviewMeta =
      reviews && reviews.length > 0
        ? { reviewCount: reviews.length, reviewHeadline: formatPendingReviewHeadline(reviews) }
        : {};

    if (signals.running.has(id)) {
      result.push({ thread, reason: "Running" });
    } else if (signals.awaitingReply.has(id)) {
      result.push({ thread, reason: "Needs reply", ...(wt ? { worktree: wt } : {}), ...reviewMeta });
    } else if (unseen?.kind === "stopped") {
      result.push({
        thread,
        reason: "Stopped",
        headline: unseen.headline,
        ...(wt ? { worktree: wt } : {}),
        ...reviewMeta
      });
    } else if (unseen?.kind === "review" || signals.unread.has(id)) {
      result.push({
        thread,
        reason: "Review update",
        ...(unseen?.headline ? { headline: unseen.headline } : {}),
        ...(wt ? { worktree: wt } : {}),
        ...reviewMeta
      });
    } else if (reviews && reviews.length > 0) {
      result.push({
        thread,
        reason: "Needs review",
        headline: reviewMeta.reviewHeadline,
        reviewCount: reviews.length,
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