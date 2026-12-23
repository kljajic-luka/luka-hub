import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error untyped .mjs
import { FALSE_TRIGGER_LIMIT, GATE, isFalseTrigger, lines, numbers, readFolder, readRows, report } from "../../../ops/sotto-report.mjs";

interface Row {
  createdAt: string;
  outcome: string;
  mode?: string;
  [field: string]: unknown;
}

const now = new Date(2026, 11, 23, 15, 0, 0);
/** A made-up row `daysAgo` days back, at noon. Zero is today, which the gate leaves out. */
const row = (daysAgo: number, fields: Partial<Row> = {}): Row => ({
  createdAt: new Date(2026, 11, 23 - daysAgo, 12, 0, 0).toISOString(),
  outcome: "landed",
  mode: "held",
  seconds: 6,
  ...fields
});
const plain = (daysAgo: number, landMs: number) => row(daysAgo, { landMs, insertedBy: "paste", app: "Made Up Notes", text: "PLAIN WORDS" });
/** A take with one direction, as the app leaves its row when the rewrite landed. */
const card = (daysAgo: number, fields: Partial<Row> = {}) =>
  row(daysAgo, {
    directions: 1,
    engine: "claude",
    runs: 1,
    web: false,
    runMs: 900,
    inputTokens: 1100,
    outputTokens: 60,
    failedDirections: 0,
    guardLosses: 0,
    extras: 0,
    usedOriginal: false,
    readyMs: 2600,
    landMs: 4000,
    insertedBy: "accessibility",
    app: "Made Up Mail",
    text: "CARD WORDS",
    kept: "KEPT WORDS",
    ...fields
  });
/** `perDay` cards on each of the fourteen full days. `change` turns some of them into another row. */
const fullDays = (perDay: number, change: (back: number, n: number) => Partial<Row> = () => ({})) =>
  Array.from({ length: 14 }, (_, index) => Array.from({ length: perDay }, (_, n) => card(index + 1, change(index + 1, n)))).flat();

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

describe("Sotto's report (the plan, \"The log and the gate\")", () => {
  it("counts takes with a direction per day and the share that landed", () => {
    const rows = [card(1), card(1), card(1, { outcome: "dropped", dropMs: 20_000 }), card(2), plain(1, 400), plain(2, 600), plain(2, 900)];
    const r = report(rows, { now });
    expect(r.days).toBe(14);
    expect(r.perDay).toHaveLength(14);
    expect(r.perDay[13]).toMatchObject({ day: "2026-12-22", takes: 4, withDirection: 3, landed: 2, sent: 3, runMs: 2700, inputTokens: 3300, outputTokens: 180 });
    expect(r.perDay[12]).toMatchObject({ day: "2026-12-21", takes: 3, withDirection: 1, landed: 1 });
    expect(r.gate).toMatchObject({ withDirection: 4, landed: 3, landedShare: 0.75, daysWithEnough: 0, passes: false });
    expect(r.plain).toEqual({ landed: 3, medianLandMs: 600, slowestLandMs: 900 });
    expect(r.cards).toMatchObject({ sent: 4, medianRunMs: 900, slowestRunMs: 900, medianReadyMs: 2600, dropped: 1 });
  });

  it("passes the gate only with five a day on all fourteen full days and seventy percent landed", () => {
    const enough = fullDays(5, (_, n) => (n === 0 ? { outcome: "folded" } : {}));
    expect(report(enough, { now }).gate).toMatchObject({ withDirection: 70, landed: 56, landedShare: 0.8, daysWithEnough: 14, passes: true });
    // One thin day fails it, and so does a low share.
    expect(report(enough.slice(1), { now }).gate.passes).toBe(false);
    const low = enough.map((r, index) => (index % 2 ? { ...r, outcome: "dropped", dropMs: 60_000 } : r));
    expect(report(low, { now }).gate.passes).toBe(false);
    // A shorter window never passes: the gate is fourteen days.
    expect(report(enough, { now, days: 7 }).gate.passes).toBe(false);
    expect(GATE).toEqual({ perDay: 5, landed: 0.7, days: 14 });
  });

  it("reads the gate from the last fourteen full days and shows today beside it", () => {
    // Fourteen full days that qualify, read in the morning of the day after: today is not a thin day.
    const morning = new Date(2026, 11, 23, 8, 0, 0);
    const r = report(fullDays(6), { now: morning });
    expect(r).toMatchObject({ from: "2026-12-09", to: "2026-12-22", takes: 84 });
    expect(r.perDay.map((d: { day: string }) => d.day)).not.toContain("2026-12-23");
    expect(r.gate).toMatchObject({ withDirection: 84, landed: 84, daysWithEnough: 14, passes: true });
    expect(r.today).toMatchObject({ day: "2026-12-23", takes: 0, withDirection: 0, landed: 0 });

    // Today's takes are shown and do not move the gate, in either direction.
    const busy = report([...fullDays(5).slice(5), ...Array.from({ length: 9 }, () => card(0))], { now });
    expect(busy.today).toMatchObject({ day: "2026-12-23", takes: 9, withDirection: 9, landed: 9, sent: 9, runMs: 8100 });
    expect(busy.gate).toMatchObject({ withDirection: 65, landed: 65, daysWithEnough: 13, passes: false });
    // The other numbers cover everything shown: the full days and today so far.
    expect(busy.takes).toBe(74);
    expect(busy.cards.sent).toBe(74);

    const out = lines(busy) as string[];
    expect(out.filter((line) => line.startsWith("today so far "))).toHaveLength(1);
    expect(out.join("\n")).toContain("13 of 14 full days with 5 or more");
  });

  it("passes only over fourteen full days, and a false trigger does not help a day to its five", () => {
    // Days 15 to 20 back are busy and clean. The last 14 full days land 3 of 5.
    const rows = [];
    for (let back = 15; back <= 20; back += 1) for (let n = 0; n < 30; n += 1) rows.push(card(back));
    for (let back = 1; back <= 14; back += 1) {
      for (let n = 0; n < 3; n += 1) rows.push(card(back));
      for (let n = 0; n < 2; n += 1) rows.push(card(back, { outcome: "folded" }));
    }
    expect(report(rows, { now }).gate).toMatchObject({ landed: 42, withDirection: 70, passes: false });
    const longer = report(rows, { now, days: 20 });
    expect(longer.gate.passes).toBe(false);
    expect((lines(longer) as string[]).join("\n")).toContain("Not read: the gate is 14 full days.");
    expect(report(rows, { now, days: 7 }).gate.passes).toBe(false);

    // Four real directions and one undo a day: no day has five.
    const thin = [];
    for (let back = 1; back <= 14; back += 1) {
      for (let n = 0; n < 4; n += 1) thin.push(card(back));
      thin.push(card(back, { undoUsed: true, engine: undefined }));
    }
    const r = report(thin, { now });
    expect(r.gate).toMatchObject({ withDirection: 70, landed: 56, daysWithEnough: 0, passes: false });
    expect(r.falseTriggers).toMatchObject({ count: 14, withDirection: 70, aboveLimit: true });
    expect(r.falseTriggers.shareOfAllTakes).toBeCloseTo(0.2);
  });

  it("holds the edges: five seconds, midnight, an even median, and a row that says something odd", () => {
    expect(isFalseTrigger(card(1, { outcome: "dropped", dropMs: 5000 }))).toBe(true);
    expect(isFalseTrigger(card(1, { outcome: "dropped", dropMs: 5001 }))).toBe(false);
    expect(isFalseTrigger(row(1, { undoUsed: true }))).toBe(false);
    const silent = (seconds: number) => row(1, { mode: "handsFree", outcome: "silent", seconds });
    expect(report([silent(4), silent(5), silent(5.01), silent(40)], { now }).accidental).toBe(2);
    // Midnight belongs to the day it starts.
    const midnight = { ...card(0), createdAt: new Date(2026, 11, 23, 0, 0, 0).toISOString() };
    const before = { ...card(0), createdAt: new Date(2026, 11, 22, 23, 59, 59).toISOString() };
    const edges = report([midnight, before], { now });
    expect(edges.today.takes).toBe(1);
    expect(edges.perDay[13].takes).toBe(1);
    expect(report([plain(1, 400), plain(1, 900)], { now }).plain.medianLandMs).toBe(650);
    expect(report([plain(1, 100), plain(1, 200), plain(1, 300), plain(1, 5000)], { now }).plain.medianLandMs).toBe(250);
    expect(report([card(1, { inputTokens: undefined }), card(1, { inputTokens: undefined, outputTokens: undefined })], { now }).cards.noTokenCount).toBe(1);
    // A damaged row cannot put its own words into the output.
    expect(numbers({ ...plain(1, 400), insertedBy: "A WHOLE SENTENCE" }).insertedBy).toBe("other");
  });

  it("says how many row files it could not read", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "sotto-report-odd-"));
    try {
      fs.writeFileSync(path.join(folder, "good.json"), JSON.stringify(plain(1, 400)));
      fs.writeFileSync(path.join(folder, "cut.json"), '{"createdAt": "2026-12-2');
      fs.writeFileSync(path.join(folder, "null.json"), "null");
      fs.writeFileSync(path.join(folder, "empty.json"), "");
      fs.writeFileSync(path.join(folder, "notes.txt"), "not a row");
      const read = readFolder(folder);
      expect(read.rows).toHaveLength(1);
      expect(read.unreadable).toBe(3);
      expect(readRows(folder)).toHaveLength(1);
      expect(readFolder(path.join(folder, "missing"))).toEqual({ rows: [], unreadable: 0 });
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it("takes the app's own word for what landed when the row has it", () => {
    const rows = [
      // One of two directions failed and a rewrite landed: the row says so now.
      card(1, { directions: 2, failedDirections: 1, fromEngine: true }),
      // One of two failed and nothing of the engine's landed.
      card(1, { directions: 2, failedDirections: 1, fromEngine: false }),
      // Done, and his words were left as they were: the direction was still carried out.
      card(1, { fromEngine: false }),
      // He chose his own words over the rewrite.
      card(1, { fromEngine: false, usedOriginal: true }),
      // A failed run never counts, whatever else the row holds.
      card(1, { fromEngine: true, runFailure: "stoppedEarly" })
    ];
    const r = report(rows, { now });
    expect(r.gate).toMatchObject({ withDirection: 5, landed: 2, couldNotTell: 0 });
    expect(r.cards.ownWords).toBe(3);
  });

  it("counts a take as landed only when a direction was carried out and its result landed", () => {
    const rows = [
      card(1),
      // Nothing was sent (no profile chosen), and his own words landed.
      card(1, { engine: undefined, runFailure: "notStarted", runMs: undefined, inputTokens: undefined, outputTokens: undefined }),
      // The run gave no answer.
      card(1, { runFailure: "rateLimited" }),
      // The answer reported its only direction as failed.
      card(1, { failedDirections: 1 }),
      // A rewrite was there and he landed his own words.
      card(1, { usedOriginal: true }),
      // His own words, and under them the block a look-up found: that direction's result landed.
      card(1, { usedOriginal: true, web: true, extras: 1 }),
      card(1, { directions: 2, failedDirections: 1, web: true, extras: 1 }),
      // One of two directions failed and no block: the row does not say whether a rewrite landed.
      card(1, { directions: 2, failedDirections: 1 }),
      // The run's numbers never reached the row.
      card(1, { failedDirections: undefined })
    ];
    const r = report(rows, { now });
    expect(r.gate).toMatchObject({ withDirection: 9, landed: 3, couldNotTell: 2 });
    expect(r.perDay[13]).toMatchObject({ withDirection: 9, landed: 3 });
    expect(r.cards).toMatchObject({ sent: 8, ownWords: 4, usedOriginal: 2, failedRuns: 2 });
    const text = lines(r).join("\n");
    expect(text).toContain("3 landed with a direction carried out");
    expect(text).toContain("2 more landed and their rows cannot say what landed");
    expect(text).toContain("4 landed as his own words");

    // Claude at its limit for fourteen days: seventy landed takes and not one direction carried out.
    const limited = report(fullDays(5, () => ({ runFailure: "rateLimited" })), { now });
    expect(limited.gate).toMatchObject({ withDirection: 70, landed: 0, landedShare: 0, daysWithEnough: 14, couldNotTell: 0, passes: false });
    expect(limited.cards).toMatchObject({ ownWords: 70, failedRuns: 70 });
  });

  it("compares the exact share with the gate and the stop rule, and rounds only what it prints", () => {
    // 73 of 105 is 69.5%: under the gate, though it rounds to 70%.
    const under = report(fullDays(8, (back, n) => (back <= 7 && n === 7 ? { skip: true } : {})).filter((r) => !r.skip).map((r, index) => (index < 32 ? { ...r, outcome: "folded" } : r)), { now });
    expect(under.gate).toMatchObject({ withDirection: 105, landed: 73, daysWithEnough: 14, passes: false });
    expect(under.gate.landedShare).toBeCloseTo(73 / 105, 10);
    expect(lines(under).join("\n")).toContain("(just under 70%)");
    expect(lines(under).join("\n")).toContain("Not there yet.");
    // Exactly seventy percent passes.
    const exact = report(fullDays(10, (_, n) => (n < 3 ? { outcome: "folded" } : {})), { now });
    expect(exact.gate).toMatchObject({ withDirection: 140, landed: 98, landedShare: 0.7, passes: true });
    expect(lines(exact).join("\n")).toContain("(70%)");

    // 5 of 48 is 10.4%: above 1 in 10, though it rounds to 10%.
    const undone = (count: number, of: number) => Array.from({ length: of }, (_, n) => card(1, n < count ? { undoUsed: true, engine: undefined } : {}));
    const above = report(undone(5, 48), { now });
    expect(above.falseTriggers).toMatchObject({ count: 5, withDirection: 48, aboveLimit: true });
    expect(above.falseTriggers.share).toBeCloseTo(5 / 48, 10);
    expect(lines(above).join("\n")).toContain("(just over 10%)");
    expect(lines(above).join("\n")).toContain("Above 1 in 10");
    // Exactly 1 in 10 is not above it.
    expect(report(undone(5, 50), { now }).falseTriggers).toMatchObject({ count: 5, withDirection: 50, share: 0.1, aboveLimit: false });
  });

  it("calls an undo or a card dropped within five seconds a false trigger", () => {
    expect(isFalseTrigger(card(0, { undoUsed: true, engine: undefined }))).toBe(true);
    expect(isFalseTrigger(card(0, { outcome: "dropped", dropMs: 3000 }))).toBe(true);
    expect(isFalseTrigger(card(0, { outcome: "dropped", dropMs: 5001 }))).toBe(false);
    expect(isFalseTrigger(card(0, { outcome: "dropped" }))).toBe(false);
    expect(isFalseTrigger(card(0))).toBe(false);
    expect(isFalseTrigger(plain(0, 400))).toBe(false);
    const rows = [...Array.from({ length: 8 }, () => card(1)), card(1, { undoUsed: true, engine: undefined }), card(1, { outcome: "dropped", dropMs: 1200 })];
    const r = report(rows, { now });
    expect(r.falseTriggers).toMatchObject({ count: 2, withDirection: 10, share: 0.2, aboveLimit: true });
    // An undo lands the take as plain text. It is not a direction that landed.
    expect(r.gate.landed).toBe(8);
    expect(r.cards.ownWords).toBe(0);
    expect(report(rows.slice(0, 9), { now }).falseTriggers.aboveLimit).toBe(true);
    expect(report([...rows.slice(0, 9), ...Array.from({ length: 2 }, () => card(2))], { now }).falseTriggers.aboveLimit).toBe(false);
    // The stop rule reads today's takes too.
    expect(report([card(0, { undoUsed: true, engine: undefined }), card(0)], { now }).falseTriggers).toMatchObject({ count: 1, withDirection: 2, share: 0.5, aboveLimit: true });
    expect(FALSE_TRIGGER_LIMIT).toBe(0.1);
  });

  it("adds up the web runs", () => {
    const r = report([card(1, { web: true, runs: 1, searches: 2, pagesRead: 3, linksRemoved: 1, extras: 1, runMs: 14_000 }), card(1, { web: true, runs: 2, searches: 1, pagesRead: 1 }), card(1)], { now });
    expect(r.cards).toMatchObject({ webRuns: 2, searches: 3, pagesRead: 4, linksRemoved: 1, slowestRunMs: 14_000 });
    expect(r.perDay[13].webRuns).toBe(2);
  });

  it("keeps a web run that was dropped or stopped, and says how many sent takes have no token count", () => {
    const rows = [
      card(1),
      // Dropped while it ran: the row has what was written when the run started, and its wall time.
      card(1, { outcome: "dropped", dropMs: 41_000, web: true, runMs: 38_000, inputTokens: undefined, outputTokens: undefined, failedDirections: undefined, readyMs: undefined }),
      // Stopped at the limit, with no result line.
      card(1, { outcome: "dropped", dropMs: 320_000, web: true, runMs: 300_000, inputTokens: undefined, outputTokens: undefined, runFailure: "stoppedEarly" }),
      // A row from before those fields were written at the start: only the engine is there.
      row(1, { outcome: "dropped", dropMs: 9000, directions: 1, engine: "claude" })
    ];
    const r = report(rows, { now });
    expect(r.cards).toMatchObject({ sent: 4, webRuns: 2, noTokenCount: 3, inputTokens: 1100, outputTokens: 60, slowestRunMs: 300_000, medianRunMs: 38_000 });
    expect(r.perDay[13]).toMatchObject({ sent: 4, webRuns: 2, runMs: 338_900, inputTokens: 1100 });
    expect(lines(r).join("\n")).toContain("3 of the 4 have no token count");
  });

  it("tells a dead microphone from an accidental tap", () => {
    const silent = (seconds: number, mode = "handsFree") => row(1, { mode, outcome: "silent", seconds });
    // The trial, 2026-12-22: three takes of 0.085, 0 and 0 seconds, written as "silent".
    const r = report([silent(0.085), silent(0), silent(0), silent(4.1), silent(0.1, "held"), row(1, { outcome: "noSound", seconds: 2.5 })], { now });
    expect(r).toMatchObject({ noSound: 4, accidental: 1 });
    expect((lines(r) as string[]).join("\n")).toContain("No sound from the microphone: 4.");
  });

  it("shows a row per app only when asked, with the takes that had nowhere to type", () => {
    const rows = [plain(1, 400), plain(1, 800), row(1, { landMs: 300, insertedBy: "typed", app: "Made Up Notes" }), row(1, { outcome: "nowhereToType", app: "Made Up Desk", text: "LOST WORDS" }), row(1, { outcome: "nowhereToType" })];
    expect(report(rows, { now }).apps).toBeUndefined();
    expect((lines(report(rows, { now })) as string[]).join("\n")).not.toContain("Made Up");
    const r = report(rows.map(numbers), { now, apps: true });
    expect(r.apps).toEqual([
      { app: "Made Up Notes", landed: 3, nowhere: 0, methods: { paste: 2, typed: 1 }, medianLandMs: 400 },
      { app: "Made Up Desk", landed: 0, nowhere: 1, methods: {}, medianLandMs: null },
      { app: "unknown (older than seven days, or not told)", landed: 0, nowhere: 1, methods: {}, medianLandMs: null }
    ]);
    const out = (lines(r) as string[]).join("\n");
    expect(out).toContain("Made Up Notes: 3 landed (paste 2, typed 1), plain takes in median 400 ms, 0 with nowhere to type.");
    expect(out).not.toContain("WORDS");
  });

  it("counts as accidental only the hands-free takes the four second rule ended", () => {
    const rows = [
      // A tap by accident: nothing was said and the rule ended it.
      row(1, { mode: "handsFree", outcome: "silent", seconds: 4.1 }),
      row(0, { mode: "handsFree", outcome: "silent", seconds: 3.9 }),
      // He spoke for 95 seconds and pressed Esc.
      row(1, { mode: "handsFree", outcome: "cancelled", seconds: 95 }),
      // He ended a long take by hand and no words were heard.
      row(1, { mode: "handsFree", outcome: "silent", seconds: 40 }),
      // Esc is his own choice, however soon.
      row(1, { mode: "handsFree", outcome: "cancelled", seconds: 2 }),
      row(1, { mode: "held", outcome: "silent", seconds: 4.1 }),
      row(1, { mode: "handsFree", outcome: "silent", seconds: undefined })
    ];
    const r = report(rows, { now });
    expect(r.accidental).toBe(2);
    expect(lines(r).join("\n")).toContain("Accidental takes (hands-free, ended by the 4 second rule): 2.");
  });

  it("counts takes with nowhere to type, with a direction or without", () => {
    const rows = [row(1, { outcome: "nowhereToType" }), card(1, { outcome: "nowhereToType", landMs: undefined, insertedBy: undefined }), card(0, { outcome: "nowhereToType", undoUsed: true, engine: undefined, insertedBy: undefined }), card(1)];
    const r = report(rows, { now });
    expect(r.nowhereToType).toBe(3);
    // A card that found nowhere to type has not landed.
    expect(r.gate).toMatchObject({ withDirection: 2, landed: 1 });
    expect(lines(r).join("\n")).toContain("Nowhere to type: 3.");
  });

  it("leaves rows outside the window out", () => {
    const r = report([card(15), card(14), card(1), card(0), row(-1)], { now });
    expect(r.takes).toBe(3);
    expect(r.gate.withDirection).toBe(2);
    expect(report([card(8), card(7), card(0)], { now, days: 7 }).takes).toBe(2);
  });

  it("never prints a take's words, and app names only when asked", () => {
    const rows = [plain(1, 400), card(1), card(0, { error: "ERROR WORDS", runFailure: "rateLimited" })];
    const quiet = report(rows.map(numbers), { now });
    const text = lines(quiet).join("\n") + JSON.stringify(quiet);
    for (const word of ["PLAIN WORDS", "CARD WORDS", "KEPT WORDS", "ERROR WORDS", "Made Up Notes", "Made Up Mail"]) expect(text).not.toContain(word);
    expect(quiet.insertMethods).toEqual({ paste: 1, accessibility: 2 });
    const named = report(rows.map(numbers), { now, apps: true });
    expect(named.insertMethods).toEqual({ paste: 1, accessibility: 2 });
    expect(named.apps.map((a: { app: string; methods: object }) => [a.app, a.methods])).toEqual([["Made Up Mail", { accessibility: 2 }], ["Made Up Notes", { paste: 1 }]]);
    expect(JSON.stringify(named)).not.toMatch(/PLAIN WORDS|CARD WORDS|KEPT WORDS|ERROR WORDS/);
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

  it("prints one line per full day, today beside them and the gate in words", () => {
    const out = lines(report([card(0), plain(1, 400)], { now })) as string[];
    expect(out[0]).toBe("Sotto, 2026-12-09 to 2026-12-22 and today so far (14 full days, 2 takes)");
    expect(out.filter((line) => /^2026-12-\d\d /.test(line))).toHaveLength(14);
    expect(out.filter((line) => line.startsWith("today so far "))).toHaveLength(1);
    // Each number ends under the end of its column's name.
    const head = out.find((line) => line.startsWith("Day ")) as string;
    const today = out.find((line) => line.startsWith("today so far ")) as string;
    expect(today).toBe("today so far      1          1       1      0     1    900 ms  1100/60");
    for (const name of ["takes", "direction", "landed", "false", "sent", "run time"]) expect(today[head.indexOf(name) + name.length - 1]).toMatch(/\S/);
    expect(today[head.indexOf("takes") - 1]).toBe(" ");
    expect(out.join("\n")).toContain("Not there yet.");
    expect(out.join("\n")).toContain("Inserted by: accessibility 1, paste 1.");
  });
});

describe("Sotto report: takes that asked for an action (ADR 0085)", () => {
  /** A take that opened an action card, as the app leaves its row. It has no direction count. */
  const action = (daysAgo: number, fields: Partial<Row> = {}) => row(daysAgo, { outcome: "recorded", action: "agent", text: "ACTION WORDS", ...fields });

  it("counts the cards, the starts and what was never pressed", () => {
    const rows = [
      action(1, { actionOutcome: "started", actionMs: 2400 }),
      action(1, { actionOutcome: "started", actionMs: 5200, actionFailure: "notTrusted" }),
      action(2, { actionOutcome: "dropped", actionMs: 900, outcome: "dropped" }),
      action(2, { actionOutcome: "expired", actionMs: 600_000, outcome: "dropped" }),
      plain(1, 400)
    ];
    const r = report(rows.map(numbers), { now });
    expect(r.actions).toEqual({ cards: 4, started: 2, medianPressMs: 5200, dropped: 1, expired: 1, failedStarts: 1 });
    const text = lines(r).join("\n");
    expect(text).toContain("Actions: 4 cards, 2 started a Claude session (median 5200 ms to the press), 1 dropped, 1 never pressed, 1 with a failed start.");
    expect(text + JSON.stringify(r)).not.toContain("ACTION WORDS");
    // An action card is no direction: it does not count as a false trigger or as a card sent.
    expect(r.falseTriggers.withDirection).toBe(0);
    expect(r.cards.sent).toBe(0);
  });

  it("says nothing about actions when there were none", () => {
    const r = report([plain(1, 400)].map(numbers), { now });
    expect(r.actions.cards).toBe(0);
    expect(lines(r).join("\n")).not.toContain("Actions:");
  });
});

describe("Sotto report: takes that asked for mail, calendar or files (ADR 0085)", () => {
  const ask = (daysAgo: number, fields: Partial<Row> = {}) => row(daysAgo, { outcome: "recorded", action: "connector", text: "CONNECTOR WORDS", ...fields });

  it("counts what was answered, what ran after the press, and what was never tried again", () => {
    const rows = [
      ask(1, { actionOutcome: "answered", actionMs: 6200, actionReads: 2 }),
      ask(1, { actionOutcome: "landed", actionMs: 9000, actionReads: 1 }),
      ask(1, { actionOutcome: "sent", actionMs: 14_000, actionReads: 2, actionAmber: true }),
      ask(2, { actionOutcome: "drafted", actionMs: 11_000, actionRefused: 1 }),
      ask(2, { actionOutcome: "added", actionMs: 12_000 }),
      ask(2, { actionOutcome: "kept", actionMs: 700, outcome: "dropped" }),
      ask(3, { actionOutcome: "dropped", actionMs: 8000, outcome: "dropped", actionAmber: true }),
      ask(3, { actionOutcome: "expired", actionMs: 600_000, outcome: "dropped" }),
      ask(3, { actionOutcome: "failed", actionMs: 70_000, actionFailure: "unclear-send" }),
      ask(3, { actionOutcome: "failed", actionMs: 21_000, actionFailure: "noConnectors" }),
      row(1, { action: "agent", actionOutcome: "started", actionMs: 2000 }),
    ];
    const r = report(rows.map(numbers), { now });
    expect(r.connectors).toEqual({
      cards: 10, answered: 2, sent: 1, drafted: 1, added: 1, medianDoneMs: 12_000, keptLocal: 1, dropped: 1, expired: 1, failed: 2, unclear: 1, withAmber: 2, reads: 5, refusedCalls: 1,
    });
    // A session and a connector card are counted apart.
    expect(r.actions.cards).toBe(1);
    const text = lines(r).join("\n");
    expect(text).toContain("Mail and calendar: 10 cards, 2 answered, 1 sent, 1 drafts, 1 events");
    expect(text).toContain("2 failed (1 unclear, never tried again)");
    expect(text).toContain("5 reading calls, 1 calls refused, 2 cards with an amber line.");
    expect(text + JSON.stringify(r)).not.toContain("CONNECTOR WORDS");
  });

  it("says nothing about mail and calendar when there were no such takes", () => {
    const r = report([plain(1, 400)].map(numbers), { now });
    expect(r.connectors.cards).toBe(0);
    expect(lines(r).join("\n")).not.toContain("Mail and calendar");
  });
});
