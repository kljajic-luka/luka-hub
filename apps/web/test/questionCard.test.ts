import { describe, expect, it } from "vitest";
import type { InteractiveQuestion } from "../src/types.ts";
import { answerOf, answerPairs, answerRecord, answerReplyIds, cardPayload, fillBlanks, formatAnswerReply, OTHER_KEY, resolvedChoices, withOwnAnswer } from "../src/utils/questionCard.ts";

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

  it("reads an older draft's own-answer key as words beside the pick, never a second choice", () => {
    const draft = { selected: { q1: ["Web"], q2: ["Watch", OTHER_KEY] }, customText: { q1: "Unused", q2: " Other " } };
    expect(resolvedChoices(two[0], draft)).toEqual(["Web"]);
    expect(answerOf(two[1], draft)).toEqual({ choices: ["Watch"], note: "Other" });
    draft.customText.q2 = "  ";
    expect(answerOf(two[1], draft)).toEqual({ choices: ["Watch"], note: "" });
  });

  it("supports a forty-question review with an unmarked legacy question", () => {
    const batch = Array.from({ length: 39 }, (_, i) => ({ ...one[0], id: "choice" + i })).concat(two[1]);
    const filled = fillBlanks(batch, { selected: {}, customText: {} });
    expect(Object.keys(filled.selected)).toHaveLength(39);
    expect(resolvedChoices(batch[39], filled)).toEqual([]);
  });
});

describe("picks, own words and notes (ADR 0079 decision 4)", () => {
  const none = { id: "q3", question: "Anything else?", options: [] };
  const draft = (selected: Record<string, string[]>, customText: Record<string, string>) => ({ selected, customText });

  it("answers with the pick, and keeps words beside it as a note", () => {
    expect(answerOf(one[0], draft({ q1: ["iOS"] }, { q1: "Only the phone,\nnot the iPad" }))).toEqual({ choices: ["iOS"], note: "Only the phone,\nnot the iPad" });
    expect(answerOf(two[1], draft({ q2: ["Widgets", "Watch"] }, { q2: "Watch later" }))).toEqual({ choices: ["Widgets", "Watch"], note: "Watch later" });
  });

  it("answers with the words alone when nothing is picked, and with nothing when both are empty", () => {
    expect(answerOf(one[0], draft({}, { q1: " Android " }))).toEqual({ choices: ["Android"], note: "" });
    expect(answerOf(none, draft({}, { q3: "Ship it" }))).toEqual({ choices: ["Ship it"], note: "" });
    expect(answerOf(one[0], draft({ q1: [] }, { q1: "   " }))).toEqual({ choices: [], note: "" });
  });

  it("never sends a label that is not an option, nor the old own-answer key", () => {
    expect(answerOf(one[0], draft({ q1: ["Gone", OTHER_KEY] }, {}))).toEqual({ choices: [], note: "" });
  });

  it("sends one answer per question in the hub's shape, notes only beside picks", () => {
    const d = draft({ q1: ["Web"], q2: [] }, { q1: "Mobile web first", q2: "Tablets" });
    expect(cardPayload(two, d)).toEqual({ answers: { q1: "Web", q2: ["Tablets"] }, notes: { q1: "Mobile web first" }, missing: -1 });
    expect(cardPayload(two, draft({ q1: ["Web"] }, {})).missing).toBe(1);
  });

  it("keeps the words when a pick changes, and drops the old own-answer key as words are typed", () => {
    const before = draft({ q1: [OTHER_KEY] }, { q1: "x" });
    expect(withOwnAnswer(before, one[0], "Softer")).toEqual({ selected: { q1: [] }, customText: { q1: "Softer" } });
    expect(withOwnAnswer(draft({ q1: ["iOS"] }, {}), one[0], "Softer")).toEqual({ selected: { q1: ["iOS"] }, customText: { q1: "Softer" } });
  });

  it("puts a note under its answer in the turn, the record and the copy, one line each", () => {
    const text = formatAnswerReply(two, { q1: "Web", q2: ["Watch"] }, { q1: "Mobile first\nthen desktop" });
    expect(text).toBe("1. Which platform first? -> Web\n   Note: Mobile first\n         then desktop\n2. Which extras? -> Watch");
    expect(formatAnswerReply(one, { q1: "iOS" }, { q1: "Phone only" })).toBe('My choice for "Which platform first?": iOS\nNote: Phone only');
    expect(answerPairs(one, { q1: "iOS" }, { q1: "Phone only" })[0]).toMatchObject({ answer: "iOS", note: "Phone only" });
    expect(answerRecord(one, { q1: "iOS" }, { q1: "Phone only" }).detail).toBe("Which platform first?\niOS\nNote: Phone only");
  });

  it("hides the turn of a card answered with a note, by link or by its exact words", () => {
    const answers = { q1: "iOS" };
    const notes = { q1: "Phone only" };
    const card = { id: "a1", role: "assistant" as const, content: "", metadata: { questions: one, questionAnswers: answers, questionAnswerNotes: notes } };
    expect([...answerReplyIds([card, { id: "u1", role: "user" as const, content: formatAnswerReply(one, answers, notes), metadata: {} }])]).toEqual(["u1"]);
  });
});
