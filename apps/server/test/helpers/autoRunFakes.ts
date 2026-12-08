import fs from "node:fs";
import path from "node:path";
import type { PullRequestSnapshot } from "../../src/autoRun/guardrails.js";
import type { AgentTurn, AgentTurnInput, AgentTurnResult } from "../../src/autoRun/agentTurn.js";
import type { Shell, ShellOptions } from "../../src/autoRun/runner.js";

/** Shared fakes for the auto-run tests: no real git remote, gh, npm or agy. */

export function pr(overrides: Partial<PullRequestSnapshot> = {}): PullRequestSnapshot {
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

/**
 * A fake machine: git, npm and gh answer from a script, and every call is recorded.
 * `hold` lets a test pause a command (a push, the CI poll, the merge) until it says so.
 */
export function fakeShell(
  o: {
    numstat: string;
    ci?: "passed" | "failed" | "pending";
    hold?: (cmd: string, args: string[]) => Promise<void> | void;
    /** Answers a call before the defaults do (undefined falls through). */
    on?: (cmd: string, args: string[], opts: ShellOptions) => { code: number; stdout?: string; stderr?: string } | undefined;
  } = { numstat: "" }
) {
  const calls: { cmd: string; args: string[]; cwd: string }[] = [];
  let merged = false;
  const snapshot = () => ({
    ...pr({ state: merged ? "MERGED" : "OPEN" }),
    statusCheckRollup:
      o.ci === "pending"
        ? [{ name: "verify", status: "IN_PROGRESS", conclusion: null }]
        : [{ name: "verify", status: "COMPLETED", conclusion: o.ci === "failed" ? "FAILURE" : "SUCCESS" }]
  });
  const shell: Shell = async (cmd, args, opts: ShellOptions) => {
    calls.push({ cmd, args, cwd: opts.cwd });
    await o.hold?.(cmd, args);
    const custom = o.on?.(cmd, args, opts);
    if (custom) return { stdout: "", stderr: "", ...custom };
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
    if (cmd === "agy" && args[0] === "models") return ok("gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\n");
    if (cmd === "git") {
      if (args[0] === "worktree" && args[1] === "add") {
        const dir = args[args.length - 2];
        fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
        return ok();
      }
      if (args[0] === "remote") return ok("https://github.com/kljajic-luka/luka-hub.git\n");
      if (args[0] === "rev-list") return ok("1\n");
      if (args[0] === "rev-parse") return ok(args.includes("HEAD") ? "abc\n" : "base\n");
      if (args[0] === "diff" && args.includes("--numstat")) return ok(o.numstat);
      return ok();
    }
    if (cmd === "npm" && args[0] === "ci") {
      fs.mkdirSync(path.join(opts.cwd, "node_modules"), { recursive: true });
      fs.writeFileSync(path.join(opts.cwd, "node_modules", ".package-lock.json"), "{}");
      return ok();
    }
    if (cmd === "gh") {
      if (args[0] === "api") return ok("kljajic-luka\n");
      if (args[0] === "pr" && args[1] === "list") return ok("[]");
      if (args[0] === "pr" && args[1] === "create") return ok("https://github.com/kljajic-luka/luka-hub/pull/7\n");
      if (args[0] === "pr" && args[1] === "merge") {
        merged = true;
        return ok();
      }
      if (args[0] === "pr" && args[1] === "view" && args.includes("--jq")) return ok(merged ? "MERGED\tfeedc0de\n" : "OPEN\t\n");
      if (args[0] === "pr" && args[1] === "view") return ok(JSON.stringify(snapshot()));
      return ok();
    }
    return ok();
  };
  return { shell, calls, pushed: () => calls.some((c) => c.cmd === "git" && c.args[0] === "push" && !c.args.includes("--delete")) };
}

export const goodResult = { type: "fix", slug: "brief-resume", title: "Resume from the brief", body: "## What and why\nx", notice: "One tap." };

/** A fake agy turn: writes the claim and the result like the real agent, or waits to be killed. */
export function fakeTurn(script: (input: AgentTurnInput, n: number) => Promise<Partial<AgentTurnResult>> | Partial<AgentTurnResult> = () => ({})) {
  const inputs: AgentTurnInput[] = [];
  const turn: AgentTurn = async (input) => {
    inputs.push(input);
    input.onProcess?.(999_999);
    const out = await script(input, inputs.length);
    input.onProcess?.(null);
    return { errors: [], aborted: false, timedOut: false, finalText: "Done.", conversationId: "conv-1", ...out };
  };
  return { turn, inputs };
}

export const writes = (result: object | null = goodResult) => (input: AgentTurnInput) => {
  const [runDir] = input.addDirs;
  fs.writeFileSync(path.join(runDir, "claim.txt"), "Resume from the brief\nToday, when I open the hub, I have to scroll. After this change, I can tap once.\n");
  if (result) fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(result));
  return {};
};

/** Resolves when the agent is killed (Stop or Steer), like agy dying on SIGTERM. */
export const untilKilled = (input: AgentTurnInput): Promise<Partial<AgentTurnResult>> =>
  new Promise((resolve) => {
    if (input.signal.aborted) resolve({ aborted: true, errors: ["Aborted"] });
    input.signal.addEventListener("abort", () => resolve({ aborted: true, errors: ["Aborted"] }), { once: true });
  });


export async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
}
