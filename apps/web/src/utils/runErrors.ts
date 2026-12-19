import type { AgyAccountInfo, UsageSignal } from "../types.ts";

export type RunErrorKind =
  | "quota"
  | "rate_limit"
  | "context_full"
  | "auth"
  | "binary_missing"
  | "overloaded"
  | "interrupted"
  | "network"
  | "unknown";

export type RunErrorActionId =
  | "retry"
  | "ask_other_agent"
  | "compact"
  | "switch_account"
  | "continue_session";

export interface RunErrorAction {
  id: RunErrorActionId;
  label: string;
  primary?: boolean;
  targetSlot?: number;
  targetAgent?: "claude" | "antigravity";
}

export interface FriendlyRunError {
  kind: RunErrorKind;
  headline: string;
  summary: string;
  actions: RunErrorAction[];
  rawDetail: string;
}

export interface RunErrorContext {
  agent?: string | null;
  usage?: UsageSignal | null;
  interrupted?: boolean;
  agyAccounts?: AgyAccountInfo[];
  activeAgySlot?: number | null;
  canSwitchAgent?: boolean;
}

function isAgyAccountAvailable(acct: AgyAccountInfo): boolean {
  if (!acct.signedIn || acct.quota.error) return false;
  for (const g of acct.quota.groups) {
    if (
      g.windows.length > 0 &&
      g.windows.every((w) => w.usedFraction >= 1 || w.status === "rejected")
    ) {
      return false;
    }
  }
  return true;
}

function findAlternateAgyAccount(
  accounts: AgyAccountInfo[] | undefined,
  activeSlot: number | null | undefined
): AgyAccountInfo | undefined {
  if (!accounts || accounts.length === 0) return undefined;
  return accounts.find((acct) => acct.slot !== activeSlot && isAgyAccountAvailable(acct));
}

function agentLabel(agent?: string | null): string {
  if (agent === "antigravity") return "Antigravity";
  if (agent === "claude") return "Claude";
  if (agent === "codex") return "Codex";
  return agent ? agent : "The agent";
}

function otherAgentTarget(agent?: string | null): "claude" | "antigravity" | undefined {
  if (agent === "claude") return "antigravity";
  // Codex is picked by hand (kickoff slice 2); when it stops, Claude is the way back.
  if (agent === "antigravity" || agent === "codex") return "claude";
  return undefined;
}

/** Maps raw CLI/SSE run failures into calm plain-English error cards and contextual fixes. */
export function classifyRunError(rawError: string, ctx: RunErrorContext = {}): FriendlyRunError {
  const rawDetail = rawError.trim() || "Run interrupted before completion.";
  const low = rawDetail.toLowerCase();
  const code = ctx.usage?.code ?? "";
  const who = agentLabel(ctx.agent);
  const altAgent = ctx.canSwitchAgent !== false ? otherAgentTarget(ctx.agent) : undefined;
  const altLabel = altAgent === "antigravity" ? "Ask Antigravity" : altAgent === "claude" ? "Ask Claude" : null;
  const altAgy = ctx.agent === "antigravity" ? findAlternateAgyAccount(ctx.agyAccounts, ctx.activeAgySlot) : undefined;

  if (ctx.interrupted || code === "aborted" || /interrupted|aborted|cancelled by user/i.test(low)) {
    return {
      kind: "interrupted",
      headline: "The run paused before finishing",
      summary: "Your session is preserved, so you can continue right where it left off.",
      actions: [
        { id: "continue_session", label: "Continue session", primary: true },
        { id: "retry", label: "Retry" }
      ],
      rawDetail
    };
  }

  if (/(context.*(length|limit|window|full)|too many tokens|prompt is too long|maximum context)/i.test(low)) {
    return {
      kind: "context_full",
      headline: "This thread's context window is full",
      summary: "Compacting trims older details into a short brief so the session can continue.",
      actions: [
        { id: "compact", label: "Compact session", primary: true },
        ...(altAgent && altLabel ? [{ id: "ask_other_agent" as const, label: altLabel, targetAgent: altAgent }] : [])
      ],
      rawDetail
    };
  }

  if (
    code === "quota_exceeded" ||
    /5[- ]hour limit|(?:session|weekly) limit|hit your (?:[a-z0-9-]+ ){0,2}limit|quota|out of credits|spending limit|usage limit/i.test(low)
  ) {
    const actions: RunErrorAction[] = [];
    if (altAgy) {
      actions.push({
        id: "switch_account",
        label: `Switch to ${altAgy.label}`,
        primary: true,
        targetSlot: altAgy.slot
      });
    }
    if (altAgent && altLabel) {
      actions.push({
        id: "ask_other_agent",
        label: altLabel,
        primary: actions.length === 0,
        targetAgent: altAgent
      });
    }
    actions.push({ id: "retry", label: "Retry" });
    return {
      kind: "quota",
      headline: `${who} hit its usage limit`,
      summary: altAgy
        ? `Another signed-in account (${altAgy.label}) has capacity, or you can hand this turn to the other agent.`
        : "You can switch to the other agent or try again after the window resets.",
      actions,
      rawDetail
    };
  }

  if (code === "rate_limited" || /\b429\b|rate[- ]limit|too many requests/i.test(low)) {
    const retryHint = ctx.usage?.retryAfterSeconds
      ? ` Wait about ${ctx.usage.retryAfterSeconds}s and retry, or hand off to the other agent.`
      : " Wait a few seconds and retry, or hand off to the other agent.";
    return {
      kind: "rate_limit",
      headline: `${who} is temporarily rate-limited`,
      summary: `${who} asked to slow down.${retryHint}`,
      actions: [
        ...(altAgy
          ? [{ id: "switch_account" as const, label: `Switch to ${altAgy.label}`, targetSlot: altAgy.slot }]
          : []),
        { id: "retry", label: "Retry", primary: !altAgy },
        ...(altAgent && altLabel ? [{ id: "ask_other_agent" as const, label: altLabel, targetAgent: altAgent }] : [])
      ],
      rawDetail
    };
  }

  if (code === "overloaded" || /\b529\b|overloaded|capacity|temporarily unavailable/i.test(low)) {
    return {
      kind: "overloaded",
      headline: `${who} is temporarily busy`,
      summary: "The provider is overloaded right now. Retrying in a moment or switching agents usually works.",
      actions: [
        { id: "retry", label: "Retry", primary: true },
        ...(altAgent && altLabel ? [{ id: "ask_other_agent" as const, label: altLabel, targetAgent: altAgent }] : [])
      ],
      rawDetail
    };
  }

  if (code === "auth_error" || (!/(timed out|timeout|econnrefused|econnreset|network|fetch failed)/i.test(low) &&
    /not authenticated|not logged in|sign[ -]in|login|authentication_error|oauth token (?:has )?expired|api key|\bunauthorized\b|\b401\b/i.test(low))) {
    return {
      kind: "auth",
      headline: `${who} needs a fresh sign-in`,
      summary: "Open the Inspector's Accounts panel to check your login, or try the other agent.",
      actions: [
        ...(altAgent && altLabel ? [{ id: "ask_other_agent" as const, label: altLabel, primary: true, targetAgent: altAgent }] : []),
        { id: "retry", label: "Retry" }
      ],
      rawDetail
    };
  }

  if (code === "binary_missing" || /enoent|not found on path|cli.*not installed/i.test(low)) {
    return {
      kind: "binary_missing",
      headline: `${who} CLI was not found`,
      summary: `The hub could not find the ${who} command on this machine.`,
      actions: [
        ...(altAgent && altLabel ? [{ id: "ask_other_agent" as const, label: altLabel, primary: true, targetAgent: altAgent }] : [])
      ],
      rawDetail
    };
  }

  // WebKit says "Load failed" and Chromium "Failed to fetch" when the Mac does not answer: never the engine's fault (F64).
  if (/(timed out|timeout|econnrefused|econnreset|network|fetch failed|failed to fetch|load failed|lost connection to the hub)/i.test(low)) {
    return {
      kind: "network",
      headline: "The connection dropped mid-run",
      summary: "Check your connection or retry; you can also ask the other agent.",
      actions: [
        { id: "retry", label: "Retry", primary: true },
        ...(altAgent && altLabel ? [{ id: "ask_other_agent" as const, label: altLabel, targetAgent: altAgent }] : [])
      ],
      rawDetail
    };
  }

  return {
    kind: "unknown",
    headline: `${who} hit a snag`,
    summary: "The run stopped unexpectedly. You can retry this turn or inspect the technical detail below.",
    actions: [
      { id: "retry", label: "Retry", primary: true },
      ...(altAgent && altLabel ? [{ id: "ask_other_agent" as const, label: altLabel, targetAgent: altAgent }] : [])
    ],
    rawDetail
  };
}

/** States Luka can recover from by waiting or switching: they warn, they are not failures (report 4.8). */
const RECOVERABLE: ReadonlySet<RunErrorKind> = new Set(["quota", "rate_limit", "context_full", "overloaded", "interrupted"]);

export function isRecoverableRunError(rawError: string, ctx: RunErrorContext = {}): boolean {
  return RECOVERABLE.has(classifyRunError(rawError, ctx).kind);
}
