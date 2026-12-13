import { describe, expect, it } from "vitest";
import type { InteractiveQuestion } from "../src/types.ts";
import { answerPairs, answerRecord, answerReplyIds, fillBlanks, formatAnswerReply, OTHER_KEY, resolvedChoices } from "../src/utils/questionCard.ts";

const one: InteractiveQuestion[] = [
  { id: "q1", question: "Which platform first?", options: [{ label: "iOS", recommended: true }, { label: "Web" }] }
];
const two: InteractiveQuestion[] = [
  ...one,
  { id: "q2", question: "Which extras?", multiSelect: true, options: [{ label: "Widgets" }, { label: "Watch" }] }
];

describe("question card (ADR 0048 C5)", () => {
  it("keeps the reply text the menu bar and day one read", () => {
    expect(formatAnswerReply(one, { q1: "iOS" })).toBe('My choice for "Which platform first?": iOS');
    expect(formatAnswerReply(two, { q1: "Web", q2: ["Widgets", "Watch"] })).toBe(
      "1. Which platform first? -> Web\n2. Which extras? -> Widgets, Watch"
    );
  });

  it("names an answered card in one line and copies clean pairs", () => {
    expect(answerRecord(two, { q1: "Web", q2: ["Widgets", "Watch"] })).toEqual({
      short: "Web · Widgets, Watch",
      detail: "Which platform first?\nWeb\n\nWhich extras?\nWidgets, Watch"
    });
  });

  it("pairs each question with its answer and marks a recommended pick", () => {
    expect(answerPairs(two, { q1: "iOS", q2: ["Widgets"] })).toEqual([
      { id: "q1", question: "Which platform first?", answer: "iOS", recommended: true },
      { id: "q2", question: "Which extras?", answer: "Widgets", recommended: false }
    ]);
    expect(answerPairs(two, { q1: "My own idea" })).toEqual([
      { id: "q1", question: "Which platform first?", answer: "My own idea", recommended: false }
    ]);
  });
});

describe("the turn that carries a card's answers", () => {
  const answers = { q1: "Web", q2: ["Widgets", "Watch"] };
  const card = { id: "a1", role: "assistant" as const, content: "", metadata: { questions: two, questionAnswers: answers } };
  const user = (id: string, content: string, metadata = {}) => ({ id, role: "user" as const, content, metadata });

  it("is not drawn: linked turns, and older ones by their exact text", () => {
    const hidden = answerReplyIds([
      card, user("u1", formatAnswerReply(two, answers)),
      { ...card, id: "a2", metadata: { questions: two } }, user("u2", "anything", { questionReplyTo: "a2" })
    ]);
    expect([...hidden]).toEqual(["u1", "u2"]);
  });

  it("keeps every other turn, even with the same words later on", () => {
    const text = formatAnswerReply(two, answers);
    expect(answerReplyIds([card, user("u1", "Actually, wait"), user("u2", text)]).size).toBe(0);
    expect(answerReplyIds([{ ...card, metadata: { questions: two } }, user("u1", text)]).size).toBe(0);
    expect(answerReplyIds([user("u1", text)]).size).toBe(0);
  });
});

describe("batch review", () => {
  it("fills only marked blanks and never overwrites typed or existing choices", () => {
    const empty = { selected: {}, customText: {} };
    expect(fillBlanks(two, empty).selected).toEqual({ q1: ["iOS"] });
    for (const selected of [["Web"], [OTHER_KEY]]) {
      const draft = { selected: { q1: selected }, customText: { q1: "My option" } };
      expect(fillBlanks(two, draft)).toEqual(draft);
    }
    expect(empty.selected).toEqual({});
  });

  it("resolves multi-select plus free text without accidentally including inactive drafts", () => {
    const draft = { selected: { q1: ["Web"], q2: ["Watch", OTHER_KEY] }, customText: { q1: "Unused", q2: " Other " } };
    expect(resolvedChoices(two[0], draft)).toEqual(["Web"]);
    expect(resolvedChoices(two[1], draft)).toEqual(["Watch", "Other"]);
    draft.customText.q2 = "  ";
    expect(resolvedChoices(two[1], draft)).toEqual(["Watch"]);
  });

  it("supports a forty-question review with an unmarked legacy question", () => {
    const batch = Array.from({ length: 39 }, (_, i) => ({ ...one[0], id: "choice" + i })).concat(two[1]);
    const filled = fillBlanks(batch, { selected: {}, customText: {} });
    expect(Object.keys(filled.selected)).toHaveLength(39);
    expect(resolvedChoices(batch[39], filled)).toEqual([]);
  });
});
