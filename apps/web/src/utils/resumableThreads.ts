import type { ThreadRecord } from "../types.ts";

export type ResumeReason = "Needs reply" | "Review update" | "Running" | "Unsent draft";

const priority: Record<ResumeReason, number> = {
  "Needs reply": 0,
  "Review update": 1,
  "Running": 2,
  "Unsent draft": 3
};

export function getResumableThreads(
  threads: readonly ThreadRecord[],
  signals: {
    drafts: Readonly<Record<string, string>>;
    awaitingReply: ReadonlySet<string>;
    unread: ReadonlySet<string>;
    running: ReadonlySet<string>;
  }
): Array<{ thread: ThreadRecord; reason: ResumeReason }> {
  const result: Array<{ thread: ThreadRecord; reason: ResumeReason }> = [];
  for (const thread of threads) {
    const id = thread.id;
    if (signals.running.has(id)) {
      result.push({ thread, reason: "Running" });
    } else if (signals.awaitingReply.has(id)) {
      result.push({ thread, reason: "Needs reply" });
    } else if (signals.unread.has(id)) {
      result.push({ thread, reason: "Review update" });
    } else if (signals.drafts[id]?.trim()) {
      result.push({ thread, reason: "Unsent draft" });
    }
  }
  return result.sort(
    (a, b) => priority[a.reason] - priority[b.reason] || b.thread.updatedAt.localeCompare(a.thread.updatedAt)
  );
}
