#!/usr/bin/env node
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runHook } from "./hookIo.mjs";

/**
 * PreToolUse hook for Bash (ADR 0072): stops a command that a lesson showed to go wrong, and
 * says the fix that works instead. Each rule names the lesson it came from.
 */

export const BASH_RULES = [
  {
    id: "reset-onto-moved-main",
    lesson: "2026-12-14",
    test: (cmd) => [...cmd.matchAll(/\bgit\s+reset((?:\s+-[-\w=]+)*)\s+(?:origin\/)?main(?![\w/.~^-])((?:\s+-[-\w=]+)*)/g)].some((m) => /--soft\b/.test(`${m[1]} ${m[2]}`)),
    fix:
      "`git reset --soft main` puts this branch's old tree on top of a main that may have moved, and the next commit reverts other pull requests. " +
      "Reset to the branch's own base instead: `git reset --soft $(git merge-base HEAD origin/main)`. Then merge main as its own step (`git merge origin/main`) and read `git status` before committing."
  },
  {
    id: "wait-on-pgrep-f",
    lesson: "2026-12-13",
    test: (cmd) => /\b(?:while|until)\b[\s\S]*\bpgrep\s+(?:-\w+\s+)*-\w*f/.test(cmd),
    fix:
      "`pgrep -f NAME` inside a wait loop also matches the loop's own command line, so the loop never ends. " +
      "Start the job in the background and wait for its own finish notice, or wait for its output file."
  }
];

export function decideBash(event, rules = BASH_RULES) {
  const cmd = event.tool_input?.command;
  if (event.tool_name !== "Bash" || typeof cmd !== "string") return null;
  const rule = rules.find((r) => r.test(cmd));
  if (!rule) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: `Blocked by ops/hooks/bashGuard.mjs (${rule.id}, lesson of ${rule.lesson}, ADR 0072): ${rule.fix}`
    }
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) runHook((event) => decideBash(event));
