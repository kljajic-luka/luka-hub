import type { FileMark, FilePin } from "@luka-ai-hub/core/fileMarks";
import { describe, expect, it } from "vitest";
import { addPin, canMark, changePin, joinMarks, loadFileMarks, picked, pinsOn, saveFileMarks, takeOff, togglePick } from "../src/features/files/marks.ts";
import type { RunOutputRecord } from "../src/types.ts";

/** What Luka marked in files and has not sent yet (ADR 0082 slice 08). */
const file = (id: string, over: Partial<RunOutputRecord> = {}): RunOutputRecord => ({
  id, relPath: `${id}.png`, filename: `${id}.png`, title: id, kind: "image", mimeType: "image/png", previewText: null, sizeBytes: 1, version: 1,
  runId: "r", threadId: "t", workspaceId: "global", messageId: "m", agent: "claude", createdAt: "2026-12-23T10:00:00Z", ...over
});
const [lagoon, dusk] = [file("lagoon"), file("dusk")];
const pin = (marks: readonly FileMark[], on = lagoon, x = 10, y = 20) => addPin(marks, on, { x, y })!;
const numbers = (marks: readonly FileMark[]) => marks.flatMap((m) => (m.kind === "pin" ? [m.n] : []));

describe("what can be marked", () => {
  it("is a picture or a design with a version, and only a picture takes a point", () => {
    expect(canMark(lagoon)).toEqual({ pick: true, point: true });
    expect(canMark(file("page", { kind: "mockup" }))).toEqual({ pick: true, point: false });
    expect(canMark(file("notes", { kind: "report" }))).toEqual({ pick: false, point: false });
    expect(canMark(file("old", { version: undefined }))).toEqual({ pick: false, point: false });
    expect(canMark(file("half", { state: "making" }))).toEqual({ pick: false, point: false });
  });
});

describe("a pick", () => {
  it("is one at a time, and the same button takes it off", () => {
    const one = togglePick([], lagoon);
    expect(one).toEqual([{ kind: "pick", id: "lagoon", version: 1, title: "lagoon" }]);
    const other = togglePick(one, dusk);
    expect(other.map((m) => m.id)).toEqual(["dusk"]);
    expect([picked(other, dusk), picked(other, lagoon)]).toEqual([true, false]);
    expect(togglePick(other, dusk)).toEqual([]);
  });

  it("is of a version, so a newer one can be picked in its place", () => {
    const one = togglePick([], lagoon);
    const newer = { ...lagoon, version: 2 };
    expect(picked(one, newer)).toBe(false);
    expect(togglePick(one, newer)).toMatchObject([{ version: 2 }]);
  });

  it("leaves the points alone and comes before them", () => {
    const { marks } = pin([]);
    expect(togglePick(marks, dusk).map((m) => m.kind)).toEqual(["pick", "pin"]);
  });
});

describe("points", () => {
  it("count on over all files, and keep their number when one goes", () => {
    let marks = pin([]).marks;
    marks = pin(marks, dusk).marks;
    marks = pin(marks).marks;
    expect(numbers(marks)).toEqual([1, 2, 3]);
    marks = takeOff(marks, marks[1]!);
    expect(numbers(marks)).toEqual([1, 3]);
    expect(pin(marks).n).toBe(4);
    expect(numbers(takeOff(takeOff(marks, marks[0]!), marks[1]!))).toEqual([]);
  });

  it("are at most eight, and the ninth says no", () => {
    let marks: readonly FileMark[] = [];
    for (let i = 0; i < 8; i += 1) marks = pin(marks).marks;
    expect(addPin(marks, lagoon, { x: 1, y: 1 })).toBeNull();
  });

  it("are drawn on their own version only", () => {
    const { marks } = pin([]);
    expect(pinsOn(marks, lagoon)).toHaveLength(1);
    expect(pinsOn(marks, { ...lagoon, version: 2 })).toEqual([]);
    expect(pinsOn(marks, dusk)).toEqual([]);
  });

  it("move and get a note, and never leave the picture", () => {
    const { marks, n } = pin([]);
    const moved = changePin(marks, n, { x: 120, y: -3.21, note: "warmer" });
    expect(moved).toMatchObject([{ n: 1, x: 100, y: 0, note: "warmer" }]);
    expect(changePin(moved, n, { note: "x".repeat(900) })[0]).toMatchObject({ note: "x".repeat(500) });
    expect(changePin(marks, 9, { x: 1 })).toEqual(marks);
  });
});

describe("marks that come back into the box", () => {
  it("keep their numbers, which his words may name, and those that were there get new ones", () => {
    const back = [...togglePick([], lagoon), ...pin([]).marks, { ...(pin([]).marks[0] as FilePin), n: 3 }];
    const here = [...togglePick([], dusk), ...pin([], dusk).marks];
    const { marks, dropped } = joinMarks(back, here);
    expect(marks.map((m) => [m.kind, m.id, m.kind === "pin" ? m.n : 0])).toEqual([["pick", "dusk", 0], ["pin", "lagoon", 1], ["pin", "lagoon", 3], ["pin", "dusk", 4]]);
    expect(dropped).toBe(0);
    expect(joinMarks(back, []).marks).toEqual(back);
  });

  it("say how many found no place", () => {
    let full: readonly FileMark[] = [];
    for (let i = 0; i < 6; i += 1) full = pin(full).marks;
    const { marks, dropped } = joinMarks(full, full);
    expect([marks.length, dropped]).toEqual([8, 4]);
  });
});

describe("marks on this device", () => {
  const storage = () => {
    const kept = new Map<string, string>();
    return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), kept };
  };

  it("are there after a reload, by thread, and leave nothing behind", () => {
    const s = storage();
    const marks = pin([]).marks;
    saveFileMarks(s, { t1: marks, t2: [] });
    expect(loadFileMarks(s)).toEqual({ t1: marks });
    saveFileMarks(s, { t1: [] });
    expect(s.kept.size).toBe(0);
  });

  it("do not break the page when the storage holds something else", () => {
    const s = storage();
    for (const raw of ["{", "[]", "null", '{"t1":[{"kind":"pin"}],"t2":3}']) {
      s.setItem("luka-hub-file-marks-v1", raw);
      expect(loadFileMarks(s)).toEqual({});
    }
    expect(loadFileMarks(undefined)).toEqual({});
    saveFileMarks({ ...s, setItem: () => { throw new Error("full"); } }, { t1: pin([]).marks });
  });
});
