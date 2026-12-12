import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseClaudeRateLimitEvent, type ClaudeRateLimitSnapshot, type CodexAdapter,
  type CodexAppServer, type QuotaWindow
} from "@luka-ai-hub/core";
import { MIN_QUOTA_HEADROOM } from "./autoRun/quota.js";
import { CLAUDE_WEEKLY_GATE } from "./watch/quota.js";
import { codexWindow, type WindowCheck } from "./quotaKickoff.js";

export const scopeFor = (provider: string, account: string, pool: string) =>
  provider + ":" + createHash("sha256").update(account).digest("hex") + ":" + pool;

export function providerWindow(scope: string, windows: QuotaWindow[], observed: number): WindowCheck | null {
  const five = windows.find(w => w.window === "5h");
  const week = windows.find(w => w.window === "week");
  if (!five || !Number.isFinite(observed)) return null;
  const reset = five.resetsAt ? Date.parse(five.resetsAt) : null;
  const weekly = week?.resetsAt ? Date.parse(week.resetsAt) : null;
  // Google returns a moving now + 5h estimate while Gemini usage is zero.
  const moving = scope.startsWith("antigravity:") && five.usedFraction === 0 && reset &&
    Math.abs(reset - observed - 18_000_000) < 15_000;
  return {
    scope, observed, reset: moving ? null : reset, weekly,
    weekLeft: week && weekly && weekly > Date.now() ? 1 - week.usedFraction : null,
    includedOnly: true,
    state: !moving && reset && reset > Date.now() ? "active" : five.usedFraction === 0 ? "idle" : "unknown"
  };
}

export function claudeWindow(scope: string, snapshot: ClaudeRateLimitSnapshot | null, due: number) {
  if (!snapshot || snapshot.usingOverage !== false) return null;
  const value = providerWindow(scope, snapshot.windows, Date.parse(snapshot.observedAt));
  if (!value || value.observed > Date.now() || Date.now() - value.observed > 18_000_000) return null;
  // Only this expiring session can use pre-reset evidence, after a fresh auth check.
  if (value.reset === due && value.observed < due) value.state = "idle";
  else if (value.state !== "active") value.state = "unknown";
  if (value.weekLeft !== null && value.weekLeft < 1 - CLAUDE_WEEKLY_GATE) value.weekLeft = 0;
  return { ...value, observed: Date.now() };
}

export async function isolated<T>(run: (cwd: string) => Promise<T>) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hub-quota-"));
  try { return await run(cwd); }
  finally { fs.rmSync(cwd, { recursive: true, force: true }); }
}

export function personalEnv(env: NodeJS.ProcessEnv) {
  const keep = ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "SHELL", "CLAUDE_CONFIG_DIR",
    "AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "CLAUDE_CODE_DISABLE_AUTO_MEMORY", "CLAUDE_CODE_DISABLE_CLAUDE_MDS"];
  return Object.fromEntries(keep.filter(key => env[key]).map(key => [key, env[key]]));
}

export function printOnce(bin: string, args: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { cwd, env: personalEnv(env), timeout: 45_000, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 },
      (err, stdout) => err ? reject(new Error("Unconfirmed CLI result")) : resolve(stdout));
    child.stdin?.end();
  });
}

export const claudeArgs = (prompt: "Reply only OK") => [
  "-p", prompt, "--model", "haiku", "--effort", "low", "--restricted", "--tools", "",
  "--disable-slash-commands", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
  "--system-prompt", "Answer briefly.", "--output-format", "stream-json", "--verbose"
];

export const googleArgs = (prompt: "Reply only OK") => [
  "--model", "gemini-4-hydrogen", "--effort", "low", "--mode", "plan",
  "--disable-slash-commands", "--sandbox", "--output-format", "json", "--print-timeout", "40s",
  "--settings", JSON.stringify({ useG1Credits: false, toolPermission: "strict",
    permissions: { deny: ["command(*)", "write_file(*)", "read_file(*)", "read_url(*)", "mcp(*)"] } }),
  "-p", prompt
];

export function claudeResult(output: string, record: (snapshot: ClaudeRateLimitSnapshot) => void) {
  let tokens = 0;
  for (const line of output.trim().split("\n")) {
    const event = JSON.parse(line);
    const reading = parseClaudeRateLimitEvent(event);
    if (reading) record(reading);
    const u = event.type === "result" && event.usage;
    if (u) tokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
  }
  return tokens;
}

export async function readCodex(server: CodexAppServer, quotaOnly = false) {
  const [limits, models, account] = (await Promise.all([
    server.request("account/rateLimits/read"),
    quotaOnly ? undefined : server.request("model/list", {}),
    server.request("account/read", {})
  ])) as [
    { rateLimits?: unknown; accountId?: string; ordinaryUsageAllowed?: boolean; rateLimitsByLimitId?: Record<string, unknown> },
    unknown, { account?: { type?: string; planType?: string } | null }
  ];
  return {
    rateLimits: limits?.rateLimitsByLimitId ? limits.rateLimitsByLimitId.codex : limits?.rateLimits,
    accountId: limits?.accountId, allowed: limits?.ordinaryUsageAllowed, models,
    accountType: account?.account?.type ?? null, planType: account?.account?.planType ?? null
  };
}

export function codexTurn(adapter: CodexAdapter, prompt: "Reply only OK", scope: string, guard: () => boolean) {
  return isolated(cwd => adapter.withServer(async server => {
    const model = "gpt-6-luna";
    const login = await readCodex(server, true);
    const current = codexWindow(login);
    if (!current || current.scope !== scope || current.state !== "idle" || !current.includedOnly ||
        Math.round((current.weekLeft ?? 0) * 10000) / 10000 < MIN_QUOTA_HEADROOM || !guard()) throw new Error("Eligibility changed");
    const { config } = await server.request("config/read", { includeLayers: false }) as { config: { mcp_servers?: object; plugins?: object } };
    if (Object.keys(config.mcp_servers ?? {}).length || Object.keys(config.plugins ?? {}).length) throw new Error("Quota profile has extensions");
    const start = await server.request("thread/start", {
      cwd, model, modelProvider: "openai", ephemeral: true, sandbox: "read-only", approvalPolicy: "never",
      baseInstructions: "Answer briefly.", developerInstructions: "", serviceTier: null,
      config: { project_doc_max_bytes: 0, web_search: "disabled", model_reasoning_effort: "low",
        mcp_servers: {}, plugins: {},
        features: { shell_tool: false, multi_agent: false, apps: false, hooks: false },
        memories: { generate_memories: false, use_memories: false } }
    }) as { thread: { id: string; ephemeral: boolean }; model: string; modelProvider: string; instructionSources?: string[] };
    if (!start.thread.id || !start.thread.ephemeral || start.instructionSources?.length ||
        start.model !== model || start.modelProvider !== "openai" || !guard()) throw new Error("Unisolated profile");
    const threadId = start.thread.id;
    return new Promise<number>((resolve, reject) => {
      let tokens = 0;
      const timeout = setTimeout(() => fail(), 45_000);
      function fail() { clearTimeout(timeout); reject(new Error("Unconfirmed Codex turn")); }
      server.onExit(fail);
      server.onNotification((method, raw) => {
        const event = raw as { threadId?: string; turn?: { status?: string }; tokenUsage?: { last?: { totalTokens?: number } } };
        if (event?.threadId !== threadId) return;
        if (method === "thread/tokenUsage/updated") tokens = event.tokenUsage?.last?.totalTokens ?? 0;
        if (method === "turn/completed") {
          clearTimeout(timeout);
          if (event.turn?.status === "completed") resolve(tokens);
          else fail();
        }
      });
      void server.request("turn/start", {
        threadId, cwd, model, effort: "low", summary: "none", approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", networkAccess: false },
        input: [{ type: "text", text: prompt, text_elements: [] }]
      }).catch(fail);
    });
  }, cwd));
}

// A dedicated Google home can still acquire global extensions after setup.
export function checkGoogleHome(home: string) {
  for (const name of ["config/hooks.json", "config/mcp_config.json", "GEMINI.md"]) {
    const file = path.join(home, ".gemini", name);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8").trim();
    if (!text) continue;
    if (name.endsWith(".md")) throw new Error("Google instructions installed");
    const config = JSON.parse(text);
    if (Object.keys(config.mcpServers ?? config.hooks ?? config).length) throw new Error("Google extensions installed");
  }
}
