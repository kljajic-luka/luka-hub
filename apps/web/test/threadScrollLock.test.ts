import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { glideStep, mayRepin, nextScrollLock, replySpace, restoredTop, roomFor, touchStopsFollowing } from "../src/hooks/useThreadScrollLock.ts";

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

  // Tailwind's space-y sets a custom property on every turn, so each chunk of older turns that
  // mounted restyled all the turns already there (thread-open, about 35 ms a chunk at 4x CPU).
  it("spaces turns with a plain margin rule, not a utility that sets a property on every turn", () => {
    const list = readFileSync(new URL("../src/components/MessageList.tsx", import.meta.url), "utf8").match(/data-craft="message-list" className="([^"]*)"/)?.[1];
    expect(list).toBeDefined();
    expect(list).not.toMatch(/(^|\s)(space|divide)-[xy]-/);
    expect(css).toMatch(/@layer utilities \{\s*:where\(\[data-craft="message-list"\] > :not\(:last-child\)\) \{\s*margin-block-start: 0;\s*margin-block-end: var\(--turn-gap\);/);
  });
});

it("restores a detached message after earlier rows have mounted", () => {
  expect(restoredTop({ top: 300, offset: 270 }, 1270)).toBe(1300);
  expect(restoredTop({ top: 300, offset: 270 })).toBe(300);
});

describe("iPhone follow (ADR 0073 F01 B)", () => {
  it("stops following on touch or selection while a reply is live or a glide is in flight", () => {
    expect(touchStopsFollowing(true, true, false)).toBe(true);
    expect(touchStopsFollowing(true, false, true)).toBe(true);
    expect(touchStopsFollowing(true, false, false)).toBe(false);
    // The Mac keeps its gate: a wheel up detaches, a touch event does nothing.
    expect(touchStopsFollowing(false, true, true)).toBe(false);
  });

  it("resumes only by Jump to latest while live on touch; the Mac still re-pins near the bottom", () => {
    expect(mayRepin(true, true)).toBe(false);
    expect(mayRepin(true, false)).toBe(true);
    expect(mayRepin(false, true)).toBe(true);
  });

  it("glides to a new line without a one-frame jump, never past the end, and retargets with its velocity", () => {
    const dt = 1 / 60;
    let s = { position: 0, velocity: 0, done: false };
    const moves: number[] = [];
    let target = 28;
    for (let frame = 0; frame < 60 && !s.done; frame += 1) {
      if (frame === 6) target = 28 + 65; // a code block starts mid-glide
      const next = glideStep(s.position, s.velocity, target, dt);
      moves.push(next.position - s.position);
      expect(next.position).toBeLessThanOrEqual(target);
      s = next;
    }
    expect(s.done).toBe(true);
    expect(s.position).toBe(93);
    expect(Math.max(...moves)).toBeLessThan(12);
    for (let i = 1; i < moves.length; i += 1) expect(Math.abs(moves[i]! - moves[i - 1]!)).toBeLessThan(6);
  });

  it("keeps a thread reply's lines where they were set (F04 A)", () => {
    expect(css).toMatch(/\.md-stream p\s*\{\s*text-wrap:\s*wrap;/);
  });
});

describe("the room under a reply whose row of files is gone", () => {
  it("is what the thread misses to stay where it is, and none when there is enough below", () => {
    expect(roomFor(900, 740)).toBe(160);
    expect(roomFor(900, 1200)).toBe(0);
  });
});
