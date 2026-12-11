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

  it("preserves clientKey on fetched DB messages and avoids duplicate local placeholder when server already committed reply", () => {
    const current: ThreadMessage[] = [
      {
        id: "db-u-2",
        clientKey: "local-u-9",
        threadId: "t1",
        role: "user",
        agent: "luka",
        content: "Next step",
        metadata: null,
        createdAt: "2026-12-06T20:02:00Z"
      },
      {
        id: "db-a-2",
        clientKey: "local-a-9",
        threadId: "t1",
        role: "assistant",
        agent: "claude",
        content: "Committed text",
        metadata: null,
        createdAt: "2026-12-06T20:02:01Z"
      }
    ];
    const fetched: ThreadMessage[] = [
      {
        id: "db-u-2",
        threadId: "t1",
        role: "user",
        agent: "luka",
        content: "Next step",
        metadata: null,
        createdAt: "2026-12-06T20:02:00Z"
      },
      {
        id: "db-a-2",
        threadId: "t1",
        role: "assistant",
        agent: "claude",
        content: "Committed text",
        metadata: null,
        createdAt: "2026-12-06T20:02:01Z"
      }
    ];

    const settled = mergeFetchedMessagesWithLive(fetched, current, undefined);
    expect(settled.map((m) => m.clientKey)).toEqual(["local-u-9", "local-a-9"]);

    // Also when a run is still finishing on the server after DB commit:
    const activeRun: ActiveThreadRun = {
      threadId: "t1",
      workspaceId: "ws1",
      agent: "claude",
      runId: "r-race",
      userMessageId: "db-u-2",
      streamingMessageId: "local-run-r-race",
      abortController: new AbortController(),
      startedAt: "2026-12-06T20:02:00Z"
    };
    const withStaleLocal = [
      ...current,
      {
        id: "local-run-r-race",
        threadId: "t1",
        role: "assistant" as const,
        agent: "claude",
        content: "Committed text",
        metadata: null,
        createdAt: "2026-12-06T20:02:01Z"
      }
    ];
    const deduped = mergeFetchedMessagesWithLive(fetched, withStaleLocal, activeRun);
    expect(deduped).toHaveLength(2);
    expect(deduped.map((m) => m.id)).toEqual(["db-u-2", "db-a-2"]);
  });

  it("keeps a stopped turn's row key when its reloaded row has a server id it never saw", () => {
    const msg = (id: string, role: "user" | "assistant", extra: Partial<ThreadMessage> = {}): ThreadMessage => ({
      id, threadId: "t1", role, agent: role === "user" ? "luka" : "claude", content: id, metadata: null, createdAt: "2026-12-11T18:00:00Z", ...extra
    });
    const current = [msg("db-u-3", "user", { clientKey: "local-u-3" }), msg("local-a-3", "assistant", { clientKey: "local-a-3" })];
    const fetched = [msg("db-u-3", "user"), msg("db-a-3", "assistant")];
    expect(mergeFetchedMessagesWithLive(fetched, current, undefined).map((m) => m.clientKey)).toEqual(["local-u-3", "local-a-3"]);
    // While that turn still streams, its placeholder stays separate.
    const running = { threadId: "t1", streamingMessageId: "local-a-3", userMessageId: "db-u-3" } as ActiveThreadRun;
    expect(mergeFetchedMessagesWithLive(fetched, current, running)[1]?.clientKey).toBeUndefined();
  });
});

