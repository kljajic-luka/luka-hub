import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  autoRunBranchName,
  checkDiffGuardrails,
  checkMergeReady,
  isQuotaPushback,
  parseNumstat,
  parseRunResult,
  requiredCheckState,
  type PullRequestSnapshot
} from "../src/autoRun/guardrails.js";
import { AutoRunLedger } from "../src/autoRun/ledger.js";
import { fillAutoRunPrompt, formatPrContext, laneForSlot } from "../src/autoRun/prompt.js";
import { AutoRunner, type Shell, type ShellOptions } from "../src/autoRun/runner.js";

const tmpDirs: string[] = [];
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-"));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("diff guardrails", () => {
  it("passes a small change in app code", () => {
    const res = checkDiffGuardrails([{ path: "apps/web/src/App.tsx", additions: 40, deletions: 5 }], 2);
    expect(res).toEqual({ ok: true, reasons: [] });
  });

  it("holds changes to STATE.md, ADRs, CI, env files and the guardrails themselves", () => {
    const files = ["STATE.md", "docs/adr/0027-x.md", ".github/workflows/ci.yml", "apps/server/.env.local", "apps/server/src/autoRun/guardrails.ts", "package.json"].map(
      (p) => ({ path: p, additions: 1, deletions: 0 })
    );
    const res = checkDiffGuardrails(files, 1);
    expect(res.ok).toBe(false);
    expect(res.reasons).toHaveLength(6);
  });

  it("holds empty and oversized changes", () => {
    expect(checkDiffGuardrails([], 0).reasons).toContain("The run made no commits.");
    const big = checkDiffGuardrails([{ path: "apps/web/src/a.ts", additions: 700, deletions: 200 }], 1);
    expect(big.reasons[0]).toMatch(/900 lines/);
  });

  it("reads numstat including binaries and renames into a protected path", () => {
    const files = parseNumstat("3\t1\tapps/web/src/a.ts\n-\t-\tdesign/x.png\n0\t0\tdocs/{ideas => adr}/0099-x.md\n");
    expect(files.map((f) => f.path)).toEqual(["apps/web/src/a.ts", "design/x.png", "docs/ideas/0099-x.md", "docs/adr/0099-x.md"]);
    expect(checkDiffGuardrails(files, 1).ok).toBe(false);
  });
});

function pr(overrides: Partial<PullRequestSnapshot> = {}): PullRequestSnapshot {
  return {
    number: 40,
    state: "OPEN",
    isDraft: false,
    baseRefName: "main",
    headRefOid: "abc",
    mergeable: "MERGEABLE",
    labels: [{ name: "auto-run" }],
    files: [{ path: "apps/web/src/App.tsx", additions: 10, deletions: 2 }],
    statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "SUCCESS" }],
    ...overrides
  };
}

describe("merge gate", () => {
  it("merges only a labelled, mergeable PR with a green verify check", () => {
    expect(checkMergeReady(pr()).ok).toBe(true);
    expect(checkMergeReady(pr({ labels: [] })).reasons).toContain("The PR has no auto-run label.");
    expect(checkMergeReady(pr({ mergeable: "CONFLICTING" })).ok).toBe(false);
    expect(checkMergeReady(pr({ files: [{ path: "AGENTS.md", additions: 1, deletions: 0 }] })).ok).toBe(false);
  });

  it("reads the verify check state", () => {
    expect(requiredCheckState(pr({ statusCheckRollup: [] }))).toBe("missing");
    expect(requiredCheckState(pr({ statusCheckRollup: [{ name: "verify", status: "IN_PROGRESS", conclusion: null }] }))).toBe("pending");
    expect(requiredCheckState(pr({ statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "FAILURE" }] }))).toBe("failed");
    expect(checkMergeReady(pr({ statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "FAILURE" }] })).reasons).toContain(
      "The verify check is failed."
    );
  });
});

describe("run result and naming", () => {
  it("validates the agent's result file", () => {
    const ok = parseRunResult({ type: "fix", slug: "resume-button", title: "Resume a run in one tap", body: "## What", notice: "One tap." });
    expect(ok.result?.slug).toBe("resume-button");
    expect(parseRunResult({ type: "wip", slug: "x", title: "t", body: "b", notice: "n" }).error).toMatch(/type/);
    expect(parseRunResult({ type: "fix", slug: "Not Kebab", title: "t", body: "b", notice: "n" }).error).toMatch(/slug/);
    expect(parseRunResult(null).error).toBeDefined();
  });

  it("names the branch <type>/auto-<slug>-a<n>-<stamp>", () => {
    expect(autoRunBranchName({ type: "feat", slug: "brief-resume" }, 2, new Date(2026, 11, 9, 9, 5))).toBe("feat/auto-brief-resume-a2-20261209-0905");
  });

  it("spots quota pushback in agy output", () => {
    expect(isQuotaPushback('{"error":"429 RESOURCE_EXHAUSTED"}')).toBe(true);
    expect(isQuotaPushback("All tests passed")).toBe(false);
  });
});

describe("prompt", () => {
  it("gives each account its own lane and fills every placeholder", () => {
    expect([1, 2, 3].map((n) => laneForSlot(n).id)).toEqual(["day-one", "coming-back", "on-the-phone"]);
    const template = fs.readFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), "utf8");
    const out = fillAutoRunPrompt(template, {
      account: "A2",
      lane: laneForSlot(2),
      context: formatPrContext([{ number: 34, title: "docs: lessons\nkit", headRefName: "docs/x" }], []),
      claimsDir: "/c",
      claimFile: "/c/a2.txt",
      resultFile: "/r/result.json"
    });
    expect(out).not.toMatch(/\{\{[A-Z_]+\}\}/);
    expect(out).toContain("**Your lane: Coming back.**");
    expect(out).toContain("open #34: docs: lessons kit");
    expect(out).toContain("/r/result.json");
  });
});

describe("ledger", () => {
  it("counts today's runs against the cap and pauses an account for 24 h", () => {
    let t = new Date(2026, 11, 9, 9, 0);
    const ledger = new AutoRunLedger(path.join(tmp(), "ledger.json"), () => t);
    ledger.start({ id: "a1", slot: 1, lane: "day-one" });
    ledger.start({ id: "a2", slot: 2, lane: "coming-back" });
    expect(ledger.remainingToday(3)).toBe(1);
    ledger.start({ id: "dry", slot: 3, lane: "on-the-phone", dryRun: true });
    expect(ledger.remainingToday(3)).toBe(1);
    ledger.update("a1", { status: "merged", mergeCommit: "deadbeef" });
    expect(ledger.runs()[0].finishedAt).toBeDefined();
    ledger.pause(3);
    expect(ledger.pausedUntil(3)).not.toBeNull();
    t = new Date(2026, 11, 10, 9, 1);
    expect(ledger.pausedUntil(3)).toBeNull();
    expect(ledger.remainingToday(3)).toBe(3);
  });
});

/** A fake machine: git, npm and agy answer from a script; pushes are recorded. */
function fakeShell(opts: { numstat: string; result?: object | null; agyOutput?: string }) {
  const calls: { cmd: string; args: string[]; cwd: string }[] = [];
  const shell: Shell = async (cmd, args, o: ShellOptions) => {
    calls.push({ cmd, args, cwd: o.cwd });
    if (cmd === "agy" && args[0] === "models") return { code: 0, stdout: "gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\n", stderr: "" };
    if (cmd === "agy") {
      const prompt = args[args.length - 1];
      const resultFile = prompt.match(/write this JSON to `([^`]+)`/)?.[1];
      if (resultFile && opts.result) fs.writeFileSync(resultFile, JSON.stringify(opts.result));
      return { code: opts.result ? 0 : 1, stdout: opts.agyOutput ?? "{}", stderr: "" };
    }
    if (cmd === "git" && args[0] === "worktree" && args[1] === "add") {
      fs.mkdirSync(args[5], { recursive: true });
      fs.mkdirSync(path.join(args[5], "node_modules"));
      return { code: 0, stdout: "", stderr: "" };
    }
    if (cmd === "git" && args[0] === "rev-list") return { code: 0, stdout: "1\n", stderr: "" };
    if (cmd === "git" && args[0] === "diff") return { code: 0, stdout: opts.numstat, stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { shell, calls };
}

function runnerFixture(shell: Shell, extra: { dryRun?: boolean } = {}) {
  const repoDir = tmp();
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  fs.mkdirSync(path.join(stateDir, "agy-accounts", "1"), { recursive: true });
  return new AutoRunner({ repoDir, stateDir, agyBin: "agy", gitIdentity: { name: "Luka", email: "luka@example.com" }, shell, ...extra });
}

const goodResult = { type: "fix", slug: "brief-resume", title: "Resume from the brief", body: "## What and why\nx", notice: "One tap." };

describe("AutoRunner", () => {
  it("holds a run that edits STATE.md and never pushes it", async () => {
    const { shell, calls } = fakeShell({ numstat: "2\t0\tSTATE.md\n", result: goodResult });
    const rec = await runnerFixture(shell).runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.reasons?.[0]).toMatch(/STATE\.md/);
    expect(calls.some((c) => c.cmd === "git" && c.args[0] === "push")).toBe(false);
  });

  it("runs the agent on Hydrogen High under the account's own HOME, then stops before pushing in a dry run", async () => {
    const { shell, calls } = fakeShell({ numstat: "12\t3\tapps/web/src/App.tsx\n", result: goodResult });
    const runner = runnerFixture(shell, { dryRun: true });
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.reasons).toEqual(["Dry run: nothing pushed."]);
    const agent = calls.find((c) => c.cmd === "agy" && c.args[0] !== "models");
    expect(agent?.args.slice(0, 4)).toEqual(["--model", "gemini-4-hydrogen", "--effort", "high"]);
    expect(calls.filter((c) => c.cmd === "npm").map((c) => c.args[1])).toEqual(["typecheck", "lint", "test", "build"]);
    expect(calls.some((c) => c.args[0] === "push")).toBe(false);
  });

  it("pauses the account for 24 h when Google pushes back", async () => {
    const { shell } = fakeShell({ numstat: "", result: null, agyOutput: "Error: 429 Too Many Requests" });
    const runner = runnerFixture(shell);
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("failed");
    expect(runner.ledger.pausedUntil(1)).not.toBeNull();
  });
});
