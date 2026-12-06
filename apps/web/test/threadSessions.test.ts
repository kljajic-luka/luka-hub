import { describe, expect, it } from "vitest";
import type { RunSnapshot, ThreadMessage, ThreadRecord } from "../src/types.ts";
import { inferContextWindowClient, resolveThreadContextUsage } from "../src/utils/format.ts";
import {
  mergeActiveRunLists,
  mergeFetchedMessagesWithLive,
  summarizeBackgroundRuns,
  type ActiveThreadRun
} from "../src/utils/threadSessions.ts";

describe("threadSessions & context helpers", () => {
  it("merges fetched DB messages with live local placeholders without dropping active tokens", () => {
    const fetched: ThreadMessage[] = [
      {
        id: "db-u-1",
        threadId: "t1",
        role: "user",
        agent: "luka",
        content: "Check logs",
        metadata: null,
        createdAt: "2026-12-06T20:00:00Z"
      }
    ];
    const current: ThreadMessage[] = [
      ...fetched,
      {
        id: "local-u-1",
        threadId: "t1",
        role: "user",
        agent: "luka",
        content: "Run tests",
        metadata: null,
        createdAt: "2026-12-06T20:01:00Z"
      },
      {
        id: "local-a-1",
        threadId: "t1",
        role: "assistant",
        agent: "claude",
        content: "Running...",
        metadata: null,
        createdAt: "2026-12-06T20:01:01Z"
      }
    ];
    const activeRun: ActiveThreadRun = {
      threadId: "t1",
      workspaceId: "ws1",
      agent: "claude",
      runId: "r1",
      streamingMessageId: "local-a-1",
      abortController: new AbortController(),
      startedAt: "2026-12-06T20:01:01Z"
    };

    const merged = mergeFetchedMessagesWithLive(fetched, current, activeRun);
    expect(merged.map((m) => m.id)).toEqual(["db-u-1", "local-u-1", "local-a-1"]);
    expect(mergeFetchedMessagesWithLive(fetched, current, undefined)).toEqual(fetched);
  });

  it("deduplicates local and server-polled runs per thread and summarizes background runs", () => {
    const t1: ThreadRecord = {
      id: "t1",
      workspaceId: "ws1",
      title: "Fix stream",
      activeAgent: "antigravity",
      mode: "edit",
      worktreePath: null,
      worktreeBranch: null,
      createdAt: "2026-12-06T20:00:00Z",
      updatedAt: "2026-12-06T20:00:00Z"
    };
    const t2: ThreadRecord = { ...t1, id: "t2", title: "Audit auth" };
    const t3: ThreadRecord = { ...t1, id: "t3", title: "View active" };

    const polled: RunSnapshot[] = [
      {
        id: "run-1",
        threadId: "t1",
        workspaceId: "ws1",
        agent: "antigravity",
        status: "running",
        startedAt: "2026-12-06T20:00:00Z",
        lastSeq: 3
      }
    ];
    const local: Record<string, ActiveThreadRun> = {
      t1: {
        threadId: "t1",
        workspaceId: "ws1",
        agent: "antigravity",
        runId: "run-1",
        streamingMessageId: "local-a-1",
        abortController: new AbortController(),
        startedAt: "2026-12-06T20:00:00Z"
      },
      t2: {
        threadId: "t2",
        workspaceId: "ws1",
        agent: "claude",
        runId: null,
        streamingMessageId: "local-a-2",
        abortController: new AbortController(),
        startedAt: "2026-12-06T20:00:02Z"
      }
    };

    const merged = mergeActiveRunLists(polled, local);
    expect(merged).toHaveLength(2);

    const summary = summarizeBackgroundRuns(merged, [t1, t2, t3], "t3", "thread");
    expect(summary.primaryRun?.threadId).toBe("t1");
    expect(summary.primaryThread?.title).toBe("Fix stream");
    expect(summary.extraCount).toBe(1);
  });

  it("resolves per-agent context usage, rejects cumulative outliers, and clamps <= 100%", () => {
    expect(inferContextWindowClient("antigravity", "claude-sonnet-4-5")).toBe(200_000);
    expect(inferContextWindowClient("claude", "claude-opus-4-6[1m]")).toBe(1_000_000);

    const thread: ThreadRecord = {
      id: "t1",
      workspaceId: "ws1",
      title: "Multi-agent thread",
      activeAgent: "antigravity",
      mode: "ask",
      worktreePath: null,
      worktreeBranch: null,
      agentContextUsage: {
        claude: {
          usedTokens: 60_000,
          contextWindow: 200_000,
          agent: "claude",
          updatedAt: "2026-12-06T20:00:00Z"
        },
        antigravity: {
          usedTokens: 2_009_316,
          contextWindow: 1_000_000,
          agent: "antigravity",
          updatedAt: "2026-12-06T20:01:00Z"
        }
      },
      createdAt: "2026-12-06T20:00:00Z",
      updatedAt: "2026-12-06T20:01:00Z"
    };

    const claudeCtx = resolveThreadContextUsage(thread, "claude");
    expect(claudeCtx.usage?.usedTokens).toBe(60_000);
    expect(claudeCtx.fraction).toBeCloseTo(0.3);

    const corruptAgyCtx = resolveThreadContextUsage(thread, "antigravity");
    expect(corruptAgyCtx.usage).toBeNull();
    expect(corruptAgyCtx.fraction).toBe(0);
  });
});
