import os from "node:os";
import path from "node:path";
import type { GitIdentity } from "../types.js";

/** Remote helper name that does not exist, so any rewritten push fails loudly. */
export const BLOCKED_PUSH_SCHEME = "hub-push-blocked://";

/** URL prefixes rewritten to the blocked scheme for `git push` (fetch/pull unaffected). */
const PUSH_BLOCK_PREFIXES = ["https://", "http://", "ssh://", "git@", "git://", "file://"];

/** Env vars carrying GitHub / Cloudflare / hub push credentials that agents must never inherit. */
const DEPLOY_CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /^GH_TOKEN$/i,
  /^GITHUB_TOKEN$/i,
  /^GH_ENTERPRISE_TOKEN$/i,
  /^GITHUB_ENTERPRISE_TOKEN$/i,
  /^CLOUDFLARE_API_(TOKEN|KEY)$/i,
  /^CF_API_(TOKEN|KEY)$/i,
  // ADR 0024: the watch loop's read-only GitHub token and the ntfy push token.
  /^HUB_GITHUB_READ_TOKEN$/i,
  /^HUB_PUSH_NTFY_TOKEN$/i,
  // Grok Bot webhook secret and hub-drop GitHub token stay server-side only.
  /^HUB_DROP_GITHUB_TOKEN$/i,
  /^GROK_BOT_WEBHOOK_SECRET$/i
];

/**
 * Commands the Claude CLI may never run from the hub (belt-and-braces on top of the
 * env guards below). Pushing, GitHub CLI and Cloudflare deploys stay with Luka.
 */
export const CLAUDE_DISALLOWED_TOOLS: readonly string[] = [
  "Bash(git push:*)",
  "Bash(gh:*)",
  "Bash(wrangler:*)",
  "Bash(npx wrangler:*)"
];

export function blockedGhConfigDir(): string {
  return path.join(os.tmpdir(), "luka-ai-hub-gh-disabled");
}

/**
 * Applies the hub's agent guards to an already-scrubbed child env:
 * - every `git push` fails (pushInsteadOf → non-existent remote helper),
 * - `gh` runs logged-out (empty GH_CONFIG_DIR, no GH/GitHub tokens),
 * - Cloudflare API tokens are removed,
 * - when a personal identity is given, git author/committer are forced to it, so an
 *   agent's own `git commit` can never use a global work identity.
 */
export function applyAgentGuards(
  env: NodeJS.ProcessEnv,
  opts: { gitIdentity?: GitIdentity } = {}
): NodeJS.ProcessEnv {
  const guarded: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (DEPLOY_CREDENTIAL_PATTERNS.some((p) => p.test(key))) continue;
    if (/^GIT_(AUTHOR|COMMITTER)_/i.test(key)) continue;
    if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/i.test(key)) continue;
    guarded[key] = value;
  }

  // Preserve any caller-provided GIT_CONFIG_* entries, then append the push block.
  const existingCount = Number.parseInt(env.GIT_CONFIG_COUNT ?? "0", 10);
  let index = 0;
  if (Number.isFinite(existingCount) && existingCount > 0) {
    for (let i = 0; i < existingCount; i += 1) {
      const key = env[`GIT_CONFIG_KEY_${i}`];
      const value = env[`GIT_CONFIG_VALUE_${i}`];
      if (key === undefined || value === undefined) continue;
      guarded[`GIT_CONFIG_KEY_${index}`] = key;
      guarded[`GIT_CONFIG_VALUE_${index}`] = value;
      index += 1;
    }
  }
  for (const prefix of PUSH_BLOCK_PREFIXES) {
    guarded[`GIT_CONFIG_KEY_${index}`] = `url.${BLOCKED_PUSH_SCHEME}.pushInsteadOf`;
    guarded[`GIT_CONFIG_VALUE_${index}`] = prefix;
    index += 1;
  }
  guarded.GIT_CONFIG_COUNT = String(index);

  guarded.GH_CONFIG_DIR = blockedGhConfigDir();
  guarded.GH_PROMPT_DISABLED = "1";

  if (opts.gitIdentity) {
    guarded.GIT_AUTHOR_NAME = opts.gitIdentity.name;
    guarded.GIT_AUTHOR_EMAIL = opts.gitIdentity.email;
    guarded.GIT_COMMITTER_NAME = opts.gitIdentity.name;
    guarded.GIT_COMMITTER_EMAIL = opts.gitIdentity.email;
  }
  return guarded;
}

/**
 * Edit mode on a real CLI must carry a personal git identity; refusing here means a
 * misconfigured caller can never fall back to the host's global (work) identity.
 */
export function editModeIdentityError(
  executionMode: string | undefined,
  gitIdentity: GitIdentity | undefined
): string | undefined {
  if (executionMode !== "edit") return undefined;
  if (gitIdentity?.name?.trim() && gitIdentity.email?.trim()) return undefined;
  return "Edit mode refused: no personal git identity was provided (set PERSONAL_GIT_NAME / PERSONAL_GIT_EMAIL or the repo's local git config).";
}
