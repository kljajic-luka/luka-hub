import { describe, expect, it } from "vitest";
import { besideFile, clampStage, readStageWidth, stageFiles, stageKey, stageWidth, wayBack, writeStageWidth, type KeyPlace } from "../src/features/files/stage.ts";
import { holdAt } from "../src/hooks/useThreadScrollLock.ts";
import type { RunOutputRecord as Output } from "../src/types.ts";

/** The rules of the stage (ADR 0082 slice 06). What it looks like is in `ops/qa/scripts/files-stage.mjs`. */
const RUN = "849a1642-9ca6-4108-9345-5398aa332711";
const DIR = `/Users/me/hub/.hub/runs/${RUN}/outputs`;
const TYPES: Record<string, [Output["kind"], string]> = {
  png: ["image", "image/png"], html: ["mockup", "text/html"], md: ["report", "text/markdown"], zip: ["file", "application/zip"]
};
function file(relPath: string, changes: Partial<Output> = {}): Output {
  const [kind, mimeType] = TYPES[relPath.split(".").at(-1)!]!;
  return {
    id: relPath, relPath, filename: relPath.split("/").at(-1)!, title: relPath, kind, mimeType, sizeBytes: 83, runId: RUN, threadId: "t",
    workspaceId: "global", messageId: "reply", agent: "claude", createdAt: "2026-12-23", previewText: null, ...changes
  };
}
const link = (relPath: string) => `[${relPath}](<${DIR}/${relPath}>)`;
const paths = (files: Output[]) => files.map((f) => f.relPath);

describe("which files the stage goes through", () => {
  const files = ["a.png", "b.png", "c.md", "d.png", "e.zip"].map((path) => file(path));

  it("the ones the reply names, in the order they are read, and then the others", () => {
    const text = `First ${link("d.png")} and ${link("c.md")}.\n\nThen ${link("a.png")}, and ${link("d.png")} again.`;
    expect(paths(stageFiles({ text, files, live: false }))).toEqual(["d.png", "c.md", "a.png", "b.png", "e.zip"]);
  });

  it("while the run works, the ones that are ready, in the order they started", () => {
    const row = [file("b.png", { state: "ready", started: 2 }), file("a.png", { state: "ready", started: 3 }), file("c.md", { state: "ready", started: 1 }),
      file("d.png", { state: "making", generating: true, started: 4 })];
    expect(paths(stageFiles({ text: link("a.png"), files: row, live: true }))).toEqual(["c.md", "b.png", "a.png"]);
  });

  it("no file that is gone", () => {
    expect(paths(stageFiles({ text: link("a.png"), files: [file("a.png", { missing: true }), file("b.png")], live: false }))).toEqual(["b.png"]);
  });

  it("every file of a large run, also those its reply does not keep", () => {
    const totals = { runId: RUN, saved: 5, found: 5, direct: [], view: "files" as const, kinds: { picture: 3 }, atEnd: [] };
    const kept = [file("d.png", { version: 2 })];
    const list = stageFiles({ text: link("d.png"), files: kept, totals, live: false }, files);
    expect(paths(list)).toEqual(["d.png", "a.png", "b.png", "c.md", "e.zip"]);
    expect(list[0]!.version).toBe(2);
  });

  it("goes on to the next and stops at both ends", () => {
    expect(besideFile(files, "b.png", 1)?.id).toBe("c.md");
    expect(besideFile(files, "b.png", -1)?.id).toBe("a.png");
    expect(besideFile(files, "a.png", -1)).toBeNull();
    expect(besideFile(files, "e.zip", 1)).toBeNull();
    expect(besideFile(files, "gone.png", 1)).toBeNull();
  });
});

describe("what a key does while a file is open", () => {
  const thread: KeyPlace = { field: null, covered: false, tidying: false, ownArrows: false };
  const key = (name: string, more = {}) => ({ key: name, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...more });

  it("left and right go through the files, Escape closes", () => {
    expect(stageKey(key("ArrowRight"), thread)).toBe("next");
    expect(stageKey(key("ArrowLeft"), thread)).toBe("previous");
    expect(stageKey(key("Escape"), thread)).toBe("close");
    for (const other of ["ArrowDown", "Enter", "a"]) expect(stageKey(key(other), thread)).toBeNull();
    expect(stageKey(key("ArrowRight", { metaKey: true }), thread)).toBeNull();
  });

  it("in the message box the arrows move the caret, and Escape closes the file before it stops the run", () => {
    const box: KeyPlace = { ...thread, field: "message" };
    expect(stageKey(key("ArrowRight"), box)).toBeNull();
    expect(stageKey(key("Escape"), box)).toBe("close");
    expect(stageKey(key("Escape", { isComposing: true }), box)).toBeNull();
    expect(stageKey(key("Escape"), { ...box, tidying: true })).toBeNull();
  });

  it("another field, a menu, a dialog and a control with arrows of its own keep their keys", () => {
    expect(stageKey(key("Escape"), { ...thread, field: "other" })).toBeNull();
    expect(stageKey(key("Escape"), { ...thread, covered: true })).toBeNull();
    expect(stageKey(key("ArrowRight"), { ...thread, covered: true })).toBeNull();
    expect(stageKey(key("ArrowRight"), { ...thread, ownArrows: true })).toBeNull();
    expect(stageKey(key("Escape"), { ...thread, ownArrows: true })).toBe("close");
  });
});

describe("where closing goes", () => {
  it("back to what opened it, and Escape one step: to the wall when the file came from there", () => {
    expect(wayBack("close", false)).toBe("opener");
    expect(wayBack("escape", false)).toBe("opener");
    expect(wayBack("escape", true)).toBe("wall");
    expect(wayBack("close", true)).toBe("opener");
  });
});

describe("how wide the stage is", () => {
  it("58% of the thread area to start", () => {
    expect(stageWidth(null, 1200)).toBe(696);
  });

  it("the width it was given, as long as both sides have room", () => {
    expect(stageWidth(500, 1200)).toBe(500);
    expect(stageWidth(2000, 1200)).toBe(820);
    expect(stageWidth(100, 1200)).toBe(420);
    expect(stageWidth(null, 830)).toBe(450);
  });

  it("half of an area that has no room for both", () => {
    expect(stageWidth(null, 640)).toBe(320);
    expect(stageWidth(600, 640)).toBe(320);
  });

  it("a drag stays inside the same limits", () => {
    expect(clampStage(5000, 1200)).toBe(820);
    expect(clampStage(Number.NaN, 1200)).toBe(696);
  });

  it("is kept on this device, apart from the inspector's, and a small window does not change it", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    expect(readStageWidth(storage)).toBeNull();
    writeStageWidth(700, storage);
    expect(readStageWidth(storage)).toBe(700);
    expect([...kept.keys()].some((key) => key.includes("inspector"))).toBe(false);
    expect(stageWidth(readStageWidth(storage), 900)).toBe(520);
    expect(readStageWidth(storage)).toBe(700);
    kept.set([...kept.keys()][0]!, "nonsense");
    expect(readStageWidth(storage)).toBeNull();
    const broken = { getItem: () => { throw new Error("private"); }, setItem: () => { throw new Error("private"); } };
    expect(readStageWidth(broken)).toBeNull();
    expect(() => writeStageWidth(700, broken)).not.toThrow();
  });
});

describe("the clicked picture stays at its height", () => {
  // `wanted`: how far down the thread must stand for that. A window of 600 px.
  it("by scrolling, when the thread can stand there", () => {
    expect(holdAt(300, 600, 2000)).toEqual({ scrollTop: 300, above: 0, room: 0 });
  });

  it("with blank room below, when the thread ends too early", () => {
    expect(holdAt(300, 600, 800)).toEqual({ scrollTop: 300, above: 0, room: 100 });
    expect(holdAt(72, 600, 400)).toEqual({ scrollTop: 72, above: 0, room: 272 });
  });

  it("with blank room above, when the words before it got shorter than the way to the top", () => {
    expect(holdAt(-40, 600, 2000)).toEqual({ scrollTop: 0, above: 40, room: 0 });
    expect(holdAt(-40, 600, 300)).toEqual({ scrollTop: 0, above: 40, room: 0 });
  });

  it("asks for no room in a short thread that has not moved", () => {
    expect(holdAt(0, 600, 300)).toEqual({ scrollTop: 0, above: 0, room: 0 });
  });
});
