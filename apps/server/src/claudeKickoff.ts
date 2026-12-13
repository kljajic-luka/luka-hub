import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ClaudeRateLimitSnapshot } from "@luka-ai-hub/core";
import { personalEnv } from "./kickoffTurns.js";

const ATTEMPTS = 2;
const helper = fileURLToPath(new URL("../../../ops/claude-window.py", import.meta.url));
// The hub's own folder: Claude Code asks about trust in any other folder and then waits for an answer.
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

function readOnce(bin: string, env: NodeJS.ProcessEnv): Promise<ClaudeRateLimitSnapshot> {
  return new Promise<string>((resolve, reject) => {
    execFile("/usr/bin/python3", ["-I", helper, bin], {
      cwd: repoRoot,
      env: { ...personalEnv(env), TERM: "xterm-256color", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" }, timeout: 20_000
    }, (error, stdout, stderr) => error
      ? reject(new Error(String(stderr).trim().split("\n").pop()?.slice(0, 120) || "Claude usage unavailable"))
      : resolve(stdout));
  }).then(output => JSON.parse(output));
}

/** One slow start or missed repaint in the terminal screen must not fail a refresh, so a failed read is tried once more. */
export async function liveClaudeUsage(bin: string, env: NodeJS.ProcessEnv): Promise<ClaudeRateLimitSnapshot> {
  let last: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try { return await readOnce(bin, env); }
    catch (error) {
      last = error;
      console.warn(`[luka-ai-hub] Claude /usage read ${attempt} of ${ATTEMPTS} failed: ${error instanceof Error ? error.message : "unknown"}`);
    }
  }
  throw last;
}
