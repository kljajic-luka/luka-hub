import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { captureGitHandoff, captureTurnEvidence, gitCursorIsAncestor, makeLivingHandoffLedger } from "../src/handoff/capture.js";
import { chooseHandoffSyncMode } from "../src/handoff/router.js";
import { BRIEF_TOKEN_LIMIT, estimateHandoffTokens, renderLivingHandoffLedger } from "../src/handoff/render.js";

const dirs: string[] = [];
async function scratch() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hub-handoff-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const cursor = {
  cliSessionId: "claude-1", lastSeenTurnSeq: 1, lastSeenMessageId: null,
  lastSeenHeadSha: null, lastSeenTreeHash: null, lastSeenBranch: "main",
  lastActiveAtMs: 0, estimatedCtxTokens: 40_000, cacheTtlSec: 3300, sessionCompacted: false
};

it("uses exact warm gate boundaries for each engine", () => {
  const input = {
    toAgent: "claude", intentMode: "continue", cursor, gitBranchChangedOrReset: false,
    nowMs: 3_300_000, onUsageCredits: false, interveningTurns: 6, deltaPatchTokens: 3000
  } as const;
  expect(chooseHandoffSyncMode(input)).toEqual({ syncMode: "resume_delta", decisionReason: "claude_warm_delta" });
  // The 40,000-token cap is gone (ADR 0057 decision 2): a large session still resumes.
  expect(chooseHandoffSyncMode({ ...input, cursor: { ...cursor, estimatedCtxTokens: 400_000 } }).syncMode).toBe("resume_delta");
  const cases: Array<[Partial<Parameters<typeof chooseHandoffSyncMode>[0]>, string]> = [
    [{ toAgent: "antigravity" }, "antigravity_requires_fresh"],
    [{ toAgent: "antigravity", nowMs: 1 }, "antigravity_requires_fresh"],
    [{ intentMode: "critique" }, "critique_requires_fresh"],
    [{ cursor: undefined }, "no_cursor_session"],
    [{ cursor: { ...cursor, sessionCompacted: true } }, "session_compacted"],
    [{ gitBranchChangedOrReset: true }, "git_branch_changed_or_reset"],
    [{ nowMs: 3_300_001 }, "cache_ttl_expired"],
    [{ onUsageCredits: true, nowMs: 270_001 }, "cache_ttl_expired"],
    [{ interveningTurns: 7 }, "too_many_intervening_turns"],
    [{ deltaPatchTokens: 3001 }, "delta_budget_exceeded"]
  ];
  for (const [patch, reason] of cases) {
    expect(chooseHandoffSyncMode({ ...input, ...patch })).toEqual({ syncMode: "fresh_ledger", decisionReason: reason });
  }
  expect(chooseHandoffSyncMode({ ...input, onUsageCredits: true, nowMs: 270_000 }).syncMode).toBe("resume_delta");

  // Codex: 1,500 seconds, and credits on the Claude account do not shorten it.
  const codex = { ...input, toAgent: "codex", cursor: { ...cursor, cliSessionId: "codex-1", cacheTtlSec: 1500 } } as const;
  expect(chooseHandoffSyncMode({ ...codex, nowMs: 1_500_000 })).toEqual({ syncMode: "resume_delta", decisionReason: "codex_warm_delta" });
  expect(chooseHandoffSyncMode({ ...codex, nowMs: 1_500_000, onUsageCredits: true }).syncMode).toBe("resume_delta");
  expect(chooseHandoffSyncMode({ ...codex, nowMs: 1_500_001 })).toEqual({ syncMode: "fresh_ledger", decisionReason: "cache_ttl_expired" });
  // A Codex cursor saved before slice b carries Claude's window; the engine's own window still rules.
  expect(chooseHandoffSyncMode({ ...codex, cursor: { ...codex.cursor, cacheTtlSec: 3300 }, nowMs: 1_500_001 }).decisionReason).toBe("cache_ttl_expired");
  for (const patch of [{ interveningTurns: 7 }, { gitBranchChangedOrReset: true }, { cursor: { ...codex.cursor, sessionCompacted: true } }]) {
    expect(chooseHandoffSyncMode({ ...codex, nowMs: 1, ...patch }).syncMode).toBe("fresh_ledger");
  }
});

it("captures committed and dirty changes, including unusual paths, and detects a reset", async () => {
  const dir = await scratch();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-b", "main");
  git("config", "user.name", "Handoff Test");
  git("config", "user.email", "handoff@example.invalid");
  await writeFile(path.join(dir, "code.ts"), "function run() {\n  return 1;\n}\n");
  git("add", ".");
  git("commit", "-m", "base");
  const base = git("rev-parse", "HEAD");
  await writeFile(path.join(dir, "code.ts"), "function run() {\n  return 2;\n}\n");
  git("commit", "-am", "change code");
  const later = git("rev-parse", "HEAD");
  await writeFile(path.join(dir, "new\tname.txt"), "untracked\n");
  const result = await captureGitHandoff(dir, base);
  expect(result.complete).toBe(true);
  expect(result.truth.commits[0]).toContain("change code");
  expect(result.truth.files).toMatchObject([
    { path: "code.ts", status: "modified", additions: 1, deletions: 1 },
    { path: "new\tname.txt", status: "added", additions: 1, deletions: 0 }
  ]);
  expect(result.patch).toContain("+untracked");
  git("revert", "--no-edit", later);
  const reverted = await captureGitHandoff(dir, base);
  expect(reverted.truth.files).toContainEqual({ path: "code.ts", status: "modified", additions: 0, deletions: 0, hunks: [] });
  expect(reverted.patch).not.toContain("+  return 2;");
  expect(await gitCursorIsAncestor(dir, result.truth, { ...cursor, lastSeenHeadSha: base })).toBe(true);
  git("reset", "--hard", base);
  const reset = await captureGitHandoff(dir);
  expect(await gitCursorIsAncestor(dir, reset.truth, { ...cursor, lastSeenHeadSha: later })).toBe(false);
});

it("keeps full failed output on disk and strips outgoing prose in Critique", async () => {
  const dir = await scratch();
  const output = "unmasked trace\n".repeat(400);
  const evidence = await captureTurnEvidence({
    dir, seq: 1, error: "Agent stopped",
    events: [{ type: "tool", agent: "claude", text: "Bash", toolStatus: "error", toolCommand: "npm test", toolExitCode: 7, rawToolOutput: output }]
  });
  expect(evidence.verification[0]?.exitCode).toBe(7);
  const artifact = evidence.verification[0]?.pointer;
  expect(artifact?.path).toMatch(/artifacts\/t0001_Bash_/);
  expect(await readFile(artifact!.path, "utf8")).toBe(output);
  const { truth } = await captureGitHandoff(undefined);
  const ledger = makeLivingHandoffLedger({ title: "Ship it", messages: [], git: truth, ...evidence });
  ledger.pinnedDecisions = ["Use SQLite verbatim"];
  ledger.recentTurns = [{ user: "review", assistant: "OUTGOING RATIONALE" }];
  const critique = renderLivingHandoffLedger(ledger, "critique");
  expect(critique).toContain("Use SQLite verbatim");
  expect(critique).toContain("exit 7");
  expect(critique).not.toMatch(/OUTGOING RATIONALE|unmasked trace|Agent stopped/);
  expect(renderLivingHandoffLedger(ledger, "unstick")).toContain("Last turn failure");
  expect(await readFile(ledger.lastError!.pointer!.path, "utf8")).toContain(output);
  ledger.pinnedDecisions.push(...Array.from({ length: 300 }, () => "Wide decisions ".repeat(12)));
  expect(estimateHandoffTokens(renderLivingHandoffLedger(ledger, "continue", "manifest.json"))).toBeLessThanOrEqual(BRIEF_TOKEN_LIMIT);
});
