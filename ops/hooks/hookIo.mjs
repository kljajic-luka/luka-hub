/* global console */
import fs from "node:fs";
import process from "node:process";

/**
 * Claude Code hook plumbing (ADR 0072). A hook reads one JSON event on stdin and may print one
 * JSON answer. Every guard fails open: a hook that breaks never blocks the agent's work.
 */
export function runHook(decide) {
  try {
    const answer = decide(JSON.parse(fs.readFileSync(0, "utf8") || "{}"));
    if (answer) console.log(JSON.stringify(answer));
  } catch (err) {
    console.error(`hook skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
  process.exit(0);
}
