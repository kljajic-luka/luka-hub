import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ClaudeRateLimitSnapshot } from "@luka-ai-hub/core";
import { personalEnv } from "./kickoffTurns.js";

export async function liveClaudeUsage(bin: string, env: NodeJS.ProcessEnv): Promise<ClaudeRateLimitSnapshot> {
  const helper = fileURLToPath(new URL("../../../ops/claude-window.py", import.meta.url));
  const output = await new Promise<string>((resolve, reject) => {
    execFile("/usr/bin/python3", ["-I", helper, bin], {
      env: { ...personalEnv(env), TERM: "xterm-256color", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" }, timeout: 20_000
    }, (error, stdout) => error ? reject(new Error("Claude usage unavailable")) : resolve(stdout));
  });
  return JSON.parse(output);
}
