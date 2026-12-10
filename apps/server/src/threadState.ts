import { formatSpeakerHandle } from "./baton.js";
import type { TurnStateOp } from "./turnCard.js";

/**
 * Shared thread state (ADR 0041, decision 2). Agents never rewrite it: the
 * `state_ops` on their turn card are applied here, in order. Storage and
 * versions live in `threadStateStore.ts`.
 */

export interface ThreadStateItem {
  id: string;
  text: string;
  /** Speaker whose card added it (`claude`, `grok-critic`, …). */
  by: string;
}

export interface ThreadStateData {
  goal: string | null;
  decisions: ThreadStateItem[];
  plan: string[];
  openQuestions: ThreadStateItem[];
  /** The last card's handoff: who wrote it and who it passed the turn to. */
  lastSpeaker: string | null;
  next: string | null;
  /** Counters behind the `d1` / `q1` ids. */
  seq: { decision: number; question: number };
}

/** State plus its version and the live turn holder, as shown to agents and Luka. */
export interface ThreadStateView extends Omit<ThreadStateData, "seq"> {
  version: number;
  holder: string;
  updatedAt: string;
}

export const MAX_DECISIONS = 30;
export const MAX_OPEN_QUESTIONS = 20;
export const MAX_PLAN_STEPS = 30;
const MAX_RENDERED_ITEM = 500;

export function emptyThreadState(): ThreadStateData {
  return {
    goal: null,
    decisions: [],
    plan: [],
    openQuestions: [],
    lastSpeaker: null,
    next: null,
    seq: { decision: 0, question: 0 }
  };
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function takeId(items: readonly ThreadStateItem[], wanted: string | undefined, prefix: string, seq: number) {
  const taken = (id: string) => items.some((item) => item.id.toLowerCase() === id.toLowerCase());
  const own = wanted?.trim();
  if (own && !taken(own)) return { id: own, seq };
  let next = seq + 1;
  while (taken(`${prefix}${next}`)) next += 1;
  return { id: `${prefix}${next}`, seq: next };
}

function findQuestion(questions: readonly ThreadStateItem[], op: TurnStateOp): number {
  const id = op.id?.trim().toLowerCase();
  if (id) {
    const byId = questions.findIndex((q) => q.id.toLowerCase() === id);
    if (byId >= 0) return byId;
  }
  const text = op.text ? normalizeText(op.text) : "";
  if (!text) return -1;
  const exact = questions.findIndex((q) => normalizeText(q.text) === text);
  if (exact >= 0) return exact;
  // A partial quote counts only when it can mean one question.
  const partial = questions.flatMap((q, index) => (normalizeText(q.text).includes(text) ? [index] : []));
  return partial.length === 1 ? partial[0] : -1;
}

function applyOp(state: ThreadStateData, op: TurnStateOp, by: string): ThreadStateData {
  const text = op.text?.trim() ?? "";
  switch (op.op) {
    case "set_goal":
      return text ? { ...state, goal: text } : state;
    case "set_plan":
      return op.steps?.length ? { ...state, plan: op.steps.slice(0, MAX_PLAN_STEPS) } : state;
    case "add_decision": {
      // A re-sent reply must not record the same decision twice.
      if (!text || state.decisions.some((d) => normalizeText(d.text) === normalizeText(text))) return state;
      const { id, seq } = takeId(state.decisions, op.id, "d", state.seq.decision);
      return {
        ...state,
        decisions: [...state.decisions, { id, text, by }].slice(-MAX_DECISIONS),
        seq: { ...state.seq, decision: seq }
      };
    }
    case "open_question": {
      if (!text || state.openQuestions.some((q) => normalizeText(q.text) === normalizeText(text))) return state;
      const { id, seq } = takeId(state.openQuestions, op.id, "q", state.seq.question);
      return {
        ...state,
        openQuestions: [...state.openQuestions, { id, text, by }].slice(-MAX_OPEN_QUESTIONS),
        seq: { ...state.seq, question: seq }
      };
    }
    case "resolve_question": {
      const index = findQuestion(state.openQuestions, op);
      return index < 0
        ? state
        : { ...state, openQuestions: state.openQuestions.filter((_, i) => i !== index) };
    }
    default:
      return state;
  }
}

/** Applies one turn card to the state: its ops in order, then its handoff. */
export function applyTurn(
  state: ThreadStateData,
  turn: { speaker: string; next: string | null; ops: readonly TurnStateOp[] }
): ThreadStateData {
  const applied = turn.ops.reduce((acc, op) => applyOp(acc, op, turn.speaker), state);
  return { ...applied, lastSpeaker: turn.speaker, next: turn.next };
}

export function hasThreadStateContent(
  state: Pick<ThreadStateData, "goal" | "decisions" | "plan" | "openQuestions">
): boolean {
  return Boolean(state.goal || state.decisions.length || state.plan.length || state.openQuestions.length);
}

/** One line per item, so recorded text cannot forge headings in a prompt. */
function oneLine(value: string): string {
  const clean = value.trim().replace(/\s+/g, " ");
  return clean.length > MAX_RENDERED_ITEM ? `${clean.slice(0, MAX_RENDERED_ITEM - 1)}…` : clean;
}

function speakerName(speaker: string): string {
  return formatSpeakerHandle(speaker);
}

/** Markdown for prompts and `brief.md`, with `###` section headings. */
export function renderThreadState(view: ThreadStateView): string {
  const lines = [`State version ${view.version}. Turn holder: ${speakerName(view.holder)}.`];
  if (view.lastSpeaker && view.next) {
    lines.push(`Last handoff: ${speakerName(view.lastSpeaker)} → ${speakerName(view.next)}.`);
  }
  if (!hasThreadStateContent(view)) {
    lines.push("", "No goal, decisions, plan or open questions recorded yet.");
    return lines.join("\n");
  }
  if (view.goal) lines.push("", "### Goal", oneLine(view.goal));
  if (view.decisions.length) {
    lines.push("", "### Decisions", ...view.decisions.map((d) => `- [${d.id}] ${oneLine(d.text)} (${speakerName(d.by)})`));
  }
  if (view.plan.length) {
    lines.push("", "### Plan", ...view.plan.map((step, i) => `${i + 1}. ${oneLine(step)}`));
  }
  if (view.openQuestions.length) {
    lines.push(
      "",
      "### Open questions",
      ...view.openQuestions.map((q) => `- [${q.id}] ${oneLine(q.text)} (${speakerName(q.by)})`)
    );
  }
  return lines.join("\n");
}
