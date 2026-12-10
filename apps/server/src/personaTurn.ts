import {
  isGrokPinnedSpeaker,
  type AgentRouteHealth,
  type EffortLevel,
  type PersonaEngine,
  type RoleCard
} from "@luka-ai-hub/core";
import type { MessageRecord } from "./db.js";

/**
 * Pure rules for running a role card on an engine (ADR 0041, decision 1).
 * The server owns the run itself.
 */

export type LocalPersonaEngine = Exclude<PersonaEngine, "grok">;

/** What a local persona turn reads of the thread, next to the shared thread state. */
export const PERSONA_TRANSCRIPT = { maxMessages: 12, maxChars: 16_000 } as const;

const LOCAL_ENGINES: readonly LocalPersonaEngine[] = ["claude", "antigravity"];

/**
 * The engine for one persona turn. `@grok-pm` is always Grok Bot, then this turn's
 * pick, then the thread's pin; with neither, the first healthy local engine. A pinned
 * engine that is unavailable returns null: the hub never swaps engines silently, and
 * never falls back to Grok Bot on its own.
 */
export function resolvePersonaEngine(opts: {
  speaker: string;
  requested?: PersonaEngine | null;
  threadPin?: PersonaEngine | null;
  availableAgents: readonly string[];
  health?: Partial<Record<string, AgentRouteHealth>>;
}): PersonaEngine | null {
  const grokOff = !opts.availableAgents.includes("grok");
  const asked = isGrokPinnedSpeaker(opts.speaker) ? "grok" : (opts.requested ?? opts.threadPin ?? null);
  // Grok Bot switched off (HUB_GROK_BOT): a Grok pin falls through to the local engines.
  const pin = asked === "grok" && grokOff ? null : asked;
  if (pin) return opts.availableAgents.includes(pin) ? pin : null;
  const available = LOCAL_ENGINES.filter((id) => opts.availableAgents.includes(id));
  const healthy = available.find((id) => !opts.health?.[id]?.cooldownActive && !opts.health?.[id]?.lowQuota);
  const notCooling = available.find((id) => !opts.health?.[id]?.cooldownActive);
  return healthy ?? notCooling ?? available[0] ?? null;
}

/** Claude persona turns use Sonnet; Antigravity keeps Luka's saved model. */
export function personaModelPick(engine: LocalPersonaEngine): { model?: string; effort?: EffortLevel } {
  return engine === "claude" ? { model: "sonnet", effort: "medium" } : {};
}

function toolsSentence(card: RoleCard, engine: LocalPersonaEngine): string {
  const can: string[] = [];
  if (card.tools.includes("read")) can.push("read files in this folder");
  // Antigravity has no per-turn tool list, only its read-only ask mode.
  if (card.tools.includes("web") && engine === "claude") can.push("search the web");
  const allowed = can.length ? `You may ${can.join(" and ")}.` : "Answer from what is written here.";
  return `${allowed} You cannot edit files, run commands, commit or push.`;
}

export function buildPersonaRoleBlock(card: RoleCard, engine: LocalPersonaEngine): string {
  return [
    `=== YOUR ROLE: ${card.handle} (${card.role}) ===`,
    `You are ${card.handle} in Luka's hub thread, one voice among Luka, coding agents and other personas. Answer in this role, not as a coding agent.`,
    ...(card.voice ? [`Voice: ${card.voice}`] : []),
    card.instructions,
    toolsSentence(card, engine),
    "Keep it short: say what matters for this thread and stop. Never read secrets or `.env` files."
  ]
    .filter(Boolean)
    .join("\n");
}

const REPLY_LIMIT = 3;
const REPLY_CHARS = 2_000;

/**
 * Persona replies a coding session has not seen: everything personas said since
 * that agent's own last turn. A resumed CLI session has no other way to read them.
 */
export function personaRepliesSince(
  messages: readonly MessageRecord[],
  agentId: string
): string | undefined {
  const lastOwn = messages.findLastIndex(
    (m) => m.role === "assistant" && m.agent === agentId && !m.metadata?.personaId
  );
  const replies = messages
    .slice(lastOwn + 1)
    .filter(
      (m) =>
        m.role === "assistant" &&
        typeof m.metadata?.personaId === "string" &&
        !m.metadata.pending &&
        !m.metadata.error &&
        m.content.trim()
    )
    .slice(-REPLY_LIMIT);
  if (replies.length === 0) return undefined;
  return replies
    .map((m) => {
      const handle = typeof m.metadata?.personaHandle === "string" ? m.metadata.personaHandle : "persona";
      const text = m.content.trim();
      return `[${handle}]: ${text.length > REPLY_CHARS ? `${text.slice(0, REPLY_CHARS - 1)}…` : text}`;
    })
    .join("\n\n");
}
