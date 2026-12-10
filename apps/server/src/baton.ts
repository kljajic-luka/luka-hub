import type { MessageRecord } from "./db.js";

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

export interface ParsedBatonDirective {
  next: string;
  turnsLeft: number | null;
  note: string | null;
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

export function normalizeBatonSpeaker(raw: string | null | undefined): string {
  const clean = (raw ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!clean) return "";
  if (clean === "user" || clean === "human" || clean === "owner") return "luka";
  if (clean === "stop" || clean === "done" || clean === "end") return "none";
  if (clean === "claude-code") return "claude";
  if (clean === "agy") return "antigravity";
  return clean;
}

/**
 * Extracts and strips a trailing or inline fenced `hub-baton` JSON block from a reply.
 * Never throws on malformed JSON; invalid blocks are preserved verbatim.
 */
export function extractHubBaton(text: string): {
  cleanedText: string;
  baton: ParsedBatonDirective | null;
} {
  if (!text) return { cleanedText: "", baton: null };

  const blockRe = /```hub-baton\s*\n([\s\S]*?)\n```/gi;
  let lastBaton: ParsedBatonDirective | null = null;
  const validRanges: Array<{ start: number; end: number }> = [];

  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(text)) !== null) {
    const rawJson = match[1].trim();
    if (!rawJson) {
      validRanges.push({ start: match.index, end: match.index + match[0].length });
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;
      const rawNext = typeof obj.next === "string" ? normalizeBatonSpeaker(obj.next) : "";
      if (!rawNext) continue;

      const rawTurns = obj.turns_left ?? obj.turnsLeft;
      const parsedTurns =
        typeof rawTurns === "number" && Number.isFinite(rawTurns)
          ? Math.max(0, Math.trunc(rawTurns))
          : typeof rawTurns === "string" && /^\d+$/.test(rawTurns.trim())
            ? Math.max(0, Number.parseInt(rawTurns.trim(), 10))
            : null;
      const rawNote =
        typeof obj.note === "string"
          ? obj.note.trim()
          : typeof obj.handoff_note === "string"
            ? obj.handoff_note.trim()
            : "";

      lastBaton = {
        next: rawNext,
        turnsLeft: parsedTurns,
        note: rawNote || null
      };
      validRanges.push({ start: match.index, end: match.index + match[0].length });
    } catch {
      // Malformed JSON: preserve original text intact.
    }
  }

  if (validRanges.length === 0) {
    return { cleanedText: text, baton: null };
  }

  let cleaned = "";
  let cursor = 0;
  for (const range of validRanges) {
    cleaned += text.slice(cursor, range.start);
    cursor = range.end;
  }
  cleaned += text.slice(cursor);
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();

  return { cleanedText: cleaned, baton: lastBaton };
}

export function buildBatonAugmentationHint(opts: {
  turnsUsed: number;
  turnBudget: number;
  personas: readonly { id: string; handle: string }[];
  sessionAgent: string;
}): string {
  const remaining = Math.max(0, opts.turnBudget - opts.turnsUsed);
  const personaList = opts.personas.map((p) => p.id).join(" | ") || "grok-pm | grok-critic | grok-ops";
  return [
    "=== HUB AUTONOMOUS BATON ===",
    `Autonomous turn ${opts.turnsUsed} of ${opts.turnBudget} (${remaining} turns remaining before returning to Luka; active session agent: ${opts.sessionAgent}).`,
    "When another participant should respond automatically without waiting for Luka, end your reply with a fenced `hub-baton` JSON block:",
    "```hub-baton",
    `{ "next": "grok-pm", "turns_left": ${Math.max(0, remaining - 1)}, "note": "1-line handoff note" }`,
    "```",
    `Allowed \`next\` values: ${personaList} | luka | none.`,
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
  const fromLabel = opts.fromSpeaker.startsWith("grok-")
    ? `@${opts.fromSpeaker}`
    : opts.fromSpeaker;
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
  if (m.role === "user") return "Luka";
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
    if (formatted.trim()) {
      pairs.push(`${label} -> ${formatted.trim()}`);
    }
  }
  return pairs.length > 0 ? `[Answered questions: ${pairs.join("; ")}]` : null;
}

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

  const normalizedPersonas = new Set(
    opts.knownPersonaIds.map((id) => normalizeBatonSpeaker(id)).filter(Boolean)
  );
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
  } else if (normalizedPersonas.has(next) && available.has("grok")) {
    target = { speaker: next, agentId: "grok", personaId: next };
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
