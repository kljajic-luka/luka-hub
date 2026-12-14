import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentTurn } from "../src/autoRun/agentTurn.js";
import { ATTEMPT_BUDGET, STAGE_BUDGETS, breachOf, canRepair, describeBreach, triageBreach, turnCeilings } from "../src/autoRun/budget.js";
import type { FindingStore } from "../src/autoRun/findings.js";
import { AutoRunner, type Shell } from "../src/autoRun/runner.js";
import type { Reviewer } from "../src/autoRun/review.js";
import { renderBoard, renderBudget } from "../src/autoRun/prompt.js";
import { SIZE_LIMITS } from "../src/autoRun/guardrails.js";
import { defaultVitest, fakeReviewer, fakeShell, fakeTurn, goodProof, seedFindings, vitestReport, writes } from "./helpers/autoRunFakes.js";

/** ADR 0032 slice 3: per-stage budgets, and what an over-budget run becomes (Luka: triage by what it proved). */

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function fixture(shell: Shell, agentTurn: AgentTurn, findings: FindingStore = seedFindings(2), reviewer: Reviewer = fakeReviewer().reviewer) {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-budget-"));
  tmpDirs.push(repoDir);
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  fs.mkdirSync(path.join(stateDir, "agy-accounts", "1"), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a1@example.com" } }));
  return {
    findings,
    runner: new AutoRunner({
      repoDir,
      stateDir,
      agyBin: "agy",
      gitIdentity: { name: "Luka", email: "luka@example.com" },
      shell,
      agentTurn,
      ciPollMs: 5,
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
      owner: "hub",
      findings,
      qaSweep: false,
      reviewer
    })
  };
}

const numstat = "12\t3\tapps/web/src/App.tsx\n";
const merges = (m: ReturnType<typeof fakeShell>) => m.calls.filter((c) => c.cmd === "gh" && c.args[1] === "merge");
/** `git worktree remove` of the run's own worktree (the proof verifier removes its temporary trees too). */
const removed = (m: ReturnType<typeof fakeShell>, id: string) =>
  m.calls.filter((c) => c.cmd === "git" && c.args[0] === "worktree" && c.args[1] === "remove" && c.args.some((a) => a.includes(`worktrees/${id}`)));

const tools = { overBudget: { limit: "tools" as const, ceiling: 200, used: 201 }, autopsy: "201 tool calls (read_file 90, run_command 60); read most often: read_file src/App.tsx x9; last step: run_command npm test." };
const spend = (input: number, output: number) => ({ usage: { input, output, thinking: 0, cacheRead: 0 } });

/** The red test is frozen and fails on main, but the head does not make it pass. */
const headFails = (tree: "base" | "head") =>
  tree === "base"
    ? defaultVitest("base")
    : vitestReport([
        { file: goodProof.failing[0].file, name: goodProof.failing[0].name, status: "failed", message: "AssertionError: expected 2 to be 1" },
        { file: goodProof.controls[0].file, name: goodProof.controls[0].name, status: "passed" }
      ]);

describe("the budget table", () => {
  it("keeps the report's targets apart from the ceilings, and a repair gets what is left of the attempt", () => {
    expect(STAGE_BUDGETS.agent).toMatchObject({ inputTokens: 900_000, outputTokens: 130_000, toolCalls: 200 });
    expect(turnCeilings("agent")).toMatchObject({ inputTokens: 900_000, outputTokens: 130_000, toolCalls: 200, timeMs: 45 * 60_000 });
    // 800k of the 1.2M attempt is spent: the repair may use 400k, not its own 450k.
    expect(turnCeilings("repair", { input: 800_000, output: 100_000, thinking: 0, cacheRead: 0 })).toMatchObject({ inputTokens: 400_000, outputTokens: 65_000 });
    expect(turnCeilings("repair", { input: 1_300_000, output: 0, thinking: 0, cacheRead: 0 }).inputTokens).toBe(0);
    // The wrap-up turn has its own small ceiling, whatever the attempt spent.
    expect(turnCeilings("wrap-up", { input: ATTEMPT_BUDGET.inputTokens, output: ATTEMPT_BUDGET.outputTokens, thinking: 0, cacheRead: 0 })).toMatchObject({ inputTokens: 60_000, outputTokens: 10_000, toolCalls: 30 });
  });

  it("a repair needs 100k input and 15k output left", () => {
    const left = (i: number, o: number) => ({ input: ATTEMPT_BUDGET.inputTokens - i, output: ATTEMPT_BUDGET.outputTokens - o, thinking: 0, cacheRead: 0 });
    expect(canRepair(left(100_000, 15_000))).toBe(true);
    expect(canRepair(left(99_999, 15_000))).toBe(false);
    expect(canRepair(left(100_000, 14_999))).toBe(false);
  });

  it("names the stage, the limit and the numbers", () => {
    const at = new Date("2026-12-09T10:00:00Z");
    expect(describeBreach(breachOf({ timedOut: false, overBudget: { limit: "tools", ceiling: 200, used: 201 } }, "agent", 0, at)!)).toBe("The agent turn made 201 tool calls (ceiling 200).");
    expect(describeBreach(breachOf({ timedOut: false, overBudget: { limit: "input", ceiling: 900_000, used: 912_345 } }, "repair", 0, at)!)).toBe("A repair turn used 912k uncached input tokens (ceiling 900k).");
    expect(describeBreach(breachOf({ timedOut: true }, "agent", 45 * 60_000, at)!)).toBe("The agent turn ran past its 45 minute ceiling.");
    expect(breachOf({ timedOut: false }, "agent", 0, at)).toBeNull();
  });
});

describe("what an over-budget run becomes", () => {
  it("(a) not reproduced: held without a worktree, the finding goes back to the queue ranked lower, nothing waits for Luka", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn(() => ({ ...tools, ...spend(700_000, 90_000) }));
    const { runner, findings } = fixture(m.shell, agent.turn);
    const before = findings.get(2)!;
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.breach).toMatchObject({ stage: "agent", limit: "tools", ceiling: 200, used: 201, triage: "released" });
    expect(rec.reasons?.[0]).toBe("The agent turn made 201 tool calls (ceiling 200). No valid red test was frozen, so the finding was not reproduced within budget; F2 goes back to the queue, ranked lower.");
    expect(rec.reasons?.[1]).toBe(`Where it went: ${tools.autopsy}`);
    expect(rec.usage?.turns[0]).toMatchObject({ stage: "agent", breach: { limit: "tools" }, tokens: { input: 700_000, output: 90_000 } });
    expect(findings.get(2)).toMatchObject({ status: "queued", effort: before.effort + 1 });
    expect(findings.get(2)!.score).toBeLessThan(before.score);
    expect(removed(m, rec.id)).toHaveLength(1);
    expect(rec.worktree).toBeUndefined();
    expect(m.pushed()).toBe(false);
    expect(agent.inputs).toHaveLength(1);
  });

  it("(b) a frozen red test that the change does not turn green: held with the worktree, and the finding is tried again", async () => {
    const m = fakeShell({ numstat, vitest: headFails });
    const agent = fakeTurn((input) => ({ ...writes(null)(input), ...tools }));
    const { runner, findings } = fixture(m.shell, agent.turn);
    const before = findings.get(2)!;
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.breach).toMatchObject({ triage: "held" });
    expect(rec.reasons?.[0]).toMatch(/The agent turn made 201 tool calls \(ceiling 200\)\. The red test was frozen and fails on main, but the change does not make it pass; F2 is tried again, and its red test is kept\.$/);
    expect(rec.end).toMatchObject({ kind: "retry", sentence: "The job needed more than one run may use. Another try starts by itself." });
    expect(findings.get(2)).toMatchObject({ status: "queued", end: "retry", effort: before.effort + 1 });
    expect(findings.get(2)!.outcome).toBe("The job needed more than one run may use. Another try starts by itself.");
    expect(removed(m, rec.id)).toHaveLength(0);
    expect(rec.worktree).toBeDefined();
    expect(rec.proof?.status).toBe("head-failed");
  });

  it.each(["missing", "invalid"] as const)("(c) a fix with a %s result gets one wrap-up and still goes through the whole gate", async (file) => {
    const m = fakeShell({ numstat });
    const review = fakeReviewer();
    const agent = fakeTurn((input, n) => {
      if (n !== 1) return { ...writes()(input), ...spend(20_000, 2_000) };
      writes(null)(input);
      if (file === "invalid") fs.writeFileSync(path.join(input.addDirs[0], "result.json"), "{");
      return { ...tools, ...spend(800_000, 100_000) };
    });
    const { runner, findings } = fixture(m.shell, agent.turn, seedFindings(2), review.reviewer);
    const rec = await runner.runOne(1, "");
    expect(agent.inputs).toHaveLength(2);
    expect(agent.inputs[1].prompt).toMatch(/stopped you at your budget: The agent turn made 201 tool calls/);
    expect(agent.inputs[1].prompt).toMatch(/Do not change code/);
    expect(agent.inputs[1].conversationId).toBe("conv-1");
    expect(agent.inputs[1].ceilings).toEqual({ inputTokens: 60_000, outputTokens: 10_000, toolCalls: 30 });
    expect(rec.status).toBe("merged");
    expect(rec.breach).toMatchObject({ triage: "wrap-up", limit: "tools" });
    expect(rec.usage?.turns.map((t) => t.stage)).toEqual(["agent", "wrap-up"]);
    expect(rec.proof?.status).toBe("proved");
    expect(rec.review?.status).toBe("approved");
    expect(review.prompts).toHaveLength(1);
    expect(merges(m)).toHaveLength(1);
    expect(findings.get(2)).toMatchObject({ status: "resolved" });
  });

  it("(c) a rescued run whose review blocks it is held back like any other, not merged", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn((input, n) => (n === 1 ? { ...writes(null)(input), ...tools } : writes()(input)));
    const { runner } = fixture(m.shell, agent.turn, seedFindings(2), fakeReviewer(() => ({ error: "claude exited 1" })).reviewer);
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("ready");
    expect(rec.reasons?.[0]).toMatch(/^Review did not run: /);
    expect(merges(m)).toHaveLength(0);
  });

  it("a result file that is already there goes straight to the normal gate", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn((input) => ({ ...writes()(input), ...tools }));
    const { runner } = fixture(m.shell, agent.turn);
    const rec = await runner.runOne(1, "");
    expect(agent.inputs).toHaveLength(1);
    expect(rec.status).toBe("merged");
    expect(rec.breach).toMatchObject({ triage: "continued" });
  });

  it("a timeout is a time breach, judged the same way", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn(() => ({ timedOut: true }));
    const { runner } = fixture(m.shell, agent.turn);
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.breach).toMatchObject({ stage: "agent", limit: "time", ceiling: 45 * 60_000, triage: "released" });
    expect(rec.reasons?.[0]).toMatch(/^The agent turn ran past its 45 minute ceiling\./);
  });

  it("the wrap-up turn that also runs out ends held, and never loops", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn((input) => ({ ...writes(null)(input), ...tools }));
    const { runner, findings } = fixture(m.shell, agent.turn);
    const rec = await runner.runOne(1, "");
    expect(agent.inputs).toHaveLength(2);
    expect(rec.status).toBe("held");
    expect(rec.breach).toMatchObject({ stage: "wrap-up", triage: "held" });
    expect(rec.reasons?.[0]).toMatch(/wrap-up turn did not write the result file either/);
    expect(findings.get(2)).toMatchObject({ status: "queued", end: "retry" });
  });

  it("three stops on one finding send it to Luka (the attempts rule), and each stop made it rank lower", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn(() => ({ ...tools }));
    const findings = seedFindings(1);
    const { runner } = fixture(m.shell, agent.turn, findings);
    const efforts: number[] = [findings.get(1)!.effort];
    for (let i = 0; i < 3; i += 1) {
      await runner.runOne(1, "");
      efforts.push(findings.get(1)!.effort);
    }
    expect(efforts).toEqual([4, 5, 6, 7]);
    expect(findings.get(1)).toMatchObject({ status: "needs-luka", end: "tries-used" });
    expect(findings.get(1)!.outcome).toBe("Three tries did not get it done: running out of room (3 times).");
  });
});

describe("ceilings handed to the agent, and the attempt envelope", () => {
  it("the first turn runs at the agent ceilings and records its model, effort and tokens", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn((input) => ({ ...writes()(input), ...spend(380_000, 70_000), toolCalls: 130 }));
    const { runner } = fixture(m.shell, agent.turn);
    const rec = await runner.runOne(1, "");
    expect(agent.inputs[0].ceilings).toEqual({ inputTokens: 900_000, outputTokens: 130_000, toolCalls: 200 });
    expect(agent.inputs[0].timeoutMs).toBe(45 * 60_000);
    expect(rec).toMatchObject({ status: "merged", model: "gemini-4-hydrogen", effort: "high" });
    expect(rec.usage).toMatchObject({ total: { input: 380_000, output: 70_000 }, toolCalls: 130 });
    expect(rec.usage?.turns).toHaveLength(1);
  });

  it("a repair turn is counted on its own and runs inside what is left of the attempt", async () => {
    let lintRuns = 0;
    const m = fakeShell({
      numstat,
      on: (cmd, args) => (cmd === "npm" && args[1] === "lint" && ++lintRuns === 1 ? { code: 1, stdout: "src/a.ts:3:1 error no-unused-vars\n" } : undefined)
    });
    const agent = fakeTurn((input, n) => ({ ...writes()(input), ...(n === 1 ? spend(800_000, 100_000) : spend(150_000, 12_000)) }));
    const { runner } = fixture(m.shell, agent.turn);
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(agent.inputs[1].ceilings).toEqual({ inputTokens: 400_000, outputTokens: 65_000, toolCalls: 120 });
    expect(agent.inputs[1].timeoutMs).toBe(20 * 60_000);
    expect(rec.usage?.turns.map((t) => [t.stage, t.tokens.input])).toEqual([
      ["agent", 800_000],
      ["repair", 150_000]
    ]);
    expect(rec.usage?.total.input).toBe(950_000);
  });

  it("with too little of the attempt left, a red check is held instead of sent back", async () => {
    const m = fakeShell({ numstat, on: (cmd, args) => (cmd === "npm" && args[1] === "lint" ? { code: 1, stdout: "src/a.ts:3:1 error\n" } : undefined) });
    const agent = fakeTurn((input) => ({ ...writes()(input), ...spend(1_150_000, 120_000) }));
    const { runner } = fixture(m.shell, agent.turn);
    const rec = await runner.runOne(1, "");
    expect(agent.inputs).toHaveLength(1);
    expect(rec.status).toBe("held");
    expect(rec.reasons?.at(-1)).toBe("(The attempt already used 1.2M input and 120k output tokens, so no budget is left for a repair.)");
  });
});

describe("triage", () => {
  const f = (proof: Parameters<typeof triageBreach>[0]["proof"], gate: "ok" | "failed" | "unchecked" = "unchecked", hasResult = false) => triageBreach({ proof, gate, hasResult }).kind;
  it("decides from what the run proved", () => {
    expect([f("none"), f("bad-proof"), f("invalid"), f("passes-on-base")]).toEqual(["released", "released", "released", "released"]);
    expect([f("head-failed"), f("frozen-edited"), f("untestable")]).toEqual(["held", "held", "held"]);
    expect([f("proved", "failed"), f("proved", "ok"), f("proved", "ok", true)]).toEqual(["held", "wrap-up", "continue"]);
  });
});

describe("the budget on the board the agent reads", () => {
  const at = new Date("2026-12-09T10:12:00Z");
  const now = (tokens: { input: number; output: number }, toolCalls: number) => ({
    stage: "agent" as const,
    startedAt: "2026-12-09T10:00:00.000Z",
    tokens: { ...tokens, thinking: 0, cacheRead: 0 },
    toolCalls,
    ceilings: { inputTokens: 900_000, outputTokens: 130_000, toolCalls: 200, timeMs: 45 * 60_000 }
  });

  it("shows this turn against its ceilings and the target for a fix", () => {
    const text = renderBudget({ now: now({ input: 212_000, output: 31_000 }, 74), spent: { input: 0, output: 0, thinking: 0, cacheRead: 0 } }, at).join("\n");
    expect(text).toContain("This agent turn: 212k of 900k input tokens, 31k of 130k output tokens, 74 of 200 tool calls, 12 of 45 minutes. Past a ceiling the runner stops the turn.");
    expect(text).toContain("A fix like yours usually needs about 90k input, 14k output and 35 tool calls.");
    expect(text).toContain("You are past that: stop exploring, commit what works, run the four checks and write the result file.");
  });

  it("says nothing pushy while the turn is within the target, and counts the attempt so far", () => {
    const text = renderBudget({ now: now({ input: 40_000, output: 6_000 }, 20), spent: { input: 300_000, output: 40_000, thinking: 0, cacheRead: 0 } }, at).join("\n");
    expect(text).not.toMatch(/You are past that/);
    expect(text).toContain("This attempt so far, finished turns only (repairs included): 300k of 1.2M input tokens, 40k of 170k output tokens.");
    expect(renderBudget({ spent: { input: 0, output: 0, thinking: 0, cacheRead: 0 } }, at).join("\n")).toContain("No agent turn is running.");
  });

  it("is a section of the board", () => {
    const board = renderBoard({ self: { id: "a1", slot: 1, status: "running" }, others: [], budget: { now: now({ input: 1_000, output: 100 }, 1), spent: { input: 0, output: 0, thinking: 0, cacheRead: 0 } }, limits: SIZE_LIMITS, at });
    expect(board.indexOf("## Your diff so far")).toBeLessThan(board.indexOf("## Your budget"));
    expect(board.indexOf("## Your budget")).toBeLessThan(board.indexOf("## The other runs right now"));
  });

  it("the runner writes it: a repair turn reads a board that shows what the first turn spent", async () => {
    let lintRuns = 0;
    const m = fakeShell({ numstat, on: (cmd, args) => (cmd === "npm" && args[1] === "lint" && ++lintRuns === 1 ? { code: 1, stdout: "src/a.ts:3:1 error\n" } : undefined) });
    const boards: string[] = [];
    const agent = fakeTurn((input, n) => {
      boards.push(fs.readFileSync(path.join(input.addDirs[0], "board.md"), "utf8"));
      return { ...writes()(input), ...spend(n === 1 ? 300_000 : 10_000, n === 1 ? 40_000 : 1_000) };
    });
    const { runner } = fixture(m.shell, agent.turn);
    await runner.runOne(1, "");
    expect(boards[0]).toContain("## Your budget");
    expect(boards[0]).toMatch(/This agent turn: 0 of 900k input tokens/);
    expect(boards[1]).toContain("This attempt so far, finished turns only (repairs included): 300k of 1.2M input tokens, 40k of 170k output tokens.");
  });
});
