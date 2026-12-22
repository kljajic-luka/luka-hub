import { describe, expect, it } from "vitest";
import { compareOutputPaths, countFamilies, MAX_REPLY_OUTPUTS, replyOutputs, type OutputFile } from "../src/runOutputs.js";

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

  it("also keeps the files the words name and the pictures they never name, with the switch on", () => {
    const files = [
      file("Start Here.html", { kind: "mockup", mimeType: "text/html" }), ...many(100, (i) => file(`Plan/S${i}.md`, { kind: "report", mimeType: "text/markdown" })),
      file("qa/shots.json", { kind: "report", mimeType: "application/json" }), file("qa/home-390-dark.png"), ...many(5, (i) => file(`z/${i}.png`))
    ];
    const words = "Open [it](file:///hub/.hub/runs/run/outputs/Start%20Here.html), then `S7.md`, [S\\_x](.hub/runs/run/outputs/Plan/S42.md) at 100%.";
    const { outputs, outputTotals } = replyOutputs("run", files, files.length, [], words);
    expect(outputs.map((f) => f.relPath)).toEqual(["Start Here.html", "Plan/S7.md", "Plan/S42.md", "qa/home-390-dark.png", "z/1.png", "z/2.png", "z/3.png"]);
    expect(outputTotals).toMatchObject({ saved: 108, atEnd: ["z/1.png", "z/2.png", "z/3.png"], kinds: { design: 1, picture: 6, document: 101 } });
    // Without the words it is what it was.
    expect(replyOutputs("run", files, files.length).outputTotals).not.toHaveProperty("kinds");
  });

  it("keeps linked files before bare names when the words name more than fit", () => {
    const files = many(120, (i) => file(`${i}/index.html`, { kind: "mockup", mimeType: "text/html" }));
    const { outputs, outputTotals } = replyOutputs("run", files, 120, [], "`index.html` everywhere, mostly [this](/h/.hub/runs/run/outputs/90/index.html)");
    expect(outputs.map((f) => f.relPath)).toEqual(["90/index.html"]);
    expect(outputTotals?.cut).toBe(true);
  });

  it("counts what a file is to the reader", () => {
    expect(countFamilies([
      { kind: "mockup", mimeType: "text/html" }, { kind: "image", mimeType: "image/svg+xml" }, { kind: "file", mimeType: "video/mp4" },
      { kind: "file", mimeType: "application/pdf" }, { kind: "report", mimeType: "text/csv" }, { kind: "file", mimeType: "application/zip" }
    ])).toEqual({ design: 1, picture: 1, clip: 1, document: 2, other: 1 });
  });
});
