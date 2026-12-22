import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RunOutputRecord as Output, ThreadMessage } from "../src/types.ts";
import { RunOutputs } from "../src/components/RunOutputs.tsx";
import { fetchOutputText, getOutputContentUrl, getOutputStillUrl, outputAvailable } from "../src/shared/api/outputs.ts";
import { outputRuns, presentRun, withPendingOutputs, withRunOutputs } from "../src/utils/outputCollections.ts";
import { applyStreamEventToMessage } from "../src/utils/streamReducer.ts";

function file(relPath: string, changes: Partial<Output> = {}): Output {
  return {
    id: relPath, relPath, filename: relPath.split("/").at(-1)!, threadId: "thread", agent: null,
    messageId: "reply", workspaceId: "project", runId: "run", createdAt: "2026-12-01", title: "Example",
    kind: "image", mimeType: "image/png", sizeBytes: 83, previewText: null, ...changes
  };
}
const mock = (i: number) => file(`v${i}.html`, { kind: "mockup", mimeType: "text/html" });
const log = (dir: string) => file(dir + "/shots.json", { kind: "report", mimeType: "application/json" });
const captures = ["one", "two", "three"].flatMap((dir, i) => [
  log(dir), ...Array.from({ length: i === 2 ? 10 : 12 }, (_, n) => file(`${dir}/failed-${n}-dark.png`))
]);
const pending = captures.map(o => ({ ...o, id: "pending-" + o.id, generating: true, sizeBytes: 0 }));
const render = (outputs: Output[], live = false) =>
  renderToStaticMarkup(createElement(RunOutputs, { outputs, live, onOpen: () => {} }));

describe("run output collections", () => {
  it("keeps pending paths inert, even on reconnect, then replaces them with indexed paths", () => {
    const html = render(pending, true);
    expect(html.match(/data-output-collection/g)).toHaveLength(1);
    expect(html).not.toMatch(/Generating|<img|\/content|failed-|shimmer/);
    expect(render(pending)).toBe("");
    const ready = render(captures);
    expect(ready.match(/<img/g)).toHaveLength(3);
    expect(ready).toContain("34 screenshots · 3 logs");
    expect(ready.match(/data-output-collection/g)).toHaveLength(1);
    const records = outputRuns([...pending, file("hint", { generating: true }), ...captures], true);
    expect(records).toEqual(outputRuns([...captures].reverse(), false));
    expect(records[0]!.outputs).toHaveLength(37);
  });

  it.each([0, 1, 2, 3, 4, 50])("keeps all %i results and avoids a privileged first three", n => {
    const files = Array.from({ length: n }, (_, i) => mock(i));
    const group = presentRun(files);
    expect(group.direct).toHaveLength(n <= 3 ? n : 0);
    expect([...group.direct, ...group.collection]).toEqual(files);
    if (n > 3) expect(group.label).toBe("Designs");
    expect(render(files)).not.toContain("<iframe");
  });

  it("counts the whole run when the reply keeps only the files it draws", () => {
    const drawn = [mock(1), file("a.png"), file("b.png"), file("c.png")];
    const totals = { runId: "run", saved: 106, found: 106, direct: [drawn[0]!.id], view: "files" as const };
    const html = (outputs: Output[], changes = {}) =>
      renderToStaticMarkup(createElement(RunOutputs, { outputs, totals: { ...totals, ...changes }, live: false, onOpen: () => {} }));
    expect(html(drawn)).toContain("106 files");
    expect(presentRun(drawn, [], totals)).toMatchObject({ direct: [drawn[0]], collection: drawn.slice(1) });
    expect(html(drawn).match(/<img/g)).toHaveLength(3);
    expect(html(drawn, { saved: 500, found: 2310 })).toContain("500 of 2,310 files");
    // Its drawn files were deleted: the rest of the run is still one tap away.
    expect(html([], { saved: 102, found: 102 })).toContain("102 files");
    expect(html([], { saved: 0, found: 0 })).toBe("");
  });

  it("shows explicit deliverables before evidence while keeping even a small check together", () => {
    const proof = [log("qa"), file("qa/cancelled-815-light.png")];
    const pair = [mock(1), mock(2)];
    expect(presentRun([...proof, ...pair])).toMatchObject({ direct: pair, collection: proof, label: "Visual checks" });
    expect(presentRun(proof, [proof[1]!.id]).direct).toEqual([]);
    const report = file("report.md", { kind: "report", mimeType: "text/markdown", previewText: "# Summary" });
    expect(presentRun([report, ...proof]).direct).toEqual([report]);
    const named = file("hero.png");
    expect(presentRun([named, ...proof], ["hero.png"]).direct).toEqual([named]);
  });

  it("requires sibling evidence and keeps ambiguous sets neutral", () => {
    for (const files of [[log("qa")], [file("failed-300-dark.png")], [file("a.png"), file("b.png")],
      [log("qa"), file("other/demo-768-light.png")], [log("qa"), file("qa/failed.png")],
      [{ ...mock(1), messageId: null }]]) {
      expect(presentRun(files)).toMatchObject({ direct: [], label: "Files", collection: files });
    }
  });

  it("never previews unavailable or active formats in the strip and separates identical names by run", () => {
    const image = file("same.png", { missing: true });
    const svg = file("a.svg", { mimeType: "image/svg+xml" });
    expect(render([image, svg])).not.toContain("<img");
    expect(outputRuns([image, image, { ...image, runId: "other" }], false).map(g => g.outputs.length)).toEqual([1, 1]);
    expect(outputRuns(["/outside", "../other", ".hidden", "a/../../b"].map(path => file(path, { generating: true })), true)).toEqual([]);
  });

  it.each(["done", "error"] as const)("keeps indexed evidence on %s and drops hint-only snapshots", type => {
    const msg: ThreadMessage = { id: "reply", threadId: "thread", role: "assistant", agent: null,
      content: "", metadata: { outputs: pending }, createdAt: "2026-12-01" };
    const finish = (message: ThreadMessage) => applyStreamEventToMessage(message, { type, data: { cancelled: true } }).msg;
    expect(outputRuns(finish(msg).metadata!.outputs!, false)).toEqual([]);
    const outputTotals = { runId: "run", saved: 0, found: 106, direct: [], view: "files" };
    const large = applyStreamEventToMessage(msg, { type: "outputs", data: { outputs: pending, outputTotals } }).msg;
    expect(large.metadata!.outputTotals).toEqual(outputTotals);
    const saved = applyStreamEventToMessage(large, { type: "outputs", data: { outputs: captures } }).msg;
    expect(saved.metadata!.outputTotals).toBeUndefined();
    expect(finish(saved).metadata!.outputs).toEqual(captures);
    expect(applyStreamEventToMessage(msg, { type: "done", data: { outputs: [] } }).msg.metadata!.outputs).toEqual([]);
  });

  it("shows a ready file while the run works, and a new version of it from its own URL", () => {
    const making = file("b.png", { id: "p", generating: true, state: "making" });
    const first = file("a.png", { state: "ready", version: 1 });
    const html = render([first, making], true);
    expect(html).toContain('src="/api/outputs/a.png/content?v=1"');
    expect(html).not.toContain("b.png");
    expect(render([{ ...first, version: 2 }], true)).toContain("/content?v=2");
    // Saved without versions, or with the switch off: the URL is what it always was.
    expect(getOutputContentUrl({ id: "a b" })).toBe("/api/outputs/a%20b/content");
  });

  it("draws the small copy on a tile, and the picture itself until there is one", () => {
    const url = (changes: Partial<Output>) => getOutputStillUrl(file("a.png", changes));
    const [small, whole] = ["/api/outputs/a.png/still?v=2", "/api/outputs/a.png/content?v=2"];
    expect(url({ version: 2, state: "ready" })).toBe(whole);
    expect(url({ version: 2, state: "ready", still: true })).toBe(small);
    expect(url({ version: 2, still: false })).toBe(whole);
    // A reply that was saved before the copy was made: the hub answers with what it has.
    expect(url({ version: 2 })).toBe(small);
    expect(url({ version: 2, mimeType: "image/svg+xml" })).toBe(whole);
    // The switch is off: nothing changes.
    expect(url({})).toBe("/api/outputs/a.png/content");
    const design = { kind: "mockup", mimeType: "text/html; charset=utf-8" } as const;
    expect([{}, { version: 2, still: false }, { version: 2, state: "ready" as const }].map((o) => url({ ...design, ...o }))).toEqual([null, null, null]);
    expect(url({ ...design, version: 2 })).toBe(small);
    expect(url({ kind: "report", mimeType: "text/markdown", version: 2 })).toBeNull();
  });

  it("gives a design its poster, and leaves one without versions as it was", () => {
    const poster = render([{ ...mock(1), version: 1, still: true }]);
    expect(poster).toContain('src="/api/outputs/v1.html/still?v=1"');
    for (const without of [mock(1), { ...mock(1), version: 1, still: false }]) expect(render([without])).not.toMatch(/<img|h-40/);
  });

  it("adds what a live event names, and lets the last event replace the run", () => {
    const old = file("old.png", { id: "old", runId: "other" });
    const [a, b] = [file("a.png", { state: "ready", version: 1 }), file("b.png", { state: "ready", version: 1 })];
    const making = file("c.png", { id: "p", generating: true, state: "making" });
    expect(withRunOutputs([old], "run", [making])).toEqual([old]);
    const both = withRunOutputs(withRunOutputs([old], "run", [a, making]), "run", [b, making]);
    expect(both).toEqual([b, a, old]);
    expect(withRunOutputs(both, "run", [{ ...a, version: 2 }])).toEqual([{ ...a, version: 2 }, b, old]);
    expect(withRunOutputs(both, "run", [file("b.png")])).toEqual([file("b.png"), old]);
    // The inspector names pending files until one is ready, and never hides a ready one.
    expect(withPendingOutputs([old], [making])).toEqual([making, old]);
    expect(withPendingOutputs(both, [a, making])).toEqual(both);
  });

  it("keeps the file when only an old version of it is gone", async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { dispatchEvent, localStorage: { getItem: () => null } });
    vi.stubGlobal("localStorage", { getItem: () => null });
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(new Response(null, { status: url.includes("?v=") ? 404 : 200 }))));
    try {
      await expect(fetchOutputText({ id: "a", version: 1 })).rejects.toMatchObject({ status: 404 });
      expect(dispatchEvent).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([403, 404])("refuses a %i before opening and invalidates stale cards", async status => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { dispatchEvent });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status })));
    try {
      expect(await outputAvailable("blocked")).toBe(false);
      expect(dispatchEvent.mock.calls[0]?.[0]).toMatchObject({ detail: "blocked", type: "hub-output-missing" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
