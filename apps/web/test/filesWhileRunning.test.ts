import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ROW_PICTURES, type OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { MessageList } from "../src/components/MessageList.tsx";
import { partIn, sides } from "../src/features/files/flight.ts";
import { liveRow, rowWords, type LiveRow } from "../src/features/files/liveRow.ts";
import type { RunOutputRecord as Output, ThreadMessage } from "../src/types.ts";

/** The files of a reply that is still written (ADR 0082 slice 05). */
const RUN = "849a1642-9ca6-4108-9345-5398aa332711";
const DIR = `/Users/me/hub/.hub/runs/${RUN}/outputs`;
const TYPES: Record<string, [Output["kind"], string]> = {
  png: ["image", "image/png"], html: ["mockup", "text/html"], md: ["report", "text/markdown"], zip: ["file", "application/zip"]
};
function file(relPath: string, started: number, changes: Partial<Output> = {}): Output {
  const filename = relPath.split("/").at(-1)!;
  const [name, type] = filename.split(".");
  const [kind, mimeType] = TYPES[type!]!;
  return {
    id: relPath, relPath, filename, title: name!, kind, mimeType, sizeBytes: 83, runId: RUN, threadId: "t", workspaceId: "global", messageId: null,
    agent: "claude", createdAt: "2026-12-22T10:00:00Z", previewText: null, version: 1, state: "ready", started, ...changes
  };
}
const making = (relPath: string, started: number) =>
  file(relPath, started, { id: `pending:${relPath}`, version: undefined, generating: true, state: "making", sizeBytes: 0 });
/** One word for each box: its file, `…` while it is made, or the counts of the rest. */
const boxes = (row: LiveRow | null) => row?.boxes.map((box) => (box.file ? `${box.file.relPath}${box.file.generating ? "…" : ""}` : `[${box.words}]`));
const show = (files: Output[], totals?: OutputTotals) => boxes(liveRow({ files, totals }));

describe("the row of a running reply", () => {
  it("has a box for each picture and design in the order they started, not by name", () => {
    expect(show([file("a.png", 3), file("b.html", 1), file("c.png", 2)])).toEqual(["b.html", "c.png", "a.png"]);
  });

  it("keeps the box of a file from its first name to its picture", () => {
    const before = liveRow({ files: [file("a.png", 1), making("b.png", 2), making("c.png", 3)] });
    const after = liveRow({ files: [file("a.png", 1), making("b.png", 2), file("c.png", 3)] });
    expect(boxes(before)).toEqual(["a.png", "b.png…", "c.png…"]);
    expect(boxes(after)).toEqual(["a.png", "b.png…", "c.png"]);
    expect(after!.boxes.map((box) => box.key)).toEqual(before!.boxes.map((box) => box.key));
  });

  it("puts a new version in the same box and adds nothing", () => {
    const first = liveRow({ files: [file("a.png", 1), file("b.png", 2)] })!;
    const second = liveRow({ files: [file("a.png", 1, { version: 2, width: 10, height: 900 }), file("b.png", 2)] })!;
    expect(second.boxes.map((box) => box.key)).toEqual(first.boxes.map((box) => box.key));
    expect(second.boxes[0]!.file!.version).toBe(2);
  });

  it("only counts documents and other files, in one box where the first of them started", () => {
    const files = [file("a.png", 1), making("notes.md", 2), file("b.png", 3)];
    expect(show(files)).toEqual(["a.png", "[]", "b.png"]);
    const later = [file("a.png", 1), file("notes.md", 2), file("b.png", 3), file("x.zip", 4), file("y.md", 5)];
    expect(show(later)).toEqual(["a.png", "[2 documents, 1 other file]", "b.png"]);
  });

  it("shows the first pictures of a long run and counts the others", () => {
    const many = Array.from({ length: ROW_PICTURES + 3 }, (_, i) => file(`p${i}.png`, i + 1));
    expect(show(many)).toEqual([...many.slice(0, ROW_PICTURES).map((f) => f.relPath), "[3 more pictures]"]);
    // A large run names only some of its files. The counts come from the hub.
    const totals: OutputTotals = { runId: RUN, saved: 130, found: 140, direct: [], view: "files", live: true, kinds: { picture: 100, document: 30 } };
    expect(show(many.slice(0, ROW_PICTURES + 1), totals)!.at(-1)).toBe(`[${100 - ROW_PICTURES} more pictures, 30 documents]`);
    expect(liveRow({ files: many, totals })).toMatchObject({ ready: 130, found: 140 });
  });

  it("is the same for the same snapshot, also when it arrives in another order", () => {
    const files = [file("a.png", 2), making("b.html", 1), file("c.md", 3)];
    expect(liveRow({ files: structuredClone(files) })).toEqual(liveRow({ files }));
    expect(liveRow({ files: [...files].reverse() })).toEqual(liveRow({ files }));
  });

  it("is not there without a file, nor for the saved files at the end", () => {
    expect(liveRow({ files: [] })).toBeNull();
    expect(liveRow({ files: [file("a.png", 1, { state: undefined, started: undefined })] })).toBeNull();
  });

  it("says how many are ready, and no name", () => {
    expect(rowWords({ ready: 0, found: 1 })).toBe("Files so far: 0 of 1 ready");
    expect(rowWords({ ready: 3, found: 3 })).toBe("Files so far: 3 ready");
    expect(rowWords({ ready: 1200, found: 2310 })).toBe("Files so far: 1,200 of 2,310 ready");
  });
});

const none = async () => undefined;
function reply(content: string, outputs: Output[], streaming: boolean) {
  const message: ThreadMessage = { id: "reply", threadId: "t", role: "assistant", agent: "claude", content, createdAt: "2026-12-22T10:00:00Z", metadata: { outputs } };
  return renderToStaticMarkup(createElement(MessageList, {
    messages: [message], pendingGrokRequests: [], personas: [], busy: streaming, streamingMessageId: streaming ? "reply" : null, threadId: "t",
    canEdit: true, threadMode: "ask", threadOutputs: outputs, filesInReply: true, onOpenWorkspaceFile: () => undefined, onHandoff: none,
    onCaptureFromMessage: none, onCopyForGrok: none, onSubmitGrokReply: none, onOpenFileDiff: () => undefined, onOpenOutput: () => undefined,
    onSaveWhatWeLearned: () => undefined, onAnswerQuestions: none
  }));
}
const all = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map((m) => m[1]!);
const row = (html: string) => /<div data-files-live.*?<\/figure><\/div><\/div>/.exec(html)![0];

describe("under the words of a running reply", () => {
  const given = [file("Lagoon.html", 2), file("home.png", 1), making("soon.png", 3), file("notes.md", 4)];
  const link = `[Home](<${DIR}/home.png>)`;

  it("a file the words already name keeps its one box, and nothing is drawn in the words", () => {
    const unnamed = reply("Working on it. ", given, true);
    const named = reply(`Here is ${link} for you. `, given, true);
    expect(row(named)).toBe(row(unnamed));
    expect(all(named, /data-file-tile="([^"]*)"/g)).toEqual(["home.png", "Lagoon.html"]);
    expect(named).toContain('aria-label="Home, picture"');
    expect(named).not.toContain("data-file-figure");
    expect(named).not.toContain("data-output-collection");
  });

  it("is called by its count, a file is a button and one in the making is not", () => {
    const html = row(reply("Working. ", given, true));
    expect(html).toContain('role="group" aria-label="Files so far: 3 of 4 ready"');
    expect(all(html, /<button[^>]*aria-label="([^"]*)"/g)).toEqual(["Open home, picture", "Open Lagoon, design"]);
    expect(html).toContain('aria-label="soon, picture, not ready yet"');
    expect(html).toContain("1 document");
  });

  it("has every picture once when it ends: in the words, and no row", () => {
    const saved = given.filter((f) => !f.generating).map((f) => ({ ...f, state: undefined, started: undefined }));
    const html = reply(`Here is ${link} for you.`, saved, false);
    expect(html).not.toContain("data-files-live");
    expect(all(html, /data-file-tile="([^"]*)"/g).sort()).toEqual(["Lagoon.html", "home.png"]);
  });
});

describe("the way of a picture into the reply", () => {
  const row = { left: 100, top: 500, width: 585, height: 168 };

  it("starts on the part of a box that the row shows, so nothing appears beside the row", () => {
    expect(partIn({ left: 100, top: 500, width: 180, height: 168 }, row)).toEqual({ left: 100, top: 500, width: 180, height: 168 });
    expect(partIn({ left: 660, top: 500, width: 180, height: 168 }, row)).toEqual({ left: 660, top: 500, width: 25, height: 168 });
    expect(partIn({ left: 40, top: 500, width: 180, height: 168 }, row)).toEqual({ left: 100, top: 500, width: 120, height: 168 });
  });

  it("measures a picture from the surface around it, and a surface from the reply", () => {
    const surface = { left: 660, top: 500, width: 25, height: 168 };
    expect(sides(surface, { left: 100, top: 50 })).toEqual({ left: "560px", top: "450px", width: "25px", height: "168px" });
    expect(sides({ left: 710, top: 512, width: 67, height: 144 }, surface)).toEqual({ left: "50px", top: "12px", width: "67px", height: "144px" });
  });
});
