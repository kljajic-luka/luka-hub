/**
 * One question card's answers, for the app and the hub alike (ADR 0079 decision 4). A question is
 * answered by picked options, or by its own words when nothing is picked; words written beside a
 * pick are a note that qualifies it, never a second choice. The hub writes the turn the engine
 * reads from the saved answers, so the record in the thread, the stored answers and the engine's
 * context always agree.
 */

export interface AnswerQuestion {
  id: string;
  question: string;
  multiSelect?: boolean;
  options: ReadonlyArray<{ label: string; recommended?: boolean }>;
}

export type AnswerValue = string | string[];

/** The draft key the app once used for a typed answer. Never part of saved answers. */
export const OWN_ANSWER_KEY = "__other__";

/** Longest answer or note the hub keeps for one question: a long dictated paragraph fits. */
export const MAX_ANSWER_CHARS = 8000;

const normalise = (text: string) => text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();

function noteLines(note: string, indent: string): string {
  const [first = "", ...rest] = note.split("\n");
  return [`${indent}Note: ${first}`, ...rest.map((line) => (line ? `${indent}      ${line}` : ""))].join("\n");
}

/**
 * The turn an answered card sends. The menu bar's one-click answer (`menuAnswerTurn` in
 * apps/server/src/needsYou.ts) and `QUESTION_REPLY_RE` in the app's dayOne.ts read the first
 * line of each answer: a note only ever adds lines after it.
 */
export function formatAnswerReply(
  questions: readonly AnswerQuestion[],
  answers: Readonly<Record<string, AnswerValue>>,
  notes: Readonly<Record<string, string>> = {}
): string {
  return questions
    .map((q, idx) => {
      const value = answers[q.id];
      const joined = Array.isArray(value) ? value.join(", ") : value ?? "";
      const note = notes[q.id] ? normalise(notes[q.id]!) : "";
      const head = questions.length === 1 ? `My choice for "${q.question}": ${joined}` : `${idx + 1}. ${q.question} -> ${joined}`;
      return note ? `${head}\n${noteLines(note, questions.length === 1 ? "" : "   ")}` : head;
    })
    .join("\n");
}

export type AnswerCheck =
  | { ok: true; answers: Record<string, AnswerValue>; notes: Record<string, string> }
  | { ok: false; error: string };

/**
 * The hub's check of a card's answers: one per question, the right shape for single or multiple
 * choice, no draft keys, sizes the hub keeps, and notes only beside a pick. Returns them trimmed.
 */
export function checkAnswers(questions: readonly AnswerQuestion[], answers: unknown, notes: unknown): AnswerCheck {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return { ok: false, error: "Provide an answer for each question" };
  const given = answers as Record<string, unknown>;
  if (Object.keys(given).length !== questions.length) return { ok: false, error: "Provide an answer for each question" };
  const out: Record<string, AnswerValue> = {};
  for (const q of questions) {
    if (!Object.hasOwn(given, q.id)) return { ok: false, error: "Provide an answer for each question" };
    const raw = given[q.id];
    const values = q.multiSelect ? raw : [raw];
    if (!Array.isArray(values) || values.length === 0) return { ok: false, error: "Provide an answer for each question" };
    const clean: string[] = [];
    for (const v of values) {
      if (typeof v !== "string" || !v.trim()) return { ok: false, error: "Provide an answer for each question" };
      if (v === OWN_ANSWER_KEY) return { ok: false, error: "An answer still holds a draft key" };
      if (v.length > MAX_ANSWER_CHARS) return { ok: false, error: `An answer is longer than ${MAX_ANSWER_CHARS} characters` };
      clean.push(normalise(v));
    }
    out[q.id] = q.multiSelect ? clean : clean[0]!;
  }
  const outNotes: Record<string, string> = {};
  if (notes !== undefined && notes !== null) {
    if (typeof notes !== "object" || Array.isArray(notes)) return { ok: false, error: "Notes must be one text per question" };
    for (const [id, text] of Object.entries(notes as Record<string, unknown>)) {
      const q = questions.find((x) => x.id === id);
      if (!q || typeof text !== "string") return { ok: false, error: "A note belongs to no question on this card" };
      if (text.length > MAX_ANSWER_CHARS) return { ok: false, error: `A note is longer than ${MAX_ANSWER_CHARS} characters` };
      const value = out[id];
      const picks = Array.isArray(value) ? value : [value ?? ""];
      // A note qualifies a picked option; words with no pick are the answer itself.
      if (!picks.some((p) => q.options.some((o) => o.label === p))) return { ok: false, error: "A note needs a picked option" };
      if (normalise(text)) outNotes[id] = normalise(text);
    }
  }
  return { ok: true, answers: out, notes: outNotes };
}
