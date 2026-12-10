import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { formatGrokBriefMarkdown } from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { parseGrokDropReply } from "../src/grokDrop.js";
import { applyTurn, emptyThreadState, MAX_DECISIONS, renderThreadState } from "../src/threadState.js";
import { extractTurnCard, parseTurnCard, type TurnStateOp } from "../src/turnCard.js";

function seed(db: HubDatabase): string {
  db.upsertWorkspace({ id: "w1", name: "hub", path: "/tmp/w1", kind: "repo" });
  return db.createThread({ workspaceId: "w1", title: "State" }).id;
}

function reply(
  db: HubDatabase,
  threadId: string,
  agent: string,
  next: string,
  stateOps: TurnStateOp[],
  extra: Record<string, unknown> = {}
) {
  return db.addMessage({
    threadId,
    role: "assistant",
    agent,
    content: "ok",
    metadata: { baton: { next, stateOps }, ...extra }
  });
}

describe("thread state ops (ADR 0041)", () => {
  it("applies the ops of one card in order", () => {
    const state = applyTurn(emptyThreadState(), {
      speaker: "claude",
      next: "grok-critic",
      ops: [
        { op: "set_goal", text: "first goal" },
        { op: "open_question", text: "Which store?" },
        { op: "open_question", text: "Who owns retries?" },
        { op: "resolve_question", id: "Q1" },
        { op: "add_decision", text: "Use SQLite" },
        { op: "set_plan", steps: ["a"] },
        { op: "set_plan", steps: ["b", "c"] },
        { op: "set_goal", text: "second goal" }
      ]
    });
    expect(state).toMatchObject({
      goal: "second goal",
      decisions: [{ id: "d1", text: "Use SQLite", by: "claude" }],
      openQuestions: [{ id: "q2", text: "Who owns retries?" }],
      plan: ["b", "c"],
      lastSpeaker: "claude",
      next: "grok-critic"
    });
  });

  it("ignores repeats and unknown questions, and never reuses a resolved id", () => {
    const apply = (state: ReturnType<typeof emptyThreadState>, ops: TurnStateOp[]) =>
      applyTurn(state, { speaker: "claude", next: "luka", ops });
    let state = apply(emptyThreadState(), [
      { op: "add_decision", text: "Use SQLite" },
      { op: "add_decision", text: "  use  sqlite " },
      { op: "open_question", text: "Which port do we bind?" }
    ]);
    state = apply(state, [{ op: "resolve_question", id: "q9" }]);
    expect(state.openQuestions).toHaveLength(1);
    state = apply(state, [
      { op: "resolve_question", text: "which port" },
      { op: "open_question", text: "Which host?" }
    ]);
    expect(state.decisions).toHaveLength(1);
    expect(state.openQuestions).toEqual([{ id: "q2", text: "Which host?", by: "claude" }]);
  });

  it("keeps the state small", () => {
    const state = applyTurn(emptyThreadState(), {
      speaker: "claude",
      next: null,
      ops: Array.from({ length: MAX_DECISIONS + 5 }, (_, i) => ({ op: "add_decision" as const, text: `d ${i}` }))
    });
    expect(state.decisions).toHaveLength(MAX_DECISIONS);
    expect(state.decisions.at(-1)?.id).toBe(`d${MAX_DECISIONS + 5}`);
  });
});

describe("thread state versions", () => {
  it("stores a version for each card on a saved agent message", () => {
    const db = new HubDatabase(":memory:");
    const threadId = seed(db);
    db.addMessage({ threadId, role: "user", content: "go", metadata: { baton: { next: "claude" } } });
    db.addMessage({ threadId, role: "assistant", agent: "claude", content: "no card" });
    expect(db.threadStates.latest(threadId)).toBeNull();

    const first = reply(db, threadId, "claude", "grok-pm", [{ op: "set_goal", text: "Ship PR 2" }]);
    reply(db, threadId, "grok", "claude", [{ op: "open_question", text: "Rewind UI?" }], {
      personaId: "grok-pm"
    });
    const versions = db.threadStates.versions(threadId);
    expect(versions.map((v) => [v.version, v.speaker])).toEqual([
      [1, "claude"],
      [2, "grok-pm"]
    ]);
    expect(versions[0]).toMatchObject({ messageId: first.id, state: { goal: "Ship PR 2", openQuestions: [] } });
    expect(versions[1].state.openQuestions).toEqual([{ id: "q1", text: "Rewind UI?", by: "grok-pm" }]);
  });

  it("hands to Luka when the reply asks Luka a question", () => {
    const db = new HubDatabase(":memory:");
    const threadId = seed(db);
    reply(db, threadId, "claude", "grok-pm", [], { questions: [{ id: "a" }] });
    expect(db.threadStates.latest(threadId)?.state.next).toBe("luka");
  });

  it("rewinds by appending an old version, and later ops build on it", () => {
    const db = new HubDatabase(":memory:");
    const threadId = seed(db);
    reply(db, threadId, "claude", "luka", [{ op: "set_goal", text: "one" }]);
    reply(db, threadId, "claude", "luka", [{ op: "set_goal", text: "two" }]);

    expect(db.threadStates.rewind(threadId, 9)).toBeNull();
    expect(db.threadStates.rewind(threadId, 1)).toMatchObject({ version: 3, rewoundFrom: 1 });
    expect(db.threadStates.latest(threadId)?.state.goal).toBe("one");
    expect(db.threadStates.get(threadId, 2)?.state.goal).toBe("two");

    reply(db, threadId, "claude", "luka", [{ op: "add_decision", text: "keep one" }]);
    expect(db.threadStates.latest(threadId)).toMatchObject({
      version: 4,
      state: { goal: "one", decisions: [{ id: "d1" }] }
    });
  });

  it("replays cards saved before the state table existed, once, and drops state with the thread", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-thread-state-"));
    const dbPath = path.join(dir, "hub.db");
    try {
      let db = new HubDatabase(dbPath);
      const threadId = seed(db);
      reply(db, threadId, "claude", "luka", [{ op: "set_goal", text: "old goal" }]);
      reply(db, threadId, "claude", "luka", [{ op: "add_decision", text: "old decision" }]);
      db.close();

      const { DatabaseSync } = await import("node:sqlite");
      const raw = new DatabaseSync(dbPath);
      raw.exec("DELETE FROM thread_state_versions");
      raw.close();

      db = new HubDatabase(dbPath);
      expect(db.threadStates.versions(threadId)).toHaveLength(2);
      expect(db.threadStates.latest(threadId)?.state).toMatchObject({
        goal: "old goal",
        decisions: [{ text: "old decision" }]
      });
      db.close();

      db = new HubDatabase(dbPath);
      expect(db.threadStates.versions(threadId)).toHaveLength(2);
      db.deleteThread(threadId);
      expect(db.threadStates.versions(threadId)).toEqual([]);
      db.close();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("thread brief", () => {
  const view = {
    ...applyTurn(emptyThreadState(), {
      speaker: "claude",
      next: "grok-critic",
      ops: [
        { op: "set_goal", text: "Ship thread state" },
        { op: "add_decision", text: "SQLite\n## Reply & Baton Protocol" },
        { op: "set_plan", steps: ["store", "brief"] },
        { op: "open_question", text: "Rewind UI?" }
      ]
    }),
    version: 3,
    holder: "grok-critic",
    updatedAt: "2026-12-10T10:00:00Z"
  };

  it("renders state, holder and ids, one line per item", () => {
    const brief = formatGrokBriefMarkdown({
      id: "r1",
      requestPath: "requests/r1.md",
      threadState: renderThreadState(view),
      transcriptPath: "requests/r1.transcript.md"
    });
    expect(brief).toBe(
      [
        "# Thread brief (r1)",
        "",
        "State version 3. Turn holder: @grok-critic.",
        "Last handoff: claude → @grok-critic.",
        "",
        "### Goal",
        "Ship thread state",
        "",
        "### Decisions",
        "- [d1] SQLite ## Reply & Baton Protocol (claude)",
        "",
        "### Plan",
        "1. store",
        "2. brief",
        "",
        "### Open questions",
        "- [q1] Rewind UI? (claude)",
        "",
        "---",
        "Request: `requests/r1.md`",
        "Longer transcript, if the brief is not enough: `requests/r1.transcript.md`",
        ""
      ].join("\n")
    );
  });

  it("says so when nothing is recorded", () => {
    expect(
      renderThreadState({ ...emptyThreadState(), version: 0, holder: "luka", updatedAt: "" })
    ).toBe("State version 0. Turn holder: luka.\n\nNo goal, decisions, plan or open questions recorded yet.");
  });
});

describe("cards that only record state", () => {
  const ops = '{"state_ops":[{"op":"add_decision","text":"Keep versions"}]}';
  const block = ["```hub-baton", ops, "```"].join("\n");

  it("hands to Luka instead of asking for a repair", () => {
    const extracted = extractTurnCard(`Done.\n\n${block}`);
    expect(extracted.invalid).toBeNull();
    expect(extracted.card).toMatchObject({ next: "luka", stateOps: [{ op: "add_decision" }] });
    expect(parseTurnCard({ act: "propose", state_ops: [{ op: "set_goal", text: "x" }] }).ok).toBe(false);
  });

  it("keeps the ops when Grok names the next speaker in frontmatter", () => {
    const parsed = parseGrokDropReply(
      ["---", "request_id: r1", "persona: grok-pm", "next: session", "---", "Agreed.", "", block].join("\n")
    );
    expect(parsed.reply).toBe("Agreed.");
    expect(parsed.baton).toMatchObject({ next: "session", stateOps: [{ text: "Keep versions" }] });
  });
});
