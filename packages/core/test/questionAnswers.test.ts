import { describe, expect, it } from "vitest";
import { checkAnswers, formatAnswerReply, MAX_ANSWER_CHARS, OWN_ANSWER_KEY } from "../src/questionAnswers.js";

const single = { id: "q1", question: "Which click?", options: [{ label: "Woodblock", recommended: true }, { label: "Rimshot" }] };
const multi = { id: "q2", question: "Which controls?", multiSelect: true, options: [{ label: "Undo" }, { label: "Pause" }] };
const open = { id: "q3", question: "Anything else?", options: [] };

describe("a card's answers on the hub (ADR 0079 decision 4)", () => {
  it("takes a pick, a pick with a note, picks with a note and words alone", () => {
    const ok = checkAnswers([single, multi, open], { q1: "Woodblock", q2: ["Undo", "Pause"], q3: "Ship it\r\nnow" }, { q1: " Softer at night ", q2: "Undo for five seconds" });
    expect(ok).toEqual({
      ok: true,
      answers: { q1: "Woodblock", q2: ["Undo", "Pause"], q3: "Ship it\nnow" },
      notes: { q1: "Softer at night", q2: "Undo for five seconds" }
    });
  });

  it("takes words alone as the answer of a question with options", () => {
    expect(checkAnswers([single], { q1: "A softer click" }, undefined)).toMatchObject({ ok: true, answers: { q1: "A softer click" }, notes: {} });
  });

  it("refuses a missing, empty or wrongly shaped answer", () => {
    for (const answers of [{}, { q1: "" }, { q1: ["Woodblock"] }, { q1: "Woodblock", extra: "x" }, null, []]) {
      expect(checkAnswers([single], answers, undefined).ok, JSON.stringify(answers)).toBe(false);
    }
    expect(checkAnswers([multi], { q2: "Undo" }, undefined).ok).toBe(false);
    expect(checkAnswers([multi], { q2: [] }, undefined).ok).toBe(false);
  });

  it("never keeps a draft key, a note for no question, or a note without a pick", () => {
    expect(checkAnswers([single], { q1: OWN_ANSWER_KEY }, undefined)).toEqual({ ok: false, error: "An answer still holds a draft key" });
    expect(checkAnswers([single], { q1: "Woodblock" }, { q9: "x" }).ok).toBe(false);
    expect(checkAnswers([single], { q1: "A softer click" }, { q1: "and quieter" })).toEqual({ ok: false, error: "A note needs a picked option" });
    expect(checkAnswers([single], { q1: "Woodblock" }, { q1: 3 }).ok).toBe(false);
    expect(checkAnswers([single], { q1: "Woodblock" }, "note").ok).toBe(false);
  });

  it("keeps the largest answer and note the hub allows, and refuses one character more", () => {
    const most = "a".repeat(MAX_ANSWER_CHARS);
    const ok = checkAnswers([single], { q1: "Woodblock" }, { q1: most });
    expect(ok.ok && ok.notes.q1.length).toBe(MAX_ANSWER_CHARS);
    expect(checkAnswers([single], { q1: "Woodblock" }, { q1: most + "a" }).ok).toBe(false);
    expect(checkAnswers([open], { q3: most + "a" }, undefined).ok).toBe(false);
  });

  it("drops a blank note and keeps the answer", () => {
    expect(checkAnswers([single], { q1: "Woodblock" }, { q1: "  \n " })).toMatchObject({ ok: true, notes: {} });
  });

  it("writes each note under its own answer, so the first line of each answer stays as it was", () => {
    expect(formatAnswerReply([single, multi], { q1: "Woodblock", q2: ["Undo"] }, { q2: "Five seconds\n\nThen hide it" })).toBe(
      "1. Which click? -> Woodblock\n2. Which controls? -> Undo\n   Note: Five seconds\n\n         Then hide it"
    );
    expect(formatAnswerReply([single], { q1: "Woodblock" })).toBe('My choice for "Which click?": Woodblock');
  });
});
