import fs from "node:fs";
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
 * Commands the Claude CLI may never run in strict/autoRun mode (belt-and-braces on top
 * of the env guards below).
 */
export const CLAUDE_DISALLOWED_TOOLS: readonly string[] = [
  "Bash(git push:*)",
  "Bash(gh:*)",
  "Bash(wrangler:*)",
  "Bash(npx wrangler:*)"
];

/** Secrets a persona turn may not read, even inside its own working folder. */
export const CLAUDE_PERSONA_DENIED_READS: readonly string[] = [
  "Read(**/.env)",
  "Read(**/.env.*)",
  "Read(**/.hub/**)"
];

/**
 * Secret env files a hub Claude turn may not read (ADR 0042 decision 12). Named one by one
 * instead of `.env.*`, because a deny rule has no exceptions and `.env.example`, `.env.sample`
 * and `.env.template` are templates agents read and edit when they add a setting. Claude Code
 * applies these to Bash commands too (`cat .env`), checked on 2.1.340.
 */
export const ENV_SECRET_FILE_PATTERNS: readonly string[] = [
  ".env",
  ".env.local",
  ".env.*.local",
  ".env.development",
  ".env.dev",
  ".env.production",
  ".env.prod",
  ".env.staging",
  ".env.stage",
  ".env.test",
  ".env.preview",
  ".env.ci",
  ".env.keys",
  ".env.vault"
];

/** CLI settings files inside a repo that a hub turn may not change (hooks, permissions). */
const REPO_CLI_SETTINGS_FILES: readonly string[] = [
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".gemini/settings.json",
  ".codex/config.toml"
];

/** A Claude permission rule for one absolute path (`//` marks an absolute path). */
export function claudeAbsolutePathRule(tool: "Read" | "Edit", file: string): string {
  return `${tool}(//${path.resolve(file).replace(/^\/+/, "")})`;
}

/**
 * The files outside the repo that hub turns may not change: the brain's `core.md` (only Luka
 * and the hub's own Accept edit it) and the CLI settings files the hub runs engines with.
 * Paths are given by the caller, so tests never point at the real home folder.
 */
export function hubProtectedFiles(opts: {
  brainDir?: string;
  claudeConfigDir?: string;
  codexHome?: string;
  /** Home folder holding `.gemini/settings.json` (Antigravity). */
  home?: string;
}): string[] {
  const files: string[] = [];
  if (opts.brainDir) files.push(path.join(opts.brainDir, "core.md"));
  if (opts.claudeConfigDir) {
    files.push(path.join(opts.claudeConfigDir, "settings.json"), path.join(opts.claudeConfigDir, "settings.local.json"));
  }
  if (opts.codexHome) files.push(path.join(opts.codexHome, "config.toml"));
  if (opts.home) files.push(path.join(opts.home, ".gemini", "settings.json"));
  return files.map((f) => path.resolve(f));
}

/**
 * The deny rules every hub Claude turn carries (ADR 0042 decision 12): no reading secret env
 * files, no changing `core.md` or a CLI settings file. Everything else in the repo stays
 * editable (ADR 0014). Edit rules cover every file-writing tool and matching Bash writes.
 */
export function claudeProtectedFileDenies(protectedFiles: readonly string[] = []): string[] {
  return [
    ...ENV_SECRET_FILE_PATTERNS.map((p) => `Read(**/${p})`),
    ...REPO_CLI_SETTINGS_FILES.map((p) => `Edit(**/${p})`),
    ...protectedFiles.map((f) => claudeAbsolutePathRule("Edit", f))
  ];
}

/**
 * Commands blocked when PR workflow is enabled (ADR 0039): deploys, force pushes,
 * and direct pushes to `main`/`master` stay blocked; feature branch PRs are allowed.
 */
export const CLAUDE_PR_DISALLOWED_TOOLS: readonly string[] = [
  "Bash(wrangler:*)",
  "Bash(npx wrangler:*)",
  "Bash(git push origin main:*)",
  "Bash(git push origin master:*)",
  "Bash(git push --force:*)",
  "Bash(git push -f:*)"
];

export function blockedGhConfigDir(): string {
  return path.join(os.tmpdir(), "luka-ai-hub-gh-disabled");
}

/**
 * Writes an executable `pre-push` hook that blocks pushes to `main`/`master` and any
 * remote outside `expectedGithubUser` (case-insensitive) when PR workflow is active.
 */
export function ensureSafeGitPrePushHook(hooksDir: string, expectedGithubUser: string): string {
  fs.mkdirSync(hooksDir, { recursive: true });
  const hookPath = path.join(hooksDir, "pre-push");
  const expected = expectedGithubUser.trim().replace(/[^a-zA-Z0-9-]/g, "").toLowerCase();
  const script = [
    "#!/bin/sh",
    "set -eu",
    'remote_url="${2:-}"',
    'expected_user="' + expected + '"',
    'if [ -n "$expected_user" ] && [ -n "$remote_url" ]; then',
    '  lower_url="$(printf \'%s\' "$remote_url" | tr \'[:upper:]\' \'[:lower:]\')"',
    '  case "$lower_url" in',
    '    *github.com[:/]"$expected_user"/*) ;;',
    '    *)',
    '      echo "Hub pre-push guard: only personal github.com/$expected_user/* remotes are allowed ($remote_url)" >&2',
    '      exit 1',
    '      ;;',
    '  esac',
    'fi',
    'while read -r local_ref local_sha remote_ref remote_sha; do',
    '  case "$remote_ref" in',
    '    refs/heads/main|refs/heads/master)',
    '      echo "Hub pre-push guard: direct pushes to $remote_ref are blocked; use a feature branch and PR." >&2',
    '      exit 1',
    '      ;;',
    '  esac',
    'done',
    "exit 0",
    ""
  ].join("\n");
  fs.writeFileSync(hookPath, script, { encoding: "utf8", mode: 0o755 });
  fs.chmodSync(hookPath, 0o755);
  return hookPath;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function findExecutableOnPath(
  name: string,
  opts: { excludeDir?: string; pathEnv?: string } = {}
): string | null {
  const rawPath = opts.pathEnv ?? process.env.PATH ?? "";
  const excluded = opts.excludeDir ? path.resolve(opts.excludeDir) : null;
  for (const entry of rawPath.split(path.delimiter)) {
    const dir = entry.trim();
    if (!dir) continue;
    if (excluded && path.resolve(dir) === excluded) continue;
    const candidate = path.join(dir, name);
    try {
      const stat = fs.statSync(candidate);
      if (!stat.isFile()) continue;
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Try next PATH entry.
    }
  }
  return null;
}

/**
 * Writes an executable `gh` wrapper that restores `HOME` and `GH_CONFIG_DIR` to Luka's
 * host profile before execing the real `gh` binary. Needed for isolated `agy` turns
 * (ADR 0013) whose `HOME` has no `Library/Keychains` for `gh` OAuth tokens.
 */
export function ensurePersonalGhWrapper(
  binDir: string,
  opts: {
    hostHome: string;
    personalGhConfigDir: string;
    realGhBin?: string;
    pathEnv?: string;
  }
): string | null {
  const realGh = opts.realGhBin?.trim() || findExecutableOnPath("gh", { excludeDir: binDir, pathEnv: opts.pathEnv });
  if (!realGh) return null;
  fs.mkdirSync(binDir, { recursive: true });
  const shimPath = path.join(binDir, "gh");
  const script = [
    "#!/bin/sh",
    "set -eu",
    `export HOME=${shellSingleQuote(opts.hostHome)}`,
    `export GH_CONFIG_DIR=${shellSingleQuote(opts.personalGhConfigDir)}`,
    `exec ${shellSingleQuote(realGh)} "$@"`,
    ""
  ].join("\n");
  fs.writeFileSync(shimPath, script, { encoding: "utf8", mode: 0o755 });
  fs.chmodSync(shimPath, 0o755);
  return shimPath;
}

export interface AgentGuardOptions {
  gitIdentity?: GitIdentity;
  /**
   * When true (ADR 0039), agents can run `gh` with `personalGhConfigDir` and push
   * `<type>/<slug>` branches guarded by `gitGuardHooksDir` (never `main` or work remotes).
   * Defaults to false (strict block).
   */
  allowPrWorkflow?: boolean;
  personalGhConfigDir?: string;
  gitGuardHooksDir?: string;
  /** Directory holding the `gh` wrapper for isolated-HOME PR turns (`ensurePersonalGhWrapper`). */
  ghShimDir?: string;
}

/**
 * Applies the hub's agent guards to an already-scrubbed child env:
 * - deploy/token env vars (Cloudflare, ntfy, hub-drop, read tokens) are always removed,
 * - in strict mode (`allowPrWorkflow !== true`): every `git push` fails and `gh` runs logged-out,
 * - in PR workflow mode (`allowPrWorkflow === true`): `core.hooksPath` enforces the safe
 *   `pre-push` hook and `GH_CONFIG_DIR` points at the personal `gh` config dir,
 * - when a personal identity is given, git author/committer are forced to it.
 */
export function applyAgentGuards(
  env: NodeJS.ProcessEnv,
  opts: AgentGuardOptions = {}
): NodeJS.ProcessEnv {
  const guarded: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (DEPLOY_CREDENTIAL_PATTERNS.some((p) => p.test(key))) continue;
    if (/^GIT_(AUTHOR|COMMITTER)_/i.test(key)) continue;
    if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/i.test(key)) continue;
    guarded[key] = value;
  }

  // Preserve any caller-provided GIT_CONFIG_* entries, then append push/hook guard config.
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

  if (opts.allowPrWorkflow) {
    if (opts.gitGuardHooksDir?.trim()) {
      guarded[`GIT_CONFIG_KEY_${index}`] = "core.hooksPath";
      guarded[`GIT_CONFIG_VALUE_${index}`] = opts.gitGuardHooksDir.trim();
      index += 1;
    }
    if (opts.ghShimDir?.trim()) {
      const shimDir = opts.ghShimDir.trim();
      const shimBin = path.join(shimDir, "gh");
      const currentPath = guarded.PATH ?? "";
      const pathParts = currentPath ? currentPath.split(path.delimiter) : [];
      if (pathParts[0] !== shimDir) {
        guarded.PATH = [shimDir, ...pathParts.filter((p) => p !== shimDir)].join(path.delimiter);
      }
      guarded[`GIT_CONFIG_KEY_${index}`] = "credential.https://github.com.helper";
      guarded[`GIT_CONFIG_VALUE_${index}`] = "";
      index += 1;
      guarded[`GIT_CONFIG_KEY_${index}`] = "credential.https://github.com.helper";
      guarded[`GIT_CONFIG_VALUE_${index}`] = `!${shellSingleQuote(shimBin)} auth git-credential`;
      index += 1;
    }
    if (index > 0) guarded.GIT_CONFIG_COUNT = String(index);
    guarded.GH_CONFIG_DIR = opts.personalGhConfigDir?.trim() || blockedGhConfigDir();
  } else {
    for (const prefix of PUSH_BLOCK_PREFIXES) {
      guarded[`GIT_CONFIG_KEY_${index}`] = `url.${BLOCKED_PUSH_SCHEME}.pushInsteadOf`;
      guarded[`GIT_CONFIG_VALUE_${index}`] = prefix;
      index += 1;
    }
    guarded.GIT_CONFIG_COUNT = String(index);
    guarded.GH_CONFIG_DIR = blockedGhConfigDir();
  }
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
