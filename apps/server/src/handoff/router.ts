import type { HandoffIntentMode } from "@luka-ai-hub/core";
import type { AgentSessionCursor, HandoffAgent, HandoffSyncMode } from "./types.js";

export const CLAUDE_SUBSCRIPTION_TTL_SEC = 3300;
export const CLAUDE_CREDITS_TTL_SEC = 270;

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
  if (input.toAgent !== "claude") return fresh(`${input.toAgent}_requires_fresh`);
  if (!cursor?.cliSessionId) return fresh("no_cursor_session");
  if (cursor.sessionCompacted) return fresh("session_compacted");
  if (input.gitBranchChangedOrReset) return fresh("git_branch_changed_or_reset");
  const safeTtlSec = input.onUsageCredits ? CLAUDE_CREDITS_TTL_SEC : CLAUDE_SUBSCRIPTION_TTL_SEC;
  if ((input.nowMs - cursor.lastActiveAtMs) / 1000 > Math.min(safeTtlSec, cursor.cacheTtlSec)) {
    return fresh("cache_ttl_expired");
  }
  if (cursor.estimatedCtxTokens > 40_000) return fresh("context_budget_exceeded");
  if (input.interveningTurns > 6) return fresh("too_many_intervening_turns");
  if (input.deltaPatchTokens > 2_000) return fresh("delta_budget_exceeded");
  return { syncMode: "resume_delta", decisionReason: "claude_warm_delta" };
}

export function suggestHandoffIntent(turn?: { error?: unknown; cancelled?: unknown } | null): HandoffIntentMode {
  return turn?.error || turn?.cancelled ? "unstick" : "continue";
}
