// The clean test env (ADR 0072, Lesson checks 03), applied by ops/qa/testSetup.mjs,
// the Vitest `setupFiles` entry. No side effects on import.
//
// Every test file runs with a fresh temporary home folder and without the hub
// session's variables, so a test can neither write into the real home nor fail
// only inside a hub thread. Both changes go through `process.env`, so child
// processes (git, node scripts) inherit the clean env too.
//
// This works because the pool is `forks` (pinned in vitest.config.ts): in a
// child process, setting `process.env.HOME` changes what `os.homedir()` returns.
// In a `threads` worker it would not; `packages/core/test/testEnv.test.ts` fails then.
//
// Only tests use this. A real `git push` keeps the hub's pre-push guard.
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

/** Exact names of session variables a test must not see. */
const SESSION_NAMES = new Set([
  // The hub's pre-push guard (core.hooksPath via GIT_CONFIG_KEY_0).
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  // The older single-webhook name the Grok Bot config still reads.
  "GROK_WEBHOOK_URL",
  // Folders inside the real home that would bypass the temporary HOME.
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "GH_CONFIG_DIR"
]);

/** Prefixes of session variables a test must not see. */
const SESSION_PREFIXES = [
  "GIT_CONFIG_KEY_",
  "GIT_CONFIG_VALUE_",
  "GROK_BOT_WEBHOOK_",
  // The live hub's own settings; CI has none of them.
  "HUB_"
];

export function isSessionVar(name) {
  return SESSION_NAMES.has(name) || SESSION_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** Removes the session variables from `env` and returns their names. */
export function scrubSessionEnv(env = process.env) {
  const removed = Object.keys(env).filter(isSessionVar);
  for (const name of removed) delete env[name];
  return removed;
}

/**
 * Points HOME at a fresh temporary folder. Its `.gitconfig` holds only a test
 * identity, as CI does with GIT_AUTHOR_* (no signing, no hooks from the real one).
 */
export function useTempHome(env = process.env) {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "hub-test-home-")));
  writeFileSync(path.join(home, ".gitconfig"), "[user]\n\tname = Hub Test\n\temail = test@localhost\n");
  env.HOME = home;
  return home;
}
