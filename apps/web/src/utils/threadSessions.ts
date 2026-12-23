import { fileMarksKey } from "@luka-ai-hub/core/fileMarks";
import type { RunSnapshot, ThreadMessage, ThreadRecord } from "../types.ts";

/** Live SSE client attachment for one active thread run in this browser tab. */
export interface ActiveThreadRun {
  threadId: string;
  workspaceId: string;
  agent: string;
  runId: string | null;
  userMessageId?: string | null;
  streamingMessageId: string;
  abortController: AbortController;
  startedAt: string;
}

/** The same words, files and marks: two messages without words are both empty text. */
function sameSend(a: ThreadMessage, b: ThreadMessage): boolean {
  const files = (m: ThreadMessage) => (m.metadata?.attachments ?? []).map((f) => f.attachmentId).join() + fileMarksKey(m.metadata?.fileMarks?.marks ?? []);
  return a.content === b.content && files(a) === files(b);
}

/**
 * Merges server-fetched DB messages with any active local streaming placeholder(s)
 * for the same thread so live UI tokens are never dropped during background refreshes
 * and existing `clientKey` identities remain stable across local->DB ID reconciliation.
 */
export function mergeFetchedMessagesWithLive(
  fetched: ThreadMessage[],
  current: ThreadMessage[],
  activeRun: ActiveThreadRun | undefined
): ThreadMessage[] {
  const existingById = new Map(current.map((m) => [m.id, m]));
  // A stopped turn never gets its server id (no `done` event), so its reloaded row would
  // mount fresh, losing the reader's scroll anchor (ADR 0048 C3). The local assistant row
  // that follows the same user message keeps its key instead.
  const localReplyAfter = new Map<string, ThreadMessage>();
  current.forEach((m, i) => {
    const prev = current[i - 1];
    if (m.role === "assistant" && m.id.startsWith("local-") && prev?.role === "user") localReplyAfter.set(prev.id, m);
  });
  const preservedFetched = fetched.map((m, i) => {
    const existing = existingById.get(m.id);
    if (existing?.clientKey) {
      return { ...m, clientKey: existing.clientKey };
    }
    const prev = fetched[i - 1];
    const local = m.role === "assistant" && prev?.role === "user" && !existingById.has(m.id) ? localReplyAfter.get(prev.id) : undefined;
    if (local && local.id !== activeRun?.streamingMessageId) {
      return { ...m, clientKey: local.clientKey ?? local.id };
    }
    if (
      activeRun?.userMessageId &&
      m.id === activeRun.userMessageId
    ) {
      const localUser = current.find(
        (c) => c.role === "user" && c.id.startsWith("local-u-") && sameSend(c, m)
      );
      if (localUser) {
        return { ...m, clientKey: localUser.clientKey ?? localUser.id };
      }
    }
    return m;
  });

  if (!activeRun) return preservedFetched;
  const fetchedIds = new Set(preservedFetched.map((m) => m.id));

  // If the server already committed an assistant row for this run's persisted user message,
  // skip re-appending a local placeholder on top of the committed reply.
  let alreadyCommittedAssistant = fetchedIds.has(activeRun.streamingMessageId);
  if (!alreadyCommittedAssistant && activeRun.userMessageId) {
    const uIdx = preservedFetched.findIndex((m) => m.id === activeRun.userMessageId);
    if (uIdx >= 0 && preservedFetched.slice(uIdx + 1).some((m) => m.role === "assistant")) {
      alreadyCommittedAssistant = true;
    }
  }

  const extras: ThreadMessage[] = [];
  for (const msg of current) {
    if (!msg.id.startsWith("local-") || fetchedIds.has(msg.id)) continue;
    if (msg.id === activeRun.streamingMessageId) {
      if (!alreadyCommittedAssistant) extras.push(msg);
      continue;
    }
    // Keep optimistic local user message sent right alongside this active stream
    // if DB hasn't flushed or if local-u belongs to this turn.
    if (
      msg.role === "user" &&
      (!activeRun.userMessageId || !fetchedIds.has(activeRun.userMessageId)) &&
      !preservedFetched.some((f) => f.role === "user" && sameSend(f, msg))
    ) {
      extras.push(msg);
    }
  }
  if (extras.length === 0) return preservedFetched;
  // Place any pending local user msg right before the local streaming assistant placeholder
  const users = extras.filter((m) => m.role === "user");
  const rest = extras.filter((m) => m.role !== "user");
  return [...preservedFetched, ...users, ...rest];
}

/**
 * Combines locally tracked running thread streams with server-polled active runs
 * into one deduplicated snapshot list for sidebar, dock, and hub status.
 */
export function mergeActiveRunLists(
  polledRuns: RunSnapshot[],
  localRuns: Record<string, ActiveThreadRun>
): RunSnapshot[] {
  const byThread = new Map<string, RunSnapshot>();
  for (const run of polledRuns) {
    if (run.threadId) {
      byThread.set(run.threadId, run);
    }
  }
  for (const local of Object.values(localRuns)) {
    if (!byThread.has(local.threadId)) {
      byThread.set(local.threadId, {
        id: local.runId ?? `pending-${local.threadId}`,
        threadId: local.threadId,
        workspaceId: local.workspaceId,
        agent: local.agent,
        status: "running",
        startedAt: local.startedAt,
        lastSeq: 0
      });
    }
  }
  return Array.from(byThread.values());
}

/**
 * Summarizes background runs executing in threads other than the currently viewed thread.
 */
export function summarizeBackgroundRuns(
  activeRuns: RunSnapshot[],
  threads: ThreadRecord[],
  viewedThreadId: string | null,
  viewMode: "hub" | "thread"
): {
  bgRuns: RunSnapshot[];
  primaryRun: RunSnapshot | null;
  primaryThread: ThreadRecord | null;
  extraCount: number;
} {
  const bgRuns = activeRuns.filter(
    (r) => r.status === "running" && (viewMode !== "thread" || r.threadId !== viewedThreadId)
  );
  const primaryRun = bgRuns[0] ?? null;
  const primaryThread = primaryRun?.threadId
    ? threads.find((t) => t.id === primaryRun.threadId) ?? null
    : null;
  return {
    bgRuns,
    primaryRun,
    primaryThread,
    extraCount: Math.max(0, bgRuns.length - 1)
  };
}
