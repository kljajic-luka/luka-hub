import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ClaudeRateLimitSnapshot } from "@luka-ai-hub/core";
import { readerFailure, UsageReadError } from "./quotaDiagnostics.js";
import { personalEnv } from "./kickoffTurns.js";

const ATTEMPTS = 2;
const helper = fileURLToPath(new URL("../../../ops/claude-window.py", import.meta.url));
// The hub's own folder: Claude Code asks about trust in any other folder and then waits for an answer.
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

// On Claude Code 2.1.340 the blanket traffic switch also prevents a cold
// /usage refresh. Only this read-only child uses individual opt-outs. Model
// turns, including the kickoff, keep their original environment.
export function usageEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const child = personalEnv(env);
  delete child.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC;
  return {
    ...child, TERM: "xterm-256color",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_FEEDBACK_COMMAND: "1",
    DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: "1",
    CLAUDE_CODE_DISABLE_FEATURE_FLAGS: "1", CLAUDE_CODE_DISABLE_FAST_MODE: "1"
  };
}

function readOnce(bin: string, env: NodeJS.ProcessEnv): Promise<ClaudeRateLimitSnapshot> {
  return new Promise<string>((resolve, reject) => {
    execFile("/usr/bin/python3", ["-I", helper, bin], {
      cwd: repoRoot,
      env: usageEnv(env), timeout: 20_000
    }, (error, stdout, stderr) => error
      ? reject(readerFailure(String(stderr)))
      : resolve(stdout));
  }).then(output => JSON.parse(output));
}

/** One slow start or missed repaint in the terminal screen must not fail a refresh, so a failed read is tried once more. */
export async function liveClaudeUsage(bin: string, env: NodeJS.ProcessEnv): Promise<ClaudeRateLimitSnapshot> {
  let last = new UsageReadError("unavailable");
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try { return await readOnce(bin, env); }
    catch (error) {
      last = error instanceof UsageReadError ? error : new UsageReadError("format");
      console.warn(`[luka-ai-hub] Claude /usage read ${attempt} of ${ATTEMPTS} failed: ${last.code}`);
      if (last.code === "trust") break;
      if (attempt < ATTEMPTS) await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  throw last;
}
