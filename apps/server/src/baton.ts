import { roleIdOf, userSpeakerLabel, type AgentRouteHealth, type PersonaEngine } from "@luka-ai-hub/core";
import type { MessageRecord } from "./db.js";
import { resolvePersonaEngine, type LocalPersonaEngine } from "./personaTurn.js";
import {
  extractTurnCard,
  normalizeBatonSpeaker,
  STATE_OP_KINDS,
  TURN_ACTS,
  type InvalidTurnCard,
  type ParsedBatonDirective,
  type TurnCard
} from "./turnCard.js";

export { normalizeBatonSpeaker, type ParsedBatonDirective };

export const DEFAULT_BATON_TURN_BUDGET = 8;
export const MIN_BATON_TURN_BUDGET = 1;
export const MAX_BATON_TURN_BUDGET = 20;

export type BatonStatus =
  | "idle"
  | "running"
  | "waiting_grok"
  | "paused_luka"
  | "budget_exhausted"
  | "stopped"
  | "error";

export interface ThreadBatonRecord {
  threadId: string;
  enabled: boolean;
  status: BatonStatus;
  turnBudget: number;
  turnsUsed: number;
  sessionAgent: string;
  currentHolder: string | null;
  lastSpeaker: string | null;
  lastNote: string | null;
  lastStopReason: string | null;
  userMessageId: string | null;
  pendingGrokRequestId: string | null;
  updatedAt: string;
}

export type BatonTarget =
  | {
      speaker: string;
      agentId: "claude" | "antigravity";
    }
  | {
      speaker: string;
      agentId: "grok";
      personaId: string;
    }
  | {
      /** A role card on a local engine (ADR 0041). */
      speaker: string;
      agentId: "persona";
      personaId: string;
      engine: LocalPersonaEngine;
    };

export type BatonResolution =
  | {
      action: "dispatch";
      target: BatonTarget;
      note: string | null;
    }
  | {
      action: "handback";
      status: "paused_luka" | "budget_exhausted" | "stopped";
      reason: string;
      note: string | null;
    };

export function clampBatonTurnBudget(
  raw: unknown,
  fallback = DEFAULT_BATON_TURN_BUDGET
): number {
  const n = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MIN_BATON_TURN_BUDGET, Math.min(MAX_BATON_TURN_BUDGET, Math.trunc(n)));
}

/**
 * Extracts and strips a fenced `hub-baton` turn card (ADR 0041) from a reply.
 * `baton` is the full card (a superset of the ADR 0040 directive); `invalidCard`
 * is set when a block was present but could not be read. Never throws; broken
 * blocks are preserved verbatim in the text.
 */
export function extractHubBaton(text: string): {
  cleanedText: string;
  baton: TurnCard | null;
  invalidCard: InvalidTurnCard | null;
} {
  const extracted = extractTurnCard(text);
  return { cleanedText: extracted.cleanedText, baton: extracted.card, invalidCard: extracted.invalid };
}

const PLAIN_SPEAKERS = new Set(["claude", "antigravity", "session", "luka", "hub", "none"]);

/** Personas are written as handles (`@pm`, `@grok-pm`); agents and Luka stay plain. */
export function formatSpeakerHandle(speaker: string): string {
  return !speaker || PLAIN_SPEAKERS.has(speaker) ? speaker : `@${speaker}`;
}

export function buildBatonAugmentationHint(opts: {
  turnsUsed: number;
  turnBudget: number;
  /** Role cards (or persona files); `pm` and `grok-pm` name the same role. */
  personas: readonly { id: string }[];
  sessionAgent: string;
  /** False when Grok Bot is switched off, so agents are not told to use `grok-<name>`. */
  grokAvailable?: boolean;
}): string {
  const remaining = Math.max(0, opts.turnBudget - opts.turnsUsed);
  const roles = [...new Set(opts.personas.map((p) => roleIdOf(p.id)))];
  const personaList = (roles.length ? roles : ["pm", "critic", "ops"]).join(" | ");
  return [
    "=== HUB AUTONOMOUS BATON ===",
    `Autonomous turn ${opts.turnsUsed} of ${opts.turnBudget} (${remaining} turns remaining before returning to Luka; active session agent: ${opts.sessionAgent}).`,
    "When another participant should respond automatically without waiting for Luka, end your reply with a fenced `hub-baton` JSON turn card:",
    "```hub-baton",
    `{ "act": "propose", "confidence": 0.8, "artifacts": [], "next": "critic", "turns_left": ${Math.max(0, remaining - 1)}, "note": "1-line handoff note", "state_ops": [] }`,
    "```",
    `Allowed \`next\` values: ${personaList} | session | luka | none. A persona replies in seconds.${opts.grokAvailable === false ? "" : " Write `grok-<name>` only when you want Grok Bot's different model, which takes minutes."} \`act\`: ${TURN_ACTS.join(" | ")}. \`confidence\`: 0 to 1. \`artifacts\`: files, PRs or links you produced.`,
    `Optional \`state_ops\` record thread state: { "op": ${STATE_OP_KINDS.join(" | ")}, "text": "..." } (set_plan uses "steps": [...]; resolve_question takes the question's "id"). An unreadable card is sent back to you once to fix.`,
    "Rules: omit `hub-baton` (or set `next: \"luka\"`) whenever Luka should review or decide next; any `hub-baton` block is ignored if you also include `hub-questions`."
  ].join("\n");
}

export function buildBatonHandoffPrompt(opts: {
  fromSpeaker: string;
  turnsUsed: number;
  turnBudget: number;
  note?: string | null;
  latestReply: string;
}): string {
  const fromLabel = formatSpeakerHandle(opts.fromSpeaker);
  const remaining = Math.max(0, opts.turnBudget - opts.turnsUsed);
  const lines = [
    `Autonomous baton passed to you from ${fromLabel} (turn ${opts.turnsUsed}/${opts.turnBudget}, ${remaining} remaining after this turn).`
  ];
  if (opts.note?.trim()) {
    lines.push(`Handoff note: ${opts.note.trim()}`);
  }
  lines.push("", `--- Latest reply from ${fromLabel} ---`, opts.latestReply.trim());
  return lines.join("\n");
}

function speakerLabelForMessage(m: MessageRecord): string {
  if (m.role === "user") return userSpeakerLabel(m.provenance);
  if (m.role === "system") return "System";
  const handle =
    typeof m.metadata?.personaHandle === "string" && m.metadata.personaHandle.trim()
      ? m.metadata.personaHandle.trim()
      : null;
  if (handle) return handle;
  if (m.agent === "claude") return "Claude Code";
  if (m.agent === "antigravity") return "Antigravity";
  if (m.agent === "grok") return "Grok Bot";
  return m.agent || "Assistant";
}

function summarizeAnsweredQuestions(m: MessageRecord): string | null {
  const questions = Array.isArray(m.metadata?.questions)
    ? (m.metadata.questions as Array<{ id?: string; question?: string }>)
    : [];
  const answers =
    m.metadata?.questionAnswers &&
    typeof m.metadata.questionAnswers === "object" &&
    !Array.isArray(m.metadata.questionAnswers)
      ? (m.metadata.questionAnswers as Record<string, unknown>)
      : null;
  if (!answers || questions.length === 0) return null;

  const pairs: string[] = [];
  for (const q of questions) {
    const id = typeof q.id === "string" ? q.id : "";
    const label = typeof q.question === "string" ? q.question : id;
    if (!id || !(id in answers)) continue;
    const val = answers[id];
    const formatted = Array.isArray(val) ? val.join(", ") : String(val ?? "");
    const notes = m.metadata?.questionAnswerNotes as Record<string, unknown> | undefined;
    const note = typeof notes?.[id] === "string" ? ` (note: ${(notes[id] as string).replace(/\s+/g, " ").trim()})` : "";
    if (formatted.trim()) {
      pairs.push(`${label} -> ${formatted.trim()}${note}`);
    }
  }
  return pairs.length > 0 ? `[Answered questions: ${pairs.join("; ")}]` : null;
}

/** The tail a Grok drop request carries; the full transcript is written beside it (ADR 0041). */
export const GROK_RECENT_TRANSCRIPT = { maxMessages: 6, maxChars: 8_000 } as const;

/**
 * Formats a chronological thread transcript for `requests/<id>.md` (ADR 0040),
 * skipping transient pending placeholders and autonomous system notices.
 */
export function buildGrokThreadTranscript(
  messages: readonly MessageRecord[],
  opts: { maxMessages?: number; maxChars?: number } = {}
): string | undefined {
  const maxMessages = opts.maxMessages ?? 50;
  const maxChars = opts.maxChars ?? 48_000;

  const eligible = messages
    .filter((m) => {
      if (!m.content.trim()) return false;
      if (m.metadata?.pending === true) return false;
      if (m.metadata?.batonNotice === true) return false;
      return true;
    })
    .slice(-maxMessages);

  if (eligible.length === 0) return undefined;

  const chunks: string[] = [];
  let total = 0;
  for (let i = eligible.length - 1; i >= 0; i -= 1) {
    const m = eligible[i];
    const label = speakerLabelForMessage(m);
    const ts = m.createdAt ? ` (${m.createdAt})` : "";
    const answersLine = summarizeAnsweredQuestions(m);
    const bodyParts = [m.content.trim()];
    if (answersLine) bodyParts.push(answersLine);
    const entry = `### ${label}${ts}\n${bodyParts.join("\n\n")}`;
    if (chunks.length > 0 && total + entry.length + 2 > maxChars) break;
    chunks.unshift(entry);
    total += entry.length + 2;
  }

  return chunks.length > 0 ? chunks.join("\n\n") : undefined;
}

export function resolveBatonTransition(opts: {
  directive: ParsedBatonDirective | null;
  currentSpeaker: string;
  state: ThreadBatonRecord;
  hasQuestionsForLuka: boolean;
  knownPersonaIds: readonly string[];
  availableAgents: readonly string[];
  /** The thread's persona engine pin, and which local engines are healthy. */
  personaEngine?: PersonaEngine | null;
  agentHealth?: Partial<Record<string, AgentRouteHealth>>;
}): BatonResolution {
  const note = opts.directive?.note ?? null;
  if (!opts.state.enabled || opts.state.status === "stopped") {
    return {
      action: "handback",
      status: "stopped",
      reason: "paused_by_user",
      note
    };
  }
  if (opts.hasQuestionsForLuka) {
    return {
      action: "handback",
      status: "paused_luka",
      reason: "questions_for_luka",
      note
    };
  }
  if (!opts.directive) {
    return {
      action: "handback",
      status: "paused_luka",
      reason: "no_baton_specified",
      note: null
    };
  }
  if (opts.directive.turnsLeft === 0) {
    return {
      action: "handback",
      status: "paused_luka",
      reason: "speaker_ended_budget",
      note
    };
  }

  const next = normalizeBatonSpeaker(opts.directive.next);
  if (!next || next === "luka") {
    return {
      action: "handback",
      status: "paused_luka",
      reason: "handed_to_luka",
      note
    };
  }
  if (next === "none") {
    return {
      action: "handback",
      status: "paused_luka",
      reason: "completed",
      note
    };
  }

  const roles = new Set(opts.knownPersonaIds.map((id) => roleIdOf(id)));
  const available = new Set(opts.availableAgents.map((id) => normalizeBatonSpeaker(id)));

  let target: BatonTarget | null = null;
  if (next === "session") {
    const preferred = normalizeBatonSpeaker(opts.state.sessionAgent);
    const chosen =
      preferred === "claude" || preferred === "antigravity"
        ? preferred
        : available.has("claude")
          ? "claude"
          : available.has("antigravity")
            ? "antigravity"
            : null;
    if (chosen && available.has(chosen)) {
      target = { speaker: chosen, agentId: chosen };
    }
  } else if (next === "claude" || next === "antigravity") {
    if (available.has(next)) {
      target = { speaker: next, agentId: next };
    }
  } else if (roles.has(roleIdOf(next))) {
    const engine = resolvePersonaEngine({
      speaker: next,
      threadPin: opts.personaEngine,
      availableAgents: opts.availableAgents,
      health: opts.agentHealth
    });
    const role = roleIdOf(next);
    if (engine === "grok") {
      target = { speaker: `grok-${role}`, agentId: "grok", personaId: `grok-${role}` };
    } else if (engine) {
      target = { speaker: role, agentId: "persona", personaId: role, engine };
    }
  }

  if (!target) {
    return {
      action: "handback",
      status: "paused_luka",
      reason: "unknown_or_unavailable_target",
      note
    };
  }

  if (normalizeBatonSpeaker(target.speaker) === normalizeBatonSpeaker(opts.currentSpeaker)) {
    return {
      action: "handback",
      status: "paused_luka",
      reason: "self_loop_blocked",
      note
    };
  }

  if (opts.state.turnsUsed >= opts.state.turnBudget) {
    return {
      action: "handback",
      status: "budget_exhausted",
      reason: "turn_budget_reached",
      note
    };
  }

  return {
    action: "dispatch",
    target,
    note
  };
}
