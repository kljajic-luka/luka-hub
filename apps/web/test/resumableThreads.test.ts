import { describe, expect, it } from "vitest";
import type { ThreadRecord } from "../src/types.ts";
import { getResumableThreads } from "../src/utils/resumableThreads.ts";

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
});
