import { describe, expect, it } from "vitest";
import { composerKeyAction } from "../src/utils/composerKeys.ts";

const idle = { running: false, hasText: true };
const running = { running: true, hasText: true };

describe("composer keys (ADR 0048 C6)", () => {
  it("sends when idle, queues while running, and ⌘⏎ steers", () => {
    expect(composerKeyAction({ key: "Enter" }, idle)).toBe("send");
    expect(composerKeyAction({ key: "Enter", metaKey: true }, idle)).toBe("send");
    expect(composerKeyAction({ key: "Enter" }, running)).toBe("queue");
    expect(composerKeyAction({ key: "Enter", metaKey: true }, running)).toBe("steer");
    expect(composerKeyAction({ key: "Enter", ctrlKey: true }, running)).toBe("steer");
  });

  it("leaves new lines, IME and empty fields alone", () => {
    expect(composerKeyAction({ key: "Enter", shiftKey: true }, running)).toBeNull();
    expect(composerKeyAction({ key: "Enter", isComposing: true }, idle)).toBeNull();
    expect(composerKeyAction({ key: "Enter" }, { running: true, hasText: false })).toBeNull();
  });

  it("Esc stops only a running agent; ↑ brings back the last prompt into an empty field", () => {
    expect(composerKeyAction({ key: "Escape" }, running)).toBe("stop");
    expect(composerKeyAction({ key: "Escape" }, { running: true, hasText: false })).toBe("stop");
    expect(composerKeyAction({ key: "Escape" }, idle)).toBeNull();
    expect(composerKeyAction({ key: "ArrowUp" }, { running: false, hasText: false })).toBe("restore-last");
    expect(composerKeyAction({ key: "ArrowUp" }, idle)).toBeNull();
  });

  it("files alone can be sent, and keep ↑ from replacing the draft", () => {
    const files = { hasText: false, hasAttachments: true };
    expect(composerKeyAction({ key: "Enter" }, { running: false, ...files })).toBe("send");
    expect(composerKeyAction({ key: "Enter" }, { running: true, ...files })).toBe("queue");
    expect(composerKeyAction({ key: "ArrowUp" }, { running: false, ...files })).toBeNull();
  });
});
