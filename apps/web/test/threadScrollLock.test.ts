import { describe, expect, it } from "vitest";
import { nextScrollLock } from "../src/hooks/useThreadScrollLock.ts";

describe("thread scroll intent", () => {
  it("detaches on upward intent and keeps either position through resizes", () => {
    expect(nextScrollLock("PINNED", "resize", 100)).toBe("PINNED");
    expect(nextScrollLock("PINNED", "upward-intent")).toBe("DETACHED");
    expect(nextScrollLock("DETACHED", "resize", 0)).toBe("DETACHED");
  });

  it("re-pins within 28 pixels of the bottom or on an explicit jump", () => {
    expect(nextScrollLock("DETACHED", "toward-bottom", 29)).toBe("DETACHED");
    expect(nextScrollLock("DETACHED", "toward-bottom", 28)).toBe("PINNED");
    expect(nextScrollLock("DETACHED", "jump")).toBe("PINNED");
  });

  it("keeps the detached lock through compensation until it ends", () => {
    expect(nextScrollLock("DETACHED", "anchor-start")).toBe("REANCHORING");
    expect(nextScrollLock("REANCHORING", "toward-bottom", 0)).toBe("REANCHORING");
    expect(nextScrollLock("REANCHORING", "anchor-end")).toBe("DETACHED");
    expect(nextScrollLock("PINNED", "anchor-start")).toBe("PINNED");
  });
});
