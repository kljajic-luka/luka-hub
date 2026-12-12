import { describe, expect, it } from "vitest";
import type { InteractiveQuestion } from "../src/types.ts";
import { answerRecord, fillBlanks, formatAnswerReply, OTHER_KEY, resolvedChoices } from "../src/utils/questionCard.ts";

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

  it("collapses an answered card to one line", () => {
    expect(answerRecord(two, { q1: "Web", q2: ["Widgets", "Watch"] })).toEqual({
      short: "Web · Widgets, Watch",
      detail: "Which platform first?: Web\nWhich extras?: Widgets, Watch"
    });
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
