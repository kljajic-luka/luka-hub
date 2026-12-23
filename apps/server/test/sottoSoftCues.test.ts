import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error untyped .mjs
import { TAKEBACKS, TUNING_LINES } from "../../../ops/sotto-golden.mjs";

interface Lines {
  correct: [string, string][];
  keep: string[];
}

const SOFT = /\b(or rather|rather|actually|sorry|wait|i meant|make that)\b/i;
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as Lines;
const said = (lines: Lines) => [...lines.correct.map(([line]) => line), ...lines.keep];
const model = fs.readFileSync(path.resolve(__dirname, "../../../apps/sotto/Sources/SottoModels/TakeBackModel.swift"), "utf8");
const examples = [...model.split("static let softCues")[1].matchAll(/^ {4}(.+) -> (.+)$/gm)].map((m) => ({ line: m[1], answer: m[2] }));

describe("Sotto's soft cues (ADR 0086 decision 5)", () => {
  const [hard, soft] = (TAKEBACKS as string[]).map(read);
  const tuning = read(TUNING_LINES as string);

  it("scores the 40 lines of slice 08 and 60 with a soft cue", () => {
    expect([hard.correct.length, hard.keep.length]).toEqual([20, 20]);
    expect([soft.correct.length, soft.keep.length]).toEqual([30, 30]);
    expect(new Set(said(soft)).size).toBe(60);
    for (const line of said(soft)) expect(line).toMatch(SOFT);
  });

  it("covers every cue on both sides", () => {
    for (const cue of ["actually", "sorry", "wait", "rather", "i meant", "make that"]) {
      const holds = (line: string) => line.toLowerCase().includes(cue);
      expect(soft.correct.filter(([line]) => holds(line)).length, cue).toBeGreaterThanOrEqual(3);
      expect(soft.keep.filter(holds).length, cue).toBeGreaterThanOrEqual(2);
    }
  });

  it("never tunes on a line it scores with", () => {
    const seen = new Set([...said(tuning), ...examples.map((example) => example.line)]);
    const shared = (lines: Lines) => said(lines).filter((line) => seen.has(line));
    expect(shared(soft)).toEqual([]);
    expect(shared(hard)).toEqual([]);
    // Planted: a scoring line that found its way into the examples or the tuning file.
    seen.add(soft.keep[0]);
    expect(shared(soft)).toEqual([soft.keep[0]]);
  });

  it("gives the model as many plain uses as corrections", () => {
    const plain = examples.filter((example) => example.answer === "nothing").length;
    expect(examples.length).toBeGreaterThanOrEqual(12);
    expect(plain * 2).toBe(examples.length);
    for (const { line } of examples) expect(line).toMatch(SOFT);
  });

  it("writes nothing he said to a log", () => {
    const logs = (source: string) => /\b(print|NSLog|os_log|Logger|debugPrint|dump)\s*\(/.test(source);
    expect(logs(model)).toBe(false);
    expect(logs(model.replace("output.yield(current)", "print(current); output.yield(current)"))).toBe(true);
  });
});
