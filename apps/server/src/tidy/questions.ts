/**
 * Which of the model's questions may become a chip (ADR 0061, approved default 1): none that
 * tries to settle a doubt Luka voiced himself. The prompt says so, and this checks it, because
 * the model was seen asking anyway ("maybe the flame should be smaller" came back as a
 * question). His hedge already goes to the agent in his own words.
 */
import type { TidyChipQuestion } from "./cleanPrompt.js";
import { splitSentences } from "./guard.js";
import { tellingWords } from "./grounding.js";

/** How a sentence of his sounds when he has not made up his mind, in English and Serbian. */
const HEDGE = /\b(maybe|perhaps|not sure|unsure|not certain|don['’]?t know|do not know|no idea|i think|i guess|might|wonder(?:ing)?|ask me|or should|možda|mozda|nisam siguran|nisam sigurna|ne znam|mislim)(?![\p{L}])/iu;

export function tidyVoicedDoubt(question: TidyChipQuestion, message: string): boolean {
  const about = new Set(tellingWords(question.question));
  if (!about.size) return false;
  return splitSentences(message)
    .filter((sentence) => HEDGE.test(sentence))
    .some((sentence) => {
      const shared = tellingWords(sentence).filter((w) => about.has(w));
      return new Set(shared).size >= Math.min(2, about.size);
    });
}

/**
 * The questions that may be shown: not about a hidden value (it cannot be written), and not
 * about something he left open in his own words. Ids are given again in order.
 */
export function keptTidyQuestions(questions: readonly TidyChipQuestion[], message: string, hiddenTag: string): TidyChipQuestion[] {
  return questions
    .filter((q) => ![q.question, ...q.options].some((s) => s.includes(hiddenTag)) && !tidyVoicedDoubt(q, message))
    .map((q, i) => ({ ...q, id: `q${i + 1}` }));
}
