import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageList } from "../src/components/MessageList.tsx";
import { WorkspaceSidebar } from "../src/components/WorkspaceSidebar.tsx";
import type { ThreadMessage, ThreadRecord, WorkspaceWithMeta } from "../src/types.ts";
import {
  readSidebarCollapsed,
  SIDEBAR_COLLAPSED_KEY,
  toggleSidebarCollapsed,
  writeSidebarCollapsed
} from "../src/utils/sidebarRail.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    }
  };
}

describe("sidebar rail persistence", () => {
  it("defaults to expanded and persists toggle state in storage", () => {
    const store = memoryStorage();
    expect(readSidebarCollapsed(store)).toBe(false);

    const collapsed = toggleSidebarCollapsed(false, store);
    expect(collapsed).toBe(true);
    expect(store.getItem(SIDEBAR_COLLAPSED_KEY)).toBe("1");
    expect(readSidebarCollapsed(store)).toBe(true);

    const expanded = toggleSidebarCollapsed(collapsed, store);
    expect(expanded).toBe(false);
    expect(store.getItem(SIDEBAR_COLLAPSED_KEY)).toBe("0");
    expect(readSidebarCollapsed(store)).toBe(false);

    writeSidebarCollapsed(true, store);
    expect(readSidebarCollapsed(store)).toBe(true);
  });

  it("renders the collapsed Calm rail with New thread, Inbox, project initials and thread states", () => {
    const ws: WorkspaceWithMeta = {
      id: "ws-1",
      name: "Rhythm",
      path: "/tmp/rhythm",
      kind: "repo",
      defaultAgent: "claude",
      createdAt: "2026-12-07T10:00:00.000Z",
      updatedAt: "2026-12-07T10:00:00.000Z",
      summary: {
        stateHeadline: "",
        openQuestionsCount: 0,
        ideasCount: 0,
        adrsCount: 0,
        decisionsCount: 0,
        lessonsCount: 0,
        lastUpdated: null
      },
      pendingGrokCount: 0,
      gitChangedCount: 0
    };
    const runningThread: ThreadRecord = {
      id: "t-run",
      workspaceId: "ws-1",
      title: "Running feature",
      activeAgent: "claude",
      mode: "edit",
      worktreePath: null,
      worktreeBranch: null,
      createdAt: "2026-12-07T10:00:00.000Z",
      updatedAt: "2026-12-07T10:05:00.000Z"
    };
    const doneThread: ThreadRecord = {
      ...runningThread,
      id: "t-done",
      title: "Finished review"
    };

    const html = renderToStaticMarkup(
      createElement(WorkspaceSidebar, {
        workspaces: [ws],
        threads: [runningThread, doneThread],
        activeRuns: [
          {
            id: "run-1",
            threadId: "t-run",
            workspaceId: "ws-1",
            agent: "claude",
            status: "running",
            startedAt: "2026-12-07T10:05:00.000Z",
            lastSeq: 1
          }
        ],
        threadStatuses: new Map([["t-done", { threadId: "t-done", status: "done-unreviewed" as const, reason: null, since: "2026-12-07T10:06:00.000Z" }]]),
        activeWorkspaceId: "ws-1",
        activeThreadId: "t-run",
        viewMode: "thread",
        identity: { authenticated: true, authMethod: "open", user: "luka" },
        theme: "dark",
        collapsed: true,
        onToggleCollapse: () => undefined,
        onGoHome: () => undefined,
        onSelectWorkspace: () => undefined,
        onSelectThread: () => undefined,
        onNewThread: () => undefined,
        onDeleteThread: () => undefined,
        onToggleTheme: () => undefined,
        onOpenCommandPalette: () => undefined
      })
    );

    expect(html).toContain('aria-label="Expand sidebar (⌘B)"');
    expect(html).toContain('aria-label="Rhythm"');
    expect(html).toContain("Running feature:");
    expect(html).toContain('aria-label="Finished review: Done, not reviewed. Finished, not opened yet"');
    // Slice 20b: the rail is only drawn on a wide window, which is always Calm. New thread and
    // Inbox are on it; Search and Theme live in ⌘K and the menus.
    expect(html).toContain('aria-label="New thread"');
    expect(html).toContain('aria-label="Inbox"');
    expect(html).not.toContain('aria-label="Search or jump to (⌘K)"');
    expect(html).not.toContain('aria-label="Switch to light theme"');
  });
});

describe("user message quick actions", () => {
  it("renders Copy and Edit as new message buttons on user messages", () => {
    const messages: ThreadMessage[] = [
      {
        id: "u-1",
        threadId: "t-1",
        role: "user",
        agent: null,
        content: "Check the sidebar layout",
        metadata: null,
        createdAt: "2026-12-07T10:00:00.000Z"
      }
    ];

    const html = renderToStaticMarkup(
      createElement(MessageList, {
        messages,
        pendingGrokRequests: [],
        personas: [],
        busy: false,
        streamingMessageId: null,
        onSendEdited: async () => undefined,
        onHandoff: async () => undefined,
        onCaptureFromMessage: async () => undefined,
        onCopyForGrok: async () => undefined,
        onSubmitGrokReply: async () => undefined,
        onOpenFileDiff: () => undefined,
        onOpenOutput: () => undefined,
        onAnswerQuestions: async () => undefined
      })
    );

    expect(html).toContain("Check the sidebar layout");
    expect(html).toContain('aria-label="Copy message"');
    expect(html).toContain('aria-label="Edit as new message"');
  });
});
