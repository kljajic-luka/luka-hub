import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { CodexAdapter, CodexAppServer } from "@luka-ai-hub/core";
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
