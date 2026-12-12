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
  // Codex is pick-by-hand (Luka, 2026-12-12): a mention or the picker, never the router's own choice.
  codex: "codex",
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
const GROK_OVERRIDE_BOUNDARY = "(?:^|[\\s([{\"'])";
const DEFAULT_GROK_PERSONA_SUFFIXES = ["pm", "critic", "ops"];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripCodeForMentions(prompt: string): string {
  // Replace fenced code blocks first, then inline code spans, so quoted examples like `@grok-pm` don't route.
  const withoutFences = prompt.replace(
    /(^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?)?(?:\n[ \t]{0,3}\2[ \t]*(?=\n|$)|$)/g,
    "$1 "
  );
  return withoutFences.replace(/(`+)[\s\S]*?\1/g, " ");
}

function buildGrokSuffixPattern(customPersonaIds: readonly string[]): string {
  const suffixes = Array.from(
    new Set([
      ...DEFAULT_GROK_PERSONA_SUFFIXES,
      ...customPersonaIds
        .filter((id) => id.startsWith("grok-"))
        .map((id) => id.slice(5))
        .filter((suffix) => Boolean(suffix) && suffix !== "model")
    ])
  );
  return suffixes.map(escapeRegExp).join("|");
}

function normalizeKnownPersonaIds(knownPersonaIds?: readonly string[]): string[] {
  return (knownPersonaIds ?? [])
    .map((id) => id.replace(/^@/, "").toLowerCase())
    .filter((id) => id && id !== "grok-model" && id !== "grok");
}

/**
 * Detects an explicit Grok Bot mention (`@grok-pm`, `@grok pm`, `@grok`, or a known custom persona)
 * outside code blocks and inline code spans. Used to let Grok participate in any thread regardless of
 * which agent is selected in the composer.
 */
export function detectGrokMention(
  prompt: string,
  options: Pick<RouteOptions, "availableAgents" | "knownPersonaIds"> = {}
): RouteDecision | null {
  if (options.availableAgents && !options.availableAgents.includes("grok")) {
    return null;
  }

  const sanitized = stripCodeForMentions(prompt);
  const scores: Record<string, number> = { claude: 0, antigravity: 0, grok: 0 };
  const customPersonaIds = normalizeKnownPersonaIds(options.knownPersonaIds);

  const personaRegex = new RegExp(
    `${GROK_OVERRIDE_BOUNDARY}@(grok-[a-z0-9][a-z0-9_-]*)\\b`,
    "gi"
  );
  for (const match of sanitized.matchAll(personaRegex)) {
    const rawPersona = match[1]?.toLowerCase();
    if (rawPersona && rawPersona !== "grok-model") {
      return {
        agentId: "grok",
        personaId: rawPersona,
        personaHandle: `@${rawPersona}`,
        reason: `Explicit @${rawPersona} persona override`,
        scores,
        explicitOverride: true
      };
    }
  }

  const suffixAlternation = buildGrokSuffixPattern(customPersonaIds);
  if (suffixAlternation) {
    const spacePersonaMatch = sanitized.match(
      new RegExp(`${GROK_OVERRIDE_BOUNDARY}@grok[ \\t]+(${suffixAlternation})\\b`, "i")
    );
    const suffix = spacePersonaMatch?.[1]?.toLowerCase();
    if (suffix && suffix !== "model") {
      const personaId = `grok-${suffix}`;
      return {
        agentId: "grok",
        personaId,
        personaHandle: `@${personaId}`,
        reason: `Explicit @${personaId} persona override`,
        scores,
        explicitOverride: true
      };
    }
  }

  for (const customId of customPersonaIds) {
    const customMatch = sanitized.match(
      new RegExp(`${GROK_OVERRIDE_BOUNDARY}@(${escapeRegExp(customId)})\\b`, "i")
    );
    if (customMatch) {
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

  const bareGrokMatch = sanitized.match(
    new RegExp(`${GROK_OVERRIDE_BOUNDARY}@grok\\b(?!-model\\b)`, "i")
  );
  if (bareGrokMatch) {
    return {
      agentId: "grok",
      reason: "Explicit @grok override",
      scores,
      explicitOverride: true
    };
  }

  return null;
}

/**
 * A bare role mention (`@pm`, `@critic`), outside code: the role card on the
 * thread's engine, as opposed to `@grok-pm` which pins Grok Bot (ADR 0041).
 */
export function detectRoleMention(prompt: string, roleIds: readonly string[]): string | null {
  if (roleIds.length === 0) return null;
  const alternation = [...roleIds]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");
  const match = stripCodeForMentions(prompt).match(
    new RegExp(`${GROK_OVERRIDE_BOUNDARY}@(${alternation})(?![\\w@/-]|\\.\\w)`, "i")
  );
  return match?.[1]?.toLowerCase() ?? null;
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

  const customPersonaIds = normalizeKnownPersonaIds(options.knownPersonaIds);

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

  const suffixAlternation = buildGrokSuffixPattern(customPersonaIds);
  if (suffixAlternation) {
    const spacePersonaMatch = prompt.match(
      new RegExp(`${LEADING_AT_BOUNDARY}@grok[ \\t]+(${suffixAlternation})\\b`, "i")
    );
    const suffix = spacePersonaMatch?.[1]?.toLowerCase();
    if (suffix && suffix !== "model") {
      const personaId = `grok-${suffix}`;
      if (isAvailable("grok")) {
        return {
          agentId: "grok",
          personaId,
          personaHandle: `@${personaId}`,
          reason: `Explicit @${personaId} persona override`,
          scores,
          explicitOverride: true
        };
      }
      const fallback = DEFAULT_PRIORITY.find(isAvailable) ?? "grok";
      return {
        agentId: fallback,
        personaId,
        personaHandle: `@${personaId}`,
        reason: `Explicit @${personaId} unavailable; fell back to ${fallback}`,
        scores,
        explicitOverride: true
      };
    }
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
    new RegExp(`${LEADING_AT_BOUNDARY}@(grok-model|antigravity|agy|claude|codex|grok)\\b`, "i")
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
