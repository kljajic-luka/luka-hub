import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageList } from "../src/components/MessageList.tsx";
import type { RunOutputRecord, ThreadMessage } from "../src/types.ts";

/**
 * With the switch `filesInReply` off a reply is byte for byte what it was after Files 01
 * (ADR 0082). The fixture was written by that code, before slice 04 changed anything. Slice 09
 * removes the switch, this test and the fixture.
 */
const RUN = "849a1642-9ca6-4108-9345-5398aa332711";
const DIR = `/Users/me/hub/.hub/runs/${RUN}/outputs`;
const file = (relPath: string, kind: RunOutputRecord["kind"], mimeType: string, previewText: string | null = null): RunOutputRecord => ({
  id: relPath, relPath, filename: relPath.split("/").at(-1)!, title: relPath, kind, mimeType, previewText, sizeBytes: 83,
  runId: RUN, threadId: "t", workspaceId: "global", messageId: "reply", agent: "claude", createdAt: "2026-12-22T10:00:00Z"
});
const outputs = [
  file("Start.html", "mockup", "text/html"), file("notes.md", "report", "text/markdown", "# Notes\n\nFirst line."),
  file("shots/home 1.png", "image", "image/png"), file("shots/home 2.png", "image", "image/png"), file("clip.mp4", "file", "video/mp4")
];
const content = [
  `Open [**the start page**](file://${DIR}/Start.html). Then [Home](<${DIR}/shots/home 1.png>), and \`${DIR}/notes.md\`.`,
  `- [Notes](${DIR}/notes.md)\n- [Gone](${DIR}/gone.md)`,
  `| File | Use |\n|---|---|\n| [Clip](${DIR}/clip.mp4) | Demo |`,
  `> [Home](<${DIR}/shots/home 2.png>)`, `\`\`\`\n${DIR}/Start.html\n\`\`\``, "`notes.md` is short."
].join("\n\n");
const none = async () => undefined;

function reply(streaming: boolean, metadata: ThreadMessage["metadata"]) {
  const message: ThreadMessage = { id: "reply", threadId: "t", role: "assistant", agent: "claude", content, createdAt: "2026-12-22T10:00:00Z", metadata };
  const html = renderToStaticMarkup(createElement(MessageList, {
    messages: [message], pendingGrokRequests: [], personas: [], busy: streaming, streamingMessageId: streaming ? "reply" : null, threadId: "t",
    canEdit: true, threadMode: "ask", onOpenWorkspaceFile: () => undefined, onHandoff: none, onCaptureFromMessage: none, onCopyForGrok: none,
    onSubmitGrokReply: none, onOpenFileDiff: () => undefined, onOpenOutput: () => undefined, onSaveWhatWeLearned: () => undefined, onAnswerQuestions: none
  }));
  // The words and the cards, without the footer and its clock. An icon is its name.
  return html.slice(html.lastIndexOf("<div", html.indexOf("md-stream")), html.lastIndexOf("data-output-collection"))
    .replace(/<svg[^>]*class="([^"]*)"[^>]*>.*?<\/svg>/g, "<svg $1>").replaceAll("><", ">\n<");
}

describe("the switch filesInReply is off", () => {
  // The line under a running reply counts from the message's own time.
  beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-22T10:00:01Z") }));
  afterEach(() => void vi.useRealTimers());

  it("draws a reply as after Files 01, while it streams and when it is done", () => {
    const totals = { runId: RUN, saved: 106, found: 106, direct: ["Start.html"], view: "files" as const };
    const seen = [reply(false, { outputs }), reply(false, { outputs, outputTotals: totals }), reply(true, { outputs })].join("\n\n=====\n\n");
    const fixture = new URL("fixtures/reply-files-off.html", import.meta.url);
    if (process.env.WRITE_FIXTURE) fs.writeFileSync(fixture, seen);
    expect(seen).toBe(fs.readFileSync(fixture, "utf8"));
  });
});
