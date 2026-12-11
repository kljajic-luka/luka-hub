import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "../src/components/Markdown.tsx";
import { BASE_CHARS_PER_MS, CATCH_UP_MS, nextReveal } from "../src/hooks/useSmoothText.ts";

describe("streamed-text word buffer (ADR 0048 C2)", () => {
  const text = "The cache key hashes the whole repository so any commit invalidates it. ";

  it("releases whole words only", () => {
    for (let shown = 0, dt = 7; shown < text.length; dt += 3) {
      const next = nextReveal(shown, text, dt);
      expect(next).toBeGreaterThan(shown);
      expect(/\s/.test(text[next - 1]!), `boundary at ${next}`).toBe(true);
      shown = next;
    }
  });

  it("holds a word that is still arriving", () => {
    expect(nextReveal(0, "Hello wor", 1000)).toBe(6);
    expect(nextReveal(6, "Hello wor", 1000)).toBe(6);
    expect(nextReveal(6, "Hello world ", 16)).toBe(12);
  });

  it("goes at about one word per 10 ms when the buffer is small", () => {
    const shown = nextReveal(0, text, 16);
    expect(shown).toBeLessThanOrEqual(Math.ceil(BASE_CHARS_PER_MS * 16) + 12);
    expect(shown).toBeGreaterThan(0);
  });

  it("catches up so a big chunk drains within the catch-up window", () => {
    const big = "word ".repeat(2000);
    let shown = 0;
    let elapsed = 0;
    while (shown < big.length && elapsed < 2000) {
      shown = nextReveal(shown, big, 16);
      elapsed += 16;
    }
    expect(shown).toBe(big.length);
    // Geometric catch-up: most of it is out after one window.
    expect(nextReveal(0, big, CATCH_UP_MS)).toBe(big.length);
  });
});

describe("thread Markdown through Streamdown (ADR 0048 C2)", () => {
  const md = "# Title\n\nSome **bold** and [x](file:///repo/src/a.ts#L3)\n\n```ts\nconst a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<b>raw</b> after\n\nSee [g][g].\n\n[g]: https://example.com";
  const thread = renderToStaticMarkup(createElement(Markdown, { turnId: "t", onOpenWorkspaceFile: () => undefined, children: md }));
  const plain = renderToStaticMarkup(createElement(Markdown, { onOpenWorkspaceFile: () => undefined, children: md }));

  it("renders the same typography as the old renderer, on one .md root", () => {
    expect(thread).toMatch(/^<div class="[^"]*\bmd\b[^"]*md-stream/);
    expect(thread).not.toContain("space-y-4");
    for (const part of ["<h1>Title</h1>", "<strong>bold</strong>", 'class="md-pre"', 'class="md-table thin-scroll"', 'href="https://example.com"']) {
      expect(thread).toContain(part);
      expect(plain).toContain(part);
    }
  });

  it("never renders raw HTML and keeps file:// links as file chips", () => {
    expect(thread).not.toContain("<b>raw</b>");
    expect(thread).toContain("md-file-chip");
  });

  it("heals an unterminated tail only while streaming", () => {
    const streaming = renderToStaticMarkup(createElement(Markdown, { turnId: "t", isStreaming: true, children: "The **answer" }));
    expect(streaming).toContain("<strong>answer</strong>");
    const settled = renderToStaticMarkup(createElement(Markdown, { turnId: "t", children: "The **answer" }));
    expect(settled).not.toContain("<strong>");
  });

  it("holds a table header back until its delimiter row arrives", () => {
    const md = (children: string) => renderToStaticMarkup(createElement(Markdown, { turnId: "t", isStreaming: true, children }));
    const early = md("Timings:\n\n| Run | Before |");
    expect(early).toContain("Timings:");
    expect(early).not.toContain("| Run |");
    expect(md("Timings:\n\n| Run | Before |\n|---|---|\n| Cold | 2m |")).toContain("<table");
    const settled = renderToStaticMarkup(createElement(Markdown, { turnId: "t", children: "| just | pipes |" }));
    expect(settled).toContain("| just | pipes |");
  });
});
