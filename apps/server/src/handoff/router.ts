import type { HandoffIntentMode } from "@luka-ai-hub/core";
import { DELTA_TOKEN_LIMIT } from "./render.js";
import type { AgentSessionCursor, HandoffAgent, HandoffSyncMode } from "./types.js";

/**
 * How long an engine's prompt cache makes a return worth resuming (ADR 0057 decision 2).
 * Antigravity has none: it always starts fresh.
 */
export const WARM_WINDOW_SEC: Record<HandoffAgent, number> = { claude: 3300, codex: 1500, antigravity: 0 };
export const CLAUDE_CREDITS_TTL_SEC = 270;
export const MAX_INTERVENING_TURNS = 6;

export function warmWindowSec(agent: HandoffAgent, onUsageCredits: boolean): number {
  return agent === "claude" && onUsageCredits ? CLAUDE_CREDITS_TTL_SEC : WARM_WINDOW_SEC[agent];
}

export function chooseHandoffSyncMode(input: {
  toAgent: HandoffAgent;
  intentMode: HandoffIntentMode;
  cursor?: AgentSessionCursor;
  gitBranchChangedOrReset: boolean;
  nowMs: number;
  onUsageCredits: boolean;
  interveningTurns: number;
  deltaPatchTokens: number;
}): { syncMode: HandoffSyncMode; decisionReason: string } {
  const fresh = (decisionReason: string) => ({ syncMode: "fresh_ledger" as const, decisionReason });
  const { cursor } = input;
  if (input.intentMode === "critique") return fresh("critique_requires_fresh");
  const windowSec = warmWindowSec(input.toAgent, input.onUsageCredits);
  if (windowSec <= 0) return fresh(`${input.toAgent}_requires_fresh`);
  if (!cursor?.cliSessionId) return fresh("no_cursor_session");
  if (cursor.sessionCompacted) return fresh("session_compacted");
  if (input.gitBranchChangedOrReset) return fresh("git_branch_changed_or_reset");
  if ((input.nowMs - cursor.lastActiveAtMs) / 1000 > Math.min(windowSec, cursor.cacheTtlSec)) {
    return fresh("cache_ttl_expired");
  }
  if (input.interveningTurns > MAX_INTERVENING_TURNS) return fresh("too_many_intervening_turns");
  if (input.deltaPatchTokens > DELTA_TOKEN_LIMIT) return fresh("delta_budget_exceeded");
  return { syncMode: "resume_delta", decisionReason: `${input.toAgent}_warm_delta` };
}

export function suggestHandoffIntent(
  turn?: { error?: unknown; cancelled?: unknown; usage?: { code?: unknown } | null } | null
): HandoffIntentMode {
  // A turn that ran out of usage was not stuck: the next engine carries on, it does not debug.
  if (isUsageLimitCode(turn?.usage?.code)) return "continue";
  return turn?.error || turn?.cancelled ? "unstick" : "continue";
}

/** The usage signal of a turn that a subscription limit stopped. */
export function isUsageLimitCode(code: unknown): boolean {
  return code === "quota_exceeded" || code === "rate_limited";
}
