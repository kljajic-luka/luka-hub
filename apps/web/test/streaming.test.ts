import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "../src/components/Markdown.tsx";
import { appendedLength } from "../src/hooks/useProseReveal.ts";
import { maskStreamingHubQuestions } from "../src/utils/streamReducer.ts";

describe("paint-only prose reveal", () => {
  it("never holds a partial word, multibyte text or a long burst", () => {
    for (const suffix of ["Provera", "👋Želim", "a".repeat(20000)]) {
      expect(appendedLength("Hi", "Hi" + suffix)).toBe(suffix.length);
    }
  });
  it("leaves unchanged history, repaired blocks and replacement snapshots alone", () => {
    for (const next of ["Hello", "Hell", "New answer", "Hel lo"]) expect(appendedLength("Hello", next)).toBe(0);
  });
  it("keeps the structured payload invisible at every chunk boundary", () => {
    const fence = '```hub-questions\n{"questions":[{"text":"private"}]}\n```';
    for (let i = 0; i <= fence.length; i++) {
      expect(maskStreamingHubQuestions("Ready\n" + fence.slice(0, i), true).displayText).not.toContain("{");
    }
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
