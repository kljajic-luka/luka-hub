import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error untyped .mjs
import { FALSE_TRIGGER_LIMIT, GATE, isFalseTrigger, lines, numbers, readRows, report } from "../../../ops/sotto-report.mjs";

interface Row {
  createdAt: string;
  outcome: string;
  mode?: string;
  [field: string]: unknown;
}

const now = new Date(2026, 11, 23, 15, 0, 0);
/** A made-up row `daysAgo` days back, at noon. */
const row = (daysAgo: number, fields: Partial<Row> = {}): Row => ({
  createdAt: new Date(2026, 11, 23 - daysAgo, 12, 0, 0).toISOString(),
  outcome: "landed",
  mode: "held",
  ...fields
});
const plain = (daysAgo: number, landMs: number) => row(daysAgo, { landMs, insertedBy: "paste", app: "Made Up Notes", text: "PLAIN WORDS" });
const card = (daysAgo: number, fields: Partial<Row> = {}) => row(daysAgo, { directions: 1, engine: "claude", runMs: 900, inputTokens: 1100, outputTokens: 60, readyMs: 2600, landMs: 4000, insertedBy: "accessibility", app: "Made Up Mail", text: "CARD WORDS", ...fields });

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

describe("Sotto's report (the plan, \"The log and the gate\")", () => {
  it("counts takes with a direction per day and the share that landed", () => {
    const rows = [card(0), card(0), card(0, { outcome: "dropped", dropMs: 20_000 }), card(1), plain(0, 400), plain(1, 600), plain(1, 900)];
    const r = report(rows, { now });
    expect(r.days).toBe(14);
    expect(r.perDay).toHaveLength(14);
    expect(r.perDay[13]).toMatchObject({ day: "2026-12-23", takes: 4, withDirection: 3, landed: 2, sent: 3, runMs: 2700, inputTokens: 3300, outputTokens: 180 });
    expect(r.perDay[12]).toMatchObject({ day: "2026-12-22", takes: 3, withDirection: 1, landed: 1 });
    expect(r.gate).toMatchObject({ withDirection: 4, landed: 3, landedShare: 0.75, daysWithEnough: 0, passes: false });
    expect(r.plain).toEqual({ landed: 3, medianLandMs: 600, slowestLandMs: 900 });
    expect(r.cards).toMatchObject({ sent: 4, medianRunMs: 900, slowestRunMs: 900, medianReadyMs: 2600, dropped: 1 });
  });

  it("passes the gate only with five a day on all fourteen days and seventy percent landed", () => {
    const enough = Array.from({ length: 14 }, (_, back) => Array.from({ length: 5 }, (_, n) => card(back, n === 0 ? { outcome: "folded" } : {}))).flat();
    expect(report(enough, { now }).gate).toMatchObject({ withDirection: 70, landed: 56, landedShare: 0.8, daysWithEnough: 14, passes: true });
    // One thin day fails it, and so does a low share.
    expect(report(enough.slice(1), { now }).gate.passes).toBe(false);
    const low = enough.map((r, index) => (index % 2 ? { ...r, outcome: "dropped", dropMs: 60_000 } : r));
    expect(report(low, { now }).gate.passes).toBe(false);
    // A shorter window never passes: the gate is fourteen days.
    expect(report(enough, { now, days: 7 }).gate.passes).toBe(false);
    expect(GATE).toEqual({ perDay: 5, landed: 0.7, days: 14 });
  });

  it("calls an undo or a card dropped within five seconds a false trigger", () => {
    expect(isFalseTrigger(card(0, { undoUsed: true, engine: undefined }))).toBe(true);
    expect(isFalseTrigger(card(0, { outcome: "dropped", dropMs: 3000 }))).toBe(true);
    expect(isFalseTrigger(card(0, { outcome: "dropped", dropMs: 5001 }))).toBe(false);
    expect(isFalseTrigger(card(0, { outcome: "dropped" }))).toBe(false);
    expect(isFalseTrigger(card(0))).toBe(false);
    expect(isFalseTrigger(plain(0, 400))).toBe(false);
    const rows = [...Array.from({ length: 8 }, () => card(0)), card(0, { undoUsed: true, engine: undefined }), card(0, { outcome: "dropped", dropMs: 1200 })];
    const r = report(rows, { now });
    expect(r.falseTriggers).toEqual({ count: 2, share: 0.2, aboveLimit: true });
    // An undo lands the take as plain text. It is not a direction that landed.
    expect(r.gate.landed).toBe(8);
    expect(report(rows.slice(0, 9), { now }).falseTriggers.aboveLimit).toBe(true);
    expect(report([...rows.slice(0, 9), ...Array.from({ length: 2 }, () => card(1))], { now }).falseTriggers.aboveLimit).toBe(false);
    expect(FALSE_TRIGGER_LIMIT).toBe(0.1);
  });

  it("adds up the web runs", () => {
    const r = report([card(0, { web: true, runs: 1, searches: 2, pagesRead: 3, linksRemoved: 1, extras: 1, runMs: 14_000 }), card(0, { web: true, runs: 2, searches: 1, pagesRead: 1 }), card(0)], { now });
    expect(r.cards).toMatchObject({ webRuns: 2, searches: 3, pagesRead: 4, linksRemoved: 1, slowestRunMs: 14_000 });
    expect(r.perDay[13].webRuns).toBe(2);
  });

  it("counts accidental takes and takes with nowhere to type", () => {
    const rows = [row(0, { mode: "handsFree", outcome: "silent" }), row(0, { mode: "handsFree", outcome: "cancelled" }), row(0, { mode: "held", outcome: "silent" }), row(0, { outcome: "nowhereToType" })];
    expect(report(rows, { now })).toMatchObject({ accidental: 2, nowhereToType: 1 });
  });

  it("leaves rows outside the window out", () => {
    const r = report([card(14), card(13), card(0), row(-1)], { now });
    expect(r.takes).toBe(2);
    expect(report([card(14), card(13), card(0)], { now, days: 7 }).takes).toBe(1);
  });

  it("never prints a take's words, and app names only when asked", () => {
    const rows = [plain(0, 400), card(0), card(0, { error: "ERROR WORDS", runFailure: "rateLimited" })];
    const quiet = report(rows.map(numbers), { now });
    const text = lines(quiet).join("\n") + JSON.stringify(quiet);
    for (const word of ["PLAIN WORDS", "CARD WORDS", "ERROR WORDS", "Made Up Notes", "Made Up Mail"]) expect(text).not.toContain(word);
    expect(quiet.insertMethods).toEqual({ paste: 1, accessibility: 2 });
    const named = report(rows.map(numbers), { now, apps: true });
    expect(named.insertMethods).toEqual({ "Made Up Notes · paste": 1, "Made Up Mail · accessibility": 2 });
    expect(JSON.stringify(named)).not.toMatch(/PLAIN WORDS|CARD WORDS|ERROR WORDS/);
    // The words are dropped where the file is read, before anything is counted.
    expect(numbers({ ...plain(0, 400), error: "ERROR WORDS" })).not.toHaveProperty("text");
    expect(numbers({ ...plain(0, 400), error: "ERROR WORDS" })).not.toHaveProperty("error");
  });

  it("reads a takes folder from the path it is given", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "sotto-report-"));
    folders.push(folder);
    fs.writeFileSync(path.join(folder, "a.json"), JSON.stringify(plain(0, 420)));
    fs.writeFileSync(path.join(folder, "b.json"), "{ half written");
    fs.writeFileSync(path.join(folder, "a.wav"), "not a row");
    const rows = readRows(folder) as Row[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("text");
    expect(rows[0].landMs).toBe(420);
    expect(readRows(path.join(folder, "missing"))).toEqual([]);
  });

  it("prints one line per day and the gate in words", () => {
    const out = lines(report([card(0), plain(0, 400)], { now })) as string[];
    expect(out[0]).toBe("Sotto, 2026-12-10 to 2026-12-23 (14 days, 2 takes)");
    expect(out.filter((line) => /^2026-12-\d\d /.test(line))).toHaveLength(14);
    expect(out.join("\n")).toContain("Not there yet.");
    expect(out.join("\n")).toContain("Inserted by: accessibility 1, paste 1.");
  });
});
