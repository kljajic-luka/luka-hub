import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { CodexAppServer } from "@luka-ai-hub/core";
import { AccountsService } from "../src/accounts.js";
import { HubDatabase } from "../src/db.js";
import { claudeWindow, readCodex, personalEnv, providerWindow } from "../src/kickoffTurns.js";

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

it.each(["pro", "free", null])("only reads Claude auth at reset, even if Pro lapsed to %s", async plan => {
  const run = vi.fn(async () => ({
    stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "test@example.invalid", subscriptionType: Date.now() < reset ? "pro" : plan }),
    stderr: "", code: 0
  }));
  const accounts = new AccountsService({ stateDir: dir, run, claudeEnv: () => ({ CLAUDE_CONFIG_DIR: dir }) });
  accounts.recordClaudeRateLimit(claude());
  accounts.startResetChecks(db, () => false);
  await expect(accounts.setResetCheck(true, "claude", true)).rejects.toThrow(/credits/);
  expect(run).not.toHaveBeenCalled();
  await accounts.setResetCheck(true, "claude");
  run.mockClear();
  await vi.advanceTimersByTimeAsync(120000);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith("claude", ["auth", "status", "--json"], expect.anything());
  expect(claudeWindow("a", claude(), reset)?.includedOnly).toBe(false);
});

it("blocks stale Claude data, overage, and weekly use above 60%", () => {
  vi.setSystemTime(reset + 60000);
  expect(claudeWindow("a", { ...claude(), usingOverage: true }, reset)).toBeNull();
  expect(claudeWindow("a", { ...claude(), observedAt: new Date(reset - 18000000).toISOString() }, reset)).toBeNull();
  const data = claude();
  data.windows[1].usedFraction = 0.61;
  expect(claudeWindow("a", data, reset)?.weekLeft).toBe(0);
  expect(personalEnv({ ANTHROPIC_API_KEY: "fake", OPENAI_API_KEY: "fake", GEMINI_API_KEY: "fake", HUB_TOKEN: "fake" })).toEqual({});
});

it("limits the active Gemini group to usage reads even with a full bucket", async () => {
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
  const accounts = new AccountsService({ stateDir: dir, run, agyEnv: home => ({ HOME: home }) });
  accounts.startResetChecks(db, () => false);
  await expect(accounts.setResetCheck(true, "antigravity", true)).rejects.toThrow(/Pro/);
  expect(run).not.toHaveBeenCalled();
  await accounts.setResetCheck(true, "antigravity");
  run.mockClear();
  await vi.advanceTimersByTimeAsync(120000);
  expect(run.mock.calls.map(([, args]) => args)).toEqual([["usage", "--json"]]);
  expect(providerWindow("antigravity:a:gemini", claude().windows, Date.now())?.includedOnly).toBe(false);
});

it("uses only Codex quota and account reads for a Plus account with no credits", async () => {
  const request = vi.fn(async (method: string, _params?: unknown) => {
    if (method === "account/read") return { account: { type: "chatgpt", planType: "plus" } };
    if (method === "account/rateLimits/read") return {
      accountId: "one", ordinaryUsageAllowed: true, rateLimitsByLimitId: { codex: {
        limitId: "codex", credits: { hasCredits: false, unlimited: false },
        primary: { windowDurationMins: 300, usedPercent: 0, resetsAt: null },
        secondary: { windowDurationMins: 10080, usedPercent: 18, resetsAt: Date.parse(week) / 1000 }
      } }
    };
    throw new Error("unexpected method");
  });
  const server = { request } as unknown as CodexAppServer;
  const accounts = new AccountsService({ stateDir: dir, codexRead: only => readCodex(server, only) });
  accounts.startResetChecks(db, () => false);
  await expect(accounts.setResetCheck(true, "codex", true)).rejects.toThrow(/included/);
  expect(request).not.toHaveBeenCalled();
  await readCodex(server, true);
  expect(request.mock.calls.map(([method]) => method)).toEqual(["account/rateLimits/read", "account/read"]);
});
