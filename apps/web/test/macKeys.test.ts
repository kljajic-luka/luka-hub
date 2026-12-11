import { describe, expect, it } from "vitest";
import { wouldBeep } from "../src/utils/macKeys.ts";

const base = { metaKey: false, ctrlKey: false, altKey: false, target: { tagName: "DIV" } as unknown as EventTarget };

describe("keydown beep guard (ADR 0048 A3)", () => {
  it("swallows printable keys and Backspace outside editable fields", () => {
    expect(wouldBeep({ ...base, key: "x" })).toBe(true);
    expect(wouldBeep({ ...base, key: "?" })).toBe(true);
    expect(wouldBeep({ ...base, key: "Backspace" })).toBe(true);
  });

  it("keeps navigation, activation and shortcuts", () => {
    for (const key of ["Tab", "Enter", " ", "ArrowDown", "Escape", "PageDown", "F2"]) expect(wouldBeep({ ...base, key })).toBe(false);
    expect(wouldBeep({ ...base, key: "k", metaKey: true })).toBe(false);
    expect(wouldBeep({ ...base, key: "i", altKey: true })).toBe(false);
  });

  it("never touches typing in inputs, textareas or contenteditable", () => {
    expect(wouldBeep({ ...base, key: "x", target: { tagName: "TEXTAREA" } as unknown as EventTarget })).toBe(false);
    expect(wouldBeep({ ...base, key: "x", target: { tagName: "INPUT", type: "search" } as unknown as EventTarget })).toBe(false);
    expect(wouldBeep({ ...base, key: "x", target: { tagName: "INPUT", type: "checkbox" } as unknown as EventTarget })).toBe(true);
    expect(wouldBeep({ ...base, key: "x", target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget })).toBe(false);
    expect(wouldBeep({ ...base, key: "x", isComposing: true })).toBe(false);
  });
});
