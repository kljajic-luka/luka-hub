import type { RouteDecision } from "./types.js";

export interface RouteOptions {
  availableAgents?: string[];
  knownPersonaIds?: string[];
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

const SCORING_RULES: ScoringRule[] = [
  {
    agent: "claude",
    patterns: [
      { regex: /\b(code|edit|refactor|test|tests|unit test|fix|bug|debug|implement|lint|typecheck|patch)\b/gi, weight: 2, label: "coding/editing" },
      { regex: /\b(typescript|javascript|function|module|endpoint|react|vitest)\b/gi, weight: 1, label: "implementation" }
    ]
  },
  {
    agent: "antigravity",
    patterns: [
      { regex: /\b(scan|entire repo|whole repo|codebase|all files|multi-file|long context|architecture|audit|workspace)\b/gi, weight: 3.5, label: "large-repo/long-context" },
      { regex: /\b(code|edit|refactor|implement)\b/gi, weight: 1, label: "coding" }
    ]
  },
  {
    agent: "grok",
    patterns: [
      { regex: /\b(research|quick|summarize|summary|tldr|ideas|idea|brainstorm|explain|compare|pros and cons)\b/gi, weight: 2.5, label: "research/ideas/summary" }
    ]
  }
];

const DEFAULT_PRIORITY = ["claude", "antigravity", "grok", "grok-model"];

export function routePrompt(prompt: string, options: RouteOptions = {}): RouteDecision {
  const availableSet = options.availableAgents ? new Set(options.availableAgents) : null;
  const isAvailable = (id: string) => !availableSet || availableSet.has(id);

  // 1. Explicit @agent or @grok-<persona> mention override (check grok-model before grok)
  const scores: Record<string, number> = {
    claude: 0,
    antigravity: 0,
    grok: 0
  };

  const customPersonaIds = (options.knownPersonaIds ?? [])
    .map((id) => id.replace(/^@/, "").toLowerCase())
    .filter((id) => id && id !== "grok-model" && id !== "grok");

  const personaMentionMatch = prompt.match(/@(grok-[a-z0-9][a-z0-9_-]*)\b/i);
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
    const escaped = customId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const customMatch = prompt.match(new RegExp(`@${escaped}\\b`, "i"));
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
    }
  }

  const mentionMatch = prompt.match(/@(grok-model|antigravity|agy|claude|grok)\b/i);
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

  const top = ranked[0] ?? "claude";
  const topScore = scores[top] ?? 0;

  if (topScore === 0) {
    const fallback = DEFAULT_PRIORITY.find(isAvailable) ?? "claude";
    return {
      agentId: fallback,
      reason: `Default fallback (${fallback}) — no specialized keyword cues detected`,
      scores,
      explicitOverride: false
    };
  }

  if (isAvailable(top)) {
    const cues = Array.from(new Set(matchedLabels[top])).join(", ");
    return {
      agentId: top,
      reason: `Matched ${top} cues (${cues}; score ${topScore})`,
      scores,
      explicitOverride: false
    };
  }

  const fallback = ranked.find(isAvailable) ?? DEFAULT_PRIORITY.find(isAvailable) ?? top;
  return {
    agentId: fallback,
    reason: `Top choice ${top} unavailable; fell back to ${fallback}`,
    scores,
    explicitOverride: false
  };
}
