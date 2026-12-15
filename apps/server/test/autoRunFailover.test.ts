import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountsService } from "../src/accounts.js";
import { registerAutoRunRoutes } from "../src/modules/autoRun/index.js";
import { AutoRunService, type AutoRunState } from "../src/autoRun/service.js";
import { RunManager } from "../src/runs.js";
import type { PushMessage } from "../src/watch/push.js";
import type { AgentTurnInput } from "../src/autoRun/agentTurn.js";
import { ATTEMPT_BUDGET, turnCeilings } from "../src/autoRun/budget.js";
import {
  WIP_COMMIT_SUBJECT,
  buildFailoverPrompt,
  noSeatSentence,
  readRestartPayload,
  restartView,
  restartWindow,
  seatUnfit,
  wipPlan,
  type FailoverBrief
} from "../src/autoRun/failover.js";
import { CLAUDE_SLOT, CODEX_SLOT, SEAT_ORDER, laneEngine, laneLabel, parseLane, reviewPlan, seatOrder, seatOrderProblem } from "../src/autoRun/lanes.js";
import type { QuotaReading } from "../src/autoRun/quota.js";
import type { Reviewer } from "../src/autoRun/review.js";
import { AutoRunner, turnPushback, type EngineLane, type ShellOptions } from "../src/autoRun/runner.js";
import { HubDatabase } from "../src/db.js";
import type { QuotaClock, QuotaWindowRow } from "../src/quotaClock.js";
import { approveJson, claudeLane, fakeShell, fakeTurn, manifestPaths, seedFindings, vitestReport, goodProof, writes } from "./helpers/autoRunFakes.js";

/** Agents plan, slice e (ADR 0057 decision 8): the seat chain, failover at a quota wall, restart after a reset. */

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

const NOW = new Date("2026-12-13T10:00:00Z");
const LIMIT = "You've hit your session limit · resets 2pm";
const numstat = "12\t3\tapps/web/src/App.tsx\n";

const reading = (group: string, fiveHourUsed: number): QuotaReading => ({
  at: NOW.toISOString(),
  group,
  windows: [{ window: "5h", usedFraction: fiveHourUsed, resetsAt: "2026-12-13T13:00:00Z" }],
  headroom: 1 - fiveHourUsed,
  limiting: "5h"
});

describe("the seat chain", () => {
  it("is Claude, A1, A3 by default, and Codex joins last only while its switch is on", () => {
    expect(seatOrder(undefined, { codex: false })).toEqual([CLAUDE_SLOT, 1, 3]);
    expect(seatOrder(undefined, { codex: true })).toEqual([CLAUDE_SLOT, 1, 3, CODEX_SLOT]);
  });

  it("follows Luka's stored order, keeps a seat he left out, and ignores what is not a seat", () => {
    expect(seatOrder([3, CODEX_SLOT, CLAUDE_SLOT, 1], { codex: true })).toEqual([3, CODEX_SLOT, CLAUDE_SLOT, 1]);
    expect(seatOrder([3, CODEX_SLOT, CLAUDE_SLOT, 1], { codex: false })).toEqual([3, CLAUDE_SLOT, 1]);
    expect(seatOrder([3, 3, 2, "x", 99], { codex: false })).toEqual([3, CLAUDE_SLOT, 1]);
  });

  it("a stored order must name every seat once", () => {
    expect(seatOrderProblem([1, 3, CODEX_SLOT, CLAUDE_SLOT])).toBeNull();
    expect(seatOrderProblem([1, 3, CLAUDE_SLOT])).toMatch(/each seat once: Claude, A1, A3, Codex/);
    expect(seatOrderProblem([1, 1, 3, CLAUDE_SLOT])).not.toBeNull();
    expect(seatOrderProblem("claude")).toBe("The order must be a list of seats.");
  });

  it("Codex is a seat with its own name and engine", () => {
    expect(laneLabel(CODEX_SLOT)).toBe("Codex");
    expect(parseLane("codex")).toBe(CODEX_SLOT);
    expect(laneEngine(CODEX_SLOT)).toMatchObject({ agent: "codex", author: "Codex" });
  });
});

describe("the reviewer rule", () => {
  it("the reviewer is a model that wrote none of the change, also when two seats wrote it", () => {
    for (const a of SEAT_ORDER) {
      for (const b of SEAT_ORDER) {
        const plan = reviewPlan(a === b ? [a] : [a, b]);
        for (const slot of [a, b]) expect(plan.reviewModel).not.toBe(laneEngine(slot).model);
        expect(plan.author).toContain(laneEngine(a).author);
        expect(plan.author).toContain(laneEngine(b).author);
      }
    }
    expect(reviewPlan([1])).toEqual({ author: "Gemini", reviewModel: "sonnet" });
    expect(reviewPlan([CLAUDE_SLOT])).toEqual({ author: "Claude Sonnet", reviewModel: "opus" });
    expect(reviewPlan([CLAUDE_SLOT, 1])).toEqual({ author: "Claude Sonnet and Gemini", reviewModel: "opus" });
    expect(reviewPlan([1, 3])).toEqual({ author: "Gemini", reviewModel: "sonnet" });
    expect(reviewPlan([CODEX_SLOT, CLAUDE_SLOT])).toEqual({ author: "Codex and Claude Sonnet", reviewModel: "opus" });
    expect(reviewPlan([1, CODEX_SLOT])).toEqual({ author: "Gemini and Codex", reviewModel: "sonnet" });
  });
});

describe("the failover decisions", () => {
  const fit = { slot: 1, signedIn: true, paused: false, working: false, available: true, room: { ok: true } };

  it("a seat takes over only when every gate passes", () => {
    expect(seatUnfit(fit)).toBeNull();
    expect(seatUnfit({ ...fit, room: null })).toBeNull();
    expect(seatUnfit({ ...fit, signedIn: false })).toBe("is not signed in");
    expect(seatUnfit({ ...fit, paused: true })).toBe("is paused");
    expect(seatUnfit({ ...fit, working: true })).toBe("is working");
    expect(seatUnfit({ ...fit, available: false })).toBe("is not available on this Mac");
    expect(seatUnfit({ ...fit, room: { ok: false } })).toBe("is out of usage");
    expect(noSeatSentence([{ slot: 1, why: "is paused" }, { slot: 3, why: "is not signed in" }])).toBe("No other seat could take over: A1 is paused, A3 is not signed in.");
    expect(noSeatSentence([])).toBe("No other seat is set up, so the run stopped here.");
  });

  it("commits work in progress only on top of the agent's own first commit, so the red test stays first", () => {
    expect(wipPlan({ commits: 1, dirty: true })).toBe("commit");
    expect(wipPlan({ commits: 0, dirty: true })).toBe("leave");
    expect(wipPlan({ commits: 2, dirty: false })).toBe("none");
    expect(wipPlan({ commits: 0, dirty: false })).toBe("none");
  });

  const brief = (over: Partial<FailoverBrief> = {}): FailoverBrief => ({
    original: "ORIGINAL BRIEF",
    from: CLAUDE_SLOT,
    to: 1,
    reason: "Claude's limit was reached.",
    wip: "committed",
    commit: "abc1234",
    commits: ["1111111 test(web): brief resumes in one tap", `abc1234 ${WIP_COMMIT_SUBJECT}`],
    diffSummary: " apps/web/src/App.tsx | 4 ++--",
    work: { files: ["apps/web/src/App.tsx"], moreFiles: 0, commands: [{ command: "npm test", exitCode: 1 }], earlierCommands: 2 },
    pending: "A required check failed in your worktree.\n\nFAIL briefResume",
    proof: "the change does not make the proof pass",
    boardFile: "/run/board.md",
    resultFile: "/run/result.json",
    claimFile: "/run/claim.txt",
    proofFile: "/run/proof.json",
    ...over
  });

  it("the brief carries the prompt, the board, the diff, the last check output and what already ran", () => {
    const text = buildFailoverPrompt(brief());
    expect(text).toMatch(/^You are taking over an autonomous run from Claude: Claude's limit was reached\. You are A1\./);
    for (const part of ["ORIGINAL BRIEF", "/run/board.md", "apps/web/src/App.tsx | 4 ++--", "FAIL briefResume", "`npm test` (exit 1)", "2 earlier commands not listed", "the change does not make the proof pass"]) {
      expect(text).toContain(part);
    }
    expect(text).toContain("committed the unfinished work as its own commit (abc1234)");
    expect(text).toContain("It is not pushed.");
    expect(text).toContain("The first commit above is the frozen red test. Never amend, rebase away or reorder it");
    expect(text).toContain("Do not repeat a finished step");
  });

  it("with no commit yet it tells the next engine to commit the red test first", () => {
    const text = buildFailoverPrompt(brief({ wip: "uncommitted", commit: undefined, commits: [], pending: undefined, proof: undefined, work: null }));
    expect(text).toContain("No commit yet on this branch.");
    expect(text).toContain("the first commit on this branch must be the red test alone");
    expect(text).not.toContain("The first commit above");
    expect(text).not.toContain("What the runner had asked for");
  });

  it("reads a limit from the engine's own verdict, and from agy's log only while the turn left no result", () => {
    expect(turnPushback(CLAUDE_SLOT, { errors: [LIMIT] }, null)).toBe("quota");
    expect(turnPushback(CLAUDE_SLOT, { errors: ["boom"] }, "429 too many requests")).toBeNull();
    expect(turnPushback(CODEX_SLOT, { errors: ["usage limit"], limit: "quota" }, null)).toBe("quota");
    expect(turnPushback(CODEX_SLOT, { errors: ["slow down"], limit: "transient" }, null)).toBe("transient");
    expect(turnPushback(1, { errors: [] }, "RESOURCE_EXHAUSTED: quota exceeded")).toBe("quota");
    expect(turnPushback(1, { errors: [] }, "HTTP 429")).toBe("transient");
    // A finished agy turn's log may quote a 429 from a test it ran.
    expect(turnPushback(1, { errors: [] }, null)).toBeNull();
  });
});

describe("the restart after a reset", () => {
  const at = NOW.getTime();
  const row = (over: Partial<QuotaWindowRow>): QuotaWindowRow => ({
    provider: "claude", account: "h1", pool: "subscription", window: "5h", resetsAt: at + 3_600_000, usedFraction: 1, confidence: "reported", observedAt: at, ...over
  });

  it("waits for the seat that comes back first, and for the last of that seat's used-up windows", () => {
    const claude = { slot: CLAUDE_SLOT, rows: [row({}), row({ window: "week", resetsAt: at + 7_200_000 })] };
    const a1 = { slot: 1, rows: [row({ provider: "antigravity", account: "h2", pool: "Gemini Models", resetsAt: at + 5_400_000 })] };
    expect(restartWindow([claude, a1], at)).toMatchObject({ slot: 1, row: { provider: "antigravity", resetsAt: at + 5_400_000 } });
    // A window with room left does not hold the seat back.
    const claudeWeekFree = { slot: CLAUDE_SLOT, rows: [row({}), row({ window: "week", usedFraction: 0.4, resetsAt: at + 7_200_000 })] };
    expect(restartWindow([claudeWeekFree, a1], at)).toMatchObject({ slot: CLAUDE_SLOT, row: { window: "5h" } });
  });

  it("never waits on a guessed reset, a passed one, or a seat that is not out", () => {
    expect(restartWindow([{ slot: 1, rows: [row({ confidence: "estimate" })] }], at)).toBeNull();
    expect(restartWindow([{ slot: 1, rows: [row({ resetsAt: at - 1 })] }], at)).toBeNull();
    expect(restartWindow([{ slot: 1, rows: [row({ usedFraction: 0.5 })] }], at)).toBeNull();
    expect(restartWindow([{ slot: 1, rows: [row({ resetsAt: null })] }], at)).toBeNull();
    expect(restartWindow([], at)).toBeNull();
  });

  it("says what each state of the job means, and that a missed or unknown restart is not tried again", () => {
    const job = (state: Parameters<typeof restartView>[0] extends infer J ? (J extends { state: infer S } ? S : never) : never, result: string | null = null) => ({ state, dueAt: at + 60_000, result });
    expect(restartView(job("waiting"), { slot: CLAUDE_SLOT }).text).toMatch(/^The hub starts the next run at \d\d:\d\d, one minute after Claude's limit resets, if the kill switch is off and today's cap has room\.$/);
    expect(restartView(job("done", "Started F4 on Claude at 14:01, after the limit reset.")).text).toBe("Started F4 on Claude at 14:01, after the limit reset.");
    expect(restartView(job("failed", "The kill switch is on.")).text).toMatch(/did not start a run\. The kill switch is on\.$/);
    expect(restartView(job("missed")).text).toMatch(/was missed: the hub was not running then\. It is not tried again/);
    expect(restartView(job("unknown")).text).toMatch(/unknown whether a run began\. It is not tried again/);
    expect(restartView(null, { refused: "No provider has said when its limit resets." })).toEqual({ state: "none", text: "No restart is waiting. No provider has said when its limit resets." });
    expect(restartView(job("waiting"), { slot: 1 })).toMatchObject({ state: "waiting", slot: 1, at: new Date(at + 60_000).toISOString() });
  });

  it("reads back only a well-formed payload", () => {
    expect(readRestartPayload({ runId: "claude-1", dryRun: true, noMerge: false })).toEqual({ runId: "claude-1", dryRun: true });
    expect(readRestartPayload({ runId: "" })).toBeNull();
    expect(readRestartPayload("claude-1")).toBeNull();
  });
});

// ---- The runner ------------------------------------------------------------------------

function fixture(o: {
  claudeTurn: ReturnType<typeof fakeTurn>;
  agyTurn?: ReturnType<typeof fakeTurn>;
  codex?: EngineLane;
  claudeQuota?: () => QuotaReading | null;
  signedIn?: number[];
  shell?: Parameters<typeof fakeShell>[0];
  dirty?: boolean;
  commits?: number;
}) {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-failover-"));
  cleanups.push(() => fs.rmSync(repoDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  const signedIn = o.signedIn ?? [1, 3];
  for (const n of signedIn) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: Object.fromEntries(signedIn.map((n) => [String(n), `a${n}@example.com`])) }));
  const m = fakeShell({
    numstat,
    ...o.shell,
    on: (cmd: string, args: string[], opts: ShellOptions) => {
      const custom = o.shell?.on?.(cmd, args, opts);
      if (custom) return custom;
      if (cmd === "git" && args[0] === "status" && args[1] === "--porcelain") return { code: 0, stdout: o.dirty === false ? "" : " M apps/web/src/App.tsx\n" };
      if (cmd === "git" && args[0] === "rev-list" && args.includes("--count")) return { code: 0, stdout: `${o.commits ?? 1}\n` };
      if (cmd === "git" && args[0] === "log" && args.includes("--oneline")) return { code: 0, stdout: "1111111 test(web): brief resumes in one tap\n" };
      return undefined;
    }
  });
  const agy = o.agyTurn ?? fakeTurn(writes());
  const db = new HubDatabase(":memory:");
  const asked: { model?: string; prompt: string }[] = [];
  const reviewer: Reviewer = async (req) => {
    asked.push(req);
    return { text: approveJson(manifestPaths(req.prompt)) };
  };
  const runner = new AutoRunner({
    repoDir,
    stateDir,
    agyBin: "agy",
    gitIdentity: { name: "Luka", email: "luka@example.com" },
    shell: m.shell,
    agentTurn: agy.turn,
    claude: claudeLane(o.claudeTurn.turn, { quota: o.claudeQuota ?? (() => reading("Claude", 0.1)) }),
    ...(o.codex ? { codex: o.codex } : {}),
    ciPollMs: 5,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    owner: "hub",
    findings: seedFindings(3, db.findings),
    outcomes: db.outcomes,
    now: () => NOW,
    qaSweep: false,
    reviewer
  });
  return { runner, m, agy, db, asked };
}

/** Claude's first turn stops at its limit; every later turn does the work. */
const walled = (spent = { input: 1000, output: 100, thinking: 0, cacheRead: 0 }) =>
  fakeTurn((input, n) => (n === 1 ? { errors: [LIMIT], usage: spent, conversationId: "claude-conv" } : writes()(input)));

const git = (m: ReturnType<typeof fakeShell>, ...head: string[]) => m.calls.filter((c) => c.cmd === "git" && head.every((h, i) => c.args.filter((a) => a !== "-c" && !a.startsWith("user.")).at(i) === h));

describe("a run at a quota wall", () => {
  it("moves once to the next seat in the same worktree, under the same claim, budget and proof, and still merges through the gate", async () => {
    const claude = walled({ input: 500_000, output: 60_000, thinking: 0, cacheRead: 0 });
    let fenceDuringSecondTurn: { claimRunId: string | null; fence: number; claimSlot: number | null } | undefined;
    const agy = fakeTurn((input: AgentTurnInput) => {
      const rec = f.runner.ledger.runs().at(-1)!;
      const finding = f.db.findings.get(rec.finding!.id)!;
      fenceDuringSecondTurn = { claimRunId: finding.claimRunId, fence: finding.fence, claimSlot: finding.claimSlot };
      return writes()(input);
    });
    const f = fixture({ claudeTurn: claude, agyTurn: agy });
    const batch = await f.runner.startBatch([CLAUDE_SLOT], 3);
    const started = batch.runs[0];
    const [rec] = await batch.done;

    expect(rec).toMatchObject({ id: started.id, status: "merged", slot: 1, model: laneEngine(1).model });
    expect(rec.id).toMatch(/^claude-/);
    expect(rec.failover).toMatchObject({ from: CLAUDE_SLOT, to: 1, reason: "Claude's limit was reached.", wip: "committed", commit: "abc" });
    expect(rec.stranded).toBeUndefined();
    // The same worktree and run folder, a fresh conversation, and the seat's own home.
    expect(agy.inputs).toHaveLength(1);
    expect(agy.inputs[0].cwd).toBe(claude.inputs[0].cwd);
    expect(agy.inputs[0].addDirs).toEqual(claude.inputs[0].addDirs);
    expect(agy.inputs[0].conversationId).toBeUndefined();
    expect(agy.inputs[0].home).toMatch(/agy-accounts\/1$/);
    expect(agy.inputs[0].prompt).toMatch(/^You are taking over an autonomous run from Claude/);
    expect(agy.inputs[0].prompt).toContain(claude.inputs[0].prompt.trim().slice(0, 400));
    // The claim and its fencing token never changed hands.
    expect(fenceDuringSecondTurn).toEqual({ claimRunId: rec.id, fence: started.finding!.fence, claimSlot: CLAUDE_SLOT });
    // The budget envelope carried over: the second seat gets what is left of the attempt.
    expect(agy.inputs[0].ceilings).toMatchObject({ inputTokens: ATTEMPT_BUDGET.inputTokens - 500_000, outputTokens: ATTEMPT_BUDGET.outputTokens - 60_000 });
    expect(agy.inputs[0].ceilings!.inputTokens).toBeLessThan(turnCeilings("agent").inputTokens!);
    // Work in progress was committed on the branch, and nothing was pushed before the gate.
    const commit = f.m.calls.findIndex((c) => c.cmd === "git" && c.args.includes("commit") && c.args.includes(WIP_COMMIT_SUBJECT));
    const firstPush = f.m.calls.findIndex((c) => c.cmd === "git" && c.args[0] === "push");
    const proofRun = f.m.calls.findIndex((c) => c.cmd === "npx" && c.args.includes("vitest"));
    expect(commit).toBeGreaterThan(-1);
    expect(proofRun).toBeGreaterThan(commit);
    expect(firstPush).toBeGreaterThan(proofRun);
    // The reviewer wrote none of it: both engines are named, and Opus reviews.
    expect(f.asked[0].model).toBe("opus");
    expect(f.asked[0].prompt).toContain("written by another model (Claude Sonnet and Gemini)");
    // The seat that ran out is paused for quota; the seat that took over is free again.
    expect(f.runner.ledger.pauseReason(CLAUDE_SLOT)).toBe("quota");
    expect(f.runner.ledger.pausedUntil(1)).toBeNull();
    expect(f.db.findings.get(rec.finding!.id)).toMatchObject({ status: "resolved" });
  });

  it("tells the next seat which commands the stopped turn ran, as Claude and Codex each report them", async () => {
    // Claude: the command when the tool starts, the exit code when it ends, under one tool id.
    const claude = fakeTurn((input) => {
      input.onEvent?.({ type: "tool", agent: "claude", text: "Bash", toolId: "t1", toolCommand: "npx vitest run apps/web/test/runCount.test.ts", toolStatus: "running" });
      input.onEvent?.({ type: "tool", agent: "claude", text: "tool_result", toolId: "t1", toolStatus: "error", toolExitCode: 1 });
      input.onEvent?.({ type: "tool", agent: "claude", text: "Edit", toolId: "t2", toolPath: "apps/web/src/utils/runCount.ts", toolStatus: "running" });
      input.onEvent?.({ type: "tool", agent: "claude", text: "tool_result", toolId: "t2", toolStatus: "done", toolExitCode: 0 });
      // Codex: both at the end.
      input.onEvent?.({ type: "tool", agent: "codex", text: "exec", toolId: "t3", toolCommand: "git commit -m red", toolStatus: "done", toolExitCode: 0 });
      // Still running when the limit came.
      input.onEvent?.({ type: "tool", agent: "claude", text: "Bash", toolId: "t4", toolCommand: "npm run lint", toolStatus: "running" });
      return { errors: [LIMIT] };
    });
    const f = fixture({ claudeTurn: claude });
    await (await f.runner.startBatch([CLAUDE_SLOT], 3)).done;
    const brief = f.agy.inputs[0].prompt;
    expect(brief).toContain("- `npx vitest run apps/web/test/runCount.test.ts` (exit 1)\n- `git commit -m red` (exit 0)\n- `npm run lint`");
    expect(brief).not.toContain("tool_result");
  });

  it("leaves the work uncommitted while the branch has no commit yet", async () => {
    const claude = walled();
    const f = fixture({ claudeTurn: claude, commits: 0 });
    const [rec] = await (await f.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(rec.failover).toMatchObject({ to: 1, wip: "uncommitted" });
    expect(rec.failover?.commit).toBeUndefined();
    expect(git(f.m, "commit")).toHaveLength(0);
    expect(git(f.m, "add")).toHaveLength(0);
    expect(f.agy.inputs[0].prompt).toContain("the first commit on this branch must be the red test alone");
  });

  it("the proof still decides after a move: a change that does not pass it never merges", async () => {
    const [failing] = goodProof.failing;
    const [control] = goodProof.controls;
    const f = fixture({
      claudeTurn: walled(),
      shell: {
        numstat,
        // Red on main, and still red on the change.
        vitest: () => vitestReport([{ file: failing.file, name: failing.name, status: "failed", message: "AssertionError: expected 2 to be 1" }, { file: control.file, name: control.name, status: "passed" }])
      }
    });
    const [rec] = await (await f.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(rec.failover).toMatchObject({ to: 1 });
    expect(rec.status).not.toBe("merged");
    expect(rec.proof?.status).not.toBe("proved");
    expect(f.m.pushed()).toBe(false);
    expect(f.asked).toHaveLength(0);
  });

  it("skips a seat that fails its own gate, and stops with a reason and a released finding when no seat can take over", async () => {
    // A1 is paused and A3 is not signed in: nobody can take over.
    const none = fixture({ claudeTurn: walled(), signedIn: [1] });
    none.runner.ledger.pause(1, 2, "luka");
    const [stuck] = await (await none.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(stuck).toMatchObject({ status: "failed", slot: CLAUDE_SLOT });
    expect(stuck.failover).toBeUndefined();
    expect(stuck.reasons).toEqual([
      expect.stringMatching(/^Claude's limit was reached\. Claude paused until 2026-12-13T15:00/),
      "No other seat could take over: A1 is paused, A3 is not signed in."
    ]);
    expect(stuck.stranded).toMatchObject({ why: "No other seat could take over: A1 is paused, A3 is not signed in." });
    expect(none.agy.inputs).toHaveLength(0);
    expect(none.db.findings.get(stuck.finding!.id)).toMatchObject({ status: "queued", claimRunId: null });

    // A1 is out of usage on its own reading, so the run goes to A3.
    const low = JSON.stringify({
      command: { data: { groups: [{ name: "Gemini Models", description: "Models within this group: Gemini 4 Hydrogen, Gemini 4 Neon", buckets: [{ window: "5h", remaining_fraction: 0, reset_time: "2026-12-13T14:00:00Z" }] }] } }
    });
    const skip = fixture({
      claudeTurn: walled(),
      shell: {
        numstat,
        on: (cmd, args, opts) => (cmd === "agy" && args[0] === "usage" && /agy-accounts\/1$/.test(opts.env?.HOME ?? "") ? { code: 0, stdout: low } : undefined)
      }
    });
    const [moved] = await (await skip.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(moved.failover).toMatchObject({ from: CLAUDE_SLOT, to: 3 });
    expect(skip.agy.inputs[0].home).toMatch(/agy-accounts\/3$/);
    expect(moved.status).toBe("merged");
  });

  it("moves at most once: a second wall ends the run and names the move", async () => {
    const claude = walled();
    const agy = fakeTurn(() => ({ errors: ["RESOURCE_EXHAUSTED: quota exceeded"] }));
    const f = fixture({ claudeTurn: claude, agyTurn: agy });
    const [rec] = await (await f.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(rec).toMatchObject({ status: "failed", slot: 1 });
    expect(rec.failover).toMatchObject({ from: CLAUDE_SLOT, to: 1 });
    expect(rec.reasons?.at(-1)).toBe("This run already moved once, from Claude to A1, so it stopped here.");
    expect(rec.stranded?.why).toBe("This run already moved once, from Claude to A1, so it stopped here.");
    expect(agy.inputs).toHaveLength(1);
    expect(claude.inputs).toHaveLength(1);
    expect(f.runner.ledger.pauseReason(1)).toBe("quota");
  });

  it("pauses a Google seat until the reset its own reading names, and for a day when it names none", async () => {
    const usage = (left: number) =>
      JSON.stringify({
        command: { data: { groups: [{ name: "Gemini Models", description: "Models within this group: Gemini 4 Hydrogen, Gemini 4 Neon", buckets: [{ window: "5h", remaining_fraction: left, reset_time: "2026-12-13T12:30:00Z" }] }] } }
      });
    const out = () => fakeTurn(() => ({ errors: ["RESOURCE_EXHAUSTED: quota exceeded"] }));
    // The first reading (the seat's gate) has room; the one at the wall shows the window used up.
    let reads = 0;
    const told = fixture({
      claudeTurn: walled(),
      agyTurn: out(),
      signedIn: [1],
      shell: { numstat, on: (cmd, args) => (cmd === "agy" && args[0] === "usage" ? { code: 0, stdout: usage(reads++ === 0 ? 0.8 : 0) } : undefined) }
    });
    const [rec] = await (await told.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(rec.failover).toMatchObject({ to: 1 });
    expect(rec.reasons?.[0]).toBe("Google pushed back (quota or rate limit). A1 paused until 2026-12-13T12:30:00.000Z.");
    expect(told.runner.ledger.pausedUntil(1)?.toISOString()).toBe("2026-12-13T12:30:00.000Z");

    const silent = fixture({ claudeTurn: walled(), agyTurn: out(), signedIn: [1] });
    await (await silent.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(silent.runner.ledger.pausedUntil(1)?.toISOString()).toBe("2026-12-14T10:00:00.000Z");
  });

  it("a short rate limit is not a wall: the run fails as before and nothing moves", async () => {
    const claude = fakeTurn(() => ({ errors: ["API Error: 429 rate limit, try again"], limit: "transient" as const }));
    const f = fixture({ claudeTurn: claude });
    const [rec] = await (await f.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(rec.status).toBe("failed");
    expect(rec.failover).toBeUndefined();
    expect(rec.stranded).toBeUndefined();
    expect(rec.reasons?.[0]).toMatch(/^Transient rate limit \(429\)\. Claude paused until/);
    expect(f.agy.inputs).toHaveLength(0);
  });
});

describe("the Codex seat", () => {
  const codexLane = (turn: ReturnType<typeof fakeTurn>, over: Partial<EngineLane> = {}): EngineLane => ({
    configured: () => true,
    signedIn: async () => true,
    available: async () => true,
    quota: () => reading("Codex", 0.2),
    turn: turn.turn,
    ...over
  });

  it("does not exist while its switch is off, which is the default", async () => {
    const codex = fakeTurn(writes());
    const f = fixture({ claudeTurn: walled(), codex: codexLane(codex), signedIn: [] });
    expect(f.runner.codexSeat()).toEqual({ available: true, on: false });
    expect(f.runner.accounts().map((a) => a.slot)).toEqual([CLAUDE_SLOT, 1, 3]);
    expect((await f.runner.startBatch([CODEX_SLOT], 3)).reasons).toEqual([{ slot: CODEX_SLOT, code: "not_signed_in", text: "Codex is not signed in." }]);
    const [rec] = await (await f.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(rec.status).toBe("failed");
    expect(rec.failover).toBeUndefined();
    expect(codex.inputs).toHaveLength(0);
  });

  it("with the switch on it is the last seat, takes a run over, and Opus reviews what Claude and Codex wrote", async () => {
    const codex = fakeTurn(writes());
    const f = fixture({ claudeTurn: walled(), codex: codexLane(codex), signedIn: [] });
    f.runner.ledger.setCodexSeat(true);
    expect(f.runner.codexSeat()).toEqual({ available: true, on: true });
    expect(f.runner.accounts().map((a) => a.slot)).toEqual([CLAUDE_SLOT, 1, 3, CODEX_SLOT]);
    const [rec] = await (await f.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(rec).toMatchObject({ status: "merged", slot: CODEX_SLOT, model: laneEngine(CODEX_SLOT).model });
    expect(rec.failover).toMatchObject({ from: CLAUDE_SLOT, to: CODEX_SLOT });
    expect(codex.inputs[0]).toMatchObject({ model: laneEngine(CODEX_SLOT).model, effort: "high" });
    expect(codex.inputs[0].home).toBeUndefined();
    expect(f.asked[0].model).toBe("opus");
    expect(f.asked[0].prompt).toContain("written by another model (Claude Sonnet and Codex)");
  });

  it("is turned away at its own gates: no ChatGPT sign-in, or a plan that is used up", async () => {
    const out = fixture({ claudeTurn: walled(), codex: codexLane(fakeTurn(writes()), { signedIn: async () => false }), signedIn: [] });
    out.runner.ledger.setCodexSeat(true);
    const [a] = await (await out.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(a.reasons?.at(-1)).toBe("No other seat could take over: A1 is not signed in, A3 is not signed in, Codex is not signed in.");

    const used = fixture({ claudeTurn: walled(), codex: codexLane(fakeTurn(writes()), { quota: () => reading("Codex", 1) }), signedIn: [] });
    used.runner.ledger.setCodexSeat(true);
    const [b] = await (await used.runner.startBatch([CLAUDE_SLOT], 3)).done;
    expect(b.reasons?.at(-1)).toMatch(/Codex is out of usage\.$/);
    expect((await used.runner.startBatch([CODEX_SLOT], 3)).reasons[0]).toMatchObject({ slot: CODEX_SLOT, code: "low_quota" });
  });
});

// ---- The service: the seat settings and the restart ------------------------------------

function serviceFixture(o: { claudeTurn: ReturnType<typeof fakeTurn>; codexLane?: Omit<EngineLane, "quota">; clock?: boolean; reportReset?: boolean } ) {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-seats-"));
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  fs.mkdirSync(stateDir, { recursive: true });
  const db = new HubDatabase(path.join(repoDir, "hub.db"));
  seedFindings(3, db.findings);
  const pushes: PushMessage[] = [];
  let time = new Date(2026, 11, 13, 12, 0, 0).getTime();
  vi.useFakeTimers({ toFake: ["Date"], now: time });
  const resetAt = time + 3_600_000;
  // Claude's windows as the hub would hold them: fine at first, used up once the turn hit its limit.
  let used = 0.1;
  const snapshot = () => ({ observedAt: new Date(time).toISOString(), windows: [{ window: "5h" as const, usedFraction: used, resetsAt: new Date(resetAt).toISOString() }] });
  const holder: { service?: AutoRunService; clock?: QuotaClock } = {};
  const key = { provider: "claude", account: "hashed", pool: "subscription" };
  const accounts = {
    claudeQuotaSnapshot: snapshot,
    codexQuotaSnapshot: () => null,
    claudeFiveHourLeft: () => 1,
    recordSeatReading: () => undefined,
    get quotaClock() {
      return holder.clock;
    },
    wallRows: (agent: string) => (agent === "claude" && holder.clock ? { key, rows: holder.clock.windows().filter((r) => r.provider === "claude") } : null)
  } as unknown as AccountsService;
  const claude = fakeTurn(async (input, n) => {
    const out = await o.claudeTurn.turn(input);
    if (out.errors.length) {
      used = 1;
      if (o.reportReset !== false) holder.clock?.observe(key, snapshot().windows, time);
    }
    void n;
    return out;
  });
  const service = new AutoRunService({
    repoDir,
    stateDir,
    agyBin: "agy",
    db,
    runs: new RunManager(),
    shell: fakeShell({ numstat }).shell,
    agentTurn: fakeTurn(writes()).turn,
    ciPollMs: 5,
    changeThrottleMs: 0,
    qaSweep: false,
    accounts,
    now: () => new Date(time),
    push: { send: async (m: PushMessage) => void pushes.push(m) } as never,
    claudeLane: { configured: () => true, available: async () => true, turn: claude.turn },
    ...(o.codexLane ? { codexLane: o.codexLane } : {}),
    ensureWorkspace: () => db.upsertWorkspace({ id: "hub", name: "Luka Hub", path: repoDir, kind: "repo" }),
    resolveGitIdentity: async () => ({ name: "Luka", email: "luka@example.com" }),
    claudeReviewAdapter: () =>
      ({ stub: false, available: async () => true, send: async (req: { prompt: string }) => ({ agent: "claude", text: approveJson(manifestPaths(req.prompt)) }) }) as never
  });
  holder.service = service;
  if (o.clock !== false) holder.clock = db.openQuotaClock({ restart_auto_run: (job) => service.restartAfterReset(job) });
  const app = new Hono();
  registerAutoRunRoutes(app, service, { heartbeatMs: 1000 });
  cleanups.push(() => {
    vi.useRealTimers();
    holder.clock?.stop();
    db.close();
    fs.rmSync(repoDir, { recursive: true, force: true });
  });
  const call = async (method: string, url: string, body?: object) => {
    const res = await app.request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { state?: AutoRunState } };
  };
  return {
    service,
    db,
    pushes,
    call,
    clock: () => holder.clock!,
    advance: (ms: number) => {
      time += ms;
      vi.setSystemTime(time);
    },
    reset: () => (used = 0.1),
    resetAt
  };
}

describe("the seat settings", () => {
  it("lists the seats in the chain's order, stores Luka's order, and refuses one that is not every seat once", async () => {
    const f = serviceFixture({ claudeTurn: fakeTurn(writes()) });
    expect(f.service.state().accounts.map((a) => a.label)).toEqual(["Claude", "A1", "A3"]);
    expect(f.service.state().codexSeat).toEqual({ available: false, on: false });
    const moved = await f.call("PUT", "/api/auto-runs/seats", { order: [1, 3, CLAUDE_SLOT, CODEX_SLOT] });
    expect(moved.status).toBe(200);
    expect(moved.body.order).toEqual([1, 3, CLAUDE_SLOT]);
    expect(moved.body.state?.accounts.map((a) => a.label)).toEqual(["A1", "A3", "Claude"]);
    const bad = await f.call("PUT", "/api/auto-runs/seats", { order: [1, 3] });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/each seat once/);
    expect(f.service.state().accounts.map((a) => a.label)).toEqual(["A1", "A3", "Claude"]);
  });

  it("the Codex switch is off by default, and turning it on needs Codex on this hub", async () => {
    const none = serviceFixture({ claudeTurn: fakeTurn(writes()) });
    const refused = await none.call("PUT", "/api/auto-runs/seats", { codex: true });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("Codex is not set up on this hub, so it cannot be a seat.");
    expect((await none.call("PUT", "/api/auto-runs/seats", { codex: "yes" })).status).toBe(400);

    const f = serviceFixture({ claudeTurn: fakeTurn(writes()), codexLane: { configured: () => true, available: async () => true, turn: fakeTurn(writes()).turn } });
    expect(f.service.state().codexSeat).toEqual({ available: true, on: false });
    expect(f.service.state().accounts.map((a) => a.label)).not.toContain("Codex");
    const on = await f.call("PUT", "/api/auto-runs/seats", { codex: true });
    expect(on.body.codexSeat).toEqual({ available: true, on: true });
    expect(on.body.state?.accounts.map((a) => a.label)).toEqual(["Claude", "A1", "A3", "Codex"]);
    const off = await f.call("PUT", "/api/auto-runs/seats", { codex: false });
    expect(off.body.state?.accounts.map((a) => a.label)).toEqual(["Claude", "A1", "A3"]);
  });
});

describe("an all-out queue", () => {
  const stranded = async (o: Parameters<typeof serviceFixture>[0]) => {
    const f = serviceFixture(o);
    const batch = await f.service.startRuns({ max: 1, noMerge: true });
    expect(batch.runs.map((r) => r.slot)).toEqual([CLAUDE_SLOT]);
    const id = batch.runs[0].id;
    await vi.waitFor(() => expect(f.service.runner.ledger.get(id)?.status).toBe("failed"));
    await vi.waitFor(() => expect(f.service.state().runs.find((r) => r.id === id)?.restart).toBeDefined());
    return { ...f, id, view: () => f.service.state().runs.find((r) => r.id === id)! };
  };

  it("leaves one restart waiting for the earliest reported reset, and starts the next run then, through every gate", async () => {
    const f = await stranded({ claudeTurn: walled() });
    const rec = f.service.runner.ledger.get(f.id)!;
    expect(rec.stranded).toMatchObject({ why: "No other seat could take over: A1 is not signed in, A3 is not signed in." });
    expect(f.view().restart).toMatchObject({ state: "waiting", slot: CLAUDE_SLOT, at: new Date(f.resetAt + 60_000).toISOString() });
    expect(f.clock().waiting("restart_auto_run")).toHaveLength(1);
    const job = f.clock().waiting("restart_auto_run")[0];
    expect(job.payload).toEqual({ runId: f.id, noMerge: true });
    expect(f.pushes.at(-1)?.body).toMatch(/Claude's limit was reached.*The hub starts the next run at/);
    // The finding went back to the queue, and the seat is paused until its reset.
    expect(f.db.findings.get(rec.finding!.id)).toMatchObject({ status: "queued" });
    expect(f.service.state().accounts[0]).toMatchObject({ label: "Claude", pauseReason: "quota" });

    // One minute after the reset: the pause is over, the window is fresh, and the job starts one run.
    f.advance(3_600_000 + 60_000);
    f.reset();
    const text = await f.service.restartAfterReset(job);
    expect(text).toMatch(/^Started F\d+ on Claude at \d\d:\d\d, after the limit reset\.$/);
    const runs = f.service.runner.ledger.runs();
    expect(runs).toHaveLength(2);
    expect(runs[1]).toMatchObject({ slot: CLAUDE_SLOT, noMerge: true });
    expect(f.pushes.at(-1)?.title).toBe("Auto runs: restarted after the reset");
    await vi.waitFor(() => expect(f.service.runner.ledger.get(runs[1].id)?.status).not.toBe("running"));
  });

  it("the restart never starts with the kill switch on, a seat still out, or today's cap used up", async () => {
    const f = await stranded({ claudeTurn: walled() });
    const job = f.clock().waiting("restart_auto_run")[0];
    // Too early: Claude is still paused and its window is still used up.
    await expect(f.service.restartAfterReset(job)).rejects.toThrow(/Claude is paused until/);
    f.advance(3_600_000 + 60_000);
    f.reset();
    f.service.setKillSwitch(true);
    await expect(f.service.restartAfterReset(job)).rejects.toThrow("The kill switch is on.");
    f.service.setKillSwitch(false);
    f.service.setCap(1);
    await expect(f.service.restartAfterReset(job)).rejects.toThrow(/today's cap of 1 is used up/);
    expect(f.service.runner.ledger.runs()).toHaveLength(1);
    expect(f.pushes.at(-1)?.title).toBe("Auto runs: not restarted after the reset");
    await expect(f.service.restartAfterReset({ ...job, payload: { nothing: true } })).rejects.toThrow("The stored restart could not be read, so nothing was started.");
  });

  it("waits for nothing when no provider reported a reset, or the hub has no clock, and says so on the run", async () => {
    const quiet = await stranded({ claudeTurn: walled(), reportReset: false });
    expect(quiet.view().restart).toEqual({ state: "none", text: "No restart is waiting. No provider has said when its limit resets." });
    expect(quiet.clock().waiting("restart_auto_run")).toHaveLength(0);
    const off = await stranded({ claudeTurn: walled(), clock: false });
    expect(off.view().restart).toEqual({ state: "none", text: "No restart is waiting. The reset clock is not running on this hub." });
  });
});
