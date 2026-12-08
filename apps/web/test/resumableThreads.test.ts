import { describe, expect, it } from "vitest";
import type { PendingReviewSummary, ThreadRecord } from "../src/types.ts";
import { formatPendingReviewHeadline, getResumableThreads } from "../src/utils/resumableThreads.ts";

function thread(id: string, updatedAt = "2026-12-08T08:00:00.000Z"): ThreadRecord {
  return {
    id,
    title: id,
    workspaceId: "global",
    mode: "ask",
    activeAgent: "claude",
    worktreePath: null,
    worktreeBranch: null,
    createdAt: "2026-12-08T07:00:00.000Z",
    updatedAt
  };
}

describe("getResumableThreads", () => {
  it("picks one reason per thread and sorts by reason, then recency", () => {
    const olderDraft = thread("older-draft");
    const newerDraft = thread("newer-draft", "2026-12-08T09:00:00.000Z");
    const update = thread("update");
    const running = thread("running");
    const question = thread("question");

    expect(getResumableThreads([olderDraft, update, newerDraft, question, running], {
      drafts: { "older-draft": "Draft", "newer-draft": "Draft", question: "Reply in progress" },
      awaitingReply: new Set(["question"]),
      unread: new Set(["update", "question"]),
      running: new Set(["running"])
    })).toEqual([
      { thread: question, reason: "Needs reply" },
      { thread: update, reason: "Review update" },
      { thread: running, reason: "Running" },
      { thread: newerDraft, reason: "Unsent draft" },
      { thread: olderDraft, reason: "Unsent draft" }
    ]);
  });

  it("shows one running row even if that thread has a draft or an earlier update", () => {
    const running = thread("running");
    const runningDraft = thread("running-draft");

    expect(getResumableThreads([thread("space"), running, runningDraft, thread("idle")], {
      drafts: { space: "  \n", deleted: "Missing thread", "running-draft": "Follow-up" },
      awaitingReply: new Set(["running", "deleted"]),
      unread: new Set(["running-draft", "deleted"]),
      running: new Set(["running", "running-draft", "deleted"])
    })).toEqual([
      { thread: running, reason: "Running" },
      { thread: runningDraft, reason: "Running" }
    ]);
  });

  it("shows finished and stopped work from other sessions ahead of drafts", () => {
    const review = thread("review", "2026-12-08T09:00:00.000Z");
    const stopped = thread("stopped", "2026-12-08T08:30:00.000Z");
    const draft = thread("draft", "2026-12-08T10:00:00.000Z");

    expect(getResumableThreads([draft, review, stopped], {
      drafts: { draft: "Still writing", review: "note" },
      awaitingReply: new Set(),
      unread: new Set(["review"]),
      running: new Set(),
      unseen: {
        review: { kind: "review", headline: "Added the login form." },
        stopped: { kind: "stopped", headline: "Couldn't write the migration." }
      }
    })).toEqual([
      { thread: stopped, reason: "Stopped", headline: "Couldn't write the migration." },
      { thread: review, reason: "Review update", headline: "Added the login form." },
      { thread: draft, reason: "Unsent draft" }
    ]);
  });

  it("surfaces uncommitted and committed-ahead worktree threads even after they were opened", () => {
    const uncommitted = thread("uncommitted", "2026-12-08T08:00:00.000Z");
    const ready = thread("ready", "2026-12-08T09:00:00.000Z");
    const draft = thread("draft", "2026-12-08T10:00:00.000Z");
    const clean = thread("clean", "2026-12-08T11:00:00.000Z");

    const uncommittedWt = {
      threadId: "uncommitted",
      branch: "fix/streak-reset",
      targetBranch: "main",
      changedCount: 2,
      totalAdditions: 14,
      totalDeletions: 3,
      aheadCommits: 0
    };
    const readyWt = {
      threadId: "ready",
      branch: "feat/dark-mode",
      targetBranch: "main",
      changedCount: 0,
      totalAdditions: 0,
      totalDeletions: 0,
      aheadCommits: 2
    };
    const cleanWt = {
      threadId: "clean",
      branch: "chore/noop",
      targetBranch: "main",
      changedCount: 0,
      totalAdditions: 0,
      totalDeletions: 0,
      aheadCommits: 0
    };

    expect(
      getResumableThreads([clean, draft, ready, uncommitted], {
        drafts: { draft: "Still typing" },
        awaitingReply: new Set(),
        unread: new Set(),
        running: new Set(),
        worktrees: {
          uncommitted: uncommittedWt,
          ready: readyWt,
          clean: cleanWt
        }
      })
    ).toEqual([
      {
        thread: uncommitted,
        reason: "Uncommitted",
        headline: "2 files changed (+14 −3) on fix/streak-reset",
        worktree: uncommittedWt
      },
      {
        thread: ready,
        reason: "Ready to merge",
        headline: "2 commits ahead of main on feat/dark-mode",
        worktree: readyWt
      },
      { thread: draft, reason: "Unsent draft" }
    ]);
  });

  it("surfaces threads with pending retro or distill proposals and keeps review metadata on higher-priority rows", () => {
    const retroThread = thread("retro-thread", "2026-12-08T08:00:00.000Z");
    const distillThread = thread("distill-thread", "2026-12-08T09:00:00.000Z");
    const readyWithRetro = thread("ready-with-retro", "2026-12-08T07:00:00.000Z");
    const draft = thread("draft", "2026-12-08T10:00:00.000Z");

    const retroItem: PendingReviewSummary = {
      id: "rev-1",
      workspaceId: "global",
      threadId: "retro-thread",
      kind: "lesson",
      source: "retro",
      title: "When git push is denied",
      createdAt: "2026-12-08T08:20:00.000Z"
    };
    const decisionItem: PendingReviewSummary = {
      id: "rev-2",
      workspaceId: "global",
      threadId: "distill-thread",
      kind: "decision",
      source: "distill",
      title: "Use SQLite",
      createdAt: "2026-12-08T09:05:00.000Z"
    };
    const ideaItem: PendingReviewSummary = {
      id: "rev-3",
      workspaceId: "global",
      threadId: "distill-thread",
      kind: "idea",
      source: "distill",
      title: "Voice recap",
      createdAt: "2026-12-08T09:06:00.000Z"
    };
    const readyWt = {
      threadId: "ready-with-retro",
      branch: "feat/cache",
      targetBranch: "main",
      changedCount: 0,
      totalAdditions: 0,
      totalDeletions: 0,
      aheadCommits: 1
    };

    expect(formatPendingReviewHeadline([retroItem])).toBe("Retro lesson: When git push is denied");
    expect(formatPendingReviewHeadline([decisionItem, ideaItem])).toBe("2 proposals to review: Use SQLite");

    expect(
      getResumableThreads([draft, retroThread, distillThread, readyWithRetro], {
        drafts: { draft: "Unsent" },
        awaitingReply: new Set(),
        unread: new Set(),
        running: new Set(),
        worktrees: { "ready-with-retro": readyWt },
        pendingReviews: {
          "retro-thread": [retroItem],
          "distill-thread": [decisionItem, ideaItem],
          "ready-with-retro": [{ ...retroItem, id: "rev-4", threadId: "ready-with-retro" }]
        }
      })
    ).toEqual([
      {
        thread: distillThread,
        reason: "Needs review",
        headline: "2 proposals to review: Use SQLite",
        reviewCount: 2
      },
      {
        thread: retroThread,
        reason: "Needs review",
        headline: "Retro lesson: When git push is denied",
        reviewCount: 1
      },
      {
        thread: readyWithRetro,
        reason: "Needs review",
        headline: "Retro lesson: When git push is denied",
        reviewCount: 1,
        worktree: readyWt
      },
      { thread: draft, reason: "Unsent draft" }
    ]);
  });
});
