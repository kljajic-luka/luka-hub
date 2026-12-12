import { createHash } from "node:crypto";
import type { ClaudeRateLimitSnapshot, CodexAppServer, QuotaWindow } from "@luka-ai-hub/core";
import { CLAUDE_WEEKLY_GATE } from "./watch/quota.js";
import type { WindowCheck } from "./quotaKickoff.js";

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
    // Neither the last Claude overage flag nor a Gemini bucket proves billing eligibility.
    includedOnly: false,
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

export function personalEnv(env: NodeJS.ProcessEnv) {
  const keep = ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "SHELL", "CLAUDE_CONFIG_DIR",
    "AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "CLAUDE_CODE_DISABLE_AUTO_MEMORY", "CLAUDE_CODE_DISABLE_CLAUDE_MDS"];
  return Object.fromEntries(keep.filter(key => env[key]).map(key => [key, env[key]]));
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
