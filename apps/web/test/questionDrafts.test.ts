import { afterEach, describe, expect, it } from "vitest";
import {
  clearQuestionDraft,
  getQuestionDraft,
  migrateQuestionDraft,
  resetQuestionDraftsForTest,
  setQuestionDraft
} from "../src/utils/questionDrafts.ts";

describe("questionDrafts store", () => {
  afterEach(() => {
    resetQuestionDraftsForTest();
  });

  it("keeps navigation with a draft, including an unanswered jump and a rejected review", () => {
    setQuestionDraft("batch", cur => ({ ...cur, position: { questionId: "q40", screen: "question" } }));
    expect(getQuestionDraft("batch").position?.questionId).toBe("q40");
    setQuestionDraft("batch", cur => ({ ...cur, customText: { q40: "Typed" }, position: { questionId: "q40", screen: "review" } }));
    expect(getQuestionDraft("batch").position?.screen).toBe("review");
    clearQuestionDraft("batch");
    expect(getQuestionDraft("batch").position).toBeUndefined();
  });

  it("persists per-message selections and custom text, migrates IDs cleanly, and clears on submit", () => {
    expect(getQuestionDraft("local-a-1")).toEqual({ selected: {}, customText: {} });

    setQuestionDraft("local-a-1", (cur) => ({
      ...cur,
      selected: { ...cur.selected, q1: ["__other__"] },
      customText: { ...cur.customText, q1: "Use Redis" }
    }));

    expect(getQuestionDraft("local-a-1")).toEqual({
      selected: { q1: ["__other__"] },
      customText: { q1: "Use Redis" }
    });

    // Empty updates delete the entry cleanly
    setQuestionDraft("temp-empty", (cur) => cur);
    expect(getQuestionDraft("temp-empty")).toEqual({ selected: {}, customText: {} });

    // Local ID -> DB UUID migration preserves draft state
    migrateQuestionDraft("local-a-1", "db-msg-uuid-1");
    expect(getQuestionDraft("local-a-1")).toEqual({ selected: {}, customText: {} });
    expect(getQuestionDraft("db-msg-uuid-1")).toEqual({
      selected: { q1: ["__other__"] },
      customText: { q1: "Use Redis" }
    });

    clearQuestionDraft("db-msg-uuid-1");
    expect(getQuestionDraft("db-msg-uuid-1")).toEqual({ selected: {}, customText: {} });
  });
});
