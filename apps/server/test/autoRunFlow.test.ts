import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentTurn } from "../src/autoRun/agentTurn.js";
import { SIZE_LIMITS } from "../src/autoRun/guardrails.js";
import { CLAUDE_SLOT } from "../src/autoRun/lanes.js";
import { buildRepairPrompt, clipWords, parseClaim, renderBoard, repairSummary } from "../src/autoRun/prompt.js";
import { AutoRunner, MAX_REPAIRS, failedTestFiles, isBehindMain, outputTail, type ClaudeLane, type Shell } from "../src/autoRun/runner.js";
import type { Reviewer } from "../src/autoRun/review.js";
import type { FindingStore } from "../src/autoRun/findings.js";
import { HubDatabase } from "../src/db.js";
import { approveJson, claudeLane, defaultQaShots, defaultVitest, fakeReviewer, fakeShell, fakeTurn, findingInput, goodProof, goodQaProof, goodResult, manifestPaths, pr, seedFindings, vitestReport, writes } from "./helpers/autoRunFakes.js";

/** ADR 0028: merge train, repair turns, the board, isolated dependencies. */

const tmpDirs: string[] = [];
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-flow-"));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function fixture(
  shell: Shell,
  agentTurn: AgentTurn,
  extra: {
    dryRun?: boolean;
    slots?: number[];
    onBatchDone?: (id: string, n: number) => void;
    reviewer?: Reviewer | null;
    ciTimeoutMs?: number;
    /** The finding queue; three queued findings by default. */
    findings?: FindingStore;
    qaSweep?: boolean;
    claude?: ClaudeLane;
  } = {}
) {
  const repoDir = tmp();
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  const slots = extra.slots ?? [1];
  for (const n of slots) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: Object.fromEntries(slots.map((n) => [String(n), `a${n}@example.com`])) }));
  return new AutoRunner({
    repoDir,
    stateDir,
    agyBin: "agy",
    gitIdentity: { name: "Luka", email: "luka@example.com" },
    shell,
    agentTurn,
    ciPollMs: 5,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    owner: "hub",
    findings: extra.findings ?? seedFindings(),
    qaSweep: extra.qaSweep ?? false,
    ...(extra.claude ? { claude: extra.claude } : {}),
    ...(extra.reviewer === null ? {} : { reviewer: extra.reviewer ?? fakeReviewer().reviewer }),
    ...(extra.ciTimeoutMs ? { ciTimeoutMs: extra.ciTimeoutMs } : {}),
    ...(extra.dryRun ? { dryRun: true } : {}),
    ...(extra.onBatchDone ? { hooks: { onBatchDone: (id, runs) => extra.onBatchDone?.(id, runs.length) } } : {})
  });
}

const numstat = "12\t3\tapps/web/src/App.tsx\n";
const checkRuns = (m: ReturnType<typeof fakeShell>) => m.calls.filter((c) => c.cmd === "npm" && c.args[0] === "run" && c.args.length === 2).map((c) => c.args[1]);

describe("merge train", () => {
  it("rebases when main is not in HEAD, even if another fetch already moved the shared ref, and checks once", async () => {
    const m = fakeShell({
      numstat,
      on: (cmd, args) => (cmd === "git" && args[0] === "merge-base" && args[1] === "--is-ancestor" ? { code: 1 } : undefined)
    });
    const rec = await fixture(m.shell, fakeTurn(writes()).turn).runOne(1, "");
    expect(rec.status).toBe("merged");
    const rebases = m.calls.filter((c) => c.cmd === "git" && c.args.includes("rebase") && !c.args.includes("--abort"));
    expect(rebases.length).toBeGreaterThanOrEqual(1);
    expect(rebases[0].args).toEqual(expect.arrayContaining(["-c", "user.email=luka@example.com", "--autostash", "origin/main"]));
    // The rebase happens before the first check pass; publishing doesn't repeat an unchanged pass.
    const firstRebase = m.calls.indexOf(rebases[0]);
    const firstCheck = m.calls.findIndex((c) => c.cmd === "npm" && c.args[1] === "typecheck");
    expect(firstRebase).toBeLessThan(firstCheck);
  });

  it("checks once when main did not move", async () => {
    const m = fakeShell({ numstat });
    const rec = await fixture(m.shell, fakeTurn(writes()).turn).runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(checkRuns(m)).toEqual(["typecheck", "lint", "test", "build"]);
  });

  it("retries when GitHub says the branch is behind: rebases, force-pushes with lease and merges", async () => {
    let merges = 0;
    const m = fakeShell({
      numstat,
      on: (cmd, args) => {
        if (cmd === "gh" && args[1] === "merge" && ++merges === 1) {
          return { code: 1, stderr: "X Pull request #43 is not mergeable: the head branch is not up to date with the base branch." };
        }
        return undefined;
      }
    });
    const rec = await fixture(m.shell, fakeTurn(writes()).turn).runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(merges).toBe(2);
    const pushes = m.calls.filter((c) => c.cmd === "git" && c.args[0] === "push" && !c.args.includes("--delete"));
    expect(pushes).toHaveLength(2);
    expect(pushes[1].args).toContain("--force-with-lease");
    // One PR, reused.
    expect(m.calls.filter((c) => c.cmd === "gh" && c.args[1] === "create")).toHaveLength(1);
  });

  it("knows GitHub's 'behind main' refusals", () => {
    expect(isBehindMain("the head branch is not up to date with the base branch")).toBe(true);
    expect(isBehindMain("Required status check \"verify\" is failing")).toBe(false);
  });
});

describe("repair turns", () => {
  it("recovers an Antigravity run whose result JSON contains unescaped quotes", async () => {
    const m = fakeShell({ numstat });
    const body = 'The Usage panel said "Loading usage".\n\nChecked the refresh.';
    const agent = fakeTurn((input, n) => {
      if (n === 1) {
        writes(null)(input);
        fs.writeFileSync(path.join(input.addDirs[0], "result.json"), JSON.stringify({ ...goodResult, body }).replaceAll('\\"', '"'));
        return {};
      }
      return writes({ ...goodResult, body })(input);
    });
    const rec = await fixture(m.shell, agent.turn, { dryRun: true }).runOne(1, "");

    expect(rec.reasons).toEqual(["Dry run: nothing pushed."]);
    expect(agent.inputs).toHaveLength(2);
    expect(agent.inputs[1].conversationId).toBe("conv-1");
    expect(agent.inputs[1].cwd).toBe(agent.inputs[0].cwd);
    expect(agent.inputs[1].prompt).toContain("JSON.stringify");
    expect(rec.proof?.status).toBe("proved");
    expect(checkRuns(m)).toEqual(["typecheck", "lint", "test", "build"]);
    expect(m.pushed()).toBe(false);
  });

  it("holds an Antigravity run when its result is still invalid after one repair", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn((input) => {
      fs.writeFileSync(path.join(input.addDirs[0], "result.json"), "{");
      return {};
    });
    const rec = await fixture(m.shell, agent.turn).runOne(1, "");

    expect(agent.inputs).toHaveLength(2);
    expect(rec.status).toBe("held");
    expect(rec.reasons).toEqual(["The result file contains invalid JSON.", "The result file was still invalid after one repair."]);
    expect(checkRuns(m)).toEqual([]);
    expect(m.pushed()).toBe(false);
  });

  it("unwraps a single markdown code fence around result.json, sends parse details on invalid JSON, and repairs a missing result when conversationId exists", async () => {
    const m = fakeShell({ numstat });
    // 1. Single markdown fence around valid JSON succeeds without a repair turn.
    const fencedAgent = fakeTurn((input) => {
      const out = writes()(input);
      const raw = fs.readFileSync(path.join(input.addDirs[0], "result.json"), "utf8");
      fs.writeFileSync(path.join(input.addDirs[0], "result.json"), `\uFEFF\`\`\`json\n${raw}\n\`\`\``);
      return out;
    });
    const rFenced = await fixture(m.shell, fencedAgent.turn, { dryRun: true }).runOne(1, "");
    expect(fencedAgent.inputs).toHaveLength(1);
    expect(rFenced.proof?.status).toBe("proved");

    // 2. Invalid JSON sends parser details in the repair prompt.
    let nInvalid = 0;
    const brokenThenFixed = fakeTurn((input) => {
      nInvalid += 1;
      if (nInvalid === 1) {
        fs.writeFileSync(path.join(input.addDirs[0], "result.json"), '{"type":"fix","body":"bad "quote" here"}');
        return { conversationId: "conv-json-1" };
      }
      return writes()(input);
    });
    const rInvalid = await fixture(m.shell, brokenThenFixed.turn, { dryRun: true }).runOne(1, "");
    expect(brokenThenFixed.inputs).toHaveLength(2);
    expect(brokenThenFixed.inputs[1].prompt).toMatch(/JSON|Unexpected|quote/i);
    expect(rInvalid.proof?.status).toBe("proved");

    // 3. Clean finish with missing result.json and a conversationId triggers 1 result repair turn.
    let nMissing = 0;
    const missingThenFixed = fakeTurn((input) => {
      nMissing += 1;
      if (nMissing === 1) return { conversationId: "conv-miss-1" };
      return writes()(input);
    });
    const rMissing = await fixture(m.shell, missingThenFixed.turn, { dryRun: true }).runOne(1, "");
    expect(missingThenFixed.inputs).toHaveLength(2);
    expect(rMissing.proof?.status).toBe("proved");
  });

  it("sends a conflict back to the same conversation, then merges", async () => {
    let rebased = false;
    const m = fakeShell({
      numstat,
      on: (cmd, args) => {
        if (cmd !== "git") return undefined;
        if (args[0] === "merge-base" && args[1] === "--is-ancestor") return { code: rebased ? 0 : 1 };
        if (args.includes("rebase") && !args.includes("--abort")) return { code: 1, stderr: "CONFLICT (content)" };
        if (args[0] === "diff" && args.includes("--diff-filter=U")) return { code: 0, stdout: "apps/web/src/App.tsx\n" };
        return undefined;
      }
    });
    const agent = fakeTurn((input, n) => {
      if (n === 2) rebased = true; // the agent ran `git rebase origin/main` and resolved it
      return writes()(input);
    });
    const runner = fixture(m.shell, agent.turn);
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(agent.inputs).toHaveLength(2);
    expect(agent.inputs[1].conversationId).toBe("conv-1");
    expect(agent.inputs[1].prompt).toMatch(/git rebase origin\/main/);
    expect(agent.inputs[1].prompt).toContain("- apps/web/src/App.tsx");
    expect(rec.repairs).toHaveLength(1);
    expect(rec.repairs?.[0]).toMatchObject({ kind: "conflict", summary: "Resolving conflicts with main in App.tsx" });
    expect(rec.repairs?.[0].endedAt).toBeDefined();
    expect(m.calls.some((c) => c.cmd === "git" && c.args.includes("--abort"))).toBe(true);
  });

  it("sends a red check back with the tail of its output", async () => {
    let lintRuns = 0;
    const m = fakeShell({
      numstat,
      on: (cmd, args) => (cmd === "npm" && args[1] === "lint" && ++lintRuns === 1 ? { code: 1, stdout: "\u001b[31msrc/a.ts:3:1 error no-unused-vars\u001b[0m\n" } : undefined)
    });
    const agent = fakeTurn(writes());
    const rec = await fixture(m.shell, agent.turn).runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(agent.inputs[1].prompt).toContain("src/a.ts:3:1 error no-unused-vars");
    expect(agent.inputs[1].prompt).not.toContain("\u001b[");
    expect(rec.repairs?.map((r) => r.kind)).toEqual(["checks"]);
  });

  it("a test file that is red only because the Mac is busy gets one more run, alone; a real red still goes back", async () => {
    const red = "\u001b[31m FAIL \u001b[39m apps/server/test/changesRoutes.test.ts > history > gate\nTestTimeoutError: Test timed out in 5000ms.\n FAIL  apps/web/test/a.test.tsx > b\n FAIL  apps/web/test/a.test.tsx > c\n";
    const run = async (aloneCode: number) => {
      let tests = 0;
      const m = fakeShell({
        numstat,
        on: (cmd, args) => {
          if (cmd === "npm" && args[1] === "test" && ++tests === 1) return { code: 1, stdout: red };
          if (cmd === "npx" && args.includes("vitest") && args.includes("apps/web/test/a.test.tsx")) return { code: aloneCode, stdout: "" };
          return undefined;
        }
      });
      const rec = await fixture(m.shell, fakeTurn(writes()).turn).runOne(1, "");
      return { rec, alone: m.calls.filter((c) => c.cmd === "npx" && c.args.includes("apps/web/test/a.test.tsx")) };
    };
    const busy = await run(0);
    expect(busy.alone.map((c) => c.args)).toEqual([["--no-install", "vitest", "run", "apps/server/test/changesRoutes.test.ts", "apps/web/test/a.test.tsx"]]);
    expect(busy.rec.repairs ?? []).toEqual([]);
    expect(busy.rec.status).toBe("merged");
    const real = await run(1);
    expect(real.rec.repairs?.map((r) => r.kind)).toEqual(["checks"]);
    // A run that broke in another way names no file it could try again.
    expect(failedTestFiles("Error: Cannot find module vitest")).toEqual([]);
    expect(failedTestFiles(`${red}⎯⎯ Unhandled Errors ⎯⎯\n`)).toEqual([]);
  });

  it("holds the run once the repair turns are used up, with the reason", async () => {
    const m = fakeShell({ numstat: "2\t0\tSTATE.md\n" });
    const agent = fakeTurn(writes());
    const rec = await fixture(m.shell, agent.turn).runOne(1, "");
    expect(rec.status).toBe("held");
    expect(agent.inputs).toHaveLength(1 + MAX_REPAIRS);
    expect(rec.reasons?.[0]).toMatch(/STATE\.md/);
    expect(rec.reasons?.at(-1)).toMatch(/after 2 repair turns/);
    expect(m.pushed()).toBe(false);
  });

  it("writes a short repair prompt and a card summary", () => {
    const prompt = buildRepairPrompt(
      { kind: "guardrails", reasons: ["Changes 340 production lines (limit 300)."] },
      { resultFile: "/r/result.json", boardFile: "/r/board.md", attempt: 1, maxAttempts: 2 }
    );
    expect(prompt).toContain("repair 1 of 2");
    expect(prompt).toContain("Changes 340 production lines (limit 300).");
    expect(prompt).toContain("at most 300 changed production lines in 6 production files, and 600 changed lines in total");
    expect(prompt).toContain("Never delete or weaken a test");
    expect(repairSummary({ kind: "conflict", reasons: [], details: "a/App.tsx\nb/server.ts\nc/git.ts" })).toBe("Resolving conflicts with main in App.tsx, server.ts and 1 more");
    expect(outputTail("a\n\n\u001b[2mb\u001b[0m\r\n", 1)).toBe("b");
  });
});

describe("isolation", () => {
  it("clones node_modules when the lockfile matches and treats a cache-only folder as no install", async () => {
    const m = fakeShell({ numstat });
    const runner = fixture(m.shell, fakeTurn(writes()).turn, { dryRun: true });
    const repoDir = path.dirname(runner.autoRunDir).replace(/\/\.hub$/, "");
    fs.writeFileSync(path.join(repoDir, "package-lock.json"), '{"lockfileVersion":3}');
    fs.mkdirSync(path.join(repoDir, "node_modules"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "node_modules", ".package-lock.json"), "{}");
    const wt = tmp();
    fs.writeFileSync(path.join(wt, "package-lock.json"), '{"lockfileVersion":3}');
    fs.mkdirSync(path.join(wt, "node_modules", ".vite"), { recursive: true });
    const res = await runner.prepareDeps(wt, tmp());
    expect(res.ok).toBe(true);
    if (process.platform === "darwin") {
      expect(res.how).toBe("cloned");
      expect(m.calls.some((c) => c.cmd === "cp" && c.args.join(" ") === `-c -R ${path.join(repoDir, "node_modules")} ${path.join(wt, "node_modules")}`)).toBe(true);
      expect(fs.existsSync(path.join(wt, "node_modules", ".vite"))).toBe(false);
    } else {
      expect(res.how).toBe("installed");
    }
    expect(m.calls.some((c) => c.cmd === "npm" && c.args.join(" ") === "run build -w @luka-ai-hub/core")).toBe(true);
  });

  it("installs with npm ci when the lockfile differs", async () => {
    const m = fakeShell({ numstat });
    const runner = fixture(m.shell, fakeTurn().turn);
    const wt = tmp();
    fs.writeFileSync(path.join(wt, "package-lock.json"), '{"other":true}');
    const res = await runner.prepareDeps(wt, tmp());
    expect(res).toMatchObject({ ok: true, how: "installed" });
    expect(m.calls.some((c) => c.cmd === "npm" && c.args[0] === "ci" && c.args.includes("--include=dev"))).toBe(true);
    // Installed once: a second call finds the install marker.
    expect((await runner.prepareDeps(wt, tmp())).how).toBe("ready");
  });

  it("diffs against the merge base and counts new files against the budget", async () => {
    const wt = tmp();
    fs.writeFileSync(path.join(wt, "new.ts"), "a\nb\nc\n");
    fs.mkdirSync(path.join(wt, "test"));
    fs.writeFileSync(path.join(wt, "test", "new.test.ts"), "x\ny\n");
    const m = fakeShell({
      numstat,
      on: (cmd, args) => {
        if (cmd === "git" && args[0] === "merge-base" && args[1] === "origin/main") return { code: 0, stdout: "fork\n" };
        if (cmd === "git" && args[0] === "ls-files") return { code: 0, stdout: "new.ts\ntest/new.test.ts\n" };
        return undefined;
      }
    });
    const runner = fixture(m.shell, fakeTurn().turn);
    expect(await runner.diffStat(wt)).toEqual({ files: ["apps/web/src/App.tsx", "new.ts", "test/new.test.ts"], lines: 20, productionLines: 18, productionFiles: 2 });
    expect(m.calls.some((c) => c.cmd === "git" && c.args.join(" ") === "diff --numstat fork")).toBe(true);
  });

  it("keeps the claim and the board in the run's own folder", async () => {
    const m = fakeShell({ numstat });
    const runner = fixture(m.shell, fakeTurn(writes()).turn, { dryRun: true });
    const rec = await runner.runOne(1, "");
    const runDir = path.join(runner.autoRunDir, "runs", rec.id);
    expect(fs.readFileSync(path.join(runDir, "claim.txt"), "utf8")).toMatch(/^Resume from the brief/);
    expect(fs.readFileSync(path.join(runDir, "board.md"), "utf8")).toMatch(/# Board for A1/);
    expect(fs.existsSync(path.join(runner.autoRunDir, "claims"))).toBe(false);
    expect(fs.readFileSync(path.join(runDir, "prompt.md"), "utf8")).toContain(path.join(runDir, "board.md"));
  });
});

describe("batches", () => {
  it("a start while runs are working joins their batch: one summary", async () => {
    const summaries: [string, number][] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const m = fakeShell({ numstat });
    const agent = fakeTurn(async (input) => {
      await gate;
      return writes()(input);
    });
    const runner = fixture(m.shell, agent.turn, { dryRun: true, slots: [1, 3], onBatchDone: (id, n) => summaries.push([id, n]) });
    const first = await runner.startBatch([1], 3);
    const second = await runner.startBatch([3], 3);
    expect(second.batchId).toBe(first.batchId);
    release();
    await Promise.all([first.done, second.done]);
    await new Promise((r) => setTimeout(r, 10));
    expect(summaries).toEqual([[first.batchId, 2]]);
  });
});

describe("words", () => {
  it("clips titles at a word boundary", () => {
    const long = "On the phone: unclip 320 px headers and review sheets, and bring verdict, diff, and resume controls up to 44 pt touch targets.";
    const out = clipWords(long, 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out.endsWith("…")).toBe(true);
    expect(long.startsWith(out.slice(0, -1))).toBe(true);
    expect(out).not.toMatch(/\s…$/);
    expect(long.charAt(out.length - 1)).toMatch(/[\s,]/);
    expect(clipWords("short", 100)).toBe("short");
    expect(parseClaim(`Topic\n${"word ".repeat(120)}`)?.promise?.endsWith("word…")).toBe(true);
  });

  it("renders the board with others' work and the budget", () => {
    const text = renderBoard({
      self: { id: "a1", slot: 1, finding: "F4 Resume takes a scroll", status: "running" },
      others: [
        { id: "a2", slot: 2, finding: "F2 Proposals hide on Home", status: "running", phase: "building", claim: { topic: "Pending proposals on Home", promise: "Today..." }, filesTouched: ["apps/web/src/App.tsx"] },
        { id: "a1-old", slot: 1, status: "held", title: goodResult.title, reasons: ["Conflicts with what merged meanwhile; rebase aborted."] }
      ],
      diff: { lines: 420, files: 9, productionLines: 250, productionFiles: 3 },
      limits: SIZE_LIMITS,
      at: new Date(2026, 11, 8, 17, 5)
    });
    expect(text).toContain("250 of 300 production lines in 3 of 6 production files; 420 of 600 lines and 9 of 40 files in total");
    expect(text).toContain("close to the limit");
    expect(text).toContain("Never delete tests");
    expect(text).toContain("Your finding: F4 Resume takes a scroll. Stay on it.");
    expect(text).toContain("- A2, building: F2 Proposals hide on Home (topic: Pending proposals on Home)");
    expect(text).toContain("Editing: apps/web/src/App.tsx");
    expect(text).toContain("- A1, held: Resume from the brief (Conflicts with what merged meanwhile; rebase aborted)");
  });
});

describe("merge gate: proof and review (ADR 0032)", () => {
  const merges = (m: ReturnType<typeof fakeShell>) => m.calls.filter((c) => c.cmd === "gh" && c.args[1] === "merge");
  const prBody = (runner: AutoRunner, id: string) => fs.readFileSync(path.join(runner.autoRunDir, "runs", id, "pr-body.md"), "utf8");

  it("red then green merges, with the receipt on the ledger and a Proof section in the PR", async () => {
    const m = fakeShell({ numstat });
    const review = fakeReviewer();
    const runner = fixture(m.shell, fakeTurn(writes()).turn, { reviewer: review.reviewer });
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(rec.proof).toMatchObject({ status: "proved", receipt: { kind: "vitest", base: "base", head: "abc", redCommit: "red1" } });
    expect(rec.review).toMatchObject({ status: "approved", head: "abc", approval: { head: "abc", coveredFiles: ["apps/web/src/App.tsx"] } });
    expect(merges(m)[0].args).toEqual(expect.arrayContaining(["--match-head-commit", "abc"]));
    expect(prBody(runner, rec.id)).toMatch(/## Proof\n\nOpening the brief resumes the last thread in one tap\.\n\n- Failed before: `brief > resumes in one tap` \(AssertionError: expected 2 to be 1/);
    expect(fs.existsSync(path.join(runner.autoRunDir, "runs", rec.id, "proof", "proof-receipt.json"))).toBe(true);
    // The proof ran on two clean checkouts, never in the run's worktree.
    const trees = m.calls.filter((c) => c.cmd === "npx").map((c) => path.basename(c.cwd));
    expect(trees).toEqual(["base", "head"]);
    expect(review.prompts).toHaveLength(1);
  });

  it("a change with a protected file is never sent to a reviewer: the PR waits for Luka", async () => {
    const m = fakeShell({
      numstat,
      on: (cmd, args) => (cmd === "git" && args[0] === "diff" && args.includes("--name-only")
        ? { code: 0, stdout: "apps/web/src/App.tsx\0secrets/token.txt\0" }
        : undefined)
    });
    const review = fakeReviewer();
    const rec = await fixture(m.shell, fakeTurn(writes()).turn, { reviewer: review.reviewer }).runOne(1, "");
    expect(rec).toMatchObject({
      status: "ready",
      reasons: ["Review did not run: the change includes a protected file (secrets/token.txt), which is never sent to a reviewer."]
    });
    expect(review.prompts).toHaveLength(0);
    expect(m.calls.some((c) => c.args.includes("--no-ext-diff") || c.args[0] === "show")).toBe(false);
    expect(merges(m)).toHaveLength(0);
  });

  it("a proof that already passes on the base is not eligible: the PR waits for Luka", async () => {
    const m = fakeShell({ numstat, vitest: () => defaultVitest("head") });
    const runner = fixture(m.shell, fakeTurn(writes()).turn);
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("ready");
    expect(rec.proof?.status).toBe("passes-on-base");
    expect(rec.reasons?.[0]).toMatch(/^No valid proof, so it does not merge on its own: The proof already passes on main/);
    expect(merges(m)).toHaveLength(0);
    expect(prBody(runner, rec.id)).toMatch(/## Proof\n\nNone, so this PR waits for Luka: The proof already passes on main/);
  });

  it("an INVALID red (the test file does not load on the base) never merges", async () => {
    const m = fakeShell({ numstat, vitest: (tree) => (tree === "base" ? vitestReport([], { [goodProof.files[0]]: "Cannot find module '../src/briefResume.js'" }) : defaultVitest("head")) });
    const rec = await fixture(m.shell, fakeTurn(writes()).turn).runOne(1, "");
    expect(rec.status).toBe("ready");
    expect(rec.proof).toMatchObject({ status: "invalid", reason: expect.stringContaining("did not load: Cannot find module") });
    expect(merges(m)).toHaveLength(0);
  });

  it("no proof.json, or a problem no test can express, opens the PR for Luka without merging", async () => {
    for (const [proof, status, reason] of [
      [null, "none", /wrote no proof\.json/],
      [{ untestable: "Only a screenshot shows the clipped header." }, "untestable", /no test can express this/]
    ] as const) {
      const m = fakeShell({ numstat });
      const rec = await fixture(m.shell, fakeTurn(writes(goodResult, proof)).turn).runOne(1, "");
      expect(rec.status).toBe("ready");
      expect(rec.proof?.status).toBe(status);
      expect(rec.reasons?.[0]).toMatch(reason);
      expect(m.calls.some((c) => c.cmd === "gh" && c.args[1] === "create")).toBe(true);
      expect(merges(m)).toHaveLength(0);
    }
  });

  it("an edited proof file goes back as a repair, and is held when it stays edited", async () => {
    const m = fakeShell({ numstat, headBlob: () => "edited" });
    const agent = fakeTurn(writes());
    const rec = await fixture(m.shell, agent.turn).runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.repairs?.map((r) => r.kind)).toEqual(["proof", "proof"]);
    expect(agent.inputs[1].prompt).toMatch(/proof files are frozen since your red commit/);
    expect(agent.inputs[1].prompt).toContain("git checkout red1 -- apps/web/test/briefResume.test.ts");
    expect(rec.reasons?.[0]).toMatch(/A proof file changed after the red commit/);
    expect(m.pushed()).toBe(false);
  });

  it("a review that errors, times out, answers bad JSON, misses a file or is inconclusive leaves the PR ready", async () => {
    const cases: [Parameters<typeof fakeReviewer>[0], RegExp][] = [
      [() => ({ error: "claude exited 1" }), /reviewer failed: claude exited 1/],
      [() => ({ timedOut: true }), /timed out/],
      [() => ({ text: "Looks fine to me." }), /invalid verdict/],
      [() => ({ text: approveJson([]) }), /missing coverage: apps\/web\/src\/App\.tsx/],
      [(p) => ({ text: approveJson(manifestPaths(p)).replace('"approve"', '"inconclusive"') }), /inconclusive/]
    ];
    for (const [reply, why] of cases) {
      const m = fakeShell({ numstat });
      const rec = await fixture(m.shell, fakeTurn(writes()).turn, { reviewer: fakeReviewer(reply).reviewer }).runOne(1, "");
      expect(rec.status).toBe("ready");
      expect(rec.reasons?.[0]).toMatch(/^Review did not run: /);
      expect(rec.reasons?.[0]).toMatch(why);
      expect(merges(m)).toHaveLength(0);
      expect(m.calls.some((c) => c.cmd === "gh" && c.args[1] === "comment" && c.args.join(" ").includes("Review did not run"))).toBe(true);
    }
  });

  it("no reviewer at all (the CLI fallback) never merges", async () => {
    const m = fakeShell({ numstat });
    const rec = await fixture(m.shell, fakeTurn(writes()).turn, { reviewer: null }).runOne(1, "");
    expect(rec).toMatchObject({ status: "ready", reasons: ["Review did not run: no reviewer is configured here."] });
    expect(merges(m)).toHaveLength(0);
  });

  it("a blocking review goes back to the run with its findings, then merges on approval", async () => {
    const finding = { path: "apps/web/src/App.tsx", hunk: "@@ -1 +1 @@", consequence: "A second tap opens two threads.", evidence: "No guard." };
    const review = fakeReviewer((p, n) => ({
      text: n === 1 ? JSON.stringify({ verdict: "block", coveredFiles: manifestPaths(p), findings: [finding], missing: [], counterexampleChecked: "Double tap." }) : approveJson(manifestPaths(p))
    }));
    const agent = fakeTurn(writes());
    const rec = await fixture(m0().shell, agent.turn, { reviewer: review.reviewer }).runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(rec.repairs?.map((r) => r.kind)).toEqual(["review"]);
    expect(agent.inputs[1].prompt).toContain("Consequence: A second tap opens two threads.");
    expect(review.prompts).toHaveLength(2);
  });

  it("main already passes the proof after a rebase: closed as already satisfied, not merged, no credit", async () => {
    // First pass: main is in HEAD at `base`. Then GitHub says the branch is behind; the
    // rebase moves it onto `base2`, where the proof passes: another change fixed it.
    let moved = false;
    let mergeCalls = 0;
    const m = fakeShell({
      numstat,
      vitest: (tree) => (moved ? defaultVitest("head") : defaultVitest(tree)),
      on: (cmd, args) => {
        if (cmd === "git" && args[0] === "merge-base" && args[1] === "--is-ancestor") return { code: mergeCalls > 0 && !moved ? 1 : 0 };
        if (cmd === "git" && args.includes("rebase") && !args.includes("--abort")) {
          moved = true;
          return { code: 0 };
        }
        if (cmd === "git" && args[0] === "merge-base" && args[1] === "origin/main") return { code: 0, stdout: moved ? "base2\n" : "base\n" };
        if (cmd === "gh" && args[1] === "merge" && ++mergeCalls === 1) return { code: 1, stderr: "the head branch is not up to date with the base branch" };
        return undefined;
      }
    });
    const rec = await fixture(m.shell, fakeTurn(writes()).turn).runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.proof?.status).toBe("already-satisfied");
    expect(rec.reasons?.[0]).toMatch(/^Already satisfied: Main \(base2\) already passes the proof that failed on base\. Nothing was merged and the run gets no credit\./);
    expect(mergeCalls).toBe(1);
    expect(m.calls.some((c) => c.cmd === "gh" && c.args[1] === "close" && c.args.includes("--delete-branch"))).toBe(true);
  });

  it("an oversized change is held after its repair turns, never pushed", async () => {
    const m = fakeShell({ numstat: "250\t90\tapps/web/src/App.tsx\n40\t0\tapps/web/test/briefResume.test.ts\n" });
    const agent = fakeTurn(writes());
    const rec = await fixture(m.shell, agent.turn).runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.reasons?.[0]).toBe("Changes 340 production lines (limit 300).");
    expect(agent.inputs[1].prompt).toContain("at most 300 changed production lines in 6 production files");
    expect(m.pushed()).toBe(false);
    expect(m.calls.some((c) => c.cmd === "npx")).toBe(false);
  });

  it("two runs reaching the verifier together prove one after the other", async () => {
    let active = 0;
    let most = 0;
    const order: string[] = [];
    const m = fakeShell({
      numstat,
      hold: async (cmd, _args, opts) => {
        if (cmd !== "npx") return;
        order.push(`${path.basename(path.dirname(opts.cwd))}/${path.basename(opts.cwd)}`);
        active += 1;
        most = Math.max(most, active);
        await new Promise((r) => setTimeout(r, 30));
        active -= 1;
      }
    });
    const runner = fixture(m.shell, fakeTurn(writes()).turn, { slots: [1, 3] });
    const [a, b] = await Promise.all([runner.runOne(1, ""), runner.runOne(3, "")]);
    // (The fake has one PR for both runs, so only the first can merge; the proofs are what matter here.)
    expect([a.proof?.status, b.proof?.status]).toEqual(["proved", "proved"]);
    expect(most).toBe(1);
    // Each proof runs its base and head back to back: never interleaved with the other run.
    expect(order).toHaveLength(4);
    expect(order[0].split("/")[0]).toBe(order[1].split("/")[0]);
    expect(order[2].split("/")[0]).toBe(order[3].split("/")[0]);
    expect(order[0].split("/")[0]).not.toBe(order[2].split("/")[0]);
  });

  it("a stale receipt does not authorize a merge: the PR's head is not the proved one", async () => {
    const m = fakeShell({
      numstat,
      on: (cmd, args) => (cmd === "gh" && args[1] === "view" && !args.includes("--jq") ? { code: 0, stdout: JSON.stringify(pr({ headRefOid: "zzz9999" })) } : undefined)
    });
    const rec = await fixture(m.shell, fakeTurn(writes()).turn, { ciTimeoutMs: 40 }).runOne(1, "");
    expect(rec.status).toBe("ready");
    expect(rec.reasons).toContain("The proof receipt is for abc, but the PR head is zzz9999.");
    expect(merges(m)).toHaveLength(0);
  });
});

describe("browser proofs and screenshot audit (ADR 0032, slice 4)", () => {
  const merges = (m: ReturnType<typeof fakeShell>) => m.calls.filter((c) => c.cmd === "gh" && c.args[1] === "merge");
  const qaNumstat = `10\t2\tapps/web/src/components/AutoRunSupervisor.tsx\n20\t0\t${goodQaProof.script}\n`;
  const qaRed = [goodQaProof.script];

  it("a qa-script proof runs twice on base and head, passes audit, sends audit+filenames to review, and merges", async () => {
    const m = fakeShell({ numstat: qaNumstat, redFiles: qaRed });
    const review = fakeReviewer();
    const runner = fixture(m.shell, fakeTurn(writes(goodResult, goodQaProof)).turn, { reviewer: review.reviewer });
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(rec.proof).toMatchObject({ status: "proved", receipt: { kind: "qa-script", runs: 2, audit: { ok: true } } });
    expect(review.prompts[0]).toContain("Kind: qa-script (routes: /?autoRuns=1)");
    expect(review.prompts[0]).toContain("Screenshot audit on head (/?autoRuns=1): clean");
    expect(review.prompts[0]).toContain("autoruns-1-390-dark.png");
    const shotCalls = m.calls.filter((c) => c.cmd === "node" && c.args[0] === "ops/qa/shots.mjs").map((c) => path.basename(c.cwd));
    expect(shotCalls).toEqual(["base", "base", "head", "head"]);
    expect(fs.existsSync(path.join(runner.autoRunDir, "runs", rec.id, "shots", "autoruns-1-390-dark.png"))).toBe(true);
  });

  it("qa-script negative gates: passes-on-base, INVALID, frozen-edited, flaky, audit-failed, and untestable", async () => {
    // passes on base -> ready, not merged
    const passBase = fakeShell({
      numstat: qaNumstat,
      redFiles: qaRed,
      shots: (_tree, o) => defaultQaShots("head", o.script, o.routes)
    });
    const rPass = await fixture(passBase.shell, fakeTurn(writes(goodResult, goodQaProof)).turn).runOne(1, "");
    expect(rPass.status).toBe("ready");
    expect(rPass.proof?.status).toBe("passes-on-base");
    expect(merges(passBase)).toHaveLength(0);

    // INVALID (missing selector error instead of AssertionError) -> ready
    const invalid = fakeShell({
      numstat: qaNumstat,
      redFiles: qaRed,
      shots: (tree, o) =>
        tree === "base"
          ? { scriptResult: { status: "failed", controlsPassed: goodQaProof.controls, controlFailures: [], failures: [{ kind: "error", name: "Error", message: "Timed out waiting for .nope" }] } }
          : defaultQaShots("head", o.script, o.routes)
    });
    const rInvalid = await fixture(invalid.shell, fakeTurn(writes(goodResult, goodQaProof)).turn).runOne(1, "");
    expect(rInvalid.status).toBe("ready");
    expect(rInvalid.proof?.status).toBe("invalid");
    expect(merges(invalid)).toHaveLength(0);

    // frozen script edited -> repair turns then held
    const edited = fakeShell({ numstat: qaNumstat, redFiles: qaRed, headBlob: () => "changed" });
    const rEdited = await fixture(edited.shell, fakeTurn(writes(goodResult, goodQaProof)).turn).runOne(1, "");
    expect(rEdited.status).toBe("held");
    expect(rEdited.repairs?.map((r) => r.kind)).toEqual(["proof", "proof"]);

    // flaky on head (fails run 1, passes run 2) -> repair turns then held
    const flaky = fakeShell({
      numstat: qaNumstat,
      redFiles: qaRed,
      shots: (tree, o) => (tree === "head" && o.run % 2 === 1 ? defaultQaShots("base", o.script, o.routes) : defaultQaShots(tree, o.script, o.routes))
    });
    const rFlaky = await fixture(flaky.shell, fakeTurn(writes(goodResult, goodQaProof)).turn).runOne(1, "");
    expect(rFlaky.status).toBe("held");
    expect(rFlaky.reasons?.[0]).toMatch(/Flaky proof/);

    // head audit failing -> holds PR ready with the reason
    const badAudit = fakeShell({
      numstat,
      shots: (tree) => ({ ...defaultQaShots(tree), consoleErrors: [{ route: "/", message: "ReferenceError: foo is not defined" }] })
    });
    const rAudit = await fixture(badAudit.shell, fakeTurn(writes()).turn).runOne(1, "");
    expect(rAudit.status).toBe("ready");
    expect(rAudit.proof?.status).toBe("audit-failed");
    expect(rAudit.reasons?.[0]).toMatch(/The screenshot audit failed on head.*ReferenceError: foo is not defined/);
    expect(merges(badAudit)).toHaveLength(0);

    // untestable still leaves the PR ready for Luka
    const untest = fakeShell({ numstat });
    const rUntest = await fixture(untest.shell, fakeTurn(writes(goodResult, { untestable: "Native Mac window." })).turn).runOne(1, "");
    expect(rUntest.status).toBe("ready");
    expect(rUntest.proof?.status).toBe("untestable");
    expect(merges(untest)).toHaveLength(0);
  });

  it("claims a browser finding from the queue and proves it with qa-script", async () => {
    const findings = seedFindings(0);
    findings.observe(
      findingInput(1, {
        source: "qa-kit",
        proofKind: "browser",
        invariant: "no-horizontal-overflow",
        journey: "/",
        route: "/?autoRuns=1",
        stateClass: "phone",
        title: "Page scrolls sideways on /?autoRuns=1 at phone width"
      }),
      new Date()
    );
    const m = fakeShell({ numstat: qaNumstat, redFiles: qaRed });
    // What the hub found itself never starts until Luka accepts it (ADR 0065, decision 13).
    await expect(fixture(m.shell, fakeTurn(writes(goodResult, goodQaProof)).turn, { findings }).runOne(1, "")).rejects.toThrow(/No finding is queued/);
    findings.approveAllQa(new Date());
    const rec = await fixture(m.shell, fakeTurn(writes(goodResult, goodQaProof)).turn, { findings }).runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(rec.proof?.receipt?.kind).toBe("qa-script");
    expect(findings.get(1)?.status).toBe("resolved");
  });
});

function m0() {
  return fakeShell({ numstat });
}

describe("finding queue (ADR 0032, slice 2)", () => {
  const prBody = (runner: AutoRunner, id: string) => fs.readFileSync(path.join(runner.autoRunDir, "runs", id, "pr-body.md"), "utf8");
  const worktreeAdds = (m: ReturnType<typeof fakeShell>) => m.calls.filter((c) => c.cmd === "git" && c.args[0] === "worktree" && c.args[1] === "add");

  it("an empty queue starts no run, and there is no lane to fall back to", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn(writes());
    const runner = fixture(m.shell, agent.turn, { slots: [1, 3], findings: seedFindings(0) });
    const batch = await runner.startBatch([1, 3], 3);
    expect(batch.runs).toEqual([]);
    expect(batch.skipped).toEqual(["A1: no finding is queued, so it did not start.", "A3: no finding is queued, so it did not start."]);
    expect(runner.ledger.runs()).toEqual([]);
    expect(worktreeAdds(m)).toHaveLength(0);
    expect(agent.inputs).toHaveLength(0);
    await expect(runner.runOne(1, "")).rejects.toThrow(/No finding is queued/);
  });

  it("three lanes at once claim different findings; a slot with nothing left does not start", async () => {
    const m = fakeShell({ numstat });
    const findings = seedFindings(2);
    const agent = fakeTurn(writes());
    const runner = fixture(m.shell, agent.turn, { slots: [1, 3], claude: claudeLane(agent.turn), findings, dryRun: true });
    const batch = await runner.startBatch([1, 3, CLAUDE_SLOT], 3);
    expect(batch.runs.map((r) => r.slot)).toEqual([1, 3]);
    expect(batch.skipped).toEqual(["Claude: no finding is queued, so it did not start."]);
    const ids = batch.runs.map((r) => r.finding?.id);
    expect(new Set(ids).size).toBe(2);
    // Each prompt names its own finding.
    await batch.done;
    expect(agent.inputs.map((i) => i.prompt.match(/## Your finding: (F\d+)/)?.[1]).sort()).toEqual(ids.map((id) => `F${id}`).sort());
    // A dry run gives its finding back to the queue.
    expect(findings.counts()).toMatchObject({ queued: 2, claimed: 0, building: 0 });
  });

  it("carries the finding to the ledger, the board and the PR body; merged resolves it", async () => {
    const m = fakeShell({ numstat });
    const findings = seedFindings(1);
    let board = "";
    const runner = fixture(
      m.shell,
      fakeTurn((input) => {
        board = fs.readFileSync(path.join(input.addDirs[0], "board.md"), "utf8");
        expect(findings.get(1)?.status).toBe("building");
        return writes()(input);
      }).turn,
      { findings }
    );
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(rec.finding).toEqual({ id: 1, fence: 1, title: "Resume from the brief takes a scroll (1)", route: "/" });
    expect(rec.lane).toBeUndefined();
    expect(board).toContain("Your finding: F1 Resume from the brief takes a scroll (1). Stay on it.");
    expect(prBody(runner, rec.id)).toContain("## Finding\n\nF1: Resume from the brief takes a scroll (1) (route `/`).");
    expect(m.calls.find((c) => c.cmd === "gh" && c.args[1] === "comment" && c.args.some((a) => a.startsWith("**Receipt (A1, F1)")))).toBeDefined();
    expect(findings.get(1)).toMatchObject({ status: "resolved", claimRunId: null, lastRunId: rec.id });
    // The tombstone: seeing it again adds an observation and queues nothing.
    expect(findings.observe(findingInput(1), new Date()).finding.status).toBe("resolved");
    await expect(runner.runOne(1, "")).rejects.toThrow(/No finding is queued/);
  });

  it("a merged revert tombstones the finding as reverted", async () => {
    let reverting = false;
    const m = fakeShell({
      numstat,
      on: (cmd, args) => {
        if (!reverting || cmd !== "gh") return undefined;
        if (args[1] === "create") return { code: 0, stdout: "https://github.com/kljajic-luka/luka-hub/pull/8\n" };
        if (args[1] === "view" && args.includes("--jq")) return { code: 0, stdout: "MERGED\trevc0de\n" };
        if (args[1] === "view") return { code: 0, stdout: JSON.stringify(pr({ number: 8, labels: [{ name: "auto-run" }] })) };
        return undefined;
      }
    });
    const findings = seedFindings(1);
    const runner = fixture(m.shell, fakeTurn(writes()).turn, { findings });
    const rec = await runner.runOne(1, "");
    expect(findings.get(1)?.status).toBe("resolved");
    reverting = true;
    const after = await runner.revert(rec.id);
    expect(after.revert?.status).toBe("merged");
    expect(findings.get(1)).toMatchObject({ status: "reverted" });
    expect(findings.get(1)).toMatchObject({ outcome: "Undone", end: "undone" });
  });

  it("an expired lease reclaimed by another run: the old run's token is refused before it pushes", async () => {
    const m = fakeShell({ numstat });
    const findings = seedFindings(1);
    const runner = fixture(
      m.shell,
      fakeTurn((input) => {
        // Hours later another slot finds the lease expired and claims the finding again.
        const other = findings.claim("a3-other", 3, new Date(Date.now() + 4 * 3_600_000));
        expect(other?.claim.fence).toBe(2);
        return writes()(input);
      }).turn,
      { findings }
    );
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.reasons?.[0]).toBe("F1 was claimed again by a3-other after this run's lease expired. Nothing more was pushed.");
    expect(m.pushed()).toBe(false);
    // The newer claim is untouched by the old run's end.
    expect(findings.get(1)).toMatchObject({ status: "claimed", claimRunId: "a3-other", fence: 2 });
  });

  it("the slice 1 gate still holds: no proof stays ready, and the finding waits for Luka", async () => {
    const m = fakeShell({ numstat });
    const findings = seedFindings(1);
    const rec = await fixture(m.shell, fakeTurn(writes(goodResult, null)).turn, { findings }).runOne(1, "");
    expect(rec.status).toBe("ready");
    expect(m.calls.filter((c) => c.cmd === "gh" && c.args[1] === "merge")).toHaveLength(0);
    expect(findings.get(1)).toMatchObject({ status: "needs-luka", lastRunId: rec.id });
    expect(rec.reasons?.[0]).toMatch(/^No valid proof/);
    expect(findings.get(1)).toMatchObject({ outcome: "It has no test that proves it, so the change waits for your look.", end: "pr-open" });
  });

  it("a run that breaks gives its finding back, and so does one that could not make it happen", async () => {
    const findings = seedFindings(1);
    const broke = await fixture(fakeShell({ numstat }).shell, fakeTurn(() => ({ errors: ["agy crashed"] })).turn, { findings }).runOne(1, "");
    expect(broke.status).toBe("failed");
    expect(findings.get(1)).toMatchObject({ status: "queued", attempts: 1 });
    const nothing = await fixture(fakeShell({ numstat }).shell, fakeTurn(writes({ ...goodResult, slug: "no-change" })).turn, { findings }).runOne(1, "");
    expect(nothing.status).toBe("held");
    // An old-style "no-change" is a claim without proof: a different agent gets the finding next.
    expect(nothing.end?.kind).toBe("second-opinion");
    expect(findings.get(1)).toMatchObject({ status: "queued", attempts: 2, end: "second-opinion", outcome: "Gemini could not make it happen. Another agent tries." });
  });

  it("the QA kit's sweep of main queues what it finds and skips the same main next time; a start never runs it", async () => {
    const m = fakeShell({
      numstat,
      on: (cmd, args) => {
        if (cmd === "node" && args[0] === "ops/qa/shots.mjs") {
          const out = args[args.indexOf("--out") + 1];
          fs.mkdirSync(out, { recursive: true });
          fs.writeFileSync(
            path.join(out, "shots.json"),
            JSON.stringify({
              consoleErrors: [],
              httpErrors: [{ url: "http://127.0.0.1:4100/api/threads/abc12345/messages", status: 404, type: "fetch" }],
              overflowIssues: [],
              contrastIssues: [{ route: "/", width: 390, theme: "dark", text: "Idle", ratio: 3.1 }]
            })
          );
          return { code: 0 };
        }
        if (cmd === "git" && args[0] === "rev-parse" && args[1] === "origin/main") return { code: 0, stdout: "main111\n" };
        return undefined;
      }
    });
    const findings = seedFindings(0);
    const agent = fakeTurn((input) => writes(goodResult, input.prompt.includes("F2:") ? goodQaProof : goodProof)(input));
    const runner = fixture(m.shell, agent.turn, { slots: [1, 3], findings, qaSweep: true, dryRun: true });
    const sweepTree = path.join(runner.autoRunDir, "sweep", "tree");
    const sweeps = () => m.calls.filter((c) => c.cmd === "node" && c.args[0] === "ops/qa/shots.mjs" && c.cwd === sweepTree).length;
    // Start does not wait for the sweep (agents plan, slice a): with nothing queued it starts nothing.
    expect((await runner.startBatch([1, 3], 3)).reasons.map((r) => r.code)).toEqual(["empty_queue", "empty_queue"]);
    expect(sweeps()).toBe(0);
    expect(await runner.sweepMain()).toMatchObject({ status: "done", created: 2 });
    // What the sweep found waits for Luka's Fix (ADR 0065, decision 13): a Start takes none of it.
    expect((await runner.startBatch([1, 3], 3)).runs).toHaveLength(0);
    expect(findings.approveAllQa(new Date())).toHaveLength(2);
    const batch = await runner.startBatch([1, 3], 3);
    // Both the 404 (vitest) and the contrast issue (browser/qa-script) are claimed now.
    expect(batch.runs).toHaveLength(2);
    expect(batch.runs.map((r) => r.finding?.title)).toEqual([
      "Text below WCAG AA contrast on / (dark)",
      "404 from /api/threads/:id/messages on /"
    ]);
    expect(batch.skipped).toEqual([]);
    expect(runner.lastSweep()).toMatchObject({ status: "done", sha: "main111", issues: 2, created: 2 });
    expect(findings.counts()).toMatchObject({ waitingForBrowser: 0 });
    // The sweep ran in its own detached checkout of origin/main, which is gone again.
    expect(worktreeAdds(m).some((c) => c.args.includes("--detach") && c.args.includes(sweepTree) && c.args.includes("origin/main"))).toBe(true);
    expect(m.calls.some((c) => c.cmd === "git" && c.args[0] === "worktree" && c.args[1] === "remove" && c.args.includes(sweepTree))).toBe(true);
    await batch.done;
    expect(sweeps()).toBe(1);
    await runner.sweepMain();
    expect(sweeps()).toBe(1);
  });

  it("a failed sweep is recorded with its reason and blocks nothing", async () => {
    const m = fakeShell({ numstat, on: (cmd) => (cmd === "node" ? { code: 1, stderr: "no Chrome" } : undefined) });
    const runner = fixture(m.shell, fakeTurn(writes()).turn, { qaSweep: true, dryRun: true });
    expect(await runner.sweepMain()).toMatchObject({ status: "failed", reason: expect.stringMatching(/no shots\.json \(exit 1\): no Chrome/) });
    const batch = await runner.startBatch([1], 3);
    expect(batch.runs).toHaveLength(1);
    await batch.done;
  });

  it("the command line's batch still lets the QA kit look at main first", async () => {
    const m = fakeShell({ numstat, on: (cmd) => (cmd === "node" ? { code: 1, stderr: "no Chrome" } : undefined) });
    const runner = fixture(m.shell, fakeTurn(writes()).turn, { qaSweep: true, dryRun: true });
    await runner.runAll([1], 3);
    expect(runner.lastSweep()?.status).toBe("failed");
  });

  it("a steer on a stopped run takes its finding back with a new token", async () => {
    const findings = seedFindings(1);
    const m = fakeShell({ numstat });
    let n = 0;
    const runner = fixture(
      m.shell,
      fakeTurn((input) => {
        n += 1;
        return n === 1 ? { errors: ["agy crashed"] } : writes()(input);
      }).turn,
      { findings, dryRun: true }
    );
    const first = await runner.runOne(1, "");
    expect(first.status).toBe("failed");
    expect(findings.get(1)?.status).toBe("queued");
    // The failed run had no conversation; give it one so it can be resumed.
    runner.ledger.update(first.id, { conversationId: "conv-1" });
    const { done } = runner.steer(first.id, "Try the route handler instead.");
    expect(findings.get(1)).toMatchObject({ status: "building", claimRunId: first.id, fence: 2 });
    const after = await done;
    expect(after.finding?.fence).toBe(2);
    expect(findings.get(1)?.status).toBe("queued"); // a dry run gives it back
  });

  it("records slot requests and lifecycle outcome events through AutoRunner (ADR 0032, slice 5)", async () => {
    const dir = tmp();
    const db = new HubDatabase(path.join(dir, "hub.sqlite"));
    try {
      const m = fakeShell({ numstat });
      seedFindings(1, db.findings);
      const repoDir = tmp();
      fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
      fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
      const stateDir = path.join(repoDir, ".hub");
      for (const n of [1, 3]) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
      fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a1@example.com", "3": "a3@example.com" } }));

      const runner = new AutoRunner({
        repoDir,
        stateDir,
        agyBin: "agy",
        gitIdentity: { name: "Luka", email: "luka@example.com" },
        shell: m.shell,
        agentTurn: fakeTurn(writes()).turn,
        ciPollMs: 5,
        sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
        owner: "hub",
        findings: db.findings,
        outcomes: db.outcomes,
        qaSweep: false,
        reviewer: fakeReviewer().reviewer
      });

      const batch = await runner.startBatch([1, 3], 3);
      expect(batch.runs).toHaveLength(1);
      await batch.done;
      const run = runner.ledger.get(batch.runs[0].id)!;
      expect(run.status).toBe("merged");
      const out = db.outcomes.get(run.id)!;
      expect(out).toMatchObject({ status: "merged", stage: "merged", mergeCommit: "feedc0de" });
      expect(db.outcomes.events(run.id).map((e) => e.stage)).toEqual(
        expect.arrayContaining(["selected", "reproduced", "fixed", "proved", "reviewed", "merged"])
      );
      // Slot 1 started, slot 3 hit empty queue -> both counted in requested slots.
      expect(db.outcomes.cohortSummary().slots).toMatchObject({ requested: 2, started: 1, emptyQueue: 1 });
    } finally {
      db.close();
    }
  });

  it("cleans up empty no-change worktrees while keeping worktrees with commits or uncommitted changes", async () => {
    const emptyShell = fakeShell({
      numstat: "",
      on: (cmd, args) => {
        if (cmd === "git" && args[0] === "rev-list" && args.includes("--count")) return { code: 0, stdout: "0\n" };
        if (cmd === "git" && args[0] === "status" && args.includes("--porcelain")) return { code: 0, stdout: "" };
        return undefined;
      }
    });
    const cleanRunner = fixture(emptyShell.shell, fakeTurn(writes({ ...goodResult, slug: "no-change", title: "No change", notice: "Nothing to do" }, null)).turn);
    const cleanRec = await cleanRunner.runOne(1, "");
    expect(cleanRec.status).toBe("held");
    expect(cleanRec.worktree).toBeUndefined();
    expect(emptyShell.calls.some((c) => c.cmd === "git" && c.args[0] === "worktree" && c.args[1] === "remove")).toBe(true);

    const dirtyShell = fakeShell({
      numstat: "",
      on: (cmd, args) => {
        if (cmd === "git" && args[0] === "rev-list" && args.includes("--count")) return { code: 0, stdout: "0\n" };
        if (cmd === "git" && args[0] === "status" && args.includes("--porcelain")) return { code: 0, stdout: " M apps/web/src/App.tsx\n" };
        return undefined;
      }
    });
    const dirtyRunner = fixture(dirtyShell.shell, fakeTurn(writes({ ...goodResult, slug: "no-change", title: "No change", notice: "Needs Luka" }, null)).turn);
    const dirtyRec = await dirtyRunner.runOne(1, "");
    expect(dirtyRec.status).toBe("held");
    expect(dirtyRec.worktree).toBeDefined();
  });

  it("recoverOrphans recognizes orphaned codex app-server processes via cwd even when ps omits runDir", async () => {
    const child = await import("node:child_process").then((cp) => cp.spawn("sleep", ["30"], { detached: true, stdio: "ignore" }));
    const pid = child.pid!;
    let exited = false;
    child.once("exit", () => {
      exited = true;
    });
    try {
      const m = fakeShell({
        numstat: "",
        on: (cmd, args) => {
          if (cmd === "ps" && args.includes(String(pid))) return { code: 0, stdout: "codex app-server\n" };
          if (cmd.endsWith("lsof") && args.includes(String(pid))) return { code: 0, stdout: `p${pid}\nn${wt}\n` };
          return undefined;
        }
      });
      const runner = fixture(m.shell, fakeTurn().turn);
      const wt = path.join(runner.autoRunDir, "worktrees", "codex-20261213-dead00");
      fs.mkdirSync(wt, { recursive: true });
      runner.ledger.start({ id: "codex-20261213-dead00", slot: 8 });
      runner.ledger.update("codex-20261213-dead00", { phase: "building", agentPid: pid, worktree: wt, owner: { pid: 2 ** 22 + 12345, kind: "hub" } });
      const recovered = await runner.recoverOrphans();
      expect(recovered.map((r) => r.id)).toContain("codex-20261213-dead00");
      await new Promise<void>((resolve) => {
        if (exited) return resolve();
        child.once("exit", () => resolve());
        setTimeout(resolve, 1_500);
      });
      expect(exited).toBe(true);
    } finally {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // already dead
      }
    }
  });
});
