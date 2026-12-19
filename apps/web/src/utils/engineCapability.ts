/**
 * Whether an engine can take a turn now (ADR 0075 F42), from the same facts Health reads
 * (`healthSummary`), so the two never disagree. Pure: every recovery action (Send, Start
 * building, Retry, Hand off, Review, the quota card) asks it at the moment of the tap.
 *
 * Only confirmed trouble holds a send: the hub says the engine's command is unavailable, or
 * Claude's own sign-in reading says signed out, blocked or mid sign-in. A hub that does not
 * answer, telemetry never read, an engine the hub did not list, an unread or failed sign-in
 * check and unknown quota are no evidence against an engine: `unknown`, which never blocks.
 */
import type { AgentTelemetry } from "../types.ts";
import { engineName, plainEngineReason, sanitizeDetail } from "./plainReason.ts";

export type EngineCapability =
  | { state: "ready" }
  | {
      state: "unavailable";
      /** One plain sentence: "Codex is not installed on the Mac." */
      reason: string;
      /** The hub's own words, sanitized, for Details. */
      detail: string;
      /** Claude's sign-in is the fix: the sign-in card can repair it here. */
      signIn?: boolean;
    }
  | { state: "unknown" };

export interface CapabilityFacts {
  /** Null while the hub's telemetry was never read. */
  agents: readonly AgentTelemetry[] | null;
  /** Claude's sign-in reading (`ClaudeStatus["state"]`), when this hub manages it. */
  claudeSignIn?: string | null;
  /** False while the hub does not answer: then nothing about an engine is known. */
  hubAnswers?: boolean;
}

const SIGN_IN_HOLDS = new Set(["missing", "blocked", "waiting", "confirm"]);

export function engineCapability(id: string | null | undefined, facts: CapabilityFacts): EngineCapability {
  if (!id || facts.hubAnswers === false) return { state: "unknown" };
  if (id === "claude" && facts.claudeSignIn && SIGN_IN_HOLDS.has(facts.claudeSignIn)) {
    const blocked = facts.claudeSignIn === "blocked";
    return {
      state: "unavailable",
      reason: blocked ? "Claude needs your personal account." : facts.claudeSignIn === "missing" ? "Claude is signed out." : "Claude's sign-in is not finished.",
      detail: `Claude sign-in: ${facts.claudeSignIn}`,
      signIn: true
    };
  }
  const agent = facts.agents?.find((a) => a.id === id);
  if (!agent) return { state: "unknown" };
  if (agent.available === false) {
    return {
      state: "unavailable",
      reason: plainEngineReason(id, agent.unavailableReason, agent.displayName),
      detail: sanitizeDetail(agent.unavailableReason) || `${engineName(id, agent.displayName)} did not answer the hub's check.`
    };
  }
  return { state: "ready" };
}

/** The order alternatives are named in. Codex is listed for a hand-picked choice, never preselected first (ADR 0057). */
const ALTERNATIVES = ["claude", "antigravity", "codex"] as const;
export type AlternativeEngine = (typeof ALTERNATIVES)[number];

/**
 * The engines that can take this turn instead: confirmed ready, never the one that stopped.
 * Unknown is not ready here: a hand-off is offered only where it is known to work.
 */
export function readyAlternatives(current: string | null | undefined, capability: (id: string) => EngineCapability): AlternativeEngine[] {
  return ALTERNATIVES.filter((id) => id !== current && capability(id).state === "ready");
}

/** True when the tap must not dispatch: the engine is known not to run. Unknown never holds. */
export function holdsDispatch(capability: EngineCapability): capability is Extract<EngineCapability, { state: "unavailable" }> {
  return capability.state === "unavailable";
}

/**
 * The engine a hand-off opens on: the one he picked, else the first ready engine that is not
 * Codex. Codex is picked by hand (AGENTS.md): listed by name, never preselected, so with only
 * Codex ready nothing is chosen until he taps it.
 */
export function defaultHandoffTarget<T extends string>(targets: readonly T[], picked: string | undefined): T | undefined {
  return targets.find((id) => id === picked) ?? targets.find((id) => id !== "codex");
}
