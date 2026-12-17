import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { hasNewOutput, showLatest, SentBubble } from "../src/components/thread/ThreadReading.tsx";

describe("Jump to latest outside the conversation (F33)", () => {
  it("uses one full undocked viewport, not any scroll or a self-changing threshold", () => {
    expect(showLatest(50, 600, 0, false)).toBe(false);
    expect(showLatest(599, 600, 0, false)).toBe(false);
    expect(showLatest(600, 600, 0, false)).toBe(true);
    // The dock consumes 44px, which is not extra reading distance.
    expect(showLatest(644, 556, 44, false)).toBe(true);
    expect(showLatest(643, 556, 44, false)).toBe(false);
    expect(showLatest(0, 0, 0, false)).toBe(false);
  });

  it("shows sooner for unread output, not for a resize, draft or unchanged snapshot", () => {
    const seen = { id: "a", role: "assistant", content: "One" } as const;
    expect(hasNewOutput(seen, { ...seen })).toBe(false);
    expect(hasNewOutput(seen, { ...seen, role: "user", content: "outgoing" })).toBe(false);
    expect(hasNewOutput(seen, { ...seen, content: "One two" })).toBe(true);
    expect(hasNewOutput(seen, { ...seen, id: "b", content: "" })).toBe(false);
    expect(hasNewOutput(seen, { ...seen, id: "b", content: "next" })).toBe(true);
    expect(showLatest(12, 600, 0, true)).toBe(true);
    expect(showLatest(0, 600, 0, true)).toBe(false);
  });
});

describe("sent words (F31)", () => {
  it("offers a keyboard and VoiceOver disclosure on touch without a permanent action row", () => {
    const html = renderToStaticMarkup(createElement(SentBubble, { text: "A simple question", actions: "Copy tools" }));
    expect(html).toContain("A simple question");
    expect(html).toContain("data-message-text");
    expect(html).toContain('role="button"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('tabindex="0"');
    expect(html).not.toContain("Copy tools");
  });

  it("leaves a plain selectable text surface for Mac hover and keyboard actions", () => {
    const html = renderToStaticMarkup(createElement(SentBubble, { text: "My words", actions: null }));
    expect(html).toContain("My words");
    expect(html).toContain("data-message-text");
    expect(html).not.toContain('role="button"');
  });
});
