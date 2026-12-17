import type { QuestionDraft } from "./questionDrafts.ts";
import type { InteractiveQuestion, ThreadMessage } from "../types.ts";

/** The draft key of a typed answer ("Or type your own answer"). */
export const OTHER_KEY = "__other__";

/**
 * The turn a question card sends. The menu bar's one-click answer (`menuAnswerTurn` in
 * apps/server/src/needsYou.ts) and `QUESTION_REPLY_RE` in dayOne.ts read this exact text:
 * change them together.
 */
export function formatAnswerReply(questions: InteractiveQuestion[], answers: Record<string, string | string[]>): string {
  return questions
    .map((q, idx) => {
      const value = answers[q.id];
      const joined = Array.isArray(value) ? value.join(", ") : value ?? "";
      return questions.length === 1 ? `My choice for "${q.question}": ${joined}` : `${idx + 1}. ${q.question} -> ${joined}`;
    })
    .join("\n");
}

export interface AnswerPair {
  id: string;
  question: string;
  answer: string;
  /** Every pick is one the agent recommended. */
  recommended: boolean;
}

/** The answered questions in order, each with what Luka chose. */
export function answerPairs(questions: InteractiveQuestion[], answers: Record<string, string | string[]>): AnswerPair[] {
  return questions.flatMap((q) => {
    const value = answers[q.id];
    const picks = Array.isArray(value) ? value : value ? [value] : [];
    const answer = picks.join(", ");
    if (!answer) return [];
    const recommended = picks.every((p) => q.options.some((o) => o.recommended && o.label === p));
    return [{ id: q.id, question: q.question, answer, recommended }];
  });
}

/** What an answered card is called in one line, and what its copy button copies. */
export function answerRecord(
  questions: InteractiveQuestion[],
  answers: Record<string, string | string[]>
): { short: string; detail: string } {
  const pairs = answerPairs(questions, answers);
  return {
    short: pairs.map((p) => p.answer).join(" · "),
    detail: pairs.map((p) => `${p.question}\n${p.answer}`).join("\n\n")
  };
}

/**
 * Typing an answer of his own picks it: alone on a single choice, beside the others on a
 * multiple one. The card's field and the borrowed message bar (ADR 0073 F72 A) both write here.
 */
export function withOwnAnswer(prev: QuestionDraft, q: Pick<InteractiveQuestion, "id" | "multiSelect">, text: string): QuestionDraft {
  const current = prev.selected[q.id] ?? [];
  const withOther = current.includes(OTHER_KEY) ? current : q.multiSelect ? [...current, OTHER_KEY] : [OTHER_KEY];
  return { ...prev, selected: { ...prev.selected, [q.id]: withOther }, customText: { ...prev.customText, [q.id]: text } };
}

/**
 * The spoken name of the phone's own-answer row, which opens the message bar. It starts with
 * the words on screen (WCAG 2.5.3), so "Tap Write my own answer" works in Voice Control, and
 * it says whether the typed answer is the pick without exposing a toggle.
 */
export function ownAnswerName(input: { text: string; question: string; chosen: boolean; held: boolean }): string {
  const text = input.text.trim();
  if (!text) return `Write my own answer in the message bar, to ${input.question}`;
  const mine = `Your own answer${input.chosen ? ", chosen" : ""}`;
  return input.held ? `${text}, in the message bar. ${mine}` : `${text}. ${mine}. Edit in the message bar`;
}

/** The row the thread view rests on after an answer is sent: the record, not a bubble. */
export const answersPromptKey = (messageId: string) => `answers-${messageId}`;

/**
 * Luka's turns that only carry a card's answers. The card's record already shows them, so
 * the thread draws no bubble. Older turns have no link and are matched by their exact text.
 */
export function answerReplyIds(messages: ReadonlyArray<Pick<ThreadMessage, "id" | "role" | "content" | "metadata">>): Set<string> {
  const hidden = new Set<string>();
  let card: string | undefined;
  for (const m of messages) {
    if (m.role === "assistant") {
      const meta = m.metadata;
      card = meta?.questions?.length && meta.questionAnswers ? formatAnswerReply(meta.questions, meta.questionAnswers) : undefined;
    } else if (m.role === "user") {
      if (m.metadata?.questionReplyTo || (card !== undefined && m.content === card)) hidden.add(m.id);
      card = undefined;
    }
  }
  return hidden;
}

/** A typed answer is included only when chosen. A restored draft may have an older schema. */
export function resolvedChoices(q: InteractiveQuestion, draft: QuestionDraft): string[] {
  return (draft.selected[q.id] ?? []).flatMap(label => {
    if (label === OTHER_KEY) return draft.customText[q.id]?.trim() || [];
    return q.options.some(o => o.label === label) ? label : [];
  });
}

export function fillBlanks(questions: InteractiveQuestion[], draft: QuestionDraft): QuestionDraft {
  const selected = { ...draft.selected };
  for (const q of questions) {
    if (resolvedChoices(q, draft).length || draft.customText[q.id]?.trim()) continue;
    const option = q.options.find(o => o.recommended);
    if (option) selected[q.id] = [option.label];
  }
  return { ...draft, selected };
}
