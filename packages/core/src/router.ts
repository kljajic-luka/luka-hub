import type { RouteDecision } from "./types.js";

export interface AgentRouteHealth {
  cooldownActive?: boolean;
  lowQuota?: boolean;
}

export interface RouteOptions {
  availableAgents?: string[];
  knownPersonaIds?: string[];
  agentHealth?: Partial<Record<string, AgentRouteHealth>>;
}

const MENTION_ALIASES: Record<string, string> = {
  claude: "claude",
  antigravity: "antigravity",
  agy: "antigravity",
  grok: "grok",
  "grok-model": "grok-model"
};

interface ScoringRule {
  agent: string;
  patterns: Array<{ regex: RegExp; weight: number; label: string }>;
}

/**
 * Aligned with PROFILE.md:
 * - Claude Code (`claude`): UI/UX design, architecture, spec/charter, brainstorming, root-cause debugging.
 * - Antigravity (`antigravity`): Primary heavy coding, implementation, unit tests, refactors, repo scans.
 * - Grok (`grok`): Quick research, summaries, adversarial critique, ideas.
 */
const SCORING_RULES: ScoringRule[] = [
  {
    agent: "claude",
    patterns: [
      {
        regex: /\b(ui|ux|design|layout|visual|accessibility|a11y|contrast|architecture|charter|spec|brainstorm|debug|root cause|trade-?off|review)\b/gi,
        weight: 2.5,
        label: "design/architecture/review"
      },
      {
        regex: /\b(plan|strategy|multi-file refactor|migration)\b/gi,
        weight: 1.5,
        label: "planning/strategy"
      }
    ]
  },
  {
    agent: "antigravity",
    patterns: [
      {
        regex: /\b(code|edit|implement|fix|patch|refactor|test|tests|unit test|lint|typecheck|build|scan|entire repo|whole repo|codebase|all files|multi-file|long context|audit|workspace)\b/gi,
        weight: 2.5,
        label: "coding/implementation/repo-scan"
      },
      {
        regex: /\b(typescript|javascript|swift|function|module|endpoint|react|vitest|component)\b/gi,
        weight: 1,
        label: "implementation"
      }
    ]
  },
  {
    agent: "grok",
    patterns: [
      {
        regex: /\b(research|quick|summarize|summary|tldr|ideas|idea|explain|compare|pros and cons|critique)\b/gi,
        weight: 2.5,
        label: "research/ideas/summary"
      }
    ]
  }
];

const DEFAULT_PRIORITY = ["antigravity", "claude", "grok", "grok-model"];

const LEADING_AT_BOUNDARY = "(?:^|[\\s([{\"'`])";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pickHealthyAgent(
  candidates: string[],
  isAvailable: (id: string) => boolean,
  agentHealth?: Partial<Record<string, AgentRouteHealth>>
): { chosen: string; failoverFrom?: string } | null {
  const available = candidates.filter(isAvailable);
  if (available.length === 0) return null;
  if (!agentHealth) return { chosen: available[0]! };

  const healthy = available.find((id) => {
    const h = agentHealth[id];
    return !h?.cooldownActive && !h?.lowQuota;
  });
  if (healthy) {
    return {
      chosen: healthy,
      failoverFrom: healthy !== available[0] ? available[0] : undefined
    };
  }
  const notCoolingDown = available.find((id) => !agentHealth[id]?.cooldownActive);
  if (notCoolingDown) {
    return {
      chosen: notCoolingDown,
      failoverFrom: notCoolingDown !== available[0] ? available[0] : undefined
    };
  }
  return { chosen: available[0]! };
}

export function routePrompt(prompt: string, options: RouteOptions = {}): RouteDecision {
  const availableSet = options.availableAgents ? new Set(options.availableAgents) : null;
  const isAvailable = (id: string) => !availableSet || availableSet.has(id);

  // 1. Explicit @agent or @grok-<persona> mention override (require leading boundary so emails never match)
  const scores: Record<string, number> = {
    claude: 0,
    antigravity: 0,
    grok: 0
  };

  const customPersonaIds = (options.knownPersonaIds ?? [])
    .map((id) => id.replace(/^@/, "").toLowerCase())
    .filter((id) => id && id !== "grok-model" && id !== "grok");

  const personaMentionMatch = prompt.match(
    new RegExp(`${LEADING_AT_BOUNDARY}@(grok-[a-z0-9][a-z0-9_-]*)\\b`, "i")
  );
  const rawPersona = personaMentionMatch?.[1]?.toLowerCase();
  if (rawPersona && rawPersona !== "grok-model") {
    if (isAvailable("grok")) {
      return {
        agentId: "grok",
        personaId: rawPersona,
        personaHandle: `@${rawPersona}`,
        reason: `Explicit @${rawPersona} persona override`,
        scores,
        explicitOverride: true
      };
    }
    const fallback = DEFAULT_PRIORITY.find(isAvailable) ?? "grok";
    return {
      agentId: fallback,
      personaId: rawPersona,
      personaHandle: `@${rawPersona}`,
      reason: `Explicit @${rawPersona} unavailable; fell back to ${fallback}`,
      scores,
      explicitOverride: true
    };
  }

  for (const customId of customPersonaIds) {
    const customMatch = prompt.match(
      new RegExp(`${LEADING_AT_BOUNDARY}@(${escapeRegExp(customId)})\\b`, "i")
    );
    if (customMatch) {
      if (isAvailable("grok")) {
        return {
          agentId: "grok",
          personaId: customId,
          personaHandle: `@${customId}`,
          reason: `Explicit @${customId} persona override`,
          scores,
          explicitOverride: true
        };
      }
      const fallback = DEFAULT_PRIORITY.find(isAvailable) ?? "grok";
      return {
        agentId: fallback,
        personaId: customId,
        personaHandle: `@${customId}`,
        reason: `Explicit @${customId} unavailable; fell back to ${fallback}`,
        scores,
        explicitOverride: true
      };
    }
  }

  const mentionMatch = prompt.match(
    new RegExp(`${LEADING_AT_BOUNDARY}@(grok-model|antigravity|agy|claude|grok)\\b`, "i")
  );
  if (availableSet?.has("grok-model") || mentionMatch?.[1]?.toLowerCase() === "grok-model") {
    scores["grok-model"] = 0;
  }

  if (mentionMatch) {
    const rawMention = mentionMatch[1].toLowerCase();
    const target = MENTION_ALIASES[rawMention] ?? rawMention;
    if (isAvailable(target)) {
      return {
        agentId: target,
        reason: `Explicit @${rawMention} override`,
        scores,
        explicitOverride: true
      };
    }
    const fallback = DEFAULT_PRIORITY.find(isAvailable) ?? target;
    return {
      agentId: fallback,
      reason: `Explicit @${rawMention} unavailable; fell back to ${fallback}`,
      scores,
      explicitOverride: true
    };
  }

  // 2. Heuristic keyword scoring
  const matchedLabels: Record<string, string[]> = {
    claude: [],
    antigravity: [],
    grok: []
  };

  for (const rule of SCORING_RULES) {
    for (const pat of rule.patterns) {
      const matches = prompt.match(pat.regex);
      if (matches && matches.length > 0) {
        scores[rule.agent] = (scores[rule.agent] ?? 0) + pat.weight * matches.length;
        matchedLabels[rule.agent].push(pat.label);
      }
    }
  }

  // Rank candidates by score, breaking ties with DEFAULT_PRIORITY
  const ranked = Object.keys(scores).sort((a, b) => {
    const diff = (scores[b] ?? 0) - (scores[a] ?? 0);
    if (diff !== 0) return diff;
    return DEFAULT_PRIORITY.indexOf(a) - DEFAULT_PRIORITY.indexOf(b);
  });

  const top = ranked[0] ?? "antigravity";
  const topScore = scores[top] ?? 0;

  if (topScore === 0) {
    const pick = pickHealthyAgent(DEFAULT_PRIORITY, isAvailable, options.agentHealth);
    const fallback = pick?.chosen ?? DEFAULT_PRIORITY.find(isAvailable) ?? "antigravity";
    const healthNote = pick?.failoverFrom ? ` (avoided ${pick.failoverFrom} quota/cooldown)` : "";
    return {
      agentId: fallback,
      reason: `Default fallback (${fallback})${healthNote} — no specialized keyword cues detected`,
      scores,
      explicitOverride: false
    };
  }

  const pick = pickHealthyAgent(ranked, isAvailable, options.agentHealth);
  if (pick && pick.chosen === top) {
    const cues = Array.from(new Set(matchedLabels[top])).join(", ");
    return {
      agentId: top,
      reason: `Matched ${top} cues (${cues}; score ${topScore})`,
      scores,
      explicitOverride: false
    };
  }

  if (pick && pick.failoverFrom === top && isAvailable(top)) {
    return {
      agentId: pick.chosen,
      reason: `Top choice ${top} is on quota/cooldown; routed to ${pick.chosen}`,
      scores,
      explicitOverride: false
    };
  }

  const fallback = pick?.chosen ?? ranked.find(isAvailable) ?? DEFAULT_PRIORITY.find(isAvailable) ?? top;
  return {
    agentId: fallback,
    reason: `Top choice ${top} unavailable; fell back to ${fallback}`,
    scores,
    explicitOverride: false
  };
}
