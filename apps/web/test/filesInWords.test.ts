import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { MessageList } from "../src/components/MessageList.tsx";
import { placeFiles } from "../src/features/files/placement.ts";
import { boxesOf } from "../src/features/files/shape.ts";
import { familyWords } from "../src/features/files/families.ts";
import { Wall, filesLabel } from "../src/features/files/Wall.tsx";
import type { RunOutputRecord as Output, ThreadMessage } from "../src/types.ts";

/** What a reply draws with the switch `filesInReply` on (ADR 0082 slice 04). */
const RUN = "849a1642-9ca6-4108-9345-5398aa332711";
const DIR = `/Users/me/hub/.hub/runs/${RUN}/outputs`;
const TYPES: Record<string, [Output["kind"], string]> = {
  png: ["image", "image/png"], html: ["mockup", "text/html"], md: ["report", "text/markdown"], mp4: ["file", "video/mp4"], zip: ["file", "application/zip"]
};
function file(relPath: string, changes: Partial<Output> = {}): Output {
  const filename = relPath.split("/").at(-1)!;
  const [name, type] = filename.split(".");
  const [kind, mimeType] = TYPES[type!]!;
  return {
    id: relPath, relPath, filename, title: name!, kind, mimeType, sizeBytes: 83, runId: RUN, threadId: "t", workspaceId: "global", messageId: "reply",
    agent: "claude", createdAt: "2026-12-22T10:00:00Z", previewText: kind === "report" ? "# The plan\n\nFirst line." : null, version: 1, ...changes
  };
}
const link = (relPath: string, label = relPath.split("/").at(-1)!) => `[${label}](<${DIR}/${relPath}>)`;
const none = async () => undefined;

function reply(content: string, outputs: Output[], more: { totals?: OutputTotals; streaming?: boolean; earlier?: Output[] } = {}) {
  const message: ThreadMessage = {
    id: "reply", threadId: "t", role: "assistant", agent: "claude", content, createdAt: "2026-12-22T10:00:00Z", metadata: { outputs, ...(more.totals ? { outputTotals: more.totals } : {}) }
  };
  return renderToStaticMarkup(createElement(MessageList, {
    messages: [message], pendingGrokRequests: [], personas: [], busy: Boolean(more.streaming), streamingMessageId: more.streaming ? "reply" : null, threadId: "t",
    canEdit: true, threadMode: "ask", threadOutputs: [...outputs, ...(more.earlier ?? [])], filesInReply: true, onOpenWorkspaceFile: () => undefined, onHandoff: none,
    onCaptureFromMessage: none, onCopyForGrok: none, onSubmitGrokReply: none, onOpenFileDiff: () => undefined, onOpenOutput: () => undefined,
    onSaveWhatWeLearned: () => undefined, onAnswerQuestions: none
  }));
}
const decode = (text: string) => text.replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const all = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map((m) => decode(m[1]!));
/** The accessible names of the file names, in reading order. */
const names = (html: string) => all(html, /data-file-name="[a-z]+" aria-label="([^"]*)"/g);
const plain = (html: string) => decode(html.replace(/<[^>]+>/g, ""));

describe("a name in the words", () => {
  const given = [file("Lagoon.html"), file("home 1.png"), file("notes.md"), file("clip.mp4"), file("gone.png", { missing: true })];

  it("is one for each name the placement finds, however it is written", () => {
    const text = [
      `See ${link("Lagoon.html", "**Lagoon**")}, [the notes](file://${DIR}/notes.md) and \`${DIR}/clip.mp4\`.`,
      `- ${link("home 1.png")}\n- **${link("notes.md", "Notes")}**\n  - \`notes.md\``,
      `| File | Use |\n|---|---|\n| ${link("clip.mp4", "Clip")} | Demo |`, `> ${link("home 1.png", "Home")}`, `![Home at night](<${DIR}/home 1.png>)`,
      `[By number][1] and [the site](https://example.com/a.png)\n\n[1]: <${DIR}/notes.md>`, `\`\`\`\n${link("notes.md")}\n\`\`\``
    ].join("\n\n");
    const placed = placeFiles({ text, files: given }).flatMap((p) => (p.draw === "name" ? [p.label] : []));
    const drawn = names(reply(text, given));
    expect(drawn.map((name) => name.split(", ")[0])).toEqual(placed);
    expect(drawn).toEqual([
      "Lagoon, design", "the notes, document", "clip.mp4, clip", "home 1.png, picture", "Notes, document", "notes.md, document",
      "Clip, clip", "Home, picture", "Home at night, picture", "By number, document"
    ]);
  });

  it("keeps the full stop after it, inside the line that does not wrap", () => {
    const html = reply(`Open ${link("Lagoon.html", "Lagoon")}. Then **${link("notes.md", "Notes")}**), and more.`, given);
    expect(html).toContain("</button>.</span> Then");
    expect(html).toContain("</button>),</span></strong> and more.");
  });

  it("says that a file is gone, struck through and with no button", () => {
    const html = reply(`Not here: ${link("gone.png")} and ${link("never.png")}.`, given);
    expect(all(html, /<s [^>]*>([^<]*)<\/s> <span[^>]*>File unavailable/g)).toEqual(["gone.png", "never.png"]);
    expect(names(html)).toEqual([]);
  });

  it("means a file of an earlier run of the thread by its path, with that file's kind", () => {
    const old = file("old.png", { id: "old", runId: "11111111-9ca6-4108-9345-5398aa332711", threadId: "t" });
    const text = `As in [the old one](${DIR.replace(RUN, old.runId)}/old.png).`;
    expect(names(reply(text, given, { earlier: [old] }))).toEqual(["the old one, picture"]);
  });

  it("leaves every other link and code as it was written", () => {
    const html = reply("Run `npm test`, see [the site](https://example.com), and `src/app.ts`.", given);
    expect(names(html)).toEqual([]);
    expect(html).toContain("npm test</code>");
  });
});

describe("under the words", () => {
  const three = [file("a.png", { width: 390, height: 844 }), file("b.png", { width: 390, height: 844 }), file("c.png", { width: 390, height: 844 })];

  it("draws each file once, and the old card is gone", () => {
    const html = reply(`${three.map((f) => link(f.relPath)).join(", ")}.\n\nAgain: ${link("a.png")}.`, three);
    expect(all(html, /data-file-figure="([a-z]+)"/g)).toEqual(["row"]);
    expect(all(html, /data-file-tile="([^"]*)" aria-label="[^"]*"/g)).toEqual(["a.png", "b.png", "c.png"]);
    expect(html).toContain('aria-label="Open a, picture"');
    expect(html).not.toContain("data-output-collection");
    expect(html).not.toContain("data-files-line");
    // The figure stands between the two paragraphs.
    expect(html.indexOf("data-file-figure")).toBeLessThan(html.indexOf("Again:"));
  });

  it("gives every tile its shape before the picture loads", () => {
    expect(all(reply(link("a.png"), three.slice(0, 1)), /<button[^>]*data-file-tile[^>]*style="([^"]*)"/g)).toEqual(["--ratio:0.5;--own-height:844px"]);
  });

  it("draws a list of prompts as a queue with the next one marked", () => {
    const html = reply(`Paste these:\n\n1. ${link("S1.md", "The names")} first\n2. ${link("S2.md", "The wall")}`, [file("S1.md"), file("S2.md")]);
    expect(all(html, /data-file-queue="true" class="[^"]*">(.*?)<\/ol>/g).map(plain)).toEqual(["1The namesfirstCopy2The wallCopy"]);
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Copy The names"');
    expect(html).not.toContain("file-name-line");
  });

  it("shows a lone report's title and first lines", () => {
    const html = reply(`It is in ${link("plan.md")}.`, [file("plan.md")]);
    expect(html).toContain('aria-label="Open The plan, document"');
    expect(plain(html)).toContain("The planFirst line.");
  });

  it("ends with one line that counts everything by kind", () => {
    const totals: OutputTotals = { runId: RUN, saved: 106, found: 106, direct: [], view: "files", atEnd: [], kinds: { picture: 36, document: 60, clip: 9, other: 1 } };
    const html = reply(`Open ${link("Start.html")}.`, [file("Start.html")], { totals });
    expect(all(html, /data-files-line="true"[^>]*>(.*?)<\/button>/g).map(plain)).toEqual(["All 106 files36 pictures, 9 clips, 60 documents, 1 other file"]);
  });
});

describe("while the reply streams", () => {
  const given = [file("home.png", { state: "ready" })];
  const open = `Here is [Home](${DIR}/home.png`;

  it("a name is its file only once it is complete, and nothing is drawn under it", () => {
    for (let end = open.indexOf("("); end <= open.length; end += 1) {
      const html = reply(open.slice(0, end), given, { streaming: true });
      expect(names(html), open.slice(0, end)).toEqual([]);
      expect(plain(html)).not.toContain("/Users/me");
    }
    const html = reply(`${open}).`, given, { streaming: true });
    expect(names(html)).toEqual(["Home, picture"]);
    expect(html).not.toContain("data-file-figure");
  });

  it("holds an inline code path back until it closes", () => {
    const text = `Saved \`${DIR}/home.png`;
    expect(plain(reply(text, given, { streaming: true }))).not.toContain("/Users/me");
    expect(names(reply(`${text}\``, given, { streaming: true }))).toEqual(["home.png, picture"]);
  });

  it("says that a file without a record is not ready yet, never that it is gone", () => {
    expect(names(reply(`Soon: ${link("later.png")}.`, given, { streaming: true }))).toEqual(["later.png, not ready yet"]);
  });
});

describe("the size of a picture's box", () => {
  const phone = file("a.png", { width: 390, height: 844 });
  const wide = file("b.png", { width: 1440, height: 900 });

  it("comes from the record alone", () => {
    expect(boxesOf([wide], "one")).toEqual([{ ratio: 1.6, height: 900 }]);
    expect(boxesOf([file("x.html")], "one")).toEqual([{ ratio: 1.6 }]);
    expect(boxesOf([file("unknown.png")], "one")).toEqual([{ ratio: 4 / 3 }]);
    expect(boxesOf([file("tower.png", { width: 10, height: 4000 })], "one")[0]!.ratio).toBe(0.5);
  });

  it("is the same for all in a row, and each its own in a strip", () => {
    expect(new Set(boxesOf([phone, wide], "row").map((box) => box.ratio)).size).toBe(1);
    expect(boxesOf([phone, wide, phone, wide], "strip").map((box) => box.ratio)).toEqual([0.5, 1.6, 0.5, 1.6]);
  });
});

describe("the last line and the wall", () => {
  it("never hides a file behind a number", () => {
    expect([filesLabel(1, 1), filesLabel(106, 106), filesLabel(500, 2310)]).toEqual(["1 file", "All 106 files", "500 of 2,310 files"]);
    expect(familyWords({ design: 1, document: 2, other: 1 })).toBe("1 design, 2 documents, 1 other file");
  });

  it("has every file once, folder by folder, and a button for each kind", () => {
    const given = [file("Start.html"), file("shots/a.png"), file("shots/b.png"), file("shots/notes.md"), file("shots/gone.png", { missing: true })];
    const html = renderToStaticMarkup(createElement(Wall, { files: given, show: () => undefined }));
    expect(all(html, /data-file-folder="([^"]*)"/g)).toEqual(["", "shots"]);
    expect(all(html, /data-output-path="([^"]*)"/g).sort()).toEqual(given.map((f) => f.relPath).sort());
    expect(all(html, /aria-pressed="[a-z]+"[^>]*>([^<]*)</g)).toEqual(["All", "1 design", "3 pictures", "1 document"]);
    expect(html).toContain('disabled="" aria-label="gone.png, File unavailable"');
  });
});
