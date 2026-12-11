import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "../src/components/Markdown.tsx";
import {
  composeFromFile,
  extractOutline,
  isMarkdownPath,
  isRelativeMarkdownHref,
  looksLikeMarkdownFilePath,
  readingStats,
  resolveRelativePath,
  sliceSection,
  threadTitleFor
} from "../src/utils/markdownFile.ts";

const doc = [
  "# Kickoff",
  "",
  "Intro.",
  "",
  "## Goal",
  "Build it.",
  "",
  "### Detail",
  "More.",
  "",
  "```md",
  "## Not a heading",
  "```",
  "",
  "## Done when",
  "- merged",
  "",
  "## Goal",
  "Again."
].join("\n");

describe("Markdown file reader helpers", () => {
  it("recognises Markdown paths with or without a line suffix", () => {
    expect(isMarkdownPath("docs/ideas/a.md")).toBe(true);
    expect(isMarkdownPath("README.markdown#L12")).toBe(true);
    expect(isMarkdownPath("STATE.md:4")).toBe(true);
    expect(isMarkdownPath("src/App.tsx")).toBe(false);
    expect(isMarkdownPath(undefined)).toBe(false);
  });

  it("treats inline code as a file path only when it looks like one", () => {
    expect(looksLikeMarkdownFilePath("docs/ideas/2026-12-11-kickoff.md")).toBe(true);
    expect(looksLikeMarkdownFilePath("./README.md")).toBe(true);
    expect(looksLikeMarkdownFilePath("/Users/me/repo/STATE.md:12")).toBe(true);
    expect(looksLikeMarkdownFilePath("STATE.md#L3-L9")).toBe(true);
    expect(looksLikeMarkdownFilePath("npm run research -- add")).toBe(false);
    expect(looksLikeMarkdownFilePath("https://example.com/a.md")).toBe(false);
    expect(looksLikeMarkdownFilePath("a.mdx.ts")).toBe(false);
  });

  it("routes only relative .md links to the reader", () => {
    expect(isRelativeMarkdownHref("../adr/0001-x.md")).toBe(true);
    expect(isRelativeMarkdownHref("https://github.com/x/README.md")).toBe(false);
    expect(isRelativeMarkdownHref("#goal")).toBe(false);
    expect(isRelativeMarkdownHref("/abs/a.md")).toBe(false);
  });

  it("resolves a link against the open document's folder", () => {
    expect(resolveRelativePath("docs/ideas/a.md", "../adr/0001.md")).toBe("docs/adr/0001.md");
    expect(resolveRelativePath("README.md", "./docs/LESSONS.md#L3")).toBe("docs/LESSONS.md");
  });

  it("builds an outline that skips fenced code and dedupes slugs", () => {
    const outline = extractOutline(doc);
    expect(outline.map((h) => [h.level, h.text, h.line, h.slug])).toEqual([
      [1, "Kickoff", 1, "kickoff"],
      [2, "Goal", 5, "goal"],
      [3, "Detail", 8, "detail"],
      [2, "Done when", 15, "done-when"],
      [2, "Goal", 18, "goal-1"]
    ]);
  });

  it("copies a section with its sub-sections and stops at the next sibling", () => {
    expect(sliceSection(doc, 5)).toBe("## Goal\nBuild it.\n\n### Detail\nMore.\n\n```md\n## Not a heading\n```");
    expect(sliceSection(doc, 18)).toBe("## Goal\nAgain.");
    expect(sliceSection(doc, 1)).toBe(doc);
    expect(sliceSection(doc, 3)).toBe("");
  });

  it("estimates reading time without counting code", () => {
    expect(readingStats("one two three\n```\nskip me please\n```").words).toBe(3);
    expect(readingStats("").minutes).toBe(1);
  });
});

describe("Markdown file chips in a thread", () => {
  const open = () => undefined;
  const render = (md: string, extra: Record<string, unknown> = {}) =>
    renderToStaticMarkup(createElement(Markdown, { children: md, onOpenWorkspaceFile: open, ...extra }));

  it("turns an inline-code .md path into an openable chip, but not inside code blocks", () => {
    const html = render("Paste the instructions from `docs/ideas/kickoff.md`.\n\n```\ndocs/ideas/kickoff.md\n```");
    expect(html.match(/md-file-chip/g)).toHaveLength(1);
    expect(html).toContain('title="Open docs/ideas/kickoff.md"');
  });

  it("leaves ordinary inline code alone", () => {
    expect(render("Run `npm test` now.")).not.toContain("md-file-chip");
    expect(renderToStaticMarkup(createElement(Markdown, { children: "`a.md`" }))).not.toContain("md-file-chip");
  });

  it("opens file:// Markdown links as chips instead of copying the path", () => {
    const html = render("[the plan](file:///repo/.hub/worktrees/abc/docs/plan.md)");
    expect(html).toContain('title="Open docs/plan.md"');
  });

  it("gives headings anchor ids and section actions in the reader", () => {
    const html = render("# Title\n\n## Goal\ntext", {
      headingIds: new Map([[1, "title"], [3, "goal"]]),
      renderHeadingAction: (line: number) => createElement("button", { "data-line": line }, "copy")
    });
    expect(html).toContain('<h2 id="goal" data-line="3"');
    expect(html).toContain('<button data-line="3">copy</button>');
  });
});

describe("Sending a file or section to an agent", () => {
  it("names the source so the agent can open the file itself", () => {
    expect(composeFromFile("docs/ideas/a.md", "## Goal\nShip it.\n\n", "Goal")).toBe(
      'From `docs/ideas/a.md`, section "Goal":\n\n## Goal\nShip it.'
    );
    expect(composeFromFile("STATE.md", "# State\n")).toBe("From `STATE.md`:\n\n# State");
  });

  it("titles the new thread after the section, or the file without its extension", () => {
    expect(threadTitleFor("docs/ideas/kickoff.md", "Slice 1 kickoff")).toBe("Slice 1 kickoff");
    expect(threadTitleFor("docs/ideas/2026-12-11-kickoff.md")).toBe("2026-12-11-kickoff");
    expect(threadTitleFor("a.md", "x".repeat(80))).toHaveLength(58);
  });
});
