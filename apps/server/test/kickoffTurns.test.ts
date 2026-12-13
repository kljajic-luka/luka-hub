import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { CodexAdapter, CodexAppServer } from "@luka-ai-hub/core";
import { UsageReadError } from "../src/quotaDiagnostics.js";
import { AccountsService } from "../src/accounts.js";
import { HubDatabase } from "../src/db.js";
import { claudeWindow, codexTurn, personalEnv, scopeFor } from "../src/kickoffTurns.js";

const reset = Date.parse("2026-12-12T13:00:00Z");
const week = new Date(reset + 86400000).toISOString();
const claude = () => ({
  observedAt: new Date(reset - 120000).toISOString(), usingOverage: false,
  windows: [
    { window: "5h" as const, usedFraction: 1, resetsAt: new Date(reset).toISOString() },
    { window: "week" as const, usedFraction: 0.5, resetsAt: week }
  ]
});
let dir: string;
let db: HubDatabase;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(reset - 60000);
  dir = mkdtempSync(join(tmpdir(), "kickoff-test-"));
  db = new HubDatabase(":memory:");
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it("uses a fresh personal Claude login with only the expiring session, then confirms from the CLI event", async () => {
  const run = vi.fn(async () => ({
    stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "test@example.invalid", subscriptionType: "pro" }),
    stderr: "", code: 0
  }));
  const print = vi.fn(async (_bin: string, _args: string[], _env: NodeJS.ProcessEnv, _cwd: string) =>
    JSON.stringify({ type: "rate_limit_event", rate_limit_info: { isUsingOverage: false, unifiedWindows: {
      five_hour: { utilization: 0, resetsAt: reset / 1000 + 18000 },
      seven_day: { utilization: 0.51, resetsAt: Date.parse(week) / 1000 }
    } } }) + "\n" + JSON.stringify({ type: "result", usage: { input_tokens: 45, output_tokens: 1 } }));
  const accounts = new AccountsService({ stateDir: dir, run, kickoffPrint: print, claudeEnv: () => ({ CLAUDE_CONFIG_DIR: dir }) });
  accounts.recordClaudeRateLimit(claude());
  accounts.startResetChecks(db, () => false);
  await accounts.setResetCheck(true, "claude", true);
  await vi.advanceTimersByTimeAsync(120000);
  expect(print).toHaveBeenCalledTimes(1);
  const [, args, env, cwd] = print.mock.calls[0];
  expect(args.slice(0, 4)).toEqual(["-p", "Reply only OK", "--model", "haiku"]);
  expect(args).toEqual(expect.arrayContaining(["--restricted", "--no-session-persistence", "--strict-mcp-config", "--tools", "--disable-slash-commands"]));
  expect(args[args.indexOf("--tools") + 1]).toBe("");
  expect(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe("1");
  expect(existsSync(cwd)).toBe(false);
  expect((await accounts.snapshot("claude")).resetCheck?.result).toBe("Confirmed · 46 tokens");
});

it("blocks stale Claude data, overage, but allows any weekly percentage", () => {
  vi.setSystemTime(reset + 60000);
  expect(claudeWindow("a", { ...claude(), usingOverage: true }, reset)).toBeNull();
  expect(claudeWindow("a", { ...claude(), observedAt: new Date(reset - 18000000).toISOString() }, reset)).toBeNull();
  const data = claude();
  data.windows[1].usedFraction = 0.99;
  expect(claudeWindow("a", data, reset)?.weekLeft).toBeCloseTo(0.01);
  expect(personalEnv({ ANTHROPIC_API_KEY: "fake", OPENAI_API_KEY: "fake", GEMINI_API_KEY: "fake", HUB_TOKEN: "fake" })).toEqual({});
});

it("only uses the active Gemini group, disables credit usage, and rejects a moving confirmation", async () => {
  const home = join(dir, "agy-accounts", "1");
  mkdirSync(join(home, ".gemini", "antigravity-cli"), { recursive: true });
  writeFileSync(join(home, ".gemini", "antigravity-cli", "cli.log"), "OAuth: authenticated successfully as test@example.invalid");
  writeFileSync(join(dir, "agy-accounts.json"), JSON.stringify({ active: 1 }));
  const run = vi.fn(async (_bin: string, args: string[]) => {
    const buckets = [
      { window: "weekly", remaining_fraction: 0.7, reset_time: week },
      { window: "5h", remaining_fraction: Date.now() > reset ? 1 : 0.4,
        reset_time: new Date(Date.now() > reset ? Date.now() + 18000000 : reset).toISOString() }
    ];
    const groups = [
      { name: "Gemini Models", description: "Models: Gemini 4 Neon, Gemini 4 Hydrogen", buckets },
      { name: "Claude and GPT models", description: "Models: Claude Sonnet", buckets }
    ];
    return { stdout: args[0] === "usage" ? JSON.stringify({ command: { data: { groups } } }) : "{}", stderr: "", code: 0 };
  });
  const print = vi.fn(async (_bin: string, _args: string[], _env: NodeJS.ProcessEnv) => '{"response":"OK"}');
  const accounts = new AccountsService({ stateDir: dir, kickoffPrint: print, run, agyEnv: home => ({ HOME: home }) });
  accounts.startResetChecks(db, () => false);
  await accounts.setResetCheck(true, "antigravity", true);
  await vi.advanceTimersByTimeAsync(136000);
  expect(print).toHaveBeenCalledTimes(1);
  const [, args, env] = print.mock.calls[0];
  expect(env.HOME).toBe(home);
  expect(args.slice(-2)).toEqual(["-p", "Reply only OK"]);
  expect(args.slice(0, 4)).toEqual(["--model", "gemini-4-hydrogen", "--effort", "low"]);
  expect(JSON.parse(args[args.indexOf("--settings") + 1])).toMatchObject({ useG1Credits: false, toolPermission: "strict" });
  expect((await accounts.snapshot("antigravity")).resetCheck?.result).toBe("Unconfirmed");
});

it.each([false, true])("isolated Codex app-server transcript, instruction sources present = %s", async dirty => {
  let notify: (method: string, event: unknown) => void;
  const request = vi.fn(async (method: string, _params?: unknown) => {
    if (method === "account/read") return { account: { type: "chatgpt", planType: "plus" } };
    if (method === "account/rateLimits/read") return {
      accountId: "one", ordinaryUsageAllowed: true, rateLimitsByLimitId: { codex: {
        limitId: "codex", credits: { hasCredits: false, unlimited: false },
        primary: { windowDurationMins: 300, usedPercent: 0, resetsAt: null },
        secondary: { windowDurationMins: 10080, usedPercent: 18, resetsAt: Date.parse(week) / 1000 }
      } }
    };
    if (method === "config/read") return { config: {} };
    if (method === "thread/start") return { thread: { id: "private", ephemeral: true }, model: "gpt-6-luna", modelProvider: "openai", instructionSources: dirty ? ["AGENTS.md"] : [] };
    if (method === "turn/start") notify("turn/completed", { threadId: "private", turn: { status: "completed" } });
    return {};
  });
  const server = { request, onExit: vi.fn(), onNotification: (fn: typeof notify) => { notify = fn; } };
  const adapter = { withServer: (fn: (s: CodexAppServer) => unknown) => fn(server as unknown as CodexAppServer) };
  const sent = codexTurn(adapter as unknown as CodexAdapter, "Reply only OK", scopeFor("codex", "one", "codex"), () => true);
  if (dirty) await expect(sent).rejects.toThrow("Unisolated");
  else await sent;
  expect(request.mock.calls.find(([method]) => method === "thread/start")?.[1]).toMatchObject({
    ephemeral: true, model: "gpt-6-luna", sandbox: "read-only", config: { project_doc_max_bytes: 0, web_search: "disabled" }
  });
  const turns = request.mock.calls.filter(([method]) => method === "turn/start");
  expect(turns).toHaveLength(dirty ? 0 : 1);
  if (!dirty) expect(turns[0][1]).toMatchObject({ effort: "low", input: [{ type: "text", text: "Reply only OK", text_elements: [] }] });
});

function liveAccounts(usage = vi.fn(async () => ({ ...claude(), observedAt: new Date().toISOString() }))) {
  const scope = vi.fn(async (): Promise<string | null> => "claude:personal:subscription");
  const print = vi.fn(async () => "");
  const service = new AccountsService({
    stateDir: dir, claudeScope: scope, claudeUsage: usage, kickoffPrint: print,
    claudeEnv: () => ({ CLAUDE_CONFIG_DIR: dir }),
    run: async () => ({ code: 0, stdout: "{}", stderr: "" })
  });
  service.startResetChecks(db, () => false);
  return { service, usage, scope, print };
}

it("replaces both stale meters in one read, persists them and checks again before enabling", async () => {
  const { service, usage, print } = liveAccounts();
  const old = claude();
  old.windows[0].resetsAt = old.observedAt;
  old.windows[1].usedFraction = 0.65;
  service.recordClaudeRateLimit(old);
  expect((await service.snapshot("claude")).quota.readOnlyRefresh).toBe(true);
  expect(usage).not.toHaveBeenCalled();
  const fresh = { ...claude(), observedAt: new Date().toISOString() };
  fresh.windows[0].usedFraction = 0.15;
  fresh.windows[1].usedFraction = 0.02;
  usage.mockResolvedValue(fresh);
  const [a, b] = await Promise.all([service.refresh("claude"), service.snapshot("claude", { refresh: true })]);
  expect(usage).toHaveBeenCalledTimes(1);
  expect(a.quota).toEqual(b.quota);
  expect(a.quota.source).toBe("live");
  expect(a.quota.groups[0].windows).toEqual(fresh.windows);
  expect(new AccountsService({ stateDir: dir }).claudeQuotaSnapshot()?.windows).toEqual(fresh.windows);
  expect(a.resetCheck?.enabled).toBe(false);
  expect((await service.setResetCheck(true, "claude", true)).resetCheck?.checkAt).toBe(new Date(reset + 60000).toISOString());
  expect(usage).toHaveBeenCalledTimes(2);
  expect(print).not.toHaveBeenCalled();
});

it("keeps the saved age on failure and never enables from stale, partial or unverified readings", async () => {
  const { service, usage, scope, print } = liveAccounts();
  service.recordClaudeRateLimit(claude());
  scope.mockResolvedValueOnce(null);
  await expect(service.setResetCheck(true, "claude", true)).rejects.toThrow(/sign-in/);
  expect(usage).not.toHaveBeenCalled();
  usage.mockRejectedValueOnce(new Error("private terminal contents"));
  const failed = await service.refresh("claude");
  expect(failed.quota).toMatchObject({ source: "last_run", observedAt: claude().observedAt });
  expect(failed.quota.error).toMatch(/both windows/);
  const fresh = { ...claude(), observedAt: new Date().toISOString() };
  for (const bad of [claude(), { ...fresh, windows: fresh.windows.slice(0, 1) }, { ...fresh, observedAt: week }]) {
    usage.mockResolvedValueOnce(bad);
    await expect(service.setResetCheck(true, "claude", true)).rejects.toThrow(/both windows/);
  }
  scope.mockResolvedValueOnce("claude:personal:subscription").mockResolvedValueOnce(null);
  await expect(service.setResetCheck(true, "claude", true)).rejects.toThrow(/changed/);
  expect(service.claudeQuotaSnapshot()?.observedAt).toBe(claude().observedAt);
  usage.mockResolvedValue({ ...fresh, usingOverage: true });
  expect((await service.refresh("claude")).quota.error).toBeUndefined();
  await expect(service.setResetCheck(true, "claude", true)).rejects.toThrow(/credits/);
  expect((await service.snapshot("claude")).resetCheck?.enabled).toBe(false);
  expect(print).not.toHaveBeenCalled();
});

it("recovers from a Claude usage outage, starts once and takes confirmation from the Haiku event", async () => {
  const { service, usage, print } = liveAccounts();
  await service.setResetCheck(true, "claude", true);
  usage.mockRejectedValueOnce(new UsageReadError("unavailable"));
  await vi.advanceTimersByTimeAsync(120000);
  const failed = (await service.snapshot("claude")).resetCheck;
  expect(failed).toMatchObject({ result: "Claude could not load usage", recovering: true });
  expect(print).not.toHaveBeenCalled();

  usage.mockImplementationOnce(async () => {
    const idle = { ...claude(), observedAt: new Date().toISOString() };
    idle.windows[0].usedFraction = 0;
    return { ...idle, windows: [{ ...idle.windows[0], resetsAt: null }, idle.windows[1]] };
  });
  const next = reset + 5 * 3600000;
  print.mockResolvedValueOnce(JSON.stringify({ type: "rate_limit_event", rate_limit_info: {
    isUsingOverage: false, unifiedWindows: { five_hour: { utilization: 0, resetsAt: next / 1000 } }
  } }));
  await vi.advanceTimersByTimeAsync(60000);
  const status = (await service.snapshot("claude")).resetCheck;
  expect(status).toMatchObject({ recovering: false, result: "Confirmed", checkAt: new Date(next + 60000).toISOString() });
  expect(status?.history.map(h => h.event)).toEqual([
    "Confirmed", "Starting window · no resend", "Retry 1", "Claude could not load usage", "Checking usage"
  ]);
  expect(usage).toHaveBeenCalledTimes(3);
  expect(print).toHaveBeenCalledTimes(1);
});

it("shows an intervening ordinary Claude turn as active without hiding why the automatic check failed", async () => {
  const { service, usage, print } = liveAccounts();
  await service.setResetCheck(true, "claude", true);
  usage.mockRejectedValue(new UsageReadError("loading"));
  await vi.advanceTimersByTimeAsync(6 * 60000);
  expect(usage).toHaveBeenCalledTimes(4);
  const active = { ...claude(), observedAt: new Date().toISOString() };
  active.windows[0] = { window: "5h", usedFraction: 0, resetsAt: new Date(reset + 18000000).toISOString() };
  service.recordClaudeRateLimit(active);
  await vi.advanceTimersByTimeAsync(3600000);
  expect(print).not.toHaveBeenCalled();
  const check = (await service.snapshot("claude")).resetCheck;
  expect(check).toMatchObject({ recovering: false, result: "Window already started" });
  expect(check?.history.filter(h => h.event === "Claude usage timed out")).toHaveLength(3);
});
