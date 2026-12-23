#!/usr/bin/env node
/* global console */
/**
 * Scores the words he takes back (ADR 0087) on a built Sotto, with the model on this Mac.
 *
 * The spoken sets are made-up lines said by the Mac's own voices and written down by Sotto's
 * speech model. It puts a "?" and a new sentence where a typed line has a comma, which typed
 * lines never showed, so these are the lines that count.
 *
 *   node ops/sotto/spoken.mjs record <lines.json>   say every line, write what was heard into the file
 *   node ops/sotto/spoken.mjs split <lines.json>    half to spoken-tuning.json, half to spoken-held.json
 *   node ops/sotto/spoken.mjs score <set.json> [--audio] [--show] [--gate] [--bin <Sotto>]
 *                                                   run a set through the take-backs. --audio says
 *                                                   and hears a spoken set again first. --gate fails
 *                                                   below 9 in 10 corrections or on a changed plain line
 *
 * A spoken file holds {"correct": [{say, voice, rate, heard, want}], "keep": [{say, voice, rate, heard}]}.
 * "say" is the text given to `say`, "heard" what the speech model wrote, "want" what should land.
 * The typed sets, {"correct": [[line, want]], "keep": [line]}, are scored the same way.
 * Tune on spoken-tuning.json only. spoken-held.json is the score: never read it line by line and
 * never use --show on it. The default binary is the installed app. No recording is kept.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const TUNING = path.join(here, "spoken-tuning.json");
export const HELD = path.join(here, "spoken-held.json");
const INSTALLED = "/Applications/Sotto.app/Contents/MacOS/Sotto";

/** The words and the last mark: commas and capitals are the speech model's, not his. */
export function said(text) {
  const words = text.toLowerCase().replaceAll("’", "'").split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  return `${words.join(" ")}${text.trim().match(/[.?!]$/)?.[0] ?? ""}`;
}

/** The same order on every run, so the held-back half stays the same half. */
export function halves(lines, seed = 12) {
  let state = seed;
  const next = () => (state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  const order = lines.map((line) => [next(), line]).sort((a, b) => a[0] - b[0]).map((pair) => pair[1]);
  return [order.slice(0, Math.ceil(order.length / 2)), order.slice(Math.ceil(order.length / 2))];
}

export function tally(set, landed) {
  const correct = set.correct.map((line, at) => said(landed[at]) === said(line.want));
  const keep = set.keep.map((line, at) => landed[set.correct.length + at] === line.heard);
  return { right: correct.filter(Boolean).length, of: correct.length, unchanged: keep.filter(Boolean).length, plainLines: keep.length, correct, keep };
}

function hear(lines, bin) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "sotto-spoken-"));
  try {
    const files = lines.map((line, at) => {
      const aiff = path.join(work, `${at}.aiff`);
      const wav = path.join(work, `${at}.wav`);
      const spoken = spawnSync("/usr/bin/say", ["-v", line.voice, "-r", String(line.rate ?? 180), "-o", aiff, line.say]);
      if (spoken.status !== 0) throw new Error(`say could not speak line ${at + 1} with the voice ${line.voice}.`);
      spawnSync("/usr/bin/afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", aiff, wav]);
      return wav;
    });
    const out = spawnSync(bin, ["--transcribe", ...files], { encoding: "utf8", timeout: 600_000 });
    const heard = new Map(out.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.path).map((line) => [line.path, line.text]));
    return files.map((file) => {
      if (typeof heard.get(file) !== "string") throw new Error("The speech model did not answer for every line.");
      return heard.get(file);
    });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function takeBacks(texts, bin) {
  const input = texts.map((text) => JSON.stringify({ text })).join("\n");
  const out = spawnSync(bin, ["--takeback"], { input: `${input}\n`, encoding: "utf8", timeout: 1_800_000 });
  const lines = out.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  if (lines.length !== texts.length) throw new Error("This Sotto build has no --takeback mode, or it stopped early.");
  return lines;
}

/** A set in either form, as spoken lines. */
export function read(file) {
  const set = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(set.correct?.[0])) return set;
  return { correct: set.correct.map(([heard, want]) => ({ heard, want })), keep: set.keep.map((heard) => ({ heard })) };
}

/** Counts and times only, unless `show` asks for the lines that missed. */
export function score(file, { bin = INSTALLED, audio = false, show = false } = {}) {
  const set = read(file);
  const all = [...set.correct, ...set.keep];
  let texts = all.map((line) => line.heard);
  let heardAnew;
  if (audio) {
    const fresh = hear(all, bin);
    heardAnew = fresh.filter((text, at) => text !== texts[at]).length;
    texts = fresh;
  }
  const answers = takeBacks(texts, bin);
  const result = tally({ correct: set.correct, keep: set.keep.map((line, at) => ({ ...line, heard: texts[set.correct.length + at] })) }, answers.map((line) => line.landed));
  const misses = all.flatMap((line, at) => {
    const good = at < set.correct.length ? result.correct[at] : result.keep[at - set.correct.length];
    return good || !show ? [] : [`miss  ${texts[at]}\n   -> ${answers[at].landed}${line.want ? `\n want ${line.want}` : ""}`];
  });
  const waits = answers.filter((line) => line.asked).map((line) => line.ms).sort((a, b) => a - b);
  return {
    right: result.right, of: result.of, unchanged: result.unchanged, plainLines: result.plainLines, asked: waits.length,
    medianMs: waits[Math.floor(waits.length / 2)] ?? 0, maxMs: waits.at(-1) ?? 0, ...(audio ? { heardAnew } : {}), misses
  };
}

/** His bar: 9 in 10 corrections right, and no plain line changed. */
export function reaches(result) {
  return result.right >= Math.ceil(result.of * 0.9) && result.unchanged === result.plainLines;
}

function main(args) {
  const [command, file] = args;
  const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const bin = flag("--bin") ?? INSTALLED;
  if (!file || !fs.existsSync(file)) throw new Error("Usage: spoken.mjs record|split|score <file.json>");
  if (command === "score") {
    const { misses, ...result } = score(file, { bin, audio: args.includes("--audio"), show: args.includes("--show") });
    for (const miss of misses) console.log(miss);
    console.log(JSON.stringify(result));
    if (args.includes("--gate") && !reaches(result)) process.exitCode = 1;
    return;
  }
  const set = JSON.parse(fs.readFileSync(file, "utf8"));
  const all = [...set.correct, ...set.keep];
  if (command === "record") {
    hear(all, bin).forEach((text, at) => (all[at].heard = text));
    fs.writeFileSync(file, `${JSON.stringify(set, null, 2)}\n`);
    console.log(`${all.length} lines heard.`);
  } else if (command === "split") {
    if (set.correct.some((line) => !line.heard || !line.want) || set.keep.some((line) => !line.heard)) throw new Error("Every line needs what was heard, and every correction what should land.");
    const [tuneCorrect, heldCorrect] = halves(set.correct);
    const [tuneKeep, heldKeep] = halves(set.keep);
    const about = "Made-up lines, said by the Mac's voices and written down by Sotto's speech model (ops/sotto/spoken.mjs).";
    fs.writeFileSync(TUNING, `${JSON.stringify({ about: `${about} The half to tune on.`, correct: tuneCorrect, keep: tuneKeep }, null, 2)}\n`);
    fs.writeFileSync(HELD, `${JSON.stringify({ about: `${about} The half that scores. Never tune on it and never read it line by line.`, correct: heldCorrect, keep: heldKeep }, null, 2)}\n`);
    console.log(`${tuneCorrect.length} + ${tuneKeep.length} lines to tune on, ${heldCorrect.length} + ${heldKeep.length} held back.`);
  } else {
    throw new Error("Usage: spoken.mjs record|split|score <file.json>");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
