import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";

const dbs: HubDatabase[] = [];

function createTestDb(): HubDatabase {
  const db = new HubDatabase(":memory:");
  dbs.push(db);
  return db;
}

afterEach(() => {
  while (dbs.length > 0) {
    dbs.pop()!.close();
  }
});

describe("HubDatabase (node:sqlite)", () => {
  it("performs CRUD on workspaces, threads, and messages with cascade delete", () => {
    const db = createTestDb();

    const ws = db.upsertWorkspace({
      id: "global",
      name: "Global Brain",
      path: "/tmp/luka-brain",
      kind: "brain"
    });
    expect(ws.defaultAgent).toBe("claude");

    const repo = db.upsertWorkspace({
      id: "my-app",
      name: "My App",
      path: "/tmp/projects/my-app",
      kind: "repo"
    });
    expect(repo.defaultAgent).toBe("antigravity");
    expect(db.listWorkspaces().map((w) => w.id)).toEqual(["global", "my-app"]);

    const thread = db.createThread({
      workspaceId: "my-app",
      title: "Build dashboard",
      activeAgent: "claude",
      mode: "ask"
    });
    expect(db.listThreads("my-app")).toHaveLength(1);

    const updated = db.updateThread(thread.id, { mode: "edit", activeAgent: "antigravity" });
    expect(updated?.mode).toBe("edit");
    expect(updated?.activeAgent).toBe("antigravity");

    db.addMessage({
      threadId: thread.id,
      role: "user",
      content: "Scaffold view"
    });
    db.addMessage({
      threadId: thread.id,
      role: "assistant",
      agent: "antigravity",
      content: "Created view",
      metadata: { files: ["src/View.tsx"] }
    });

    const msgs = db.listMessages(thread.id);
    expect(msgs).toHaveLength(2);
    expect(msgs[1].metadata).toEqual({ files: ["src/View.tsx"] });

    expect(db.deleteWorkspace("my-app")).toBe(true);
    expect(db.getThread(thread.id)).toBeNull();
    expect(db.listMessages(thread.id)).toEqual([]);
  });

  it("finds unanswered questions on the latest assistant message across workspaces", () => {
    const db = createTestDb();
    db.upsertWorkspace({ id: "global", name: "Global", path: "/tmp/brain", kind: "brain" });
    db.upsertWorkspace({ id: "mobile", name: "Mobile", path: "/tmp/mobile", kind: "repo" });
    const first = db.createThread({ workspaceId: "global", title: "Rollout" });
    const second = db.createThread({ workspaceId: "mobile", title: "Release notes" });
    const empty = db.createThread({ workspaceId: "mobile", title: "Empty thread" });
    const ask = (threadId: string) => db.addMessage({
      threadId,
      role: "assistant",
      content: "Choose an approach",
      metadata: { questions: [{ id: "q", question: "Which approach?", options: [{ label: "Pilot" }] }] }
    });
    const firstQuestion = ask(first.id);
    ask(second.id);
    db.addMessage({ threadId: first.id, role: "user", content: "Here is some context." });
    db.addMessage({ threadId: empty.id, role: "assistant", content: "No decision needed", metadata: { questions: [] } });
    expect(db.listThreadsAwaitingReply()).toEqual([second.id]);
    expect(db.listMessages(first.id)[0]?.metadata?.questionSupersededBy).toBe(db.listMessages(first.id)[1]?.id);
    expect(() => db.addQuestionReply({ messageId: firstQuestion.id, threadId: first.id, answers: { q: "Pilot" } }, { content: "Pilot", runId: "run-0" }))
      .toThrow(/questions changed/);
    // The turn that carries an answer names its card, so the thread can show a record instead of a bubble.
    const third = db.createThread({ workspaceId: "mobile", title: "Third" });
    const thirdQuestion = ask(third.id);
    const answer = { messageId: thirdQuestion.id, threadId: third.id, answers: { q: "Pilot" } };
    const replied = db.addQuestionReply(answer, { content: "Pilot", runId: "run-1", clientSendId: "send-1" });
    expect(replied.message.metadata).toEqual({ questionReplyTo: thirdQuestion.id, clientSendId: "send-1" });
    // Recorded like any named send (ADR 0079 decision 3): the same id again gets that turn, nothing more.
    expect(db.getChatSendIdempotency(third.id, "send-1")).toMatchObject({ userMessageId: replied.message.id, runId: "run-1" });
    expect(db.addQuestionReply({ ...answer, answers: { q: "Other" } }, { content: "Other", runId: "run-2", clientSendId: "send-1" }))
      .toEqual({ message: replied.message, duplicate: expect.objectContaining({ runId: "run-1" }) });
    expect(db.getMessage(thirdQuestion.id)?.metadata?.questionAnswers).toEqual({ q: "Pilot" });
    expect(db.listMessages(third.id).filter((m) => m.role === "user")).toHaveLength(1);
    db.addMessage({ threadId: third.id, role: "assistant", content: "Pilot it is." });

    db.updateMessageMetadata(firstQuestion.id, { questionAnswers: { q: "Pilot" } });
    expect(db.listThreadsAwaitingReply()).toEqual([second.id]);

    db.addMessage({ threadId: second.id, role: "assistant", content: "Here are the release notes." });
    expect(db.listThreadsAwaitingReply()).toEqual([]);
  });

  it("lists assistant turns that finished after the thread was last opened, then clears them", () => {
    const db = createTestDb();
    db.upsertWorkspace({ id: "global", name: "Global", path: "/tmp/brain", kind: "brain" });
    const seen = db.createThread({ workspaceId: "global", title: "Already read" });
    const fresh = db.createThread({ workspaceId: "global", title: "Login form" });
    const stuck = db.createThread({ workspaceId: "global", title: "Migration" });
    const asking = db.createThread({ workspaceId: "global", title: "Approach" });
    for (const thread of [seen, fresh, stuck, asking]) {
      db.markThreadReviewed(thread.id, "2026-12-08T12:00:00.000Z");
    }

    db.addMessage({
      threadId: seen.id,
      role: "assistant",
      content: "Older reply",
      metadata: { runSummary: { summary: "Should stay hidden" } }
    });
    db.markThreadReviewed(seen.id);

    db.addMessage({
      threadId: fresh.id,
      role: "assistant",
      content: "raw transcript",
      metadata: { runSummary: { summary: "Added the login form." } }
    });
    db.addMessage({
      threadId: stuck.id,
      role: "assistant",
      content: "",
      metadata: { error: "Couldn't write the migration." }
    });
    db.addMessage({
      threadId: asking.id,
      role: "assistant",
      content: "Which approach?",
      metadata: { questions: [{ id: "q", question: "Which approach?" }] }
    });

    const updatedAt = db.getThread(fresh.id)?.updatedAt;
    expect(db.listUnseenUpdates().map((item) => ({
      threadId: item.threadId,
      kind: item.kind,
      headline: item.headline
    }))).toEqual([
      { threadId: stuck.id, kind: "stopped", headline: "Couldn't write the migration." },
      { threadId: fresh.id, kind: "review", headline: "Added the login form." }
    ]);

    expect(db.markThreadReviewed(fresh.id)).toBe(true);
    expect(db.getThread(fresh.id)?.updatedAt).toBe(updatedAt);
    expect(db.listUnseenUpdates().map((item) => item.threadId)).toEqual([stuck.id]);
    expect(db.markThreadReviewed("missing")).toBe(false);
  });

  it("aggregates usage_events into per-agent summaries", () => {
    const db = createTestDb();
    db.upsertWorkspace({
      id: "global",
      name: "Global Brain",
      path: "/tmp/brain",
      kind: "brain"
    });
    const t1 = db.createThread({ workspaceId: "global", title: "Brainstorm" });

    db.recordUsage({
      threadId: t1.id,
      workspaceId: "global",
      agent: "claude",
      status: "ok",
      contextChars: 500,
      outputChars: 200,
      durationMs: 120
    });
    db.recordUsage({
      threadId: t1.id,
      workspaceId: "global",
      agent: "claude",
      status: "rate_limited",
      contextChars: 400,
      outputChars: 0,
      durationMs: 50,
      detail: "429"
    });
    db.recordUsage({
      threadId: t1.id,
      workspaceId: "global",
      agent: "antigravity",
      status: "error",
      contextChars: 100,
      outputChars: 0
    });

    const summary = db.getUsageSummary("global");
    expect(summary).toHaveLength(2);

    const antigravity = summary.find((s) => s.agent === "antigravity")!;
    expect(antigravity.turns).toBe(1);
    expect(antigravity.errorCount).toBe(1);
    expect(antigravity.lastStatus).toBe("error");

    const claude = summary.find((s) => s.agent === "claude")!;
    expect(claude.turns).toBe(2);
    expect(claude.rateLimitedCount).toBe(1);
    expect(claude.totalContextChars).toBe(900);
    expect(claude.totalOutputChars).toBe(200);
    expect(claude.lastStatus).toBe("rate_limited");
  });

  it("supports withWriteTx, getThreadMessageStats, and pruneRunCheckpoints", () => {
    const db = createTestDb();
    db.upsertWorkspace({ id: "w", name: "Repo", path: "/tmp/repo", kind: "repo" });
    const t = db.createThread({ workspaceId: "w", title: "Stats check" });
    expect(db.getThreadMessageStats(t.id)).toEqual({
      count: 0,
      lastMessageId: null,
      lastRole: null,
      lastCreatedAt: null
    });

    db.withWriteTx(() => {
      db.addMessage({ threadId: t.id, role: "user", agent: "user", content: "hi" });
      db.addMessage({ threadId: t.id, role: "assistant", agent: "claude", content: "hello" });
    });

    const stats = db.getThreadMessageStats(t.id);
    expect(stats.count).toBe(2);
    expect(stats.lastRole).toBe("assistant");
    expect(stats.lastMessageId).toBeTruthy();

    for (let i = 0; i < 8; i++) {
      const id = `cp-${i}`;
      db.upsertRunCheckpoint({ id, threadId: t.id, workspaceId: "w", agent: "claude", prompt: `p${i}` });
      db.finishRunCheckpoint(id, "completed");
    }
    const pruned = db.pruneRunCheckpoints(3, 14);
    expect(pruned).toBe(5);
  });
});
