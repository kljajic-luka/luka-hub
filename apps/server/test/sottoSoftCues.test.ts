import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error untyped .mjs
import { TAKEBACKS, TUNING_LINES } from "../../../ops/sotto-golden.mjs";

interface Lines {
  correct: [string, string][];
  keep: string[];
}
interface Spoken {
  correct: { heard: string; want: string }[];
  keep: { heard: string }[];
}

const SOFT = /\b(no|or rather|rather|actually|sorry|wait|i meant?|make that|scratch that|not)\b/i;
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as Lines;
const said = (lines: Lines) => [...lines.correct.map(([line]) => line), ...lines.keep];
const heard = (file: string) => {
  const lines = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../ops/sotto", file), "utf8")) as Spoken;
  return { lines, said: [...lines.correct, ...lines.keep].map((line) => line.heard) };
};
const model = fs.readFileSync(path.resolve(__dirname, "../../../apps/sotto/Sources/SottoModels/TakeBackModel.swift"), "utf8");
const swift = (file: string) => fs.readFileSync(path.resolve(__dirname, "../../../apps/sotto", file), "utf8");
const shown = (name: string) => [...model.split(`static let ${name}`)[1].split('""")')[0].matchAll(/^ {4}(.+) -> (.+)$/gm)].map((m) => ({ line: m[1], answer: m[2] }));
/** What the model is shown: its own version of a line, and the words it would take out. */
const rewrites = shown("rewrites");
const examples = shown("picks");

const bare = (line: string) => line.toLowerCase().replaceAll("’", "'").match(/[a-z0-9']+/g) ?? [];
/** Two lines are the same one, or nearly: five words in a row are in both. */
const near = (a: string, b: string) => {
  const [one, other] = [bare(a), ` ${bare(b).join(" ")} `];
  if (one.length < 5) return ` ${one.join(" ")} ` === other;
  return one.some((_, i) => i + 5 <= one.length && other.includes(` ${one.slice(i, i + 5).join(" ")} `));
};
/** Every line of his that a Swift file quotes, in a test, a rule or a comment over several lines. */
const quoted = (source: string) => [...source.replace(/\n\s*\/\/\/?/g, "").matchAll(/"([^"\n]+)"/g)].map((m) => m[1]).filter((line) => SOFT.test(line));

describe("Sotto's soft cues (ADR 0086 decision 5)", () => {
  const [hard, soft, second] = (TAKEBACKS as string[]).map(read);
  const tuning = read(TUNING_LINES as string);

  it("scores the 40 lines of slice 08, 60 with a soft cue and the 70 of the second set", () => {
    expect([hard.correct.length, hard.keep.length]).toEqual([20, 20]);
    expect([soft.correct.length, soft.keep.length]).toEqual([30, 30]);
    expect(new Set(said(soft)).size).toBe(60);
    expect([second.correct.length, second.keep.length]).toEqual([30, 40]);
    expect(new Set([...said(soft), ...said(second)]).size).toBe(130);
    for (const line of [...said(soft), ...said(second)]) expect(line).toMatch(SOFT);
  });

  it("covers every cue on both sides", () => {
    for (const cue of ["actually", "sorry", "wait", "rather", "i meant", "make that"]) {
      const holds = (line: string) => line.toLowerCase().includes(cue);
      expect(soft.correct.filter(([line]) => holds(line)).length, cue).toBeGreaterThanOrEqual(3);
      expect(soft.keep.filter(holds).length, cue).toBeGreaterThanOrEqual(2);
    }
  });

  it("never tunes on a line it scores with", () => {
    const seen = new Set([...said(tuning), ...[...examples, ...rewrites].map((example) => example.line)]);
    const shared = (lines: string[], with_ = seen) => lines.filter((line) => [...with_].some((other) => near(line, other)));
    expect(shared(said(soft))).toEqual([]);
    expect(shared(said(second))).toEqual([]);
    // The held-back half is never printed: a count says enough.
    // The spoken lines were written blind by another agent, so a few share an everyday phrase of
    // five words with an older typed line. None is the same line, and no held-back line is near
    // one of the spoken lines to tune on or one the model is shown.
    const spoken = new Set(heard("spoken-tuning.json").said);
    expect(shared(heard("spoken-held.json").said, new Set([...spoken, ...[...examples, ...rewrites].map((example) => example.line)])).length).toBe(0);
    expect(shared(heard("spoken-held.json").said).length).toBeLessThanOrEqual(1);
    expect(heard("spoken-held.json").said.filter((line) => seen.has(line)).length).toBe(0);
    expect(shared([...said(soft), ...said(second)], spoken).length).toBeLessThanOrEqual(2);
    expect([...said(hard), ...said(soft), ...said(second)].filter((line) => spoken.has(line))).toEqual([]);
    // Other rules answered for the 40 lines of slice 08, so there only the same line counts.
    expect(said(hard).filter((line) => seen.has(line))).toEqual([]);
    // Planted: a scoring line that found its way into the examples or the tuning file.
    seen.add(soft.keep[0]);
    expect(shared(said(soft))).toEqual([soft.keep[0]]);
  });

  it("holds back half of the spoken lines, each with what was heard and what should land", () => {
    for (const file of ["spoken-tuning.json", "spoken-held.json"]) {
      const { lines } = heard(file);
      expect([lines.correct.length, lines.keep.length], file).toEqual([20, 20]);
      expect(lines.correct.every((line) => line.heard && line.want && line.want.length < line.heard.length), file).toBe(true);
      expect(lines.keep.every((line) => line.heard), file).toBe(true);
    }
    expect(new Set([...heard("spoken-tuning.json").said, ...heard("spoken-held.json").said]).size).toBe(80);
  });

  it("keeps the scoring lines out of the rules and their tests", () => {
    const rules = ["Sources/SottoCore/SoftCue.swift", "Tests/SottoCoreTests/SoftCueTests.swift"].map(swift);
    const lent = (sources: string[], scoring = [...said(soft), ...said(second)]) => {
      const lines = sources.flatMap(quoted);
      return scoring.filter((line) => lines.some((other) => near(line, other)));
    };
    expect(rules.map((source) => quoted(source).length > 5)).toEqual([true, true]);
    expect(lent(rules)).toEqual([]);
    expect(lent(rules, heard("spoken-held.json").said).length).toBe(0);
    expect(rules.some((source) => /golden-soft-cues/.test(source))).toBe(false);
    // Planted: the shortened scoring line the review found in a comment and in a test.
    expect(lent([...rules, '// "I\n      // can\'t come, sorry, I have a wedding"'])).toEqual(["I can't come on Saturday, sorry, I have a wedding."]);
  });

  it("shows the model about as many plain uses as corrections", () => {
    for (const [shownLines, plain] of [
      [examples, examples.filter((example) => example.answer === "nothing").length],
      [rewrites, rewrites.filter((example) => example.answer === example.line).length]
    ] as const) {
      expect(shownLines.length).toBeGreaterThanOrEqual(12);
      expect(plain * 10).toBeGreaterThanOrEqual(shownLines.length * 3);
      expect(plain * 2).toBeLessThanOrEqual(shownLines.length + 1);
      for (const { line } of shownLines) expect(line).toMatch(SOFT);
    }
  });

  it("writes nothing he said to a log", () => {
    const logs = (source: string) => /\b(print|NSLog|os_log|Logger|debugPrint|dump)\s*\(/.test(source);
    expect(logs(model)).toBe(false);
    expect(logs(model.replace("output.yield(current)", "print(current); output.yield(current)"))).toBe(true);
  });
});
