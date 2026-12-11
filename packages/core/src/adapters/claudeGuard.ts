import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Guards around `claude -p` (ADR 0051 A04, ADR 0052 T05): what the installed CLI's `--help`
 * says about bare mode, and which hooks and MCP servers a repo would start in a hub turn.
 */

/** What one `claude --help` says, read once per hub process. */
export interface ClaudeCliProbe {
  /** `--exclude-dynamic-system-prompt-sections` exists. */
  excludeDynamicSections: boolean;
  /** `-p` now runs bare (API key only, no OAuth sign-in) unless told otherwise. */
  bareDefault: boolean;
  /** The flag that keeps the personal sign-in when bare is the default (e.g. `--no-bare`). */
  keepSignInFlag?: string;
  /** Why `bareDefault` is true, in the help's own words. */
  bareEvidence?: string;
  /** `--safe-mode` exists (reported to Luka, not used; see ADR 0052 decision 8). */
  safeMode: boolean;
}

/** Splits `--help` into one block per option: the flag line plus its wrapped description. */
function optionBlocks(help: string): Map<string, string> {
  const blocks = new Map<string, string>();
  let names: string[] = [];
  let text: string[] = [];
  const flush = () => {
    const body = text.join(" ").replace(/\s+/g, " ").trim();
    for (const n of names) blocks.set(n, body);
    names = [];
    text = [];
  };
  for (const line of help.split(/\r?\n/)) {
    const head = /^ {0,4}(-[\w-]+(?:, ?--[\w-]+)*)(.*)$/.exec(line);
    if (head) {
      flush();
      names = head[1]!.split(/, ?/).map((s) => s.trim());
      text = [head[2] ?? ""];
    } else if (names.length > 0 && /^\s{6,}\S/.test(line)) {
      text.push(line);
    } else if (names.length > 0) {
      flush();
    }
  }
  flush();
  return blocks;
}

const BARE_DEFAULT_IN_BARE_FLAG = /\b(?:default|by default|on with -p|implied by -p)\b/i;
const BARE_IN_PRINT_FLAG = /\bbare\b/i;

/**
 * Reads `claude --help`. Bare counts as the default when a `--no-bare` flag appears, when
 * `--bare`'s own text says "default", or when `-p` mentions bare mode at all (today it does
 * not: on 2.1.340 `--bare` is opt-in and `-p` keeps the OAuth sign-in).
 */
export function analyzeClaudeHelp(help: string): ClaudeCliProbe {
  const blocks = optionBlocks(help);
  const noBare = blocks.has("--no-bare");
  const bareText = blocks.get("--bare") ?? "";
  const printText = blocks.get("--print") ?? blocks.get("-p") ?? "";
  let bareEvidence: string | undefined;
  if (noBare) bareEvidence = "`claude --help` now lists `--no-bare`.";
  else if (bareText && BARE_DEFAULT_IN_BARE_FLAG.test(bareText) && !/default:\s*(?:false|off)/i.test(bareText)) bareEvidence = `\`--bare\` now reads: "${clip(bareText)}"`;
  else if (printText && BARE_IN_PRINT_FLAG.test(printText)) bareEvidence = `\`-p\` now reads: "${clip(printText)}"`;
  return {
    excludeDynamicSections: blocks.has("--exclude-dynamic-system-prompt-sections"),
    bareDefault: Boolean(bareEvidence),
    ...(noBare ? { keepSignInFlag: "--no-bare" } : {}),
    ...(bareEvidence ? { bareEvidence } : {}),
    safeMode: blocks.has("--safe-mode")
  };
}

function clip(text: string, max = 160): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const SIGN_IN_FAILURE_PATTERNS: readonly RegExp[] = [
  /not logged in/i,
  /please run \/login/i,
  /invalid api key/i,
  /\bANTHROPIC_API_KEY\b.*\b(?:required|not set|missing)\b/i,
  /no (?:api key|credentials) (?:found|available)/i,
  /authentication_error/i
];

/** True when a turn failed because `claude` could not find a sign-in. */
export function isClaudeSignInFailure(error: string | undefined): boolean {
  if (!error) return false;
  return SIGN_IN_FAILURE_PATTERNS.some((re) => re.test(error));
}

/** Something about the Claude sign-in that Luka must see (Needs you + Health). */
export interface ClaudeGuardAlarm {
  kind: "bare-default" | "sign-in-missing";
  /** One line for Health and the banner. */
  line: string;
  /** What happened and what the hub did. */
  detail: string;
  /** The hub passed a flag that keeps the personal sign-in. */
  keptSignIn: boolean;
  at: string;
}

/** The alarm for a probe, or undefined while `-p` still keeps the personal sign-in. */
export function bareDefaultAlarm(
  probe: ClaudeCliProbe,
  opts: { apiKeyConfigured: boolean; now?: Date }
): ClaudeGuardAlarm | undefined {
  if (!probe.bareDefault) return undefined;
  const at = (opts.now ?? new Date()).toISOString();
  const evidence = probe.bareEvidence ?? "";
  if (probe.keepSignInFlag) {
    return {
      kind: "bare-default",
      line: `Claude Code now defaults to bare mode; the hub passes ${probe.keepSignInFlag} to keep your sign-in`,
      detail: `${evidence} Hub turns add ${probe.keepSignInFlag}, so they still use your personal sign-in. Check the next turn works, then plan the fallback (docs/ideas/2026-12-11-claude-api-credits-fallback.md).`,
      keptSignIn: true,
      at
    };
  }
  return {
    kind: "bare-default",
    line: opts.apiKeyConfigured
      ? "Claude Code now defaults to bare mode; turns use PERSONAL_ANTHROPIC_API_KEY"
      : "Claude Code now defaults to bare mode and has no flag to keep your sign-in",
    detail: opts.apiKeyConfigured
      ? `${evidence} PERSONAL_ANTHROPIC_API_KEY is set in .env, so turns run on that key as before. Nothing was switched by the hub.`
      : `${evidence} Claude turns are paused rather than moved to an API key. See docs/ideas/2026-12-11-claude-api-credits-fallback.md.`,
    keptSignIn: false,
    at
  };
}

export function signInMissingAlarm(error: string, now = new Date()): ClaudeGuardAlarm {
  return {
    kind: "sign-in-missing",
    line: "A Claude turn could not find your sign-in",
    detail: `Claude Code said: "${clip(error.trim(), 200)}". Run \`CLAUDE_CONFIG_DIR=~/.claude-personal claude\` once and sign in with your personal account. The hub never switches to an API key on its own.`,
    keptSignIn: false,
    at: now.toISOString()
  };
}

// --- Repo preflight: hooks and MCP servers a repo would start in a hub turn ---

/** One hook or MCP server a repo defines for Claude Code. */
export interface RepoExtension {
  /** Stable across turns; changes when the hook's command or the server's launch changes. */
  id: string;
  kind: "hook" | "mcp";
  /** `PreToolUse (Bash)` for a hook, the server name for MCP. */
  name: string;
  /** The command, URL or prompt it runs. */
  detail: string;
  /** Repo-relative file it comes from. */
  file: string;
}

const SETTINGS_FILES = [".claude/settings.json", ".claude/settings.local.json"] as const;

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function idFor(kind: string, parts: unknown[]): string {
  return `${kind}:${createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16)}`;
}

type HookGroup = { matcher?: unknown; hooks?: unknown };

function hookDetail(hook: Record<string, unknown>): string {
  for (const key of ["command", "url", "prompt"]) {
    if (typeof hook[key] === "string" && hook[key]) return hook[key] as string;
  }
  return JSON.stringify(hook);
}

function hooksIn(settings: Record<string, unknown> | undefined, file: string): RepoExtension[] {
  const hooks = settings?.hooks;
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return [];
  const out: RepoExtension[] = [];
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups as HookGroup[]) {
      const matcher = typeof group?.matcher === "string" && group.matcher ? group.matcher : undefined;
      for (const hook of Array.isArray(group?.hooks) ? group.hooks : []) {
        if (!hook || typeof hook !== "object") continue;
        out.push({
          id: idFor("hook", [file, event, matcher ?? "", hook]),
          kind: "hook",
          name: matcher ? `${event} (${matcher})` : event,
          detail: hookDetail(hook as Record<string, unknown>),
          file
        });
      }
    }
  }
  return out;
}

function mcpServersIn(repoDir: string): RepoExtension[] {
  const servers = readJson(path.join(repoDir, ".mcp.json"))?.mcpServers;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) return [];
  return Object.entries(servers as Record<string, unknown>).flatMap(([name, raw]) => {
    if (!raw || typeof raw !== "object") return [];
    const cfg = raw as Record<string, unknown>;
    const args = Array.isArray(cfg.args) ? cfg.args.filter((a): a is string => typeof a === "string") : [];
    const detail = typeof cfg.url === "string" ? cfg.url : [cfg.command, ...args].filter(Boolean).join(" ");
    return [{ id: idFor("mcp", [name, cfg]), kind: "mcp" as const, name, detail, file: ".mcp.json" }];
  });
}

/** Every hook in the repo's `.claude/settings{,.local}.json` and every server in its `.mcp.json`. */
export function readRepoClaudeExtensions(repoDir: string): RepoExtension[] {
  return [
    ...SETTINGS_FILES.flatMap((f) => hooksIn(readJson(path.join(repoDir, f)), f)),
    ...mcpServersIn(repoDir)
  ];
}

function withoutHooks(settings: Record<string, unknown> | undefined, file: string, off: ReadonlySet<string>) {
  if (!settings) return undefined;
  const hooks = settings.hooks;
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return settings;
  const kept: Record<string, HookGroup[]> = {};
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    const keptGroups = (groups as HookGroup[]).flatMap((group) => {
      const matcher = typeof group?.matcher === "string" && group.matcher ? group.matcher : undefined;
      const list = (Array.isArray(group?.hooks) ? group.hooks : []).filter(
        (hook) => !off.has(idFor("hook", [file, event, matcher ?? "", hook]))
      );
      return list.length > 0 ? [{ ...group, hooks: list }] : [];
    });
    if (keptGroups.length > 0) kept[event] = keptGroups;
  }
  return { ...settings, hooks: kept };
}

/** Project then local, as Claude Code layers them: arrays add up, local wins on the rest. */
function mergeSettings(a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined) {
  const out: Record<string, unknown> = { ...(a ?? {}) };
  for (const [key, value] of Object.entries(b ?? {})) {
    const prev = out[key];
    if (Array.isArray(prev) && Array.isArray(value)) out[key] = [...prev, ...value];
    else if (isPlainObject(prev) && isPlainObject(value)) out[key] = mergeSettings(prev, value);
    else out[key] = value;
  }
  return out;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

/**
 * The `claude` arguments that turn the given extensions off for one turn. Verified against
 * `claude` 2.1.340 on 2026-12-11:
 * - MCP servers only: `--settings {"disabledMcpjsonServers": [...]}`.
 * - Any hook: `--setting-sources user` drops the repo's settings files (CLAUDE.md still loads,
 *   `.mcp.json` servers drop too), then `--settings` puts back the repo's settings without the
 *   blocked hooks and `--mcp-config` puts back the allowed servers (not when `mcpOff`).
 */
export function repoGuardArgs(
  repoDir: string,
  off: readonly RepoExtension[],
  opts: { mcpOff?: boolean } = {}
): string[] {
  if (off.length === 0) return [];
  const offIds = new Set(off.map((e) => e.id));
  const offServers = off.filter((e) => e.kind === "mcp").map((e) => e.name);
  if (!off.some((e) => e.kind === "hook")) {
    return ["--settings", JSON.stringify({ disabledMcpjsonServers: offServers })];
  }
  const [projectFile, localFile] = SETTINGS_FILES;
  const merged = mergeSettings(
    withoutHooks(readJson(path.join(repoDir, projectFile)), projectFile, offIds),
    withoutHooks(readJson(path.join(repoDir, localFile)), localFile, offIds)
  );
  const args = ["--setting-sources", "user", "--settings", JSON.stringify(merged)];
  const servers = readJson(path.join(repoDir, ".mcp.json"))?.mcpServers;
  // A turn with `--strict-mcp-config` loads only `--mcp-config` servers: keep it at none.
  if (isPlainObject(servers) && !opts.mcpOff) {
    const kept = Object.fromEntries(Object.entries(servers).filter(([name]) => !offServers.includes(name)));
    if (Object.keys(kept).length > 0) args.push("--mcp-config", JSON.stringify({ mcpServers: kept }));
  }
  return args;
}
