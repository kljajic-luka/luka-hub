import { describe, expect, it } from "vitest";
import type { InteractiveQuestion } from "../src/types.ts";
import { answerRecord, formatAnswerReply } from "../src/utils/questionCard.ts";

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
