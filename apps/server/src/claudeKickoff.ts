import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ClaudeRateLimitSnapshot } from "@luka-ai-hub/core";
import { readerFailure, UsageReadError } from "./quotaDiagnostics.js";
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
