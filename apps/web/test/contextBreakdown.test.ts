import { describe, expect, it } from "vitest";
import type { ContextBundleSource, RunOutputRecord } from "../src/types.ts";
import {
  apportion,
  contextBreakdown,
  feedbackPrompt,
  filesReadTokens,
  groupOutputsByRun,
  loadedMemoryFiles
} from "../src/utils/contextBreakdown.ts";

const src = (layer: ContextBundleSource["layer"], kind: ContextBundleSource["kind"], path: string, chars: number): ContextBundleSource => ({
  layer,
  kind,
  label: `${layer === "global" ? "Global" : "Project"} ${kind}`,
  path,
  chars
});

const SOURCES = [
  src("global", "rules", "AGENTS.md", 8_000),
  src("project", "rules", "AGENTS.md", 12_000),
  src("project", "state", "STATE.md", 4_000),
  src("project", "lessons", "docs/LESSONS.md", 6_000),
  src("global", "turns", ".hub/turns.jsonl", 2_000)
];

describe("context breakdown (ADR 0048 D5)", () => {
  it("segments add up to the meter's percent", () => {
    for (const [used, percent] of [
      [84_000, 42],
      [30_000, 15],
      [199_000, 100],
      [12_345, 6]
    ] as const) {
      const segs = contextBreakdown({ usedTokens: used, percent, sources: SOURCES, agent: "claude", filesTokens: 4_500 });
      expect(segs.reduce((n, s) => n + s.percent, 0)).toBe(percent);
      expect(segs.reduce((n, s) => n + s.tokens, 0)).toBe(used);
    }
  });

  it("measures instructions and memory, estimates tools and files, and gives the rest to conversation", () => {
    const segs = contextBreakdown({ usedTokens: 84_000, percent: 42, sources: SOURCES, agent: "claude", filesTokens: 4_500 });
    const by = Object.fromEntries(segs.map((s) => [s.id, s]));
    expect(by.instructions).toMatchObject({ tokens: 5_000, estimated: false });
    expect(by.memory).toMatchObject({ tokens: 2_500, estimated: false });
    expect(by.tools).toMatchObject({ tokens: 16_000, estimated: true });
    expect(by.files).toMatchObject({ tokens: 4_500, estimated: true });
    expect(by.conversation!.tokens).toBe(84_000 - 5_000 - 2_500 - 16_000 - 4_500);
  });

  it("never claims more than the agent reports", () => {
    const segs = contextBreakdown({ usedTokens: 6_000, percent: 3, sources: SOURCES, agent: "claude", filesTokens: 0 });
    expect(segs.map((s) => s.id)).toEqual(["instructions", "memory"]);
    expect(segs.reduce((n, s) => n + s.tokens, 0)).toBe(6_000);
    expect(contextBreakdown({ usedTokens: 0, percent: null, sources: SOURCES, agent: "claude", filesTokens: 0 })).toEqual([]);
  });

  it("apportion keeps the total with whole numbers", () => {
    expect(apportion([1, 1, 1], 10)).toEqual([4, 3, 3]);
    expect(apportion([0, 0], 5)).toEqual([0, 0]);
  });

  it("counts each file read once", () => {
    const tokens = filesReadTokens([
      { kind: "tool", title: "Read", detail: "src/a.ts" },
      { kind: "tool", title: "Read", detail: "src/a.ts" },
      { kind: "tool", title: "Read file", detail: "src/b.ts", outputPreview: "x".repeat(10_000) },
      { kind: "tool", title: "Edit", detail: "src/a.ts" },
      { kind: "thinking", title: "Read the docs" }
    ]);
    expect(tokens).toBe(1_500 + 2_500);
  });
});

describe("loaded memory files", () => {
  it("badges the layer, marks hub turns auto, and edits single Markdown files only", () => {
    const files = loadedMemoryFiles([...SOURCES, src("project", "decisions", "docs/decisions", 900)]);
    expect(files[0]).toMatchObject({ path: "AGENTS.md", badge: "project", tokens: 3_000, editable: true });
    expect(files.find((f) => f.path === ".hub/turns.jsonl")).toMatchObject({ badge: "auto", editable: false });
    expect(files.find((f) => f.path === "docs/decisions")).toMatchObject({ editable: false });
  });
});

describe("files by run", () => {
  const out = (id: string, runId: string, createdAt: string): RunOutputRecord => ({
    id,
    runId,
    workspaceId: "w",
    threadId: "t",
    messageId: `m-${runId}`,
    agent: "claude",
    kind: "report",
    title: `Report ${id}`,
    filename: `${id}.md`,
    relPath: `${id}.md`,
    mimeType: "text/markdown",
    sizeBytes: 10,
    previewText: null,
    createdAt
  });

  it("groups newest run first with its prompt as the title", () => {
    const groups = groupOutputsByRun(
      [out("a", "r1", "2026-12-11T10:00:00Z"), out("b", "r2", "2026-12-11T11:00:00Z"), out("c", "r1", "2026-12-11T10:05:00Z")],
      (o) => (o.runId === "r2" ? "Draw the practice chart" : null)
    );
    expect(groups.map((g) => [g.runId, g.title, g.outputs.map((o) => o.id)])).toEqual([
      ["r2", "Draw the practice chart", ["b"]],
      ["r1", "Report c", ["c", "a"]]
    ]);
  });

  it("feedback prompt names the file", () => {
    expect(feedbackPrompt({ title: "Weekly chart", relPath: "chart.png" })).toBe("Feedback on Weekly chart (chart.png): ");
  });
});
