import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { chooseHandoffSyncMode } from "../src/handoff/router.js";
import type { AgentSessionCursor, LivingHandoffLedger } from "../src/handoff/types.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const cursor = (id: string): AgentSessionCursor => ({
  cliSessionId: id,
  lastSeenTurnSeq: 1,
  lastSeenMessageId: null,
  lastSeenHeadSha: null,
  lastSeenTreeHash: null,
  lastSeenBranch: null,
  lastActiveAtMs: Date.now(),
  estimatedCtxTokens: 1000,
  cacheTtlSec: 3300,
  sessionCompacted: false
});

const ledger: LivingHandoffLedger = {
  goal: "g",
  git: { branch: null, base: null, head: null, treeHash: null, commits: [], files: [] },
  pinnedDecisions: [],
  verification: [],
  pointers: [],
  recentTurns: [],
  synthesisStatus: "deterministic_only"
};

/** Puts back the rule from before Codex: cursors for Claude and Antigravity only. */
function downgradeCursorRule(file: string) {
  const raw = new DatabaseSync(file);
  const { sql } = raw.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='agent_session_cursors'`).get() as { sql: string };
  raw.exec(
    sql
      .replace("'claude', 'antigravity', 'codex'", "'claude', 'antigravity'")
      .replace(/CREATE TABLE\s+(IF NOT EXISTS\s+)?agent_session_cursors/, "CREATE TABLE c_old")
  );
  raw.exec("INSERT INTO c_old SELECT * FROM agent_session_cursors; DROP TABLE agent_session_cursors; ALTER TABLE c_old RENAME TO agent_session_cursors;");
  raw.close();
}

describe("handoff cursors for Codex (kickoff slice 2)", () => {
  it("widens an older database so Codex keeps its own cursor, without losing Claude's", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luka-handoff-agents-"));
    dirs.push(dir);
    const file = path.join(dir, "hub.sqlite");
    const first = new HubDatabase(file);
    first.upsertWorkspace({ id: "w", name: "W", path: path.join(dir, "w"), kind: "repo" });
    const thread = first.createThread({ workspaceId: "w", title: "T" });
    first.handoffs.save({ threadId: thread.id, turnSeq: 1, ledger, markdown: "", tokenEstimate: 1, cursor: cursor("claude-session"), agent: "claude" });
    first.close();
    downgradeCursorRule(file);

    const old = new DatabaseSync(file);
    expect(() =>
      old.prepare(`INSERT INTO agent_session_cursors VALUES (?, 'codex', 's', 1, NULL, NULL, NULL, NULL, 0, 0, 0, 0, 0)`).run(thread.id)
    ).toThrow(/CHECK/);
    old.close();

    const db = new HubDatabase(file);
    expect(db.handoffs.cursor(thread.id, "claude")?.cliSessionId).toBe("claude-session");
    db.handoffs.save({ threadId: thread.id, turnSeq: 2, ledger, markdown: "", tokenEstimate: 1, cursor: cursor("codex-thread"), agent: "codex" });
    expect(db.handoffs.cursor(thread.id, "codex")?.cliSessionId).toBe("codex-thread");
    // The foreign key to threads still holds after the rebuild.
    db.deleteThread(thread.id);
    expect(db.handoffs.cursor(thread.id, "codex")).toBeUndefined();
    db.close();
    new HubDatabase(file).close();
  });

  it("starts Codex from the fresh ledger, like Antigravity", () => {
    const decision = chooseHandoffSyncMode({
      toAgent: "codex",
      intentMode: "continue",
      cursor: cursor("codex-thread"),
      gitBranchChangedOrReset: false,
      nowMs: Date.now(),
      onUsageCredits: false,
      interveningTurns: 1,
      deltaPatchTokens: 10
    });
    expect(decision).toEqual({ syncMode: "fresh_ledger", decisionReason: "codex_requires_fresh" });
  });
});
