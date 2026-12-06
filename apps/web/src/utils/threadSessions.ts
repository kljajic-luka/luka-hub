import type { RunSnapshot, ThreadMessage, ThreadRecord } from "../types.ts";

/** Live SSE client attachment for one active thread run in this browser tab. */
export interface ActiveThreadRun {
  threadId: string;
  workspaceId: string;
  agent: string;
  runId: string | null;
  streamingMessageId: string;
  abortController: AbortController;
  startedAt: string;
}

/**
 * Merges server-fetched DB messages with any active local streaming placeholder(s)
 * for the same thread so live UI tokens are never dropped during background refreshes.
 */
export function mergeFetchedMessagesWithLive(
  fetched: ThreadMessage[],
  current: ThreadMessage[],
  activeRun: ActiveThreadRun | undefined
): ThreadMessage[] {
  if (!activeRun) return fetched;
  const fetchedIds = new Set(fetched.map((m) => m.id));
  const extras: ThreadMessage[] = [];
  for (const msg of current) {
    if (!msg.id.startsWith("local-") || fetchedIds.has(msg.id)) continue;
    if (msg.id === activeRun.streamingMessageId) {
      extras.push(msg);
      continue;
    }
    // Keep optimistic local user message sent right alongside this active stream
    // if DB hasn't flushed or if local-u belongs to this turn.
    if (msg.role === "user" && !fetched.some((f) => f.role === "user" && f.content === msg.content)) {
      extras.push(msg);
    }
  }
  if (extras.length === 0) return fetched;
  // Place any pending local user msg right before the local streaming assistant placeholder
  const users = extras.filter((m) => m.role === "user");
  const rest = extras.filter((m) => m.role !== "user");
  return [...fetched, ...users, ...rest];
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
