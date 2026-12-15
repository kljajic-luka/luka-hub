import {
  type AgentRouteHealth,
  buildRoleCards,
  detectGrokMention,
  detectRoleMention,
  findRoleCard,
  type GrokPersonaMeta,
  type PersonaEngine,
  type PersonaEntry,
  type RoleCard,
  rolePersonaMeta,
  routePrompt
} from "@luka-ai-hub/core";
import { HttpError } from "../../infra/http.js";
import { resolvePersonaEngine } from "../../personaTurn.js";

function toPersonaMeta(entry: PersonaEntry): GrokPersonaMeta {
  return {
    id: entry.id,
    handle: entry.handle,
    name: entry.name,
    role: entry.role,
    content: entry.content
  };
}

export function resolvePersonaMeta(
  personaIdOrHandle: string | undefined,
  personas: PersonaEntry[]
): GrokPersonaMeta | undefined {
  if (!personaIdOrHandle?.trim()) return undefined;
  const normalized = personaIdOrHandle.trim().replace(/^@/, "").toLowerCase();
  const match = personas.find(
    (p) => p.id.toLowerCase() === normalized || p.handle.replace(/^@/, "").toLowerCase() === normalized
  );
  if (match) return toPersonaMeta(match);
  const card = findRoleCard(buildRoleCards(personas), normalized);
  if (card) return rolePersonaMeta(card, "grok");
  return {
    id: normalized,
    handle: `@${normalized}`,
    name: normalized,
    role: "Grok Persona"
  };
}

export function resolveGrokAgentInput(
  rawAgent: string | undefined,
  rawPersona: string | undefined
): { agentInput?: string; explicitPersona?: string } {
  const personaHint = rawPersona?.trim().replace(/^@/, "").toLowerCase();
  const agentTrim = rawAgent?.trim();
  if (!agentTrim) {
    return {
      agentInput: personaHint ? "grok" : undefined,
      explicitPersona: personaHint || undefined
    };
  }
  const cleanAgent = agentTrim.replace(/^@/, "").toLowerCase();
  if (cleanAgent.startsWith("grok-") && cleanAgent !== "grok-model") {
    return {
      agentInput: "grok",
      explicitPersona: personaHint || cleanAgent
    };
  }
  if (cleanAgent === "grok") {
    return {
      agentInput: "grok",
      explicitPersona: personaHint || undefined
    };
  }
  return {
    agentInput: agentTrim,
    explicitPersona: personaHint || undefined
  };
}

export function resolveChatRoute(opts: {
  prompt: string;
  requested: string;
  explicitPersona?: string;
  availableAgents: string[];
  knownPersonaIds: string[];
  agentHealth: Partial<Record<string, AgentRouteHealth>>;
  skipGrokMentionOverride?: boolean;
}) {
  if (opts.requested === "auto") {
    return routePrompt(opts.prompt, {
      availableAgents: opts.availableAgents,
      knownPersonaIds: opts.knownPersonaIds,
      agentHealth: opts.agentHealth
    });
  }
  if (!opts.skipGrokMentionOverride) {
    const grokMention = detectGrokMention(opts.prompt, {
      availableAgents: opts.availableAgents,
      knownPersonaIds: opts.knownPersonaIds
    });
    if (grokMention) {
      if (opts.requested === "grok" && !grokMention.personaId && opts.explicitPersona) {
        return {
          ...grokMention,
          personaId: opts.explicitPersona,
          personaHandle: `@${opts.explicitPersona}`
        };
      }
      return grokMention;
    }
  }
  return {
    agentId: opts.requested,
    reason: "Explicit selection",
    scores: {},
    explicitOverride: true,
    personaId: opts.explicitPersona,
    personaHandle: opts.explicitPersona ? `@${opts.explicitPersona}` : undefined
  };
}

/**
 * The role card a chat turn addresses, if any: a bare `@pm` mention, or the persona
 * picked in the composer. `@grok-…` mentions are left to the Grok route (ADR 0041).
 */
export function resolvePersonaTarget(opts: {
  prompt: string;
  agent: string | undefined;
  persona: string | undefined;
  personas: PersonaEntry[];
  availableAgents: string[];
  health: Partial<Record<string, AgentRouteHealth>>;
  threadPin?: PersonaEngine | null;
  skipMentions: boolean;
}): { card: RoleCard; cards: RoleCard[]; engine: PersonaEngine; speaker: string } | null {
  const cards = buildRoleCards(opts.personas);
  const agent = opts.agent?.trim().replace(/^@/, "").toLowerCase() ?? "";
  let addressed: string | null = null;
  if (!opts.skipMentions) {
    const grokMention = detectGrokMention(opts.prompt, {
      availableAgents: opts.availableAgents,
      knownPersonaIds: opts.personas.map((p) => p.id).filter((id) => id.startsWith("grok-"))
    });
    if (grokMention) return null;
    addressed = detectRoleMention(opts.prompt, cards.map((card) => card.id));
  }
  if (!addressed) {
    if (agent === "persona") addressed = opts.persona?.trim() || "pm";
    else if (cards.some((card) => card.id === agent)) addressed = agent;
  }
  if (!addressed) return null;
  const card = findRoleCard(cards, addressed);
  if (!card) {
    throw new HttpError(404, `Unknown persona: ${addressed}`);
  }
  const engine = resolvePersonaEngine({
    speaker: addressed,
    threadPin: opts.threadPin,
    availableAgents: opts.availableAgents,
    health: opts.health
  });
  if (!engine) {
    throw new HttpError(
      503,
      `No engine is available for ${card.handle}. Check this thread's persona engine, or write @grok-${card.id} to use Grok Bot.`
    );
  }
  return { card, cards, engine, speaker: engine === "grok" ? `grok-${card.id}` : card.id };
}

export function isGrokPersonaAgent(id: string | undefined): boolean {
  if (!id) return false;
  const clean = id.trim().replace(/^@/, "").toLowerCase();
  if (!clean || clean === "grok-model") return false;
  return clean === "grok" || clean.startsWith("grok-");
}
