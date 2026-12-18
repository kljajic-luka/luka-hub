import { formatAnswerReply, OWN_ANSWER_KEY } from "@luka-ai-hub/core/questionAnswers";
import type { QuestionDraft } from "./questionDrafts.ts";
import type { InteractiveQuestion, ThreadMessage } from "../types.ts";

/**
 * The turn a question card sends. The hub writes the same words from the saved answers (ADR
 * 0079), so this copy is only what the thread shows until the hub's own arrives.
 */
export { formatAnswerReply };

/** The draft key of a typed answer in drafts written before ADR 0079. Read, never written. */
export const OTHER_KEY = OWN_ANSWER_KEY;

/** One question's answer in a draft: the picked options, or the words alone, and a note beside a pick. */
export interface DraftAnswer {
  choices: string[];
  note: string;
}

/**
 * A question is answered by its picked options, or by its own words when nothing is picked.
 * Words written beside a pick are a note that qualifies it, never a second choice (ADR 0079
 * decision 4). Line breaks in the words are kept.
 */
export function answerOf(q: InteractiveQuestion, draft: QuestionDraft): DraftAnswer {
  const picks = (draft.selected[q.id] ?? []).filter((label) => label !== OTHER_KEY && q.options.some((o) => o.label === label));
  const text = (draft.customText[q.id] ?? "").replace(/\r\n?/g, "\n").trim();
  if (picks.length) return { choices: q.multiSelect ? picks : picks.slice(0, 1), note: text };
  return { choices: text ? [text] : [], note: "" };
}

/** What a card sends: one answer per question in the hub's shape, notes only beside picks. */
export function cardPayload(questions: InteractiveQuestion[], draft: QuestionDraft): {
  answers: Record<string, string | string[]>;
  notes: Record<string, string>;
  missing: number;
} {
  const answers: Record<string, string | string[]> = {};
  const notes: Record<string, string> = {};
  let missing = -1;
  questions.forEach((q, i) => {
    const { choices, note } = answerOf(q, draft);
    if (!choices.length) {
      if (missing < 0) missing = i;
      return;
    }
    answers[q.id] = q.multiSelect ? choices : choices[0]!;
    if (note) notes[q.id] = note;
  });
  return { answers, notes, missing };
}

export interface AnswerPair {
  id: string;
  question: string;
  answer: string;
  /** Words Luka wrote beside the pick, line breaks kept (ADR 0079). */
  note?: string;
  /** Every pick is one the agent recommended. */
  recommended: boolean;
}

/** The answered questions in order, each with what Luka chose and any note beside it. */
export function answerPairs(
  questions: InteractiveQuestion[],
  answers: Record<string, string | string[]>,
  notes: Record<string, string> = {}
): AnswerPair[] {
  return questions.flatMap((q) => {
    const value = answers[q.id];
    const picks = Array.isArray(value) ? value : value ? [value] : [];
    const answer = picks.join(", ");
    if (!answer) return [];
    const recommended = picks.every((p) => q.options.some((o) => o.recommended && o.label === p));
    const note = notes[q.id]?.trim();
    return [{ id: q.id, question: q.question, answer, ...(note ? { note } : {}), recommended }];
  });
}

/** What an answered card is called in one line, and what its copy button copies. */
export function answerRecord(
  questions: InteractiveQuestion[],
  answers: Record<string, string | string[]>,
  notes: Record<string, string> = {}
): { short: string; detail: string } {
  const pairs = answerPairs(questions, answers, notes);
  return {
    short: pairs.map((p) => p.answer).join(" · "),
    detail: pairs.map((p) => `${p.question}\n${p.answer}${p.note ? `\nNote: ${p.note}` : ""}`).join("\n\n")
  };
}

/**
 * The words the card's field and the borrowed message bar (ADR 0073 F72 A) write: the answer
 * when nothing is picked, a note beside a pick otherwise. Picking never clears them.
 */
export function withOwnAnswer(prev: QuestionDraft, q: Pick<InteractiveQuestion, "id" | "multiSelect">, text: string): QuestionDraft {
  const selected = prev.selected[q.id];
  const kept = selected?.includes(OTHER_KEY) ? { ...prev.selected, [q.id]: selected.filter((v) => v !== OTHER_KEY) } : prev.selected;
  return { ...prev, selected: kept, customText: { ...prev.customText, [q.id]: text } };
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
      card = meta?.questions?.length && meta.questionAnswers ? formatAnswerReply(meta.questions, meta.questionAnswers, meta.questionAnswerNotes) : undefined;
    } else if (m.role === "user") {
      if (m.metadata?.questionReplyTo || (card !== undefined && m.content === card)) hidden.add(m.id);
      card = undefined;
    }
  }
  return hidden;
}

/** The choices a question sends, from a draft of any age. */
export function resolvedChoices(q: InteractiveQuestion, draft: QuestionDraft): string[] {
  return answerOf(q, draft).choices;
}

/** Picks the recommended option where a question has no answer yet. Only on Luka's click. */
export function fillBlanks(questions: InteractiveQuestion[], draft: QuestionDraft): QuestionDraft {
  const selected = { ...draft.selected };
  for (const q of questions) {
    if (answerOf(q, draft).choices.length) continue;
    const option = q.options.find(o => o.recommended);
    if (option) selected[q.id] = [option.label];
  }
  return { ...draft, selected };
}
