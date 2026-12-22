import { describe, expect, it } from "vitest";
import { compareOutputPaths, MAX_REPLY_OUTPUTS, replyOutputs, type OutputFile } from "../src/runOutputs.js";

function file(relPath: string, changes: Partial<OutputFile> = {}): OutputFile {
  return {
    id: relPath, relPath, filename: relPath.split("/").at(-1)!, kind: "image", mimeType: "image/png",
    messageId: "reply", previewText: null, ...changes
  };
}
const many = (n: number, name: (i: number) => OutputFile) => Array.from({ length: n }, (_, i) => name(i + 1));

describe("the files a run saved", () => {
  it("lists the top folder first, then folder by folder, 2 before 10", () => {
    const shuffled = ["b/x/1.md", "Start.html", "b/10.md", "a/z.md", "b/2.md", "notes 10.md", "b/a.md", "notes 2.md", "A/b.md"];
    expect(shuffled.sort(compareOutputPaths)).toEqual([
      "notes 2.md", "notes 10.md", "Start.html", "A/b.md", "a/z.md", "b/2.md", "b/10.md", "b/a.md", "b/x/1.md"
    ]);
  });

  it("keeps every file with a small reply, and no totals", () => {
    const files = many(MAX_REPLY_OUTPUTS, (i) => file(`${i}.png`));
    expect(replyOutputs("run", files, files.length)).toEqual({ outputs: files });
  });

  it("keeps only what a large run draws, with the real totals", () => {
    const report = file("report.md", { kind: "report", mimeType: "text/markdown", previewText: "# Result" });
    const files = [report, ...many(105, (i) => file(`shots/${i}.png`))];
    const kept = replyOutputs("run", files, files.length);
    expect(kept.outputs.map((f) => f.id)).toEqual(["report.md", "shots/1.png", "shots/2.png", "shots/3.png"]);
    expect(kept.outputTotals).toEqual({ runId: "run", saved: 106, found: 106, direct: ["report.md"], view: "images" });
  });

  it("says how many files there were when some have no record, even for a small list", () => {
    const files = many(3, (i) => file(`${i}.bin`, { kind: "file", mimeType: "application/octet-stream" }));
    expect(replyOutputs("run", files, 2310)).toEqual({
      outputs: [], outputTotals: { runId: "run", saved: 3, found: 2310, direct: [], view: "files" }
    });
  });

  it("knows a large set of designs and of visual checks", () => {
    const designs = many(60, (i) => file(`${i}.html`, { kind: "mockup", mimeType: "text/html" }));
    expect(replyOutputs("run", designs, 60).outputTotals?.view).toBe("designs");
    const checks = [file("qa/shots.json", { kind: "report", mimeType: "application/json" }), ...many(60, (i) => file(`qa/home-${i}-dark.png`))];
    expect(replyOutputs("run", checks, 61).outputTotals?.view).toBe("visual");
  });
});
