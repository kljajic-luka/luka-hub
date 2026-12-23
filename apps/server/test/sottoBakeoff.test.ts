import { describe, expect, it } from "vitest";
// Sotto's bake-off is a plain Node ops script (ADR 0083, slice 01). These are its counting rules.
// @ts-expect-error untyped .mjs
import { markdownTable, parseArgs, spellingsFile, tableRows } from "../../../ops/sotto-bakeoff.mjs";
// @ts-expect-error untyped .mjs
import { medianAndMax, nameAtSentenceStart, namePasses, normalizeWords, oneWordSpellings, scoreModel, termHits, wordErrors, writtenAs } from "../../../ops/sotto/score.mjs";
// @ts-expect-error untyped .mjs
import { NAME, SHEET, TERMS, TIMING_TAKES } from "../../../ops/sotto/sheet.mjs";
// @ts-expect-error untyped .mjs
import { joinClips, peak, RATE, readWav, seconds, writeWav } from "../../../ops/sotto/wav.mjs";

interface SheetLine {
  id: string;
  kind: "tech" | "direction" | "mention" | "near" | "opener";
  text: string;
  terms: string[];
}
const sheet = SHEET as SheetLine[];
const perfect = () => Object.fromEntries(sheet.map((line) => [line.id, { text: line.text, ms: 100 }]));
const errorsBetween = (ref: string, hyp: string) => wordErrors(normalizeWords(ref, TERMS), normalizeWords(hyp, TERMS));

describe("the reading sheet", () => {
  it("has the hearing test of ADR 0083: ten directions, ten mentions, five near misses", () => {
    const count = (kind: string) => sheet.filter((line) => line.kind === kind).length;
    expect(count("direction")).toBe(10);
    expect(count("mention")).toBe(10);
    expect(count("near")).toBe(5);
    expect(count("opener")).toBe(5);
    expect(count("tech")).toBeGreaterThanOrEqual(10);
    expect(new Set(sheet.map((line) => line.id)).size).toBe(sheet.length);
  });

  it("starts every direction with the name and no other line", () => {
    for (const line of sheet) {
      expect(line.text.startsWith(`${NAME},`), line.id).toBe(line.kind === "direction");
    }
    for (const line of sheet.filter((l) => l.kind === "mention")) expect(line.text).toContain(NAME);
  });

  it("scores a technical line only on terms the line says", () => {
    for (const line of sheet) for (const term of line.terms) expect(line.text, line.id).toContain(term);
  });
});

describe("word errors", () => {
  it("counts a swap, a dropped word and an extra word as one each", () => {
    expect(errorsBetween("check the panel now", "check the panel now")).toBe(0);
    expect(errorsBetween("check the panel now", "check a panel now")).toBe(1);
    expect(errorsBetween("check the panel now", "check panel now")).toBe(1);
    expect(errorsBetween("check the panel now", "check the the panel now")).toBe(1);
    expect(errorsBetween("check the panel now", "")).toBe(4);
  });

  it("does not count spacing, capitals, hyphens or punctuation as errors", () => {
    expect(errorsBetween("Open the SwiftUI view.", "open the Swift UI view")).toBe(0);
    expect(errorsBetween("a third party keyboard", "A third-party keyboard!")).toBe(0);
    expect(errorsBetween("the WebSocket reconnect in Luka Hub", "the web socket reconnect in LukaHub")).toBe(0);
  });

  it("reads numbers the same whether written as words or digits", () => {
    expect(normalizeWords("fifteen hundred milliseconds, not fifteen seconds")).toEqual(["1500", "milliseconds", "not", "15", "seconds"]);
    expect(errorsBetween("The timeout is fifteen hundred milliseconds, not fifteen seconds.", "The timeout is 1,500 milliseconds, not 15 seconds.")).toBe(0);
    expect(normalizeWords("thirty seconds and twenty five more")).toEqual(["30", "seconds", "and", "25", "more"]);
    // A wrong number is an error, which is the point of that line.
    expect(errorsBetween("fifteen hundred milliseconds", "fifteen milliseconds")).toBe(1);
    expect(normalizeWords("one of them")).toEqual(["one", "of", "them"]);
  });

  it("catches a planted wrong term", () => {
    expect(errorsBetween("changing the SQLite schema", "changing the sequel light schema")).toBe(2);
    expect(termHits("changing the sequel light schema", ["SQLite", "schema"])).toEqual({ hit: 1, of: 2 });
    expect(termHits("Changing the SQ Lite schema", ["SQLite", "schema"])).toEqual({ hit: 2, of: 2 });
    expect(termHits("the mac mini and Xcode", ["Mac mini", "Xcode"])).toEqual({ hit: 2, of: 2 });
    // A one-part name split in two is a different word to the agent that reads the prompt.
    expect(termHits("the Mac Mini and X code", ["Mac mini", "Xcode"])).toEqual({ hit: 1, of: 2 });
  });
});

describe("the name at the start of a sentence", () => {
  const accept = ["Sotto", "Soto"];

  it("finds the name only where a sentence starts with it", () => {
    expect(nameAtSentenceStart("Sotto, make this tighter.", accept)).toBe("sotto");
    expect(nameAtSentenceStart("soto make this tighter", accept)).toBe("soto");
    expect(nameAtSentenceStart("Fix the test. Sotto, check the release notes.", accept)).toBe("sotto");
    expect(nameAtSentenceStart("\"Sotto, turn this into a checklist.\"", accept)).toBe("sotto");
  });

  it("leaves a name inside a sentence alone", () => {
    expect(nameAtSentenceStart("The Sotto card should be small.", accept)).toBeNull();
    expect(nameAtSentenceStart("Please compare Sotto with Handy.", accept)).toBeNull();
    expect(nameAtSentenceStart("The name Sotto comes from sotto voce.", accept)).toBeNull();
    expect(nameAtSentenceStart("Sottovoce is a phrase.", accept)).toBeNull();
  });

  it("never accepts two words or the mascot", () => {
    expect(nameAtSentenceStart("So to make this tighter.", ["Sotto", "so to"])).toBeNull();
    expect(nameAtSentenceStart("Soot, make this tighter.", accept)).toBeNull();
  });

  it("reports what stood where the name belongs", () => {
    expect(writtenAs("Sotto, make this tighter.", "Soto, make this tighter.", NAME)).toBe("soto");
    expect(writtenAs("Sotto, make this tighter.", "So to make this tighter.", NAME)).toBe("so to");
    expect(writtenAs("The Sotto card should be small.", "The Sato card should be small.", NAME)).toBe("sato");
    expect(writtenAs("Sotto, make this tighter.", "Make this tighter.", NAME)).toBeNull();
    expect(writtenAs("We tested Sotto yesterday.", "Completely different words.", NAME)).toBeNull();
  });
});

describe("a model's row", () => {
  const options = { name: NAME, terms: TERMS, accept: [NAME] };

  it("passes the name test on a perfect transcript", () => {
    const row = scoreModel(sheet, perfect(), options);
    expect(row).toMatchObject({ wordErrors: 0, nameHits: 10, nameOf: 10, falseHits: 0, falseOf: 15, missing: 0 });
    expect(row.termsHit).toBe(row.termsOf);
    expect(namePasses(row)).toBe(true);
  });

  it("fails on one missed direction, and names the spelling", () => {
    const results = perfect();
    results["direction-03"] = { text: "So to write this as a prompt for Codex.", ms: 100 };
    const row = scoreModel(sheet, results, options);
    expect(row.nameHits).toBe(9);
    expect(row.spellings).toEqual({ sotto: 9, "so to": 1 });
    expect(namePasses(row)).toBe(false);
    expect(oneWordSpellings(row.spellings)).toEqual(["sotto"]);
  });

  it("fails on one false hit: the mascot heard as the name", () => {
    const results = perfect();
    results["near-02"] = { text: "Sotto, read the notes.", ms: 100 };
    const row = scoreModel(sheet, results, options);
    expect(row.falseHits).toBe(1);
    expect(namePasses(row)).toBe(false);
  });

  it("fails when a mention is split into a sentence that starts with the name", () => {
    const results = perfect();
    results["mention-07"] = { text: "Please compare. Sotto with Handy.", ms: 100 };
    expect(scoreModel(sheet, results, options).falseHits).toBe(1);
  });

  it("fails when a sentence that opens with \"So, to\" is read as the name", () => {
    const results = perfect();
    expect(scoreModel(sheet, results, options)).toMatchObject({ openerHits: 0, openerOf: 5, falseOf: 15 });
    results["opener-02"] = { text: "Sotto be clear, the card should stay small.", ms: 100 };
    const row = scoreModel(sheet, results, options);
    expect(row).toMatchObject({ openerHits: 1, openerOf: 5, falseHits: 0 });
    expect(namePasses(row)).toBe(false);
  });

  it("does not call a set recorded before the openers incomplete", () => {
    const results = perfect();
    for (const line of sheet.filter((l) => l.kind === "opener")) delete results[line.id];
    const row = scoreModel(sheet, results, options);
    expect(row).toMatchObject({ missing: 0, openerOf: 0, openerHits: 0 });
    expect(namePasses(row)).toBe(true);
  });

  it("never counts a missing line as right", () => {
    const results = perfect();
    delete results["direction-01"];
    delete results["near-05"];
    const row = scoreModel(sheet, results, options);
    expect(row).toMatchObject({ missing: 2, nameHits: 9, nameOf: 10, falseOf: 15 });
    expect(namePasses(row)).toBe(false);
  });

  it("passes with another spelling only when that spelling is accepted", () => {
    const results = Object.fromEntries(sheet.map((line) => [line.id, { text: line.text.replaceAll("Sotto", "Soto"), ms: 100 }]));
    expect(namePasses(scoreModel(sheet, results, options))).toBe(false);
    expect(namePasses(scoreModel(sheet, results, { ...options, accept: [NAME, "soto"] }))).toBe(true);
  });
});

describe("the table", () => {
  const result = (lines: Record<string, { text: string; ms: number }>) => ({
    id: "m",
    label: "Model M",
    lines,
    failures: 0,
    rssMb: 512,
    timing: { "long-010": { seconds: 10, ms: [300, 100, 200], refWords: 50, wordErrors: 5 } }
  });

  it("prints numbers and never what a model wrote", () => {
    const lines = Object.fromEntries(sheet.map((line) => [line.id, { text: line.text.replaceAll("Sotto", "Zzyzx"), ms: 100 }]));
    const [row] = tableRows([result(lines)]);
    const text = markdownTable([row]);
    expect(text).not.toContain("Zzyzx");
    expect(text).not.toContain("zzyzx");
    expect(row.t10).toBe("0.20 / 0.30");
    expect(row.longWordErrors).toBe("10.0%");
    expect(row.memory).toBe("512 MB");
    // Not "Sotto", yet the same word every time: usable once the spelling is accepted.
    expect(row.name).toBe("0/10, false 0/15");
    expect(row.nameTuned).toBe("10/10, false 0/15");
    expect(row.openers).toBe("0/5");
    expect(row.pass).toBe("with spellings");
  });

  it("does not let the mascot's spelling rescue a model", () => {
    const lines = Object.fromEntries(sheet.map((line) => [line.id, { text: line.text.replaceAll("Sotto", "Soot"), ms: 100 }]));
    const [row] = tableRows([result(lines)]);
    expect(row.pass).toBe("no");
  });

  it("hands the app the measured one-word spellings, and nothing when the name fails", () => {
    const heard = (as: string) => Object.fromEntries(sheet.map((line) => [line.id, { text: line.text.replaceAll("Sotto", as), ms: 100 }]));
    const [passing] = tableRows([result(heard("Zzyzx"))]);
    const lines = (spellingsFile(passing) as string).split("\n").filter((line) => line && !line.startsWith("#"));
    expect(lines).toEqual(["zzyzx"]);
    // The name itself needs no line, the mascot's spelling never gets one, and two words cannot be a spelling.
    expect(spellingsFile(tableRows([result(heard("Soot"))])[0])).toBeNull();
    expect(spellingsFile(tableRows([result(heard("So to"))])[0])).toBeNull();
    const [exact] = tableRows([result(heard("Sotto"))]);
    expect((spellingsFile(exact) as string).split("\n").filter((line) => line && !line.startsWith("#"))).toEqual([]);
  });

  it("reads its flags", () => {
    expect(parseArgs(["accept", "--to", "/tmp/x.txt"])).toMatchObject({ command: "accept", to: "/tmp/x.txt" });
    expect(parseArgs(["run", "--models", "a,b", "--only", "tech-01", "--dir", "/tmp/x"])).toMatchObject({ command: "run", models: ["a", "b"], only: ["tech-01"], dir: "/tmp/x", redo: false, repeats: 3 });
    expect(parseArgs([]).command).toBe("status");
  });

  it("gives the middle and the slowest time", () => {
    expect(medianAndMax([300, 100, 200])).toEqual({ median: 200, max: 300 });
    expect(medianAndMax([100, 200])).toEqual({ median: 150, max: 200 });
  });
});

describe("takes as WAV", () => {
  const tone = (n: number, value: number) => new Int16Array(n).fill(value);

  it("writes and reads back the same samples", () => {
    const samples = Int16Array.from([0, 1, -1, 32767, -32768]);
    expect(Array.from(readWav(writeWav(samples)) as Int16Array)).toEqual(Array.from(samples));
  });

  it("refuses audio in another format", () => {
    const wav = writeWav(tone(10, 1)) as Buffer;
    wav.writeUInt32LE(44_100, 24);
    expect(() => readWav(wav)).toThrow(/16 kHz/);
    expect(() => readWav(Buffer.from("not audio at all, only some words that are long enough"))).toThrow(/not a WAV/);
  });

  it("builds a long take that is long enough and knows its lines", () => {
    const clips = [
      { id: "a", samples: tone(RATE * 2, 5) },
      { id: "b", samples: tone(RATE * 3, 7) }
    ];
    const joined = joinClips(clips, 10);
    expect(seconds(joined.samples)).toBeGreaterThanOrEqual(10);
    // 2 + 3 + 2 + 3 seconds and three pauses: the fourth clip passes ten seconds.
    expect(joined.ids).toEqual(["a", "b", "a", "b"]);
    expect(TIMING_TAKES.map((t: { seconds: number }) => t.seconds)).toEqual([10, 60, 180]);
  });

  it("tells silence from sound", () => {
    expect(peak(tone(100, 0))).toBe(0);
    expect(peak(tone(100, 16384))).toBe(0.5);
  });
});
