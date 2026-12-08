import type { ThreadRecord } from "../types.ts";

export type ResumeReason = "Needs reply" | "Stopped" | "Review update" | "Running" | "Unsent draft";

export interface ResumableThread {
  thread: ThreadRecord;
  reason: ResumeReason;
  headline?: string;
}

const priority: Record<ResumeReason, number> = {
  "Needs reply": 0,
  "Stopped": 1,
  "Review update": 2,
  "Running": 3,
  "Unsent draft": 4
};

export function getResumableThreads(
  threads: readonly ThreadRecord[],
  signals: {
    drafts: Readonly<Record<string, string>>;
    awaitingReply: ReadonlySet<string>;
    unread: ReadonlySet<string>;
    running: ReadonlySet<string>;
    unseen?: Readonly<Record<string, { kind: "review" | "stopped"; headline: string }>>;
  }
): ResumableThread[] {
  const result: ResumableThread[] = [];
  for (const thread of threads) {
    const id = thread.id;
    const unseen = signals.unseen?.[id];
    if (signals.running.has(id)) {
      result.push({ thread, reason: "Running" });
    } else if (signals.awaitingReply.has(id)) {
      result.push({ thread, reason: "Needs reply" });
    } else if (unseen?.kind === "stopped") {
      result.push({ thread, reason: "Stopped", headline: unseen.headline });
    } else if (unseen?.kind === "review" || signals.unread.has(id)) {
      result.push(unseen?.headline
        ? { thread, reason: "Review update", headline: unseen.headline }
        : { thread, reason: "Review update" });
    } else if (signals.drafts[id]?.trim()) {
      result.push({ thread, reason: "Unsent draft" });
    }
  }
  return result.sort(
    (a, b) => priority[a.reason] - priority[b.reason] || b.thread.updatedAt.localeCompare(a.thread.updatedAt)
  );
}