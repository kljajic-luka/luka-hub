import type { AccountSnapshot, AgentTelemetry, KickoffPlanData, ThreadMessage } from "../types.ts";
import { activeAgyAccount, LOW_REMAINING, pct, windowRemaining } from "./capacity.ts";
import { getAgentVisual } from "./format.ts";

export type TeammateId = "antigravity" | "claude" | "grok";

export interface TeammateChoice {
  id: TeammateId;
  label: string;
  subtitle: string;
  available: boolean;
  tone: "ok" | "warn" | "err";
  reason?: string;
}

const TEAMMATE_ORDER: TeammateId[] = ["antigravity", "claude", "grok"];

function activeQuotaRemaining(snap: AccountSnapshot | undefined, now: number): number | null {
  if (!snap) return null;
  const group = snap.quota.groups.find((g) => g.name === snap.quota.activeGroup) ?? snap.quota.groups[0];
  const five = group?.windows.find((w) => w.window === "5h") ?? group?.windows[0];
  return windowRemaining(five, now);
}

/**
 * Resolves Day-1 teammate choices with live availability, active Google account badge, and
 * remaining quota so a new project never starts blindly on an unavailable or exhausted agent.
 */
export function resolveTeammateChoices(
  agents: AgentTelemetry[],
  accounts: AccountSnapshot[] | null | undefined,
  now = Date.now()
): TeammateChoice[] {
  // Grok Bot is off unless the server registers it (HUB_GROK_BOT=on).
  const order = TEAMMATE_ORDER.filter((id) => id !== "grok" || agents.some((a) => a.id === "grok"));
  return order.map((id) => {
    const telemetry = agents.find((a) => a.id === id);
    const snap = id === "grok" ? undefined : accounts?.find((a) => a.agent === id);
    const label = id === "grok" ? "Grok PM" : getAgentVisual(id).shortName;
    const available = telemetry?.available ?? true;
    const accountLabel = id === "antigravity" ? activeAgyAccount(snap)?.label ?? null : null;

    if (!available) {
      return {
        id, label, subtitle: "Unavailable", available: false, tone: "err",
        reason: telemetry?.unavailableReason || "Not signed in on this host."
      };
    }
    if (id === "grok") {
      return {
        id, label, subtitle: "Async brief", available: true, tone: "ok",
        reason: "Drafts the kickoff brief and blocking questions for async review."
      };
    }

    const remaining = activeQuotaRemaining(snap, now);
    const constrained = telemetry?.lastStatus === "rate_limited" || telemetry?.lastStatus === "error";
    if (constrained || (remaining !== null && remaining <= LOW_REMAINING + 1e-9)) {
      const leftText = remaining !== null ? `${pct(remaining)}% left` : "Low quota";
      return {
        id, label, subtitle: accountLabel ? `${accountLabel} · ${leftText}` : leftText,
        available: true, tone: "warn",
        reason: telemetry?.lastHint || `${label}${accountLabel ? ` (${accountLabel})` : ""} is running low on quota.`
      };
    }
    return { id, label, subtitle: accountLabel ? `Ready · ${accountLabel}` : "Ready", available: true, tone: "ok" };
  });
}

/** Picks the first healthy coding teammate, falling back to any available teammate. */
export function pickDefaultTeammate(choices: ReadonlyArray<TeammateChoice>): TeammateId {
  return (
    choices.find((c) => c.id !== "grok" && c.available && c.tone === "ok") ??
    choices.find((c) => c.id !== "grok" && c.available) ??
    choices.find((c) => c.available)
  )?.id ?? "antigravity";
}

/** Picks the first ready coding agent (`antigravity` or `claude`) for building Step 1. */
export function pickCodingTeammate(agents: AgentTelemetry[]): "antigravity" | "claude" | null {
  const ready = agents.find((a) => (a.id === "antigravity" || a.id === "claude") && a.available);
  if (ready && (ready.id === "antigravity" || ready.id === "claude")) return ready.id;
  return agents.length === 0 ? "antigravity" : null;
}

const QUESTION_REPLY_RE = /^(?:My choice for "|(?:\d+\.|[-*])\s+.+?\s->\s)/m;

/**
 * Returns true once the thread has moved past the kickoff brief (and optional question answers)
 * into building or follow-up implementation turns.
 */
export function hasKickoffBuildStarted(messages: ReadonlyArray<ThreadMessage>, kickoffMessageId: string): boolean {
  const idx = messages.findIndex((m) => m.id === kickoffMessageId);
  if (idx === -1) return false;
  const after = messages.slice(idx + 1);
  if (after.length === 0) return false;
  if (after.some((m) => (m.metadata?.changedFiles?.length ?? 0) > 0 || Boolean(m.metadata?.worktreeBranch) || (m.metadata?.todos?.length ?? 0) > 0)) {
    return true;
  }
  const hasAnswered = Boolean(messages[idx]!.metadata?.questionAnswers && Object.keys(messages[idx]!.metadata!.questionAnswers!).length > 0);
  let consumedQuestionReply = false;
  for (const m of after) {
    if (m.role !== "user") continue;
    if (hasAnswered && !consumedQuestionReply && QUESTION_REPLY_RE.test(m.content)) {
      consumedQuestionReply = true;
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Formats the grounded Step-1 build prompt sent when clicking "Start building" on a kickoff plan.
 */
export function buildKickoffBuildPrompt(
  plan: KickoffPlanData,
  answeredDecisions: ReadonlyArray<{ question: string; answer: string }> = []
): string {
  const lines: string[] = [
    plan.startingStep
      ? `Let's build the first step now: ${plan.startingStep}`
      : `Let's start building the first version${plan.v1Summary ? `: ${plan.v1Summary}` : "."}`
  ];
  if (plan.v1Summary && plan.startingStep) lines.push("", `First version goal: ${plan.v1Summary}`);
  if (answeredDecisions.length > 0) {
    lines.push("", "Decisions:", ...answeredDecisions.map((d) => `- ${d.question} -> ${d.answer}`));
  }
  lines.push("", "Make the smallest working change first, verify it, and update STATE.md as you move forward.");
  return lines.join("\n");
}
