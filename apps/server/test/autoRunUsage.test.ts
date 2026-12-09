import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "@luka-ai-hub/core";
import { createAgyTurn, type AgentTurnInput } from "../src/autoRun/agentTurn.js";
import { attemptSpent, emptyUsage, withTurn, type AutoRunRecord, type AutoRunTurnUsage } from "../src/autoRun/ledger.js";
import { NO_TOKENS, UsageMeter, compactCount, tokensOf } from "../src/autoRun/usage.js";
import { collectRunUsage, cohortReport, readLogUsage, usageSummary, usageTable } from "../src/autoRun/usageReport.js";

/**
 * Token capture (ADR 0032 slice 3). The fixtures are the stream-json shape recorded from the
 * 2026-12-08 runs (agy 1.5.x) with made-up content and counts. Two facts they encode, both
 * checked on the real logs: a log's step counts add up exactly to its last `result.usage`, and
 * `result.usage` is cumulative for the whole conversation, so a resumed turn reports its own
 * tokens plus every earlier turn's.
 */

const HELP = [
  "Usage of agy:",
  "  --add-dir                       Add a directory to the workspace (repeatable)",
  "  --conversation                  Resume a previous conversation by ID",
  "  --dangerously-skip-permissions  Auto-approve all tool permission requests",
  "  --effort                        Reasoning effort (low|medium|high|xhigh|max)",
  "  --mode                          Set the agent execution mode for this session (accept-edits, auto, plan)",
  "  --model                         Model for the current CLI session",
  "  --output-format                 Output format for print mode (text, json, stream-json) (default text)",
  "  -p                              Short alias for --print",
  "  --print                         Run a single prompt non-interactively and print the response"
].join("\n");

/** An agy that replays a recorded stream (STREAM_FIXTURE) and exits. */
const REPLAY_AGY = `#!/usr/bin/env node
const fs = require("node:fs");
process.stdout.write(fs.readFileSync(process.env.STREAM_FIXTURE, "utf8"));
`;

const fixture = (name: string) => path.resolve(__dirname, "fixtures", name);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  delete process.env.STREAM_FIXTURE;
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-usage-"));
  dirs.push(dir);
  const bin = path.join(dir, "agy");
  fs.writeFileSync(bin, REPLAY_AGY, { mode: 0o755 });
  const home = path.join(dir, "home");
  const runDir = path.join(dir, "run");
  fs.mkdirSync(home);
  fs.mkdirSync(runDir);
  return { dir, bin, home, runDir };
}

function input(t: ReturnType<typeof setup>, extra: Partial<AgentTurnInput> = {}): AgentTurnInput {
  return {
    home: t.home,
    cwd: t.dir,
    prompt: "Fix one thing.",
    addDirs: [t.runDir],
    logFile: path.join(t.runDir, "agy.log"),
    gitIdentity: { name: "Luka", email: "luka@example.com" },
    model: "gemini-4-hydrogen",
    effort: "high",
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    ...extra
  };
}

const run = (t: ReturnType<typeof setup>, name: string, extra: Partial<AgentTurnInput> = {}) => {
  process.env.STREAM_FIXTURE = fixture(name);
  return createAgyTurn({ agyBin: t.bin, helpText: HELP })(input(t, extra));
};

describe("token capture through createAgyTurn", () => {
  it("sums the turn's steps, and they equal agy's final counters for a first turn", async () => {
    const t = setup();
    const res = await run(t, "agy-usage-turn-1.jsonl");
    expect(res.errors).toEqual([]);
    expect(res.usage).toEqual({ input: 32_981, output: 942, thinking: 504, cacheRead: 42_636 });
    expect(res.reported).toMatchObject({ input: 32_981, output: 942, thinking: 504, cacheRead: 42_636, numTurns: 1, durationSeconds: 61.5 });
    expect(res.toolCalls).toBe(3);
    expect(res.overBudget).toBeUndefined();
  });

  it("a resumed turn reports only its own tokens, not agy's cumulative counters", async () => {
    const t = setup();
    const res = await run(t, "agy-usage-turn-2.jsonl", { conversationId: "conv-usage-1" });
    expect(res.usage).toEqual({ input: 11_000, output: 450, thinking: 160, cacheRead: 110_000 });
    // agy's own figure is turn 1 + turn 2: recording it per turn would count turn 1 twice.
    expect(res.reported).toMatchObject({ input: 43_981, output: 1_392, numTurns: 2 });
    expect(res.usage!.input).toBe(res.reported!.input - 32_981);
    expect(res.toolCalls).toBe(1);
  });

  it("the cost autopsy names the tool kinds, the repeated reads and the last step", async () => {
    const t = setup();
    const res = await run(t, "agy-usage-turn-1.jsonl");
    expect(res.autopsy).toBe(
      "3 tool calls (read_file 2, run_command 1); read most often: read_file src/App.tsx x2; last step: run_command npx vitest run apps/web/test/brief.test.ts."
    );
  });

  it("stops the turn at the step that crosses a token ceiling and says which", async () => {
    const t = setup();
    const res = await run(t, "agy-usage-turn-1.jsonl", { ceilings: { inputTokens: 30_000 } });
    // Steps of 14,442 and 15,799 cross 30,000 at the second one; the turn stops there.
    expect(res.overBudget).toEqual({ limit: "input", ceiling: 30_000, used: 30_241 });
    expect(res.errors).toEqual([]);
    expect(res.aborted).toBe(false);
    expect(res.timedOut).toBe(false);
  });

  it("stops the turn at a tool-call ceiling", async () => {
    const t = setup();
    const res = await run(t, "agy-usage-turn-1.jsonl", { ceilings: { toolCalls: 1 } });
    expect(res.overBudget).toEqual({ limit: "tools", ceiling: 1, used: 2 });
  });

  it("reports the running totals as the turn goes", async () => {
    const t = setup();
    const seen: { input: number; calls: number }[] = [];
    await run(t, "agy-usage-turn-1.jsonl", { onUsage: (u) => seen.push({ input: u.tokens.input, calls: u.toolCalls }) });
    expect(seen.at(-1)).toEqual({ input: 32_981, calls: 3 });
    expect(seen.map((s) => s.input)).toEqual([...seen.map((s) => s.input)].sort((a, b) => a - b));
  });
});

describe("UsageMeter", () => {
  const stepEvent = (usage: object): AgentEvent => ({
    type: "delta",
    agent: "antigravity",
    raw: { event: "step_update", step_update: { step_type: "agent_response", state: "DONE", usage } }
  });

  it("counts an event's usage once even when the same stream line is handed over twice", () => {
    const meter = new UsageMeter();
    const ev = stepEvent({ input_tokens: 100, output_tokens: 10, thinking_tokens: 4, cache_read_tokens: 50 });
    meter.observe(ev);
    meter.observe(ev);
    expect(meter.tokens).toEqual({ input: 100, output: 10, thinking: 4, cacheRead: 50 });
    expect(meter.stepsWithUsage).toBe(1);
  });

  it("counts a tool step once however many updates it sends", () => {
    const meter = new UsageMeter();
    const running = (toolId: string): AgentEvent => ({ type: "tool", agent: "antigravity", text: "read_file", toolStatus: "running", toolId, raw: {} });
    meter.observe(running("3"));
    meter.observe(running("3"));
    meter.observe(running("4"));
    expect(meter.toolCalls).toBe(2);
  });

  it("falls back to the final counters only for a fresh conversation whose steps carried none", () => {
    const meter = new UsageMeter();
    meter.observe({ type: "done", agent: "antigravity", raw: { event: "result", result: { usage: { input_tokens: 500, output_tokens: 50 }, duration_seconds: 9, num_turns: 1 } } });
    expect(meter.turnTokens(false)).toEqual({ input: 500, output: 50, thinking: 0, cacheRead: 0 });
    // A resumed conversation's final figure is cumulative: no safe number, so none is invented.
    expect(meter.turnTokens(true)).toEqual({ ...NO_TOKENS });
  });

  it("ignores junk usage objects", () => {
    expect(tokensOf(null)).toBeNull();
    expect(tokensOf([])).toBeNull();
    expect(tokensOf({ input_tokens: "12", output_tokens: -3 })).toBeNull();
    expect(tokensOf({ input_tokens: 12.4 })).toEqual({ input: 12, output: 0, thinking: 0, cacheRead: 0 });
  });

  it("formats counts for a card", () => {
    expect([950, 1_234, 12_400, 392_063, 1_053_349].map(compactCount)).toEqual(["950", "1.2k", "12k", "392k", "1.1M"]);
  });
});

describe("a run's usage on the ledger", () => {
  const turn = (over: Partial<AutoRunTurnUsage>): AutoRunTurnUsage => ({
    stage: "agent",
    startedAt: "2026-12-09T10:00:00.000Z",
    endedAt: "2026-12-09T10:10:00.000Z",
    durationMs: 600_000,
    tokens: { input: 100, output: 10, thinking: 1, cacheRead: 5 },
    toolCalls: 7,
    ...over
  });

  it("adds turns up without counting any of them twice", () => {
    let usage = withTurn(emptyUsage(), turn({}));
    usage = withTurn(usage, turn({ stage: "repair", tokens: { input: 30, output: 3, thinking: 0, cacheRead: 9 }, toolCalls: 2 }));
    expect(usage.total).toEqual({ input: 130, output: 13, thinking: 1, cacheRead: 14 });
    expect(usage.toolCalls).toBe(9);
    expect(usage.turns.map((t) => t.stage)).toEqual(["agent", "repair"]);
  });

  it("a steer starts a new attempt: only the turns from the last steer count against the envelope", () => {
    let usage = withTurn(emptyUsage(), turn({ tokens: { input: 500, output: 50, thinking: 0, cacheRead: 0 } }));
    usage = withTurn(usage, turn({ stage: "repair", tokens: { input: 200, output: 20, thinking: 0, cacheRead: 0 } }));
    expect(attemptSpent(usage)).toMatchObject({ input: 700, output: 70 });
    usage = withTurn(usage, turn({ steer: true, tokens: { input: 40, output: 4, thinking: 0, cacheRead: 0 } }));
    usage = withTurn(usage, turn({ stage: "repair", tokens: { input: 10, output: 1, thinking: 0, cacheRead: 0 } }));
    expect(attemptSpent(usage)).toMatchObject({ input: 50, output: 5 });
    expect(usage.total.input).toBe(750);
  });
});

describe("measuring past runs from their logs (read-only)", () => {
  const rec = (id: string, over: Partial<AutoRunRecord> = {}): AutoRunRecord => ({ id, slot: 1, startedAt: "2026-12-08T10:00:00.000Z", status: "merged", ...over });

  it("reads a log the way the runner appends turns to it: steps add up to the last cumulative counters", () => {
    const log = fs.readFileSync(fixture("agy-usage-turn-1.jsonl"), "utf8") + "stderr noise\n" + fs.readFileSync(fixture("agy-usage-turn-2.jsonl"), "utf8");
    const usage = readLogUsage(log);
    expect(usage).toMatchObject({ results: 2, toolSteps: 4, durationSeconds: 100, agrees: true });
    expect(usage.tokens).toEqual({ input: 43_981, output: 1_392, thinking: 664, cacheRead: 152_636 });
    expect(usage.reported).toEqual(usage.tokens);
  });

  it("prints one row per run with its outcome, and says so when a log has no usage event", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-usage-report-"));
    dirs.push(dir);
    const runsDir = path.join(dir, "runs");
    for (const id of ["a1-ok", "a2-old"]) fs.mkdirSync(path.join(runsDir, id), { recursive: true });
    fs.writeFileSync(path.join(runsDir, "a1-ok", "agy.log"), fs.readFileSync(fixture("agy-usage-turn-1.jsonl")));
    fs.writeFileSync(path.join(runsDir, "a2-old", "agy.log"), "[runner] started\n");
    const before = fs.readdirSync(runsDir, { recursive: true }).sort();
    const rows = collectRunUsage(runsDir, [rec("a1-ok", { repairs: [{ at: "x", kind: "checks", summary: "lint" }] }), rec("a2-old", { status: "held", reasons: ["Changes 891 lines (limit 800)."] }), rec("a3-missing")]);
    expect(rows.map((r) => r.id)).toEqual(["a1-ok", "a2-old", "a3-missing"]);
    expect(rows[2].log).toBeNull();
    const table = usageTable(rows.filter((r) => r.log));
    expect(table).toContain("| a1-ok | merged | 1 (1 repairs, 0 steers) | 3 | 1 min | 33k | 942 (504) | 43k | 0.2x | 0x |");
    expect(table).toContain("| a2-old | held (Changes 891 lines (limit 800).) | - | - | - | no usage event in its log |");
    expect(usageSummary(rows)).toMatch(/1 runs with a usage event \(2 without\)/);
    // Read-only: nothing was written next to the logs.
    expect(fs.readdirSync(runsDir, { recursive: true }).sort()).toEqual(before);
  });

  it("formats cohort K14 and quota denominators with unknown reset intervals", () => {
    const text = cohortReport({
      at: "2026-12-16T08:00:00Z",
      maturityDays: 14,
      k14: {
        confirmed: 1,
        matureLabeled: 2,
        unknownMature: 1,
        lowerBound: 1,
        upperBound: 2,
        pendingCensored: 1,
        earlyNoticed: 0,
        revertedOrDisliked: 1,
        keptNoDifference: 0,
        notSeenMature: 1,
        smoothedPrecision: 0.5,
        smoothedNumerator: 2,
        smoothedDenominator: 4
      },
      slots: { requested: 4, started: 3, emptyQueue: 1, skipped: 0 },
      yield: { k14PerRequestedSlot: 0.25, k14PerDay: 0.0714, cohortDays: 14 },
      costs: {
        activeOwnerMinutes: 6,
        activeMinutesPerK14: 6,
        qgKnownPoints: 4,
        qgStatus: "partial",
        qgPerK14: null,
        qg5hPoints: 3,
        qcKnownPoints: 0,
        qcStatus: "unknown",
        qcPerK14: null,
        qc5hPoints: 0,
        googleTokens: { input: 300_000, output: 45_000, thinking: 12_000, cacheRead: 2_000_000 },
        claudeTokens: { input: 24_000, output: 2_500, cacheRead: 0 }
      },
      bySource: [
        {
          source: "luka",
          observed: 3,
          declined: 1,
          sourceCorrectness: 0.6667,
          attempts: 2,
          merged: 1,
          held: 1,
          failed: 0,
          reverted: 0,
          confirmedK14: 1,
          unknownMature: 0,
          smoothedPrecision: 0.6667,
          medianInputTokens: 150_000,
          medianOutputTokens: 20_000
        }
      ]
    });
    expect(text).toContain("K14 kept & noticed: 1 confirmed (1..2 mature bounds)");
    expect(text).toContain("Google weekly (QG): 4 pts (partial), unknown [5h logged separately: 3 pts]");
    expect(text).toContain("Claude weekly (QC): unknown, unknown");
    expect(text).toContain("Source luka: observed 3 (declined 1, correctness 67%)");
  });
});
