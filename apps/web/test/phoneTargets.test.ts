import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContextRing } from "../src/components/ContextRing.tsx";
import { LiveFileChips } from "../src/components/LiveFileChips.tsx";
import { MessageList } from "../src/components/MessageList.tsx";
import { RetroDeck } from "../src/components/RetroDeck.tsx";
import { RunSummaryCard } from "../src/components/RunSummaryCard.tsx";
import { WorkspaceSidebar } from "../src/components/WorkspaceSidebar.tsx";
import type { ReviewItemRecord, ThreadMessage, ThreadRecord, WorkspaceWithMeta } from "../src/types.ts";

describe("phone touch targets and responsive layout", () => {
  it("gives RetroDeck verdict buttons 44px mobile targets and hit-44 receipt pills", () => {
    const item: ReviewItemRecord = {
      id: "rev-1",
      workspaceId: "ws-1",
      threadId: "t-1",
      kind: "lesson",
      origin: "distill",
      status: "pending",
      title: "When formatting pickup times",
      proposedBy: "sonnet-5.5",
      payload: {
        source: "retro",
        mistake: "When formatting pickup times",
        rule: "Pad minutes with padStart(2, '0')",
        form: "lesson",
        provenance: {
          source: "auto-run-outcomes",
          findingIds: [4],
          runIds: ["a1-20261208-abc"],
          regressionFixtureRef: "outcome:a1-20261208-abc",
          scope: "/thread",
          lessonKey: "/thread:pickup",
          trigger: "When formatting pickup times",
          rule: "Pad minutes with padStart(2, '0')",
          form: "lesson",
          createdAt: "2026-12-08T10:00:00.000Z"
        },
        evaluation: {
          passed: true,
          evaluatedAt: "2026-12-08T10:00:00.000Z",
          summary: "Passed 1 regression case, 2 controls (1/3 active, ~32/500 tokens).",
          deltaCheck: { ok: true },
          budgetCheck: { ok: true, activeRules: 1, maxRules: 3, activeTokens: 32, maxTokens: 500 },
          regressionTotal: 1,
          regressionPassed: 1,
          controlTotal: 2,
          controlPassed: 2,
          beforeRules: [],
          afterRules: [],
          beforeDiff: [],
          afterDiff: ["+ [v1] When formatting pickup times -> Pad minutes with padStart(2, '0')"],
          cases: []
        },
        receipts: [{ id: "r1", kind: "check_failed", summary: "Time format failed", messageId: "m-1" }]
      },
      createdAt: "2026-12-08T10:00:00.000Z"
    };

    const html = renderToStaticMarkup(
      createElement(RetroDeck, {
        items: [item],
        busyId: null,
        isRepo: true,
        onAccept: () => undefined,
        onDrop: () => undefined,
        onEvaluate: async () => null,
        onJumpToMessage: () => undefined
      })
    );

    expect(html).toContain("min-h-[44px]");
    expect(html).toContain("hit-44");
    expect(html).toContain("flex-wrap");
    expect(html).toContain("Frozen eval pass");
    expect(html).toContain("+ [v1] When formatting pickup times");
  });

  it("gives RunSummaryCard, LiveFileChips, MessageList, ContextRing, and mobile sidebar 44px touch targets", () => {
    const summaryHtml = renderToStaticMarkup(
      createElement(RunSummaryCard, {
        summary: {
          summary: "Added menu items",
          checks: [{ label: "Build", status: "passed" }],
          files: [{ path: "index.html", status: "M", additions: 2, deletions: 1 }]
        },
        onOpenFileDiff: () => undefined,
        onSaveWhatWeLearned: () => undefined
      })
    );
    expect(summaryHtml).toContain("min-h-[44px]");
    expect(summaryHtml).toContain("flex-wrap");

    const chipsHtml = renderToStaticMarkup(
      createElement(LiveFileChips, {
        activity: [{ kind: "tool", title: "Edit", detail: "index.html", status: "done" }],
        gitFiles: [{ path: "index.html", status: "M", additions: 2, deletions: 1 }],
        onOpenFileDiff: () => undefined
      })
    );
    expect(chipsHtml).toContain("hit-44");

    const msg: ThreadMessage = {
      id: "m-1",
      threadId: "t-1",
      role: "assistant",
      agent: "claude",
      content: "Done.",
      metadata: {
        changedFiles: [{ path: "index.html", status: "M", additions: 2, deletions: 1 }]
      },
      createdAt: "2026-12-08T10:00:00.000Z"
    };
    const listHtml = renderToStaticMarkup(
      createElement(MessageList, {
        messages: [msg],
        pendingGrokRequests: [],
        personas: [],
        busy: false,
        streamingMessageId: null,
        onHandoff: async () => undefined,
        onCaptureFromMessage: async () => undefined,
        onCopyForGrok: async () => undefined,
        onSubmitGrokReply: async () => undefined,
        onOpenFileDiff: () => undefined,
        onOpenOutput: () => undefined,
        onAnswerQuestions: async () => undefined
      })
    );
    expect(listHtml).toContain("btn btn-ghost btn-sm hit-44");
    // Normal density shows edit chips (44 px on touch through `.edit-chip`, ADR 0048 C1);
    // Verbose keeps the full changed-files list with 44 px rows.
    expect(listHtml).toContain('class="edit-chip"');
    const verboseHtml = renderToStaticMarkup(
      createElement(MessageList, {
        messages: [msg],
        density: "verbose",
        pendingGrokRequests: [],
        personas: [],
        busy: false,
        streamingMessageId: null,
        onHandoff: async () => undefined,
        onCaptureFromMessage: async () => undefined,
        onSubmitGrokReply: async () => undefined,
        onOpenFileDiff: () => undefined,
        onOpenOutput: () => undefined,
        onAnswerQuestions: async () => undefined
      })
    );
    expect(verboseHtml).toContain("min-h-[44px]");

    const thread: ThreadRecord = {
      id: "t-1",
      workspaceId: "ws-1",
      title: "Menu",
      activeAgent: "claude",
      mode: "edit",
      worktreePath: null,
      worktreeBranch: null,
      createdAt: "2026-12-08T10:00:00.000Z",
      updatedAt: "2026-12-08T10:00:00.000Z"
    };
    const ringHtml = renderToStaticMarkup(
      createElement(ContextRing, {
        thread,
        selectedAgent: "claude",
        contextBudget: null,
        onCompactSession: async () => undefined,
        onResetSession: async () => undefined
      })
    );
    expect(ringHtml).toContain("hit-44");

    const ws: WorkspaceWithMeta = {
      id: "ws-1",
      name: "Tiny Bakery",
      path: "/tmp/bakery",
      kind: "repo",
      defaultAgent: "claude",
      createdAt: "2026-12-08T10:00:00.000Z",
      updatedAt: "2026-12-08T10:00:00.000Z",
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
    const sidebarHtml = renderToStaticMarkup(
      createElement(WorkspaceSidebar, {
        workspaces: [ws],
        threads: [thread],
        activeWorkspaceId: "ws-1",
        activeThreadId: "t-1",
        viewMode: "thread",
        identity: { authenticated: true, authMethod: "open", user: "luka" },
        theme: "dark",
        onGoHome: () => undefined,
        onSelectWorkspace: () => undefined,
        onSelectThread: () => undefined,
        onNewThread: () => undefined,
        onDeleteThread: () => undefined,
        onToggleTheme: () => undefined,
        onOpenCommandPalette: () => undefined
      })
    );
    expect(sidebarHtml).toContain("min-h-[44px]");
  });
});
