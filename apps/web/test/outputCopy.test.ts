import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OutputCard } from "../src/components/OutputCard.tsx";
import type { RunOutputRecord } from "../src/types.ts";
import {
  copyOutputToClipboard,
  isMarkdownPath,
  isTextCopyableOutput,
  resolveDiffCopyMarkdownPath
} from "../src/utils/outputCopy.ts";

function makeOutput(overrides: Partial<RunOutputRecord> = {}): RunOutputRecord {
  return {
    id: "out-1",
    runId: "run-1",
    workspaceId: "ws-1",
    threadId: "thread-1",
    messageId: "msg-1",
    agent: "antigravity",
    kind: "report",
    title: "Research prompt",
    filename: "research-prompt.md",
    relPath: "research-prompt.md",
    mimeType: "text/markdown; charset=utf-8",
    sizeBytes: 1200,
    previewText: "# Research task",
    createdAt: "2026-12-09T18:00:00.000Z",
    ...overrides
  };
}

describe("isTextCopyableOutput", () => {
  it("treats reports, mockups, svgs, and text/code files as copyable", () => {
    expect(isTextCopyableOutput(makeOutput({ kind: "report", filename: "notes.md" }))).toBe(true);
    expect(
      isTextCopyableOutput(
        makeOutput({ kind: "report", filename: "data.json", mimeType: "application/json" })
      )
    ).toBe(true);
    expect(
      isTextCopyableOutput(
        makeOutput({ kind: "mockup", filename: "view.html", mimeType: "text/html; charset=utf-8" })
      )
    ).toBe(true);
    expect(
      isTextCopyableOutput(
        makeOutput({ kind: "image", filename: "diagram.svg", mimeType: "image/svg+xml" })
      )
    ).toBe(true);
    expect(
      isTextCopyableOutput(
        makeOutput({ kind: "file", filename: "config.yaml", mimeType: "application/octet-stream" })
      )
    ).toBe(true);
  });

  it("rejects raster images and opaque binaries", () => {
    expect(
      isTextCopyableOutput(
        makeOutput({ kind: "image", filename: "shot.png", mimeType: "image/png" })
      )
    ).toBe(false);
    expect(
      isTextCopyableOutput(
        makeOutput({ kind: "file", filename: "archive.zip", mimeType: "application/zip" })
      )
    ).toBe(false);
  });
});

describe("copyOutputToClipboard", () => {
  it("copies cached text immediately without fetching", async () => {
    const fetchText = vi.fn(async () => "fetched");
    const copyText = vi.fn(async () => true);

    const res = await copyOutputToClipboard({
      outputId: "out-1",
      cachedText: "# Cached",
      fetchText,
      copyText
    });

    expect(res).toEqual({ ok: true, text: "# Cached" });
    expect(fetchText).not.toHaveBeenCalled();
    expect(copyText).toHaveBeenCalledWith("# Cached");
  });

  it("fetches and copies uncached text", async () => {
    const fetchText = vi.fn(async () => "# Fetched");
    const copyText = vi.fn(async () => true);

    const res = await copyOutputToClipboard({
      outputId: "out-2",
      fetchText,
      copyText
    });

    expect(res).toEqual({ ok: true, text: "# Fetched" });
    expect(fetchText).toHaveBeenCalledWith("out-2");
    expect(copyText).toHaveBeenCalledWith("# Fetched");
  });

  it("returns an error when fetching fails", async () => {
    const fetchText = vi.fn(async () => {
      throw new Error("Network down");
    });
    const copyText = vi.fn(async () => true);

    const res = await copyOutputToClipboard({
      outputId: "out-3",
      fetchText,
      copyText
    });

    expect(res).toEqual({ ok: false, error: "Network down" });
    expect(copyText).not.toHaveBeenCalled();
  });

  it("returns an error when clipboard write returns false", async () => {
    const fetchText = vi.fn(async () => "hello");
    const copyText = vi.fn(async () => false);

    const res = await copyOutputToClipboard({
      outputId: "out-4",
      fetchText,
      copyText
    });

    expect(res).toEqual({ ok: false, text: "hello", error: "Clipboard write failed" });
  });
});

describe("OutputCard copy button markup", () => {
  it.each(["generating", "missing"] as const)("disables preview and copy while %s", state => {
    const html = renderToStaticMarkup(createElement(OutputCard, {
      output: makeOutput({ kind: "report", filename: "notes.md", [state]: true, previewText: "stale preview" }),
      onOpen: () => {}
    }));
    expect(html).toContain("disabled");
    expect(html).toContain(state === "missing" ? "File unavailable" : "Generating");
    expect(html).toContain(state === "missing" ? "line-through" : "shimmer-text");
    expect(html).not.toContain("Copy notes.md");
    expect(html).not.toContain("stale preview");
  });

  it("renders a sibling Copy button for text-copyable outputs without nesting buttons", () => {
    const mdHtml = renderToStaticMarkup(
      createElement(OutputCard, {
        output: makeOutput({ kind: "report", filename: "prompt.md" }),
        onOpen: () => {}
      })
    );
    expect(mdHtml).toContain('aria-label="Copy prompt.md"');
    expect((mdHtml.match(/<button\b/g) ?? []).length).toBe(2);
    expect((mdHtml.match(/<\/button>/g) ?? []).length).toBe(2);
    // Primary button closes before the Copy sibling button opens
    expect(mdHtml.indexOf("</button>")).toBeLessThan(mdHtml.lastIndexOf("<button"));

    const mockupHtml = renderToStaticMarkup(
      createElement(OutputCard, {
        output: makeOutput({ kind: "mockup", filename: "preview.html", mimeType: "text/html" }),
        onOpen: () => {}
      })
    );
    expect(mockupHtml).toContain('aria-label="Copy preview.html"');
  });

  it("omits the Copy button for raster images", () => {
    const imgHtml = renderToStaticMarkup(
      createElement(OutputCard, {
        output: makeOutput({ kind: "image", filename: "shot.png", mimeType: "image/png" }),
        onOpen: () => {}
      })
    );
    expect(imgHtml).not.toContain("Copy shot.png");
    expect((imgHtml.match(/<button\b/g) ?? []).length).toBe(1);
  });
});

describe("isMarkdownPath & resolveDiffCopyMarkdownPath", () => {
  it("identifies Markdown extensions case-insensitively", () => {
    expect(isMarkdownPath("docs/ideas/prompt.md")).toBe(true);
    expect(isMarkdownPath("README.MARKDOWN")).toBe(true);
    expect(isMarkdownPath("src/app.ts")).toBe(false);
    expect(isMarkdownPath(null)).toBe(false);
  });

  it("picks selected non-deleted Markdown files or single-file Markdown diffs", () => {
    const files = [
      { path: "docs/ideas/prompt.md", status: "A" },
      { path: "src/app.ts", status: "M" },
      { path: "docs/old.md", status: "D" }
    ];
    expect(resolveDiffCopyMarkdownPath("docs/ideas/prompt.md", files)).toBe("docs/ideas/prompt.md");
    expect(resolveDiffCopyMarkdownPath("docs/old.md", files)).toBeNull();
    expect(resolveDiffCopyMarkdownPath("src/app.ts", files)).toBeNull();
    expect(resolveDiffCopyMarkdownPath(null, files)).toBeNull();
    expect(resolveDiffCopyMarkdownPath(null, [{ path: "STATE.md", status: "M" }])).toBe("STATE.md");
    expect(resolveDiffCopyMarkdownPath(null, [{ path: "gone.md", status: "D" }])).toBeNull();
  });
});
