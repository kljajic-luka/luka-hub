/**
 * Guards around `claude -p` (ADR 0051 decision 4, ADR 0052 decision 8):
 *
 * - **The `--bare` alarm.** `--bare` skips the personal sign-in (OAuth and keychain are never
 *   read), hooks and CLAUDE.md. Anthropic has said it plans to make it the `-p` default. The
 *   hub reads `claude --help` once and notices when that happens, keeps the personal sign-in
 *   with `--no-bare` when the CLI offers it, and never moves to an API key on its own.
 * - **The repo preflight.** In `-p` the workspace trust dialog is skipped, so a repo's own
 *   hooks (`.claude/settings.json`, `.claude/settings.local.json`) and `.mcp.json` servers run
 *   with no approval. The hub lists them, Luka allows or blocks each once, and anything not
 *   allowed is switched off for hub turns through `--settings`.
 *
 * Checked against Claude Code 2.1.340 (2026-12-11): `disableAllHooks` turns off every hook
 * and keeps CLAUDE.md; `disabledMcpjsonServers` keeps a server from starting at all (it also
 * leaves the claude.ai connectors out of that turn); `--setting-sources` and `--safe-mode`
 * would drop the repo's CLAUDE.md, so they are not used.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AgentAlert } from "../types.js";

/** What the installed `claude --help` says, read once per hub process. */
export interface ClaudeCliProbe {
  /** `--help` answered. False when the CLI could not be asked. */
  ok: boolean;
  /** `--exclude-dynamic-system-prompt-sections` exists (better prompt-cache reuse). */
  excludeDynamicSections: boolean;
  /** `-p` now runs bare unless told otherwise. */
  bareDefault: boolean;
  /** The flag that keeps the personal sign-in when bare is the default, when the CLI has one. */
  keepSignInFlag?: string;
  /** `--safe-mode` exists (reported to Luka, not used: it also drops CLAUDE.md). */
  safeMode: boolean;
}

export const CLAUDE_PROBE_UNAVAILABLE: ClaudeCliProbe = {
  ok: false,
  excludeDynamicSections: false,
  bareDefault: false,
  safeMode: false
};

/** The lines of one option's entry in `--help`: its own line and the indented lines under it. */
export function claudeHelpOptionBlock(help: string, flag: string): string {
  const lines = help.split(/\r?\n/);
  const escaped = flag.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
  const head = new RegExp(`^\\s{1,4}(?:-\\w,\\s+)?${escaped}(?![\\w-])`);
  const start = lines.findIndex((line) => head.test(line));
  if (start === -1) return "";
  const block = [lines[start]!];
  for (const line of lines.slice(start + 1)) {
    // The next option (two-space indent then a dash) or a section heading ends the block.
    if (/^\s{1,4}-/.test(line) || /^\S/.test(line)) break;
    block.push(line);
  }
  return block.join("\n");
}

/**
 * Reads the installed CLI's `--help`. Bare counts as the default when the CLI offers
 * `--no-bare` (there is nothing to turn off otherwise), when the `--bare` entry calls itself
 * a default, or when the `-p, --print` entry mentions bare mode.
 */
export function parseClaudeHelp(help: string | undefined): ClaudeCliProbe {
  if (!help?.trim()) return CLAUDE_PROBE_UNAVAILABLE;
  const noBare = /(?:^|\s)--no-bare(?![\w-])/m.test(help);
  const bareEntry = claudeHelpOptionBlock(help, "--bare");
  const printEntry = claudeHelpOptionBlock(help, "--print");
  const bareDefault =
    noBare ||
    (bareEntry !== "" && /\bdefault\b/i.test(bareEntry)) ||
    /\bbare\b/i.test(printEntry);
  return {
    ok: true,
    excludeDynamicSections: /(?:^|\s)--exclude-dynamic-system-prompt-sections\b/m.test(help),
    bareDefault,
    ...(bareDefault && noBare ? { keepSignInFlag: "--no-bare" } : {}),
    safeMode: /(?:^|\s)--safe-mode(?![\w-])/m.test(help)
  };
}

const MISSING_SIGN_IN_PATTERNS: readonly RegExp[] = [
  /not logged in/i,
  /login (?:expired|reached its time limit)/i,
  /please run \/login/i,
  /invalid api key/i,
  /oauth token (?:has )?expired/i,
  /\bauthentication_error\b/i,
  /could not find (?:any )?(?:credentials|api key)/i
];

/** True when a turn failed because Claude Code found no sign-in it could use. */
export function isClaudeMissingSignIn(error: string | undefined): boolean {
  if (!error) return false;
  return MISSING_SIGN_IN_PATTERNS.some((re) => re.test(error));
}

/** A problem with the Claude guard that Luka must see (Needs you and the Health line). */
export interface ClaudeGuardAlert extends AgentAlert {
  id: "bare-default" | "signin-missing";
}

/** The alert for a CLI that now defaults to bare, or undefined when it does not. */
export function bareDefaultAlert(
  probe: ClaudeCliProbe,
  opts: { personalApiKey: boolean; now?: string }
): ClaudeGuardAlert | undefined {
  if (!probe.bareDefault) return undefined;
  const since = opts.now ?? new Date().toISOString();
  if (probe.keepSignInFlag) {
    return {
      id: "bare-default",
      level: "warn",
      title: "Claude Code now runs -p in bare mode",
      line: `The hub passes ${probe.keepSignInFlag} so turns keep your personal sign-in, hooks and CLAUDE.md. Check the fallback plan in docs/claude-fallback.md before this flag goes away.`,
      since
    };
  }
  return {
    id: "bare-default",
    level: "error",
    title: "Claude Code now runs -p in bare mode",
    line: opts.personalApiKey
      ? "There is no flag to keep the personal sign-in, so Claude turns use the PERSONAL_ANTHROPIC_API_KEY you set, without hooks or CLAUDE.md. See docs/claude-fallback.md."
      : "There is no flag to keep the personal sign-in, so Claude turns are stopped. The hub never switches to an API key on its own; see docs/claude-fallback.md.",
    since
  };
}

export function missingSignInAlert(now = new Date().toISOString()): ClaudeGuardAlert {
  return {
    id: "signin-missing",
    level: "error",
    title: "Claude could not find your personal sign-in",
    line: "Run `CLAUDE_CONFIG_DIR=~/.claude-personal claude` once and sign in with /login. The hub did not switch to an API key.",
    since: now
  };
}

// ---------------------------------------------------------------------------
// Repo preflight

/** One thing in a repo that runs code during a Claude turn. */
export interface ClaudeRepoGuardItem {
  /** Stable while the item is unchanged; a changed hook or server gets a new id and is asked again. */
  id: string;
  kind: "hooks" | "mcp";
  /** "Hooks" for the hooks group, the server name for an MCP server. */
  name: string;
  /** Files it came from, relative to the repo. */
  files: string[];
  /** What runs, one line each (`PreToolUse (*): python3 …`, `npx some-server`). Never env values. */
  lines: string[];
}

export interface ClaudeRepoGuardFlags {
  /** Every hook off for this turn (the CLI cannot switch off one hook). */
  disableAllHooks?: boolean;
  /** `.mcp.json` servers that must not start. */
  disabledMcpServers?: string[];
}

function readJsonObject(file: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** JSON with sorted keys, so the same content always hashes the same. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function shortHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 12);
}

function clip(text: string, max = 120): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

function hookLines(hooks: unknown): string[] {
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return [];
  const out: string[] = [];
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!group || typeof group !== "object") continue;
      const g = group as { matcher?: unknown; hooks?: unknown };
      const matcher = typeof g.matcher === "string" && g.matcher ? ` (${g.matcher})` : "";
      for (const hook of Array.isArray(g.hooks) ? g.hooks : []) {
        if (!hook || typeof hook !== "object") continue;
        const h = hook as Record<string, unknown>;
        const what =
          typeof h.command === "string" ? h.command
            : typeof h.url === "string" ? h.url
              : typeof h.prompt === "string" ? `${String(h.type ?? "prompt")}: ${h.prompt}`
                : String(h.type ?? "hook");
        out.push(clip(`${event}${matcher}: ${what}`));
      }
    }
  }
  return out;
}

function mcpLine(config: Record<string, unknown>): string {
  if (typeof config.url === "string") return clip(`${String(config.type ?? "http")} ${config.url}`);
  const args = Array.isArray(config.args) ? config.args.filter((a) => typeof a === "string") : [];
  return clip([String(config.command ?? "(no command)"), ...args].join(" "));
}

/**
 * The hooks and MCP servers a repo brings to a Claude turn. All hooks form one item because
 * the CLI can only switch hooks off together; each server is its own item.
 */
export function readClaudeRepoGuardItems(repoDir: string): ClaudeRepoGuardItem[] {
  const items: ClaudeRepoGuardItem[] = [];
  const hookSources: Array<{ file: string; hooks: unknown }> = [];
  for (const file of [".claude/settings.json", ".claude/settings.local.json"]) {
    const settings = readJsonObject(path.join(repoDir, file));
    if (settings?.hooks && hookLines(settings.hooks).length > 0) hookSources.push({ file, hooks: settings.hooks });
  }
  if (hookSources.length > 0) {
    items.push({
      id: `hooks:${shortHash(hookSources)}`,
      kind: "hooks",
      name: "Hooks",
      files: hookSources.map((s) => s.file),
      lines: hookSources.flatMap((s) => hookLines(s.hooks))
    });
  }
  const mcp = readJsonObject(path.join(repoDir, ".mcp.json"));
  const servers = mcp?.mcpServers;
  if (servers && typeof servers === "object" && !Array.isArray(servers)) {
    for (const [name, config] of Object.entries(servers as Record<string, unknown>)) {
      if (!config || typeof config !== "object" || Array.isArray(config)) continue;
      items.push({
        id: `mcp:${name}:${shortHash(config)}`,
        kind: "mcp",
        name,
        files: [".mcp.json"],
        lines: [mcpLine(config as Record<string, unknown>)]
      });
    }
  }
  return items;
}

/** The flags that switch off every item not allowed. */
export function claudeRepoGuardFlags(
  items: readonly ClaudeRepoGuardItem[],
  allowed: (item: ClaudeRepoGuardItem) => boolean
): ClaudeRepoGuardFlags {
  const off = items.filter((item) => !allowed(item));
  const servers = off.filter((i) => i.kind === "mcp").map((i) => i.name);
  return {
    ...(off.some((i) => i.kind === "hooks") ? { disableAllHooks: true } : {}),
    ...(servers.length > 0 ? { disabledMcpServers: servers } : {})
  };
}

/** The `--settings` JSON for the flags, or undefined when nothing is switched off. */
export function claudeGuardSettingsArg(flags: ClaudeRepoGuardFlags | undefined): string | undefined {
  if (!flags) return undefined;
  const settings: Record<string, unknown> = {};
  if (flags.disableAllHooks) settings.disableAllHooks = true;
  if (flags.disabledMcpServers?.length) settings.disabledMcpjsonServers = [...flags.disabledMcpServers];
  return Object.keys(settings).length > 0 ? JSON.stringify(settings) : undefined;
}
