import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  autoRunBranchName,
  checkDiffGuardrails,
  checkMergeReady,
  classifyPath,
  measureDiff,
  classifyPushback,
  isQuotaPushback,
  parseNumstat,
  parseRunResult,
  protectedReason,
  requiredCheckState
} from "../src/autoRun/guardrails.js";
import { AutoRunLedger } from "../src/autoRun/ledger.js";
import { fillAutoRunPrompt, formatPrContext } from "../src/autoRun/prompt.js";
import type { AgentTurn } from "../src/autoRun/agentTurn.js";
import { AutoRunner, RunnerError, type Shell } from "../src/autoRun/runner.js";
import { fakeReviewer, fakeShell, fakeTurn, pr, seedFindings, until, untilKilled, writes } from "./helpers/autoRunFakes.js";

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

  it("holds changes to the session state, ADRs, CI, env files and the guardrails themselves", () => {
    const files = ["STATE.md", "docs/state/next/calm.md", "docs/adr/0027-x.md", ".github/workflows/ci.yml", "apps/server/.env.local", "apps/server/src/autoRun/guardrails.ts", "package.json"].map(
      (p) => ({ path: p, additions: 1, deletions: 0 })
    );
    const res = checkDiffGuardrails(files, 1);
    expect(res.ok).toBe(false);
    expect(res.reasons).toHaveLength(7);
  });

  it("holds empty and oversized changes", () => {
    expect(checkDiffGuardrails([], 0).reasons).toContain("The run made no commits.");
    const big = checkDiffGuardrails([{ path: "apps/web/src/a.ts", additions: 700, deletions: 200 }], 1);
    expect(big.reasons).toEqual(["Changes 900 production lines (limit 300).", "Changes 900 lines including tests and docs (limit 600)."]);
  });

  it("classifies paths as production, test or docs (ADR 0032)", () => {
    expect(classifyPath("apps/web/src/App.tsx")).toBe("production");
    expect(classifyPath("apps/server/test/autoRunFlow.test.ts")).toBe("test");
    expect(classifyPath("apps/server/test/helpers/autoRunFakes.ts")).toBe("test");
    expect(classifyPath("packages/core/tests/fixtures/a.json")).toBe("test");
    expect(classifyPath("apps/web/src/utils/x.spec.tsx")).toBe("test");
    expect(classifyPath("docs/auto-run.md")).toBe("docs");
    expect(classifyPath("README.md")).toBe("docs");
    expect(classifyPath("apps/web/src/notes.md")).toBe("production");
    expect(classifyPath("ops/qa/shots.mjs")).toBe("production");
    expect(classifyPath("vitest.config.ts")).toBe("production");
    expect(classifyPath("apps/web/src/latest.ts")).toBe("production");
  });

  it("counts production against 300 lines and 6 files, and everything against 600 (ADR 0032)", () => {
    const prod = (n: number, lines = 10) => Array.from({ length: n }, (_, i) => ({ path: `apps/web/src/f${i}.ts`, additions: lines, deletions: 0 }));
    // 300 production lines plus 300 test lines is exactly at both limits.
    const atLimit = [...prod(6, 50), { path: "apps/web/test/a.test.ts", additions: 250, deletions: 50 }];
    expect(checkDiffGuardrails(atLimit, 1)).toEqual({ ok: true, reasons: [] });
    expect(measureDiff(atLimit)).toEqual({ lines: 600, files: 7, productionLines: 300, productionFiles: 6, testLines: 300, docsLines: 0 });
    expect(checkDiffGuardrails(prod(7), 1).reasons).toEqual(["Changes 7 production files (limit 6)."]);
    expect(checkDiffGuardrails([...prod(1, 301)], 1).reasons).toEqual(["Changes 301 production lines (limit 300)."]);
    // Tests and docs count toward the 600 even when production is small.
    const testHeavy = [...prod(1, 20), { path: "apps/server/test/x.test.ts", additions: 500, deletions: 0 }, { path: "docs/x.md", additions: 81, deletions: 0 }];
    expect(checkDiffGuardrails(testHeavy, 1).reasons).toEqual(["Changes 601 lines including tests and docs (limit 600)."]);
    // A rename counts both paths as touched production files.
    const renames = parseNumstat("1\t1\tapps/web/src/{a.ts => b.ts}\n1\t1\tapps/web/src/{c.ts => d.ts}\n1\t1\tapps/web/src/{e.ts => f.ts}\n1\t0\tapps/web/src/g.ts\n");
    expect(measureDiff(renames).productionFiles).toBe(7);
    expect(checkDiffGuardrails(renames, 1).reasons).toEqual(["Changes 7 production files (limit 6)."]);
    // 40 files stays as a backstop, whatever the kind.
    const docs = Array.from({ length: 41 }, (_, i) => ({ path: `docs/ideas/x${i}.md`, additions: 1, deletions: 0 }));
    expect(checkDiffGuardrails(docs, 1).reasons).toEqual(["Changes 41 files (limit 40)."]);
  });

  it("reads numstat including binaries and renames into a protected path", () => {
    const files = parseNumstat("3\t1\tapps/web/src/a.ts\n-\t-\tdesign/x.png\n0\t0\tdocs/{ideas => adr}/0099-x.md\n");
    expect(files.map((f) => f.path)).toEqual(["apps/web/src/a.ts", "design/x.png", "docs/ideas/0099-x.md", "docs/adr/0099-x.md"]);
    expect(checkDiffGuardrails(files, 1).ok).toBe(false);
  });
});

describe("merge gate", () => {
  const authorized = { kind: "auto-run" as const, proof: { head: "abc", audit: { ok: true } }, review: { head: "abc" } };

  it("merges only a labelled, mergeable PR with a green verify check", () => {
    expect(checkMergeReady(pr(), authorized).ok).toBe(true);
    expect(checkMergeReady(pr({ labels: [] }), authorized).reasons).toContain("The PR has no auto-run label.");
    expect(checkMergeReady(pr({ mergeable: "CONFLICTING" }), authorized).ok).toBe(false);
    expect(checkMergeReady(pr({ files: [{ path: "AGENTS.md", additions: 1, deletions: 0 }] }), authorized).ok).toBe(false);
  });

  it("Luka's own Merge needs no proof or review, and nothing else gets easier (ADR 0065)", () => {
    const luka = { kind: "luka" as const };
    expect(checkMergeReady(pr(), luka).ok).toBe(true);
    for (const over of [
      { labels: [] },
      { isDraft: true },
      { state: "CLOSED" },
      { mergeable: "CONFLICTING" },
      { baseRefName: "other" },
      { statusCheckRollup: [] },
      { statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "FAILURE" }] },
      { files: [{ path: "AGENTS.md", additions: 1, deletions: 0 }] },
      { files: [{ path: "apps/server/src/autoRun/runner.ts", additions: 1, deletions: 0 }] },
      { files: [{ path: "apps/web/src/App.tsx", additions: 5000, deletions: 0 }] }
    ]) expect(checkMergeReady(pr(over), luka).ok).toBe(false);
  });

  it("needs a proof receipt and a review approval for the PR's exact head (ADR 0032)", () => {
    expect(checkMergeReady(pr(), { ...authorized, proof: null })).toMatchObject({ ok: false, reasons: ["No valid proof receipt."], reviewPending: false });
    // A stale receipt: the head changed after the proof ran.
    expect(checkMergeReady(pr({ headRefOid: "def" }), authorized).reasons).toEqual([
      "The proof receipt is for abc, but the PR head is def.",
      "The review approved abc, but the PR head is def."
    ]);
    expect(checkMergeReady(pr({ headRefOid: "def" }), { ...authorized, proof: { head: "def", audit: { ok: true } } })).toMatchObject({ ok: false, reviewPending: true });
    // Web-affecting PRs also require a clean screenshot audit on head.
    expect(checkMergeReady(pr(), { ...authorized, proof: { head: "abc" } }).reasons).toContain("No screenshot audit on head for this web change.");
    expect(checkMergeReady(pr(), { ...authorized, proof: { head: "abc", audit: { ok: false } } }).reasons).toContain("The screenshot audit failed on head.");
    // The review runs only when everything else holds.
    expect(checkMergeReady(pr(), { ...authorized, review: null })).toMatchObject({ ok: false, reasons: ["No review approval."], reviewPending: true });
    expect(checkMergeReady(pr({ mergeable: "CONFLICTING" }), { ...authorized, review: null }).reviewPending).toBe(false);
    // Luka's own Revert needs neither.
    expect(checkMergeReady(pr(), { kind: "revert" }).ok).toBe(true);
    // Size policy on GitHub's side too.
    expect(checkMergeReady(pr({ files: [{ path: "apps/web/src/a.ts", additions: 301, deletions: 0 }] }), authorized).reasons).toContain("Changes 301 production lines (limit 300).");
  });

  it("reads the verify check state", () => {
    expect(requiredCheckState(pr({ statusCheckRollup: [] }))).toBe("missing");
    expect(requiredCheckState(pr({ statusCheckRollup: [{ name: "verify", status: "IN_PROGRESS", conclusion: null }] }))).toBe("pending");
    expect(requiredCheckState(pr({ statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "FAILURE" }] }))).toBe("failed");
    expect(checkMergeReady(pr({ statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "FAILURE" }] }), { kind: "revert" }).reasons).toContain(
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
    expect(autoRunBranchName({ type: "feat", slug: "brief-resume" }, "a3", new Date(2026, 11, 9, 9, 5))).toBe("feat/auto-brief-resume-a3-20261209-0905");
  });

  it("spots quota pushback in agy output", () => {
    expect(isQuotaPushback('{"error":"429 RESOURCE_EXHAUSTED"}')).toBe(true);
    expect(isQuotaPushback("All tests passed")).toBe(false);
  });
});

describe("prompt", () => {
  it("gives the run its finding and fills every placeholder", () => {
    const template = fs.readFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), "utf8");
    const out = fillAutoRunPrompt(template, {
      account: "A2",
      finding: {
        label: "F7",
        title: "Resume takes a scroll on the phone",
        route: "/?autoRuns=1",
        source: "luka",
        frequency: 2,
        observations: ["2026-12-09 10:00 (luka): Luka: had to scroll\nOn screen: Auto-runs", "with ``` fences"],
        invariantHint: "Resume is visible without scrolling.",
        declined: ["F3: Collapse the cards on the phone"]
      },
      context: formatPrContext([{ number: 34, title: "docs: lessons\nkit", headRefName: "docs/x" }], []),
      runDir: "/r",
      claimFile: "/r/claim.txt",
      boardFile: "/r/board.md",
      resultFile: "/r/result.json",
      proofFile: "/r/proof.json",
      pack: "- `apps/web/src/components/AutoRunSupervisor.tsx`: `Card` (read 40-120)"
    });
    expect(out).not.toMatch(/\{\{[A-Z_]+\}\}/);
    expect(out).toContain("## Where to look\n\n- `apps/web/src/components/AutoRunSupervisor.tsx`");
    expect(out).toContain("/r/proof.json");
    expect(out).toContain("## Your finding: F7");
    expect(out).toContain("**F7: Resume takes a scroll on the phone**");
    expect(out).toContain("Route: `/?autoRuns=1`");
    expect(out).toContain("On screen: Auto-runs");
    expect(out).toContain("- F3: Collapse the cards on the phone");
    expect(out).toContain("write the `decision` result (section 5) with the one question he has to answer");
    expect(out).toContain('{ "outcome": "already-fixed", "fixedBy":');
    expect(out).toContain('expect(value, "');
    // Observations can't close the evidence block early.
    expect(out).toContain("with ''' fences");
    expect(out).not.toMatch(/\blanes?\b/i);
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

function runnerFixture(shell: Shell, agentTurn: AgentTurn, extra: { dryRun?: boolean; noMerge?: boolean } = {}) {
  const repoDir = tmp();
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  fs.mkdirSync(path.join(stateDir, "agy-accounts", "1"), { recursive: true });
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
    reviewer: fakeReviewer().reviewer,
    findings: seedFindings(),
    qaSweep: false,
    ...extra
  });
}


describe("AutoRunner", () => {
  it("holds a run that edits STATE.md and never pushes it", async () => {
    const m = fakeShell({ numstat: "2\t0\tSTATE.md\n" });
    const rec = await runnerFixture(m.shell, fakeTurn(writes()).turn).runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.reasons?.[0]).toMatch(/STATE\.md/);
    expect(m.pushed()).toBe(false);
  });

  it("runs the agent on Hydrogen High under the account's own HOME, then stops before pushing in a dry run", async () => {
    const m = fakeShell({ numstat: "12\t3\tapps/web/src/App.tsx\n" });
    const agent = fakeTurn(writes());
    const runner = runnerFixture(m.shell, agent.turn, { dryRun: true });
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("held");
    expect(rec.reasons).toEqual(["Dry run: nothing pushed."]);
    const input = agent.inputs[0];
    expect([input.model, input.effort]).toEqual(["gemini-4-hydrogen", "high"]);
    expect(input.home).toBe(path.join(runner.autoRunDir, "..", "agy-accounts", "1"));
    expect(input.cwd).toBe(rec.worktree);
    expect(rec.claim).toEqual({ topic: "Resume from the brief", promise: "Today, when I open the hub, I have to scroll. After this change, I can tap once." });
    expect(rec.conversationId).toBe("conv-1");
    expect(m.calls.filter((c) => c.cmd === "npm" && c.args[0] === "run" && c.args.length === 2).map((c) => c.args[1])).toEqual(["typecheck", "lint", "test", "build"]);
    // Only the run's own folder is shared with the agent (no claims directory).
    expect(input.addDirs).toEqual([path.join(runner.autoRunDir, "runs", rec.id)]);
    expect(m.pushed()).toBe(false);
  });

  it("pauses the account for 24 h when Google pushes back", async () => {
    const m = fakeShell({ numstat: "" });
    const runner = runnerFixture(m.shell, fakeTurn(() => ({ errors: ["429 Too Many Requests: RESOURCE_EXHAUSTED"] })).turn);
    const rec = await runner.runOne(1, "");
    expect(rec.status).toBe("failed");
    expect(runner.ledger.pausedUntil(1)).not.toBeNull();
    expect(runner.ledger.pauseReason(1)).toBe("quota");
  });

  it("merges on green CI under the merge gate", async () => {
    const m = fakeShell({ numstat: "12\t3\tapps/web/src/App.tsx\n" });
    const rec = await runnerFixture(m.shell, fakeTurn(writes()).turn).runOne(1, "");
    expect(rec.status).toBe("merged");
    expect(rec.mergeCommit).toBe("feedc0de");
    expect(rec.phase).toBeUndefined();
    expect(m.calls.some((c) => c.cmd === "gh" && c.args[1] === "merge" && c.args.includes("--match-head-commit"))).toBe(true);
  });

  it("leaves a red PR for Luka instead of merging", async () => {
    const m = fakeShell({ numstat: "12\t3\tapps/web/src/App.tsx\n", ci: "failed" });
    const rec = await runnerFixture(m.shell, fakeTurn(writes()).turn).runOne(1, "");
    expect(rec.status).toBe("ready");
    expect(m.calls.some((c) => c.cmd === "gh" && c.args[1] === "merge")).toBe(false);
  });

  it("Stop while the agent works kills it, records stopped and keeps the worktree", async () => {
    const m = fakeShell({ numstat: "" });
    const runner = runnerFixture(m.shell, fakeTurn(untilKilled).turn);
    const done = runner.runOne(1, "");
    await until(() => runner.ledger.runs()[0]?.phase === "building" && runner.ledger.runs()[0]?.agentPid !== undefined);
    const id = runner.ledger.runs()[0].id;
    expect(runner.stop(id)).toBe("building");
    const rec = await done;
    expect(rec.status).toBe("stopped");
    expect(rec.reasons?.[0]).toMatch(/Stopped by Luka while the agent was working/);
    expect(rec.agentPid).toBeUndefined();
    expect(rec.worktree).toBeDefined();
    expect(m.pushed()).toBe(false);
    expect(runner.isLive(id)).toBe(false);
  });

  it("Stop during the push deletes the branch again and opens no PR", async () => {
    let releasePush!: () => void;
    const pushGate = new Promise<void>((r) => (releasePush = r));
    let pushing = false;
    const m = fakeShell({
      numstat: "12\t3\tapps/web/src/App.tsx\n",
      hold: async (cmd, args) => {
        if (cmd === "git" && args[0] === "push" && !args.includes("--delete")) {
          pushing = true;
          await pushGate;
        }
      }
    });
    const runner = runnerFixture(m.shell, fakeTurn(writes()).turn);
    const done = runner.runOne(1, "");
    await until(() => pushing);
    runner.stop(runner.ledger.runs()[0].id);
    releasePush();
    const rec = await done;
    expect(rec.status).toBe("stopped");
    expect(m.calls.some((c) => c.cmd === "git" && c.args[0] === "push" && c.args.includes("--delete"))).toBe(true);
    expect(m.calls.some((c) => c.cmd === "gh" && c.args[1] === "create")).toBe(false);
  });

  it("Stop while waiting for CI leaves the PR open and never merges", async () => {
    const m = fakeShell({ numstat: "12\t3\tapps/web/src/App.tsx\n", ci: "pending" });
    const runner = runnerFixture(m.shell, fakeTurn(writes()).turn);
    const done = runner.runOne(1, "");
    await until(() => runner.ledger.runs()[0]?.phase === "waiting-ci");
    runner.stop(runner.ledger.runs()[0].id);
    const rec = await done;
    expect(rec.status).toBe("ready");
    expect(rec.reasons?.[0]).toMatch(/before merging; the PR stays open/);
    expect(m.calls.some((c) => c.cmd === "gh" && c.args[1] === "merge")).toBe(false);
  });

  it("Stop during the merge waits for it: never half-merged", async () => {
    let releaseMerge!: () => void;
    const mergeGate = new Promise<void>((r) => (releaseMerge = r));
    let merging = false;
    const m = fakeShell({
      numstat: "12\t3\tapps/web/src/App.tsx\n",
      hold: async (cmd, args) => {
        if (cmd === "gh" && args[1] === "merge") {
          merging = true;
          await mergeGate;
        }
      }
    });
    const runner = runnerFixture(m.shell, fakeTurn(writes()).turn);
    const done = runner.runOne(1, "");
    await until(() => merging);
    expect(runner.stop(runner.ledger.runs()[0].id)).toBe("merging");
    releaseMerge();
    const rec = await done;
    expect(rec.status).toBe("merged");
    expect(rec.mergeCommit).toBe("feedc0de");
  });

  it("a live steer interrupts the agent and resumes the same conversation", async () => {
    const m = fakeShell({ numstat: "12\t3\tapps/web/src/App.tsx\n" });
    const agent = fakeTurn((input, n) => (n === 1 ? untilKilled(input) : writes()(input)));
    const runner = runnerFixture(m.shell, agent.turn, { dryRun: true });
    const done = runner.runOne(1, "");
    await until(() => agent.inputs.length === 1 && runner.ledger.runs()[0]?.conversationId === undefined && runner.ledger.runs()[0]?.agentPid !== undefined);
    const id = runner.ledger.runs()[0].id;
    expect(runner.steer(id, "Only the phone layout, please.").mode).toBe("live");
    const rec = await done;
    expect(agent.inputs).toHaveLength(2);
    expect(agent.inputs[1].conversationId).toBe("conv-1");
    expect(agent.inputs[1].prompt).toContain("Only the phone layout, please.");
    expect(rec.steers?.map((s) => s.message)).toEqual(["Only the phone layout, please."]);
    expect(rec.status).toBe("held");
  });

  it("refuses a steer once the run is publishing", async () => {
    const m = fakeShell({ numstat: "12\t3\tapps/web/src/App.tsx\n", ci: "pending" });
    const runner = runnerFixture(m.shell, fakeTurn(writes()).turn);
    const done = runner.runOne(1, "");
    await until(() => runner.ledger.runs()[0]?.phase === "waiting-ci");
    const id = runner.ledger.runs()[0].id;
    expect(() => runner.steer(id, "change it")).toThrow(RunnerError);
    runner.stop(id);
    await done;
  });

  it("steers a stopped run back to life on the same conversation", async () => {
    const m = fakeShell({ numstat: "12\t3\tapps/web/src/App.tsx\n" });
    const agent = fakeTurn((input, n) => (n === 1 ? untilKilled(input) : writes()(input)));
    const runner = runnerFixture(m.shell, agent.turn, { dryRun: true });
    const first = runner.runOne(1, "");
    await until(() => runner.ledger.runs()[0]?.agentPid !== undefined);
    const id = runner.ledger.runs()[0].id;
    runner.stop(id);
    expect((await first).status).toBe("stopped");
    const { mode, done } = runner.steer(id, "Try the smaller fix.");
    expect(mode).toBe("resumed");
    const rec = await done!;
    expect(agent.inputs[1].conversationId).toBe("conv-1");
    expect(rec.status).toBe("held");
    expect(rec.reasons).toEqual(["Dry run: nothing pushed."]);
  });

  it("marks a run whose owner died as stopped after a restart", async () => {
    const m = fakeShell({ numstat: "" });
    const runner = runnerFixture(m.shell, fakeTurn().turn);
    runner.ledger.start({ id: "a1-20261208-dead00", slot: 1, lane: "day-one" });
    runner.ledger.update("a1-20261208-dead00", { phase: "building", owner: { pid: 2 ** 22 + 12345, kind: "hub" } });
    const recovered = await runner.recoverOrphans();
    expect(recovered.map((r) => r.status)).toEqual(["stopped"]);
    expect(recovered[0].reasons?.[0]).toMatch(/restarted while it was building; nothing was pushed/);
    expect(runner.ledger.get("a1-20261208-dead00")?.phase).toBeUndefined();
  });

  it("does not trust a recycled pid that is not an auto-run process", async () => {
    const m = fakeShell({ numstat: "" });
    const runner = runnerFixture(m.shell, fakeTurn().turn);
    runner.ledger.start({ id: "a1-20261208-cli000", slot: 1, lane: "day-one" });
    runner.ledger.update("a1-20261208-cli000", { phase: "building", owner: { pid: process.ppid, kind: "cli" } });
    // The parent is alive but is not an auto-run process: a recycled pid must not keep a stale row.
    const recovered = await runner.recoverOrphans();
    expect(recovered.map((r) => r.id)).toEqual(["a1-20261208-cli000"]);
  });

  it("settles runs left ready once their PR is merged or closed on GitHub", async () => {
    const answers: Record<string, string> = { "/pull/43": "MERGED\tfeedc0de\n", "/pull/44": "CLOSED\t\n", "/pull/48": "OPEN\t\n" };
    const m = fakeShell({
      numstat: "",
      on: (cmd, args) => {
        if (cmd !== "gh" || args[1] !== "view") return undefined;
        const key = Object.keys(answers).find((k) => args[2]?.endsWith(k));
        return key ? { code: 0, stdout: answers[key] } : undefined;
      }
    });
    const runner = runnerFixture(m.shell, fakeTurn().turn);
    const runs = [["a2-20261208-merged", 43], ["a1-20261208-closed", 44], ["a3-20261208-opened", 48]] as const;
    for (const [id, n] of runs) {
      const worktree = path.join(runner.autoRunDir, "worktrees", id);
      fs.mkdirSync(worktree, { recursive: true });
      runner.ledger.start({ id, slot: 1, lane: "day-one" });
      runner.ledger.update(id, { status: "ready", prUrl: `https://github.com/kljajic-luka/luka-hub/pull/${n}`, branch: `feat/auto-x-${id}`, worktree });
    }
    const recovered = await runner.recoverOrphans();
    expect(recovered.map((r) => [r.id, r.status])).toEqual([
      ["a2-20261208-merged", "merged"],
      ["a1-20261208-closed", "stopped"]
    ]);
    expect(runner.ledger.get("a2-20261208-merged")?.mergeCommit).toBe("feedc0de");
    expect(runner.ledger.get("a2-20261208-merged")?.worktree).toBeUndefined();
    expect(runner.ledger.get("a3-20261208-opened")).toMatchObject({ status: "ready" });
    expect(fs.existsSync(path.join(runner.autoRunDir, "worktrees", "a1-20261208-closed"))).toBe(false);
    const deleted = m.calls.filter((c) => c.cmd === "git" && c.args[0] === "branch" && c.args[1] === "-D").map((c) => c.args[2]);
    expect(deleted).toContain("feat/auto-x-a2-20261208-merged");
    expect(deleted).not.toContain("feat/auto-x-a3-20261208-opened");
  });

  it("the kill switch blocks new batches", async () => {
    const m = fakeShell({ numstat: "" });
    const runner = runnerFixture(m.shell, fakeTurn().turn);
    fs.mkdirSync(runner.autoRunDir, { recursive: true });
    fs.writeFileSync(runner.stopFile, "");
    await expect(runner.startBatch([1], 3)).rejects.toThrow(/Kill switch is on/);
  });
});

describe("ledger cap and pauses", () => {
  it("stores the app's cap and validates it", () => {
    const ledger = new AutoRunLedger(path.join(tmp(), "ledger.json"));
    expect(ledger.capSetting()).toBeUndefined();
    ledger.setCap(5);
    expect(ledger.capSetting()).toBe(5);
    expect(() => ledger.setCap(16)).toThrow();
  });

  it("records who paused an account and resumes it", () => {
    const ledger = new AutoRunLedger(path.join(tmp(), "ledger.json"));
    ledger.pause(2, 2, "luka");
    expect(ledger.pauseReason(2)).toBe("luka");
    ledger.resume(2);
    expect(ledger.pausedUntil(2)).toBeNull();
  });

  it("drops the phase and agent pid once a run is final", () => {
    const ledger = new AutoRunLedger(path.join(tmp(), "ledger.json"));
    ledger.start({ id: "x", slot: 1, lane: "day-one" });
    ledger.update("x", { phase: "building", agentPid: 42 });
    const rec = ledger.update("x", { status: "stopped" });
    expect(rec?.phase).toBeUndefined();
    expect(rec?.agentPid).toBeUndefined();
    expect(rec?.finishedAt).toBeDefined();
  });

  it("protects native shells, qa, core adapters, avoids rename double-count, classifies transient 429, and notifies ledger subscribers", () => {
    expect(protectedReason("apps/mac/Sources/main.swift")).toMatch(/macOS/);
    expect(protectedReason("apps/ios/LukaHub/LukaHubApp.swift")).toMatch(/iOS/);
    expect(protectedReason("ops/qa/shots.mjs")).toMatch(/QA/);
    expect(protectedReason("apps/server/src/selfUpdate.ts")).toMatch(/infrastructure/);
    expect(protectedReason("packages/core/src/adapters/claudeCodeAdapter.ts")).toMatch(/adapters/);

    const renamed = parseNumstat("10\t5\tapps/web/src/{old.ts => new.ts}\n");
    expect(renamed.reduce((sum, f) => sum + f.additions + f.deletions, 0)).toBe(15);

    expect(classifyPushback("HTTP 429 Too Many Requests")).toBe("transient");
    expect(classifyPushback("429 RESOURCE_EXHAUSTED quota exceeded")).toBe("quota");
    expect(classifyPushback("ok")).toBeNull();

    const ledger = new AutoRunLedger(path.join(tmp(), "sub-ledger.json"));
    let notified = 0;
    const unsub = ledger.subscribe(() => {
      notified += 1;
    });
    ledger.start({ id: "r1", slot: 1, lane: "day-one" });
    expect(notified).toBe(1);
    unsub();
    ledger.update("r1", { status: "held" });
    expect(notified).toBe(1);
  });
});
