import type { QuestionDraft } from "./questionDrafts.ts";
import type { InteractiveQuestion } from "../types.ts";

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

/** What an answered card collapses to: the picks on one line, and every question with its answer. */
export function answerRecord(
  questions: InteractiveQuestion[],
  answers: Record<string, string | string[]>
): { short: string; detail: string } {
  const pairs = questions.flatMap((q) => {
    const value = answers[q.id];
    const text = Array.isArray(value) ? value.join(", ") : value;
    return text ? [{ question: q.question, text }] : [];
  });
  return {
    short: pairs.map((p) => p.text).join(" · "),
    detail: pairs.map((p) => `${p.question}: ${p.text}`).join("\n")
  };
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
