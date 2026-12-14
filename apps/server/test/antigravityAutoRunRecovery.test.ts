import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentTurn } from "../src/autoRun/agentTurn.js";
import { CLAUDE_SLOT } from "../src/autoRun/lanes.js";
import { AutoRunner, type ClaudeLane, type Shell } from "../src/autoRun/runner.js";
import { claudeLane, fakeReviewer, fakeShell, fakeTurn, goodResult, seedFindings, writes } from "./helpers/autoRunFakes.js";

const tmpDirs: string[] = [];
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-auto-run-"));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function runnerFor(shell: Shell, agentTurn: AgentTurn, claude?: ClaudeLane) {
  const repoDir = tmp();
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(
    path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"),
    path.join(repoDir, "ops", "prompts", "autonomous-improvement.md")
  );
  const stateDir = path.join(repoDir, ".hub");
  fs.mkdirSync(path.join(stateDir, "agy-accounts", "1"), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a1@example.com" } }));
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
    findings: seedFindings(),
    qaSweep: false,
    ...(claude ? { claude } : {}),
    reviewer: fakeReviewer().reviewer
  });
}

const numstat = "12\t3\tapps/web/src/App.tsx\n";

describe("antigravity auto-runs", () => {
  it("recovers an Antigravity auto-run when result.json contains unescaped quotes instead of failing", async () => {
    const m = fakeShell({ numstat });
    const body = 'Fixed refresh after "Could not read both windows" error.';
    const agyTurn = fakeTurn((input, n) => {
      if (n === 1) {
        writes(null)(input);
        fs.writeFileSync(path.join(input.addDirs[0], "result.json"), JSON.stringify({ ...goodResult, body }).replaceAll('\\"', '"'));
        return {};
      }
      return writes({ ...goodResult, body })(input);
    });
    const rec = await runnerFor(m.shell, agyTurn.turn).runOne(1, "");

    expect(rec.status, "Antigravity auto-run recovers from malformed result.json instead of failing").toBe("merged");
    expect(agyTurn.inputs, "Antigravity auto-run gets a repair turn on the same conversation").toHaveLength(2);
    expect(agyTurn.inputs[1].conversationId).toBe("conv-1");
  });

  it("completes clean Antigravity and Claude auto-runs through the runner", async () => {
    const mAgy = fakeShell({ numstat });
    const agyTurn = fakeTurn(writes());
    const agyRec = await runnerFor(mAgy.shell, agyTurn.turn).runOne(1, "");

    const mClaude = fakeShell({ numstat });
    const claudeTurn = fakeTurn(writes());
    const claudeRec = await runnerFor(mClaude.shell, fakeTurn().turn, claudeLane(claudeTurn.turn)).runOne(CLAUDE_SLOT, "");

    expect(agyRec.status, "clean Antigravity auto-run merges").toBe("merged");
    expect(claudeRec.status, "clean Claude auto-run merges").toBe("merged");
  });
});
