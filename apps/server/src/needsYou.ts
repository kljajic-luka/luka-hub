/**
 * The Needs-you list for native surfaces (ADR 0048 B2/B3): the Mac Dock badge and menu bar
 * read `GET /api/needs-you` directly, so they stay right with the window closed. Same source
 * as the web sidebar: the hub's five-state status (`thread_status`), never a second rule.
 */
import type { ThreadStatusView } from "./threadStatusStore.js";

export interface NeedsYouItem {
  threadId: string;
  title: string;
  workspaceId: string;
  workspaceName: string;
  /** What the agent waits for. */
  wait: "question" | "plan";
  /** One line: the question, or "Plan waiting for your approval". */
  line: string;
  /** When the wait began (ISO). */
  since: string;
}

export interface NeedsYouSources {
  statuses: readonly ThreadStatusView[];
  thread: (id: string) => { id: string; title: string; workspaceId: string; autoRunId?: string | null } | null;
  workspaceName: (id: string) => string | undefined;
  questions: ReadonlyMap<string, string>;
}

/** Threads waiting on Luka, oldest wait first (the order ⌘⌥A visits them). */
export function listNeedsYou(src: NeedsYouSources): NeedsYouItem[] {
  const items: NeedsYouItem[] = [];
  for (const s of src.statuses) {
    if (s.status !== "needs-you") continue;
    const t = src.thread(s.threadId);
    if (!t || t.autoRunId) continue;
    const wait = s.reason === "plan" ? "plan" : "question";
    const question = src.questions.get(t.id);
    items.push({
      threadId: t.id,
      title: t.title,
      workspaceId: t.workspaceId,
      workspaceName: src.workspaceName(t.workspaceId) ?? "",
      wait,
      line: wait === "plan" ? "Plan waiting for your approval" : question ? `Asks: ${question}` : "Asks you a question",
      since: s.since
    });
  }
  return items.sort((a, b) => a.since.localeCompare(b.since) || a.threadId.localeCompare(b.threadId));
}
