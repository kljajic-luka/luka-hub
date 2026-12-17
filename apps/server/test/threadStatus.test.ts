import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { RunManager, type RunLifecycleEvent } from "../src/runs.js";
import { IDLE, nextThreadStatus, type ThreadStatus, type ThreadStatusEvent, type ThreadStatusRecord } from "../src/threadStatus.js";

/** ADR 0048 A5: the five-state thread status. */

const T0 = "2026-12-11T10:00:00.000Z";
const T1 = "2026-12-11T10:05:00.000Z";

function at(status: ThreadStatus, reason: string | null = null): ThreadStatusRecord {
  return { status, reason, since: T0 };
}

function step(from: ThreadStatusRecord, event: ThreadStatusEvent): ThreadStatusRecord {
  return nextThreadStatus(from, event, T1);
}

describe("thread status transitions", () => {
  it("1. idle → working when a run starts", () => {
    expect(step(IDLE, { type: "run-started" })).toEqual({ status: "working", reason: null, since: T1 });
  });

  it("2. working → done-unreviewed when the run finishes cleanly", () => {
    expect(step(at("working"), { type: "run-finished", outcome: "done" }).status).toBe("done-unreviewed");
  });

  it("3. a run that ends on a question is needs-you, never done", () => {
    const next = step(at("working"), { type: "run-finished", outcome: "done", wait: "question" });
    expect(next).toEqual({ status: "needs-you", reason: "question", since: T1 });
  });

  it("4. a run that ends on a plan to approve is needs-you, never done", () => {
    const next = step(at("working"), { type: "run-finished", outcome: "done", wait: "plan" });
    expect(next.status).toBe("needs-you");
    expect(next.reason).toBe("plan");
  });

  it("5. a wait outranks an error in the same reply", () => {
    expect(step(at("working"), { type: "run-finished", outcome: "error", wait: "question", error: "x" }).status).toBe(
      "needs-you"
    );
  });

  it("6. working → error with the error in one line", () => {
    const next = step(at("working"), { type: "run-finished", outcome: "error", error: "  Rate\n limited  " });
    expect(next).toEqual({ status: "error", reason: "Rate limited", since: T1 });
  });

  it("7. a run Luka stopped goes idle, not done", () => {
    expect(step(at("working"), { type: "run-finished", outcome: "cancelled" }).status).toBe("idle");
    expect(step(at("working"), { type: "run-finished", outcome: "cancelled", wait: "plan" }).status).toBe("idle");
  });

  it("8. seeing the footer clears done-unreviewed; seeing a failure never clears it (ADR 0075 F14)", () => {
    expect(step(at("done-unreviewed"), { type: "reviewed" }).status).toBe("idle");
    const failed = at("error", "boom");
    expect(step(failed, { type: "reviewed" })).toBe(failed);
  });

  it("8b. a retry holds the failure until it succeeds: a stopped retry brings it back (F14)", () => {
    const retrying = step(at("error", "Claude could not sign in"), { type: "run-started" });
    expect(retrying).toMatchObject({ status: "working", failed: "Claude could not sign in" });
    expect(step(retrying, { type: "reviewed" })).toBe(retrying);
    expect(step(retrying, { type: "run-finished", outcome: "cancelled" })).toMatchObject({ status: "error", reason: "Claude could not sign in" });
    expect(step(retrying, { type: "hub-restarted" })).toMatchObject({ status: "error" });
    const done = step(retrying, { type: "run-finished", outcome: "done" });
    expect(done.status).toBe("done-unreviewed");
    expect(done.failed ?? null).toBeNull();
    expect(step(retrying, { type: "run-finished", outcome: "error", error: "Again" })).toMatchObject({ status: "error", reason: "Again" });
    const dismissed = step(retrying, { type: "dismissed" });
    expect(dismissed.status).toBe("working");
    expect(dismissed.failed ?? null).toBeNull();
    expect(step(dismissed, { type: "run-finished", outcome: "cancelled" }).status).toBe("idle");
  });

  it("9. seeing the reply never clears a wait or a live run", () => {
    const waiting = at("needs-you", "question");
    const working = at("working");
    expect(step(waiting, { type: "reviewed" })).toBe(waiting);
    expect(step(working, { type: "reviewed" })).toBe(working);
  });

  it("10. answering clears needs-you; a reply does not touch other states", () => {
    expect(step(at("needs-you", "question"), { type: "answered" }).status).toBe("idle");
    const done = at("done-unreviewed");
    expect(step(done, { type: "answered" })).toBe(done);
  });

  it("11. a hub restart turns working into error and leaves the rest", () => {
    expect(step(at("working"), { type: "hub-restarted" })).toEqual({
      status: "error",
      reason: "The hub restarted during the run",
      since: T1
    });
    const waiting = at("needs-you", "plan");
    expect(step(waiting, { type: "hub-restarted" })).toBe(waiting);
  });

  it("12. a new run starts from any state, including needs-you and error", () => {
    for (const status of ["needs-you", "error", "done-unreviewed", "idle"] as ThreadStatus[]) {
      expect(step(at(status), { type: "run-started" }).status).toBe("working");
    }
  });

  it("13. dismissing settles a wait or an error, never a live run", () => {
    expect(step(at("error", "x"), { type: "dismissed" }).status).toBe("idle");
    expect(step(at("needs-you", "plan"), { type: "dismissed" }).status).toBe("idle");
    const working = at("working");
    expect(step(working, { type: "dismissed" })).toBe(working);
  });

  it("14. no change keeps the same object and its since", () => {
    const working = at("working");
    expect(step(working, { type: "run-started" })).toBe(working);
  });
});

describe("thread status store", () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => {
    while (cleanup.length) cleanup.pop()!();
  });

  function openDb(file = ":memory:"): HubDatabase {
    const db = new HubDatabase(file);
    cleanup.push(() => db.close());
    return db;
  }

  function seedThread(db: HubDatabase): string {
    db.upsertWorkspace({ id: "app", name: "App", path: "/tmp/app", kind: "repo" });
    return db.createThread({ workspaceId: "app", title: "Status", activeAgent: "claude", mode: "edit" }).id;
  }

  it("persists across a reopen, and a restart ends a live run as an error", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thread-status-"));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "hub.db");

    const first = new HubDatabase(file);
    const working = seedThread(first);
    const asking = first.createThread({ workspaceId: "app", title: "Asks", activeAgent: "claude", mode: "edit" }).id;
    first.threadStatus.apply(working, { type: "run-started" });
    first.threadStatus.apply(asking, { type: "run-finished", outcome: "done", wait: "question" });
    first.close();

    const second = openDb(file);
    expect(second.threadStatus.get(asking)).toMatchObject({ status: "needs-you", reason: "question" });
    expect(second.threadStatus.get(working).status).toBe("working");
    expect(second.threadStatus.settleAfterRestart()).toBe(1);
    expect(second.threadStatus.get(working).status).toBe("error");
    expect(second.threadStatus.get(asking).status).toBe("needs-you");
  });

  it("reads the wait from the last reply: question, plan, or none once Luka replies", () => {
    const db = openDb();
    const thread = seedThread(db);
    db.addMessage({ threadId: thread, role: "assistant", content: "Which?", metadata: { questions: [{ id: "q1", question: "Which?" }] } });
    expect(db.threadStatus.waitOf(thread)).toBe("question");
    db.addMessage({ threadId: thread, role: "assistant", content: "Plan", metadata: { kickoffPlan: { steps: [] } } });
    expect(db.threadStatus.waitOf(thread)).toBe("plan");
    db.threadStatus.apply(thread, { type: "run-finished", outcome: "done", wait: "plan" });
    db.addMessage({ threadId: thread, role: "user", content: "Go" });
    expect(db.threadStatus.waitOf(thread)).toBeNull();
    // A user message clears the wait in the same transaction.
    expect(db.threadStatus.get(thread).status).toBe("idle");
  });

  it("keeps a failure across a reopen until it is dismissed, also while a retry runs (F14)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thread-status-"));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "hub.db");
    const first = new HubDatabase(file);
    const thread = seedThread(first);
    first.threadStatus.apply(thread, { type: "run-finished", outcome: "error", error: "Claude could not sign in" });
    first.threadStatus.apply(thread, { type: "reviewed" });
    first.threadStatus.apply(thread, { type: "run-started" });
    first.close();

    const second = openDb(file);
    expect(second.threadStatus.get(thread)).toMatchObject({ status: "working", failed: "Claude could not sign in" });
    second.threadStatus.apply(thread, { type: "run-finished", outcome: "cancelled" });
    expect(second.threadStatus.get(thread)).toMatchObject({ status: "error", reason: "Claude could not sign in" });
    second.threadStatus.apply(thread, { type: "dismissed" });
    expect(second.threadStatus.get(thread).status).toBe("idle");
  });

  it("adds the failure column to an older hub's table on first use", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thread-status-"));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "hub.db");
    const first = new HubDatabase(file);
    const thread = seedThread(first);
    first.threadStatus.apply(thread, { type: "run-finished", outcome: "error", error: "Old" });
    first.close();
    const raw = new DatabaseSync(file);
    raw.exec("ALTER TABLE thread_status DROP COLUMN failed");
    raw.close();
    const second = openDb(file);
    second.threadStatus.apply(thread, { type: "run-started" });
    expect(second.threadStatus.get(thread)).toMatchObject({ status: "working", failed: "Old" });
  });

  it("lists only threads that are not idle", () => {
    const db = openDb();
    const thread = seedThread(db);
    db.threadStatus.apply(thread, { type: "run-started" });
    expect(db.threadStatus.list().map((s) => s.status)).toEqual(["working"]);
    db.threadStatus.apply(thread, { type: "run-finished", outcome: "cancelled" });
    expect(db.threadStatus.list()).toEqual([]);
  });
});

describe("run lifecycle", () => {
  it("reports start and end for thread runs, with the end status", async () => {
    const runs = new RunManager();
    const events: RunLifecycleEvent[] = [];
    runs.onLifecycle((e) => events.push(e));
    runs.start({ threadId: "t1", workspaceId: "w", agent: "claude" }, async () => undefined);
    runs.start({ threadId: "t2", workspaceId: "w", agent: "claude" }, async () => {
      throw new Error("boom");
    });
    runs.start({ threadId: null, workspaceId: "w", agent: "claude" }, async () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(events.map((e) => `${e.threadId}:${e.phase}${e.phase === "end" ? `:${e.status}` : ""}`).sort()).toEqual([
      "t1:end:done",
      "t1:start",
      "t2:end:error",
      "t2:start"
    ]);
  });
});
