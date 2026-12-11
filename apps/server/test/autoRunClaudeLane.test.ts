import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentEvent, ClaudeRateLimitSnapshot } from "@luka-ai-hub/core";
import { createClaudeTurn, type AgentTurnInput } from "../src/autoRun/agentTurn.js";
import { CLAUDE_SLOT, laneEngine, laneLabel, parseLane } from "../src/autoRun/lanes.js";
import { claudeRoom, type QuotaReading } from "../src/autoRun/quota.js";
import type { Reviewer } from "../src/autoRun/review.js";
import { AutoRunner, type ClaudeLane } from "../src/autoRun/runner.js";
import { HubDatabase } from "../src/db.js";
import { approveJson, claudeLane, fakeShell, fakeTurn, manifestPaths, seedFindings, writes } from "./helpers/autoRunFakes.js";

/** ADR 0053: Claude Sonnet as an auto-run lane of its own, and A2 retired. */

const dirs: string[] = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-lane-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const NOW = new Date("2026-12-12T10:00:00Z");
const reading = (fiveHourUsed: number, weekUsed: number, fiveHourResets = "2026-12-12T13:00:00Z"): QuotaReading => ({
  at: NOW.toISOString(),
  group: "Claude",
  windows: [
    { window: "5h", usedFraction: fiveHourUsed, resetsAt: fiveHourResets },
    { window: "week", usedFraction: weekUsed, resetsAt: "2026-12-15T10:00:00Z" }
  ],
  headroom: 1 - Math.max(fiveHourUsed, weekUsed),
  limiting: fiveHourUsed >= weekUsed ? "5h" : "week"
});

describe("lanes", () => {
  it("are A1, A3 and Claude; A2 is only a name in old runs", () => {
    expect(["a1", "A3", "claude", 9, 3].map(parseLane)).toEqual([1, 3, CLAUDE_SLOT, CLAUDE_SLOT, 3]);
    expect(["a2", 2, 4, "", "x"].map(parseLane)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect([1, 2, 3, CLAUDE_SLOT].map(laneLabel)).toEqual(["A1", "A2", "A3", "Claude"]);
  });

  it("no lane's change is reviewed by the model that wrote it", () => {
    for (const slot of [1, 3, CLAUDE_SLOT]) expect(laneEngine(slot).reviewModel).not.toBe(laneEngine(slot).model);
    expect(laneEngine(CLAUDE_SLOT)).toMatchObject({ agent: "claude", model: "sonnet" });
  });
});

describe("Claude's headroom", () => {
  it("keeps 40% of the 5-hour window and 20% of the week for Luka and the reviews", () => {
    expect(claudeRoom(reading(0.6, 0.8), NOW).ok).toBe(true);
    expect(claudeRoom(reading(0.65, 0.1), NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/5-hour window has 35% left \(a run needs 40%\)/) });
    expect(claudeRoom(reading(0.1, 0.85), NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/weekly window has 15% left/) });
  });

  it("a window that has reset since the reading counts as full", () => {
    expect(claudeRoom(reading(0.95, 0.1, "2026-12-12T09:00:00Z"), NOW).ok).toBe(true);
  });
});

const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(process.env.ARGS_OUT, JSON.stringify({ args: process.argv.slice(2), memory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, config: process.env.CLAUDE_CONFIG_DIR }));
const out = (o) => process.stdout.write(JSON.stringify({ session_id: "sess-1", ...o }) + "\\n");
const ev = (event) => out({ type: "stream_event", event });
out({ type: "system", subtype: "init", model: "claude-sonnet-5-5" });
ev({ type: "message_start", message: { id: "m1", model: "claude-sonnet-5-5", usage: { input_tokens: 10, cache_creation_input_tokens: 990, cache_read_input_tokens: 5000, output_tokens: 1 } } });
const call = { id: "m1", usage: { input_tokens: 10, cache_creation_input_tokens: 990, cache_read_input_tokens: 5000, output_tokens: 1 } };
out({ type: "assistant", message: { ...call, content: [{ type: "text", text: "Looking." }] } });
out({ type: "assistant", message: { ...call, content: [{ type: "tool_use", id: "t1", name: "Edit", input: { file_path: "a.ts" } }] } });
ev({ type: "message_delta", usage: { output_tokens: 200 } });
out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } });
out({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.3, resetsAt: 4102444800 } } } });
ev({ type: "message_start", message: { id: "m2", model: "claude-sonnet-5-5", usage: { input_tokens: 5, cache_creation_input_tokens: 95, cache_read_input_tokens: 6000, output_tokens: 1 } } });
ev({ type: "content_block_delta", delta: { type: "text_delta", text: "Fixed." } });
ev({ type: "message_delta", usage: { output_tokens: 50 } });
out({ type: "result", result: "Fixed.", num_turns: 2, usage: { input_tokens: 15, cache_creation_input_tokens: 1085, cache_read_input_tokens: 11000, output_tokens: 250 } });
`;

function claudeSetup() {
  const dir = tmp();
  const bin = path.join(dir, "claude");
  fs.writeFileSync(bin, FAKE_CLAUDE, { mode: 0o755 });
  const argsOut = path.join(dir, "args.json");
  const limits: ClaudeRateLimitSnapshot[] = [];
  const turn = createClaudeTurn({
    claude: { bin, claudeConfigDir: path.join(dir, "personal"), baseEnv: { PATH: process.env.PATH, HOME: dir, ARGS_OUT: argsOut }, onRateLimit: (s) => limits.push(s) }
  });
  const input = (extra: Partial<AgentTurnInput> = {}): AgentTurnInput => ({
    cwd: dir,
    prompt: "Fix it.",
    addDirs: [dir],
    logFile: path.join(dir, "agent.log"),
    gitIdentity: { name: "Luka", email: "luka@example.com" },
    model: "sonnet",
    effort: "high",
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    ...extra
  });
  return { dir, turn, input, limits, spawned: () => JSON.parse(fs.readFileSync(argsOut, "utf8")) as { args: string[]; memory?: string; config?: string } };
}

describe("createClaudeTurn", () => {
  it("runs Sonnet unattended: no pushes, no connectors, no auto-memory, on the personal login", async () => {
    const t = claudeSetup();
    const res = await t.turn(t.input({ conversationId: "sess-0", resumeFallbackContext: "brief" }));
    expect(res).toMatchObject({ errors: [], conversationId: "sess-1", finalText: "Fixed." });
    const { args, memory, config } = t.spawned();
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(after("--model")).toBe("sonnet");
    expect(after("--effort")).toBe("high");
    expect(after("--permission-mode")).toBe("bypassPermissions");
    expect(after("--resume")).toBe("sess-0");
    expect(args).toEqual(expect.arrayContaining(["--strict-mcp-config", "Bash(git push:*)", "Bash(gh:*)"]));
    expect(memory).toBe("1");
    expect(config).toBe(path.join(t.dir, "personal"));
    expect(t.limits).toHaveLength(1);
  });

  it("counts each model call once, with its final output, and names finished tools", async () => {
    const t = claudeSetup();
    const events: AgentEvent[] = [];
    const res = await t.turn(t.input({ onEvent: (ev) => events.push(ev) }));
    expect(res.usage).toEqual({ input: 1100, output: 250, thinking: 0, cacheRead: 11_000 });
    expect(res.reported).toMatchObject({ input: 1100, output: 250, numTurns: 2 });
    expect(res.toolCalls).toBe(1);
    expect(events.filter((e) => e.type === "tool").map((e) => [e.text, e.toolStatus])).toEqual([["Edit", "running"], ["Edit", "done"]]);
  });

  it("stops at a token ceiling", async () => {
    const t = claudeSetup();
    const res = await t.turn(t.input({ ceilings: { inputTokens: 500 } }));
    expect(res.overBudget).toMatchObject({ limit: "input", ceiling: 500 });
  });
});

function runnerWith(claude: ClaudeLane | undefined, over: { reviewer?: Reviewer; db?: HubDatabase } = {}) {
  const repoDir = tmp();
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const m = fakeShell({ numstat: "12\t3\tapps/web/src/App.tsx\n" });
  const agy = fakeTurn(writes());
  const db = over.db ?? new HubDatabase(":memory:");
  const runner = new AutoRunner({
    repoDir,
    stateDir: path.join(repoDir, ".hub"),
    agyBin: "agy",
    gitIdentity: { name: "Luka", email: "luka@example.com" },
    shell: m.shell,
    agentTurn: agy.turn,
    ...(claude ? { claude } : {}),
    ciPollMs: 5,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    owner: "hub",
    findings: seedFindings(3, db.findings),
    outcomes: db.outcomes,
    now: () => NOW,
    qaSweep: false,
    ...(over.reviewer ? { reviewer: over.reviewer } : {})
  });
  return { runner, m, agy, db };
}

describe("a run on the Claude lane", () => {
  it("builds with Claude, is reviewed by another model, merges, and counts as Claude's quota", async () => {
    const asked: { model?: string; prompt: string }[] = [];
    const reviewer: Reviewer = async (req) => {
      asked.push(req);
      return { text: approveJson(manifestPaths(req.prompt)) };
    };
    const claude = fakeTurn((input) => ({ ...writes()(input), usage: { input: 1000, output: 100, thinking: 0, cacheRead: 0 }, toolCalls: 3 }));
    let used = 0.1;
    const { runner, agy, db, m } = runnerWith(claudeLane(claude.turn, { quota: () => reading((used += 0.1), 0.2 + used / 10) }), { reviewer });
    const batch = await runner.startBatch([CLAUDE_SLOT], 3);
    const [rec] = await batch.done;
    expect(rec).toMatchObject({ slot: CLAUDE_SLOT, status: "merged", model: "sonnet" });
    expect(rec.id).toMatch(/^claude-/);
    expect(rec.branch).toMatch(/-claude-\d{8}-\d{4}$/);
    expect(agy.inputs).toHaveLength(0);
    expect(claude.inputs[0]).toMatchObject({ model: "sonnet", effort: "high" });
    expect(claude.inputs[0].home).toBeUndefined();
    expect(claude.inputs[0].prompt).toContain("Where this prompt wins over CLAUDE.md");
    expect(asked[0].model).toBe("opus");
    expect(asked[0].prompt).toContain("written by another model (Claude Sonnet)");
    // agy is never asked about a lane that is not its own.
    expect(m.calls.some((c) => c.cmd === "agy")).toBe(false);
    const outcome = db.outcomes.get(rec.id)!;
    expect(outcome).toMatchObject({ qgStatus: "unknown", qcStatus: "measured" });
    const { costs } = db.outcomes.cohortSummary(NOW);
    expect(costs.googleTokens.input).toBe(0);
    expect(costs.claudeTokens.input).toBe(1000);
  });

  it("does not start while Luka needs the window, and a used-up limit pauses it until the reset", async () => {
    const low = runnerWith(claudeLane(fakeTurn(writes()).turn, { quota: () => reading(0.7, 0.1) }));
    expect((await low.runner.startBatch([CLAUDE_SLOT], 3)).skipped).toEqual([expect.stringMatching(/^Claude: the Claude 5-hour window has 30% left/)]);

    let quota = reading(0.1, 0.1);
    const turn = fakeTurn(() => {
      quota = reading(1, 0.3);
      return { errors: ["You've hit your limit · resets 2pm"] };
    });
    const { runner } = runnerWith(claudeLane(turn.turn, { quota: () => quota }));
    const [rec] = await (await runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(rec.status).toBe("failed");
    expect(rec.reasons?.[0]).toMatch(/^Claude's limit was reached\. Claude paused until 2026-12-12T13:00/);
    expect(runner.ledger.pauseReason(CLAUDE_SLOT)).toBe("quota");
  });

  it("is absent without a Claude setup, and an old A2 run can't be steered back to life", async () => {
    const { runner } = runnerWith(undefined);
    expect(runner.accounts().map((a) => a.slot)).toEqual([1, 3]);
    const worktree = tmp();
    runner.ledger.start({ id: "a2-old", slot: 2, worktree, conversationId: "c" } as never);
    runner.ledger.update("a2-old", { status: "stopped" });
    expect(() => runner.steer("a2-old", "go on")).toThrow(/A2 is retired/);
  });
});
