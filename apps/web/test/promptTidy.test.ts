import { describe, expect, it } from "vitest";
import {
  TIDY_IDLE,
  cancelTidy,
  failTidy,
  formatTidyElapsed,
  isTidyShortcut,
  receiveTidy,
  startTidy,
  tidyAnswersFrom,
  tidyShortcutLabel,
  tidyWorkingLine,
  toggleTidy,
  undoTidy
} from "../src/utils/promptTidy.ts";

const result = { text: "Tidied prompt.", agentName: "Claude Sonnet 5.5", warnings: [] };

describe("Tidy up state", () => {
  it("puts the tidied text in the box when nothing changed meanwhile", () => {
    const working = startTidy("t1", "raw text", 1000);
    const { state, prompt } = receiveTidy(working, "raw text", result);
    expect(prompt).toBe("Tidied prompt.");
    expect(state).toMatchObject({ phase: "done", showing: "tidied", other: "raw text", original: "raw text", editedMeanwhile: false });
  });

  it("never overwrites text typed while it ran", () => {
    const working = startTidy("t1", "raw text");
    const { state, prompt } = receiveTidy(working, "raw text plus more", result);
    expect(prompt).toBeUndefined();
    expect(state).toMatchObject({ phase: "done", showing: "original", other: "Tidied prompt.", original: "raw text plus more", editedMeanwhile: true });
  });

  it("keeps edits to both versions when switching back and forth", () => {
    let { state } = receiveTidy(startTidy("t1", "raw"), "raw", result);
    // Luka edits the tidied text, switches to the original, edits that, switches back.
    let step = toggleTidy(state, "Tidied prompt, edited.");
    expect(step.prompt).toBe("raw");
    state = step.state;
    step = toggleTidy(state, "raw, edited");
    expect(step.prompt).toBe("Tidied prompt, edited.");
    step = toggleTidy(step.state, "Tidied prompt, edited.");
    expect(step.prompt).toBe("raw, edited");
  });

  it("undo always restores the text from before Tidy up and closes", () => {
    const { state } = receiveTidy(startTidy("t1", "raw"), "raw", result);
    const toggled = toggleTidy(state, "Tidied, edited").state;
    const undone = undoTidy(toggled);
    expect(undone).toEqual({ state: TIDY_IDLE, prompt: "raw" });
    expect(undoTidy(failTidy(startTidy("t1", "raw"), "boom")).prompt).toBe("raw");
    expect(undoTidy(TIDY_IDLE)).toEqual({ state: TIDY_IDLE });
  });

  it("errors and cancels keep the original and ignore late results", () => {
    const working = startTidy("t1", "raw");
    expect(failTidy(working, "Claude is out of quota")).toMatchObject({ phase: "error", original: "raw" });
    const cancelled = cancelTidy(working);
    expect(cancelled).toMatchObject({ phase: "cancelled", original: "raw" });
    expect(receiveTidy(cancelled, "raw", result)).toEqual({ state: cancelled });
    expect(failTidy(cancelled, "late")).toBe(cancelled);
  });

  it("turns question-card answers into question and answer pairs", () => {
    const questions = [
      { id: "q1", question: "Which shortcut?", options: [{ label: "⌘⇧U" }, { label: "⌘J" }] },
      { id: "q2", question: "Which themes?", multiSelect: true, options: [{ label: "Light" }, { label: "Dark" }] },
      { id: "q3", question: "Unanswered?", options: [{ label: "a" }, { label: "b" }] }
    ];
    expect(tidyAnswersFrom(questions, { q1: "⌘⇧U", q2: ["Light", "Dark"], q3: " " })).toEqual([
      { question: "Which shortcut?", answer: "⌘⇧U" },
      { question: "Which themes?", answer: "Light, Dark" }
    ]);
  });
});

describe("Tidy up details", () => {
  it("matches ⌘⇧U and Ctrl+Shift+U only", () => {
    const base = { metaKey: false, ctrlKey: false, shiftKey: true, altKey: false, code: "KeyU" };
    expect(isTidyShortcut({ ...base, metaKey: true })).toBe(true);
    expect(isTidyShortcut({ ...base, ctrlKey: true })).toBe(true);
    expect(isTidyShortcut({ ...base, metaKey: true, altKey: true })).toBe(false);
    expect(isTidyShortcut({ ...base, metaKey: true, shiftKey: false })).toBe(false);
    expect(isTidyShortcut({ ...base, metaKey: true, code: "KeyI" })).toBe(false);
    expect(tidyShortcutLabel("MacIntel")).toBe("⌘⇧U");
    expect(tidyShortcutLabel("Win32")).toBe("Ctrl+Shift+U");
  });

  it("says what it is doing in plain words", () => {
    expect(formatTidyElapsed(800)).toBe("0 s");
    expect(formatTidyElapsed(64_000)).toBe("1 min 4 s");
    expect(tidyWorkingLine("first", 1000)).toMatch(/Reading the rules/);
    expect(tidyWorkingLine("first", 9000)).toMatch(/Writing a clearer prompt/);
    expect(tidyWorkingLine("answers", 0)).toMatch(/with your answers/);
  });
});
