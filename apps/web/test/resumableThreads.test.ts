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
    const question = thread("question");

    expect(getResumableThreads([olderDraft, update, newerDraft, question], {
      drafts: { "older-draft": "Draft", "newer-draft": "Draft", question: "Reply in progress" },
      awaitingReply: new Set(["question"]),
      unread: new Set(["update", "question"]),
      running: new Set()
    })).toEqual([
      { thread: question, reason: "Needs reply" },
      { thread: update, reason: "Review update" },
      { thread: newerDraft, reason: "Unsent draft" },
      { thread: olderDraft, reason: "Unsent draft" }
    ]);
  });

  it("ignores signals for absent threads, whitespace drafts and already-running replies", () => {
    const runningDraft = thread("running-draft");

    expect(getResumableThreads([thread("space"), thread("running"), runningDraft, thread("idle")], {
      drafts: { space: "  \n", deleted: "Missing thread", "running-draft": "Follow-up" },
      awaitingReply: new Set(["running", "deleted"]),
      unread: new Set(["running-draft", "deleted"]),
      running: new Set(["running", "running-draft"])
    })).toEqual([{ thread: runningDraft, reason: "Unsent draft" }]);
  });
});
