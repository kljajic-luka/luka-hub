import { buildKickoffBuildPrompt, kickoffDecisions } from "@luka-ai-hub/core/tidyFrame";
import type { MessageRecord } from "../../db.js";
import { buildKickoffPrompt, type KickoffPlanMeta } from "../../projects.js";

/**
 * Only collapse a request the Hub can reproduce, byte for byte, from this workspace and
 * this thread. A stale plan, an edited prompt or a missing marker stays a normal text turn.
 * Keep content as sent: retries, exact-send checks and history all rely on it.
 */
export function projectStartMetadata(
  origin: unknown, prompt: string, name: string, history: readonly MessageRecord[]
): { metadata?: Record<string, unknown> } {
  if (!origin || typeof origin !== "object" || !("kind" in origin)) return {};
  if (origin.kind === "kickoff" && "intention" in origin && typeof origin.intention === "string") {
    const intention = origin.intention.trim();
    if (intention && buildKickoffPrompt({ name, intention }) === prompt) {
      return { metadata: { projectStart: { kind: "kickoff", intention } } };
    }
  }
  if (origin.kind === "build" && "planId" in origin && typeof origin.planId === "string") {
    const card = history.find((m) => m.id === origin.planId && m.role === "assistant");
    const plan = card?.metadata?.kickoffPlan as KickoffPlanMeta | undefined;
    if (!plan) return {};
    const decisions = kickoffDecisions(
      card?.metadata?.questions as { id: string; question: string }[] | undefined,
      card?.metadata?.questionAnswers as Record<string, string | string[]> | undefined
    );
    if (buildKickoffBuildPrompt(plan, decisions) === prompt) {
      return { metadata: { projectStart: { kind: "build", planId: origin.planId } } };
    }
  }
  return {};
}
