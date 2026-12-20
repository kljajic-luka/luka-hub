import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InspectorItemPreview } from "../src/components/inspector/InspectorItemPreview.tsx";
import type { RunOutputRecord } from "../src/types.ts";

describe("InspectorItemPreview (Mac inline reply file/report)", () => {
  it("renders a reply's report inline with Back, Expand and Close controls", () => {
    const output: RunOutputRecord = {
      id: "out-1",
      runId: "r1",
      workspaceId: "ws",
      threadId: "t1",
      messageId: "m1",
      agent: "claude",
      kind: "report",
      title: "Click sound comparison",
      filename: "click-sounds.md",
      relPath: "click-sounds.md",
      mimeType: "text/markdown",
      sizeBytes: 120,
      previewText: "# Click sounds",
      createdAt: "2026-12-20T10:00:00.000Z"
    };
    const html = renderToStaticMarkup(
      React.createElement(InspectorItemPreview, {
        item: { kind: "report", output, workspaceId: "ws", threadId: "t1", mode: "rendered", scrollTop: 0 },
        onBack: () => undefined,
        onExpand: () => undefined,
        onClose: () => undefined
      })
    );
    expect(html).toContain('data-craft="inspector-item"');
    expect(html).toContain('data-item-kind="report"');
    expect(html).toContain('aria-label="Expand report"');
    expect(html).toContain('aria-label="Close inspector"');
    expect(html).toContain("Click sound comparison");
    expect(html).toContain("click-sounds.md · Report · Claude");
  });

  it("renders a reply's Markdown file inline with Read/Raw toggle and Expand", () => {
    const html = renderToStaticMarkup(
      React.createElement(InspectorItemPreview, {
        item: { kind: "file", relPath: "docs/plan.md", absPath: "docs/plan.md", workspaceId: "ws", threadId: "t1", mode: "raw", scrollTop: 0 },
        onBack: () => undefined,
        onExpand: () => undefined,
        onClose: () => undefined
      })
    );
    expect(html).toContain('data-item-kind="file"');
    expect(html).toContain('aria-label="Expand file"');
    expect(html).toContain("docs/plan.md");
    expect(html).toContain('data-active="true"');
  });
});
