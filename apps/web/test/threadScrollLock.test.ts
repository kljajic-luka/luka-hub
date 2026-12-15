import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nextScrollLock, replySpace, restoredTop } from "../src/hooks/useThreadScrollLock.ts";

const styles = new URL("../src/styles/", import.meta.url);
/** styles.css and the feature files it imports (ADR 0070 A9). */
const css = [readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"), ...readdirSync(styles).map((f) => readFileSync(new URL(f, styles), "utf8"))].join("\n");

describe("prompt placement", () => {
  it("consumes spare space one for one, then follows", () => {
    expect(replySpace(600, 60, 144)).toBe(440);
    expect(replySpace(600, 60, 160)).toBe(424);
    expect(replySpace(600, 60, 585)).toBe(0);
    expect(replySpace(600, 60, 840)).toBe(0);
  });

  it("keeps the bottom of tall prompts and the first lines of the response visible", () => {
    expect(replySpace(600, 1200, 1300)).toBe(60);
    expect(replySpace(240, 1200, 1300)).toBe(0);
    expect(replySpace(240, 68, 150)).toBe(74);
  });
});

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
});

describe("thread wheel pass-through", () => {
  // `overscroll-behavior: contain` on a box inside the thread swallows the wheel (ADR 0038).
  it.each([".thin-scroll.scroll-chain", ".md pre", ".md .md-table"])("%s hands vertical scroll to the thread", (selector) => {
    const rules = css.split("}").filter((rule) => rule.split("{")[0]!.trim().split("\n").pop() === selector);
    expect(rules.some((rule) => rule.includes("overscroll-behavior-y: auto"))).toBe(true);
  });
});

describe("thread scroll anchoring (ADR 0048 C3)", () => {
  const rule = (selector: string) => css.split("}").find((r) => r.split("{")[0]!.trim().split("\n").pop() === selector) ?? "";

  it("turns the native anchor off on the thread scroller, which anchors itself", () => {
    expect(rule(".thread-scroller")).toContain("overflow-anchor: none");
    expect(readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8")).toMatch(/className="thread-scroller /);
  });

  it("lets finished turns skip layout off screen at a 500 px estimate", () => {
    expect(rule(".thread-message-settled")).toContain("content-visibility: auto");
    expect(rule(".thread-message-settled")).toContain("contain-intrinsic-size: auto 500px");
  });

  it("uses no native <details> in the thread (Safari 18 breaks it under content-visibility)", () => {
    const dir = new URL("../src/components/thread/", import.meta.url);
    const files = [new URL("../src/components/QuestionReceipt.tsx", import.meta.url), new URL("../src/components/MessageList.tsx", import.meta.url), ...readdirSync(dir).map((f) => new URL(f, dir))];
    for (const f of files) expect(readFileSync(f, "utf8")).not.toMatch(/(?<!`)<details[\s>](?!`)/);
  });
});

it("restores a detached message after earlier rows have mounted", () => {
  expect(restoredTop({ top: 300, offset: 270 }, 1270)).toBe(1300);
  expect(restoredTop({ top: 300, offset: 270 })).toBe(300);
});
