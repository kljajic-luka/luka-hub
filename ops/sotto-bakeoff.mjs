#!/usr/bin/env node
/* global console, process */
/**
 * Sotto's speech model bake-off and the hearing test for the name (ADR 0083, slice 01).
 *
 *   node ops/sotto-bakeoff.mjs record [--only id,id] [--redo]   read the sheet aloud, one WAV a line
 *   node ops/sotto-bakeoff.mjs status                           what is recorded and measured
 *   node ops/sotto-bakeoff.mjs run [--models id,id] [--only id] every model reads every take
 *   node ops/sotto-bakeoff.mjs table                            the table Luka picks from
 *   node ops/sotto-bakeoff.mjs accept [--models id] [--to file] hand the measured spellings to the app
 *
 * Recordings and what the models wrote stay in `.hub/sotto-bakeoff/` of the main checkout
 * (`--dir` names another folder). This script prints counts and times only. The spellings and
 * the words each model got wrong go to `detail.md` in that folder, for Luka to open on the Mac.
 *
 * Build the server first (`npm run build`): the whisper rows use the hub's own transcriber.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NAME, SHEET, TERMS, TIMING_TAKES } from "./sotto/sheet.mjs";
import { medianAndMax, namePasses, normalizeWords, oneWordSpellings, scoreModel, wordErrors } from "./sotto/score.mjs";
import { joinClips, peak, readWav, seconds, writeWav } from "./sotto/wav.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

/** The main checkout's `.hub`, also when this runs from a worktree. */
function defaultDir() {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: here, encoding: "utf8" }).trim();
  return path.join(path.dirname(common), ".hub", "sotto-bakeoff");
}

export function parseArgs(argv) {
  const [command = "status", ...rest] = argv;
  const flag = (name) => {
    const at = rest.indexOf(name);
    return at >= 0 ? rest[at + 1] : undefined;
  };
  const list = (name) => flag(name)?.split(",").map((s) => s.trim()).filter(Boolean);
  return { command, dir: flag("--dir"), only: list("--only"), models: list("--models"), redo: rest.includes("--redo"), repeats: Number(flag("--repeats") ?? 3), to: flag("--to") };
}

const clipPath = (dir, id) => path.join(dir, "takes", `${id}.wav`);
const resultPath = (dir, id) => path.join(dir, "results", `${id}.json`);
const recorded = (dir) => SHEET.filter((line) => fs.existsSync(clipPath(dir, line.id)));

function record(dir, { only, redo }) {
  const bin = path.join(dir, "bin", "sotto-record");
  const source = path.join(here, "sotto", "record.swift");
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.mkdirSync(path.join(dir, "takes"), { recursive: true });
  if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(source).mtimeMs) {
    console.log("Building the recorder...");
    execFileSync("/usr/bin/swiftc", ["-O", "-suppress-warnings", "-o", bin, source], { stdio: "inherit" });
  }
  const sheet = path.join(dir, "sheet.json");
  fs.writeFileSync(sheet, JSON.stringify(SHEET.map(({ id, title, text }) => ({ id, title, text }))));
  const args = [sheet, path.join(dir, "takes")];
  if (only) args.push("--only", only.join(","));
  if (redo) args.push("--redo");
  process.exitCode = spawnSync(bin, args, { stdio: "inherit" }).status ?? 1;
}

/** The long takes of the timing table, made from the recorded technical lines. */
function timingTakes(dir) {
  const clips = SHEET.filter((line) => line.kind === "tech" && fs.existsSync(clipPath(dir, line.id))).map((line) => ({
    id: line.id,
    samples: readWav(fs.readFileSync(clipPath(dir, line.id)))
  }));
  if (!clips.length) return [];
  return TIMING_TAKES.map((take) => {
    const joined = joinClips(clips, take.seconds);
    return { id: take.id, wav: writeWav(joined.samples), seconds: seconds(joined.samples), ids: joined.ids };
  });
}

const rssMb = (pid) => {
  if (!pid) return null;
  const out = spawnSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
  return out ? Math.round(Number(out) / 1024) : null;
};

async function run(dir, { only, models: wanted, repeats }) {
  const { MODELS } = await import("./sotto/models.mjs");
  const lines = recorded(dir).filter((line) => !only || only.includes(line.id));
  if (!lines.length) throw new Error("No takes recorded yet. Run: node ops/sotto-bakeoff.mjs record");
  const long = only ? [] : timingTakes(dir);
  fs.mkdirSync(path.join(dir, "results"), { recursive: true });
  const byId = new Map(SHEET.map((line) => [line.id, line]));
  for (const model of MODELS.filter((m) => !wanted || wanted.includes(m.id))) {
    const missing = model.missing();
    if (missing) {
      console.log(`${model.id}: skipped, ${missing}`);
      continue;
    }
    const started = Date.now();
    let engine;
    try {
      engine = await model.open();
    } catch (error) {
      console.log(`${model.id}: FAILED to open: ${error.message}`);
      continue;
    }
    const result = { id: model.id, label: model.label, when: new Date().toISOString(), loadMs: Date.now() - started, lines: {}, timing: {}, failures: 0 };
    try {
      const first = fs.readFileSync(clipPath(dir, lines[0].id));
      // The key holds the model open, so the first read after loading is not what a take costs.
      await engine.transcribe(first, clipPath(dir, lines[0].id));
      for (const line of lines) {
        const file = clipPath(dir, line.id);
        const wav = fs.readFileSync(file);
        const t = Date.now();
        try {
          const text = await engine.transcribe(wav, file);
          result.lines[line.id] = { text, ms: Date.now() - t, seconds: seconds(readWav(wav)) };
        } catch (error) {
          result.failures++;
          console.log(`${model.id}: ${line.id} failed: ${error.message}`);
        }
      }
      for (const take of long) {
        const file = path.join(dir, "takes", `${take.id}.wav`);
        fs.writeFileSync(file, take.wav);
        const ms = [];
        let text = "";
        for (let i = 0; i < repeats; i++) {
          const t = Date.now();
          try {
            text = await engine.transcribe(take.wav, file);
            ms.push(Date.now() - t);
          } catch (error) {
            result.failures++;
            console.log(`${model.id}: ${take.id} failed: ${error.message}`);
          }
        }
        const ref = normalizeWords(take.ids.map((id) => byId.get(id).text).join(" "), TERMS);
        result.timing[take.id] = { seconds: take.seconds, ms, refWords: ref.length, wordErrors: wordErrors(ref, normalizeWords(text, TERMS)) };
      }
      result.rssMb = rssMb(engine.pid());
    } finally {
      await engine.close();
    }
    fs.writeFileSync(resultPath(dir, model.id), JSON.stringify(result, null, 2));
    console.log(`${model.id}: ${Object.keys(result.lines).length} lines, ${Object.keys(result.timing).length} long takes, ${result.failures} failures`);
  }
}

const secs = (ms) => (Number.isFinite(ms) ? (ms / 1000).toFixed(2) : "n/a");
const share = (n, of) => (of ? `${n}/${of}` : "n/a");

/** One row of numbers per measured model. Nothing a model wrote is in it. */
export function tableRows(results, find) {
  return results.map((result) => {
    const strict = scoreModel(SHEET, result.lines, { name: NAME, terms: TERMS, accept: [NAME], find });
    // "Soot" is the mascot. A model that writes the name that way cannot tell the two apart.
    const spellings = oneWordSpellings(strict.spellings).filter((s) => s !== "soot");
    const tuned = scoreModel(SHEET, result.lines, { name: NAME, terms: TERMS, accept: [NAME, ...spellings], find });
    const time = (id) => {
      const take = result.timing?.[id];
      if (!take?.ms?.length) return "n/a";
      const { median, max } = medianAndMax(take.ms);
      return `${secs(median)} / ${secs(max)}`;
    };
    const shortMs = medianAndMax(Object.values(result.lines).map((l) => l.ms));
    const longErrors = Object.values(result.timing ?? {}).reduce((a, t) => ({ e: a.e + t.wordErrors, n: a.n + t.refWords }), { e: 0, n: 0 });
    return {
      id: result.id,
      label: result.label,
      short: `${secs(shortMs.median)} / ${secs(shortMs.max)}`,
      t10: time("long-010"),
      t60: time("long-060"),
      t180: time("long-180"),
      wordErrors: strict.refWords ? `${strict.wordErrors}/${strict.refWords} (${((100 * strict.wordErrors) / strict.refWords).toFixed(1)}%)` : "n/a",
      longWordErrors: longErrors.n ? `${((100 * longErrors.e) / longErrors.n).toFixed(1)}%` : "n/a",
      terms: share(strict.termsHit, strict.termsOf),
      name: `${share(strict.nameHits, strict.nameOf)}, false ${share(strict.falseHits, strict.falseOf)}`,
      nameTuned: `${share(tuned.nameHits, tuned.nameOf)}, false ${share(tuned.falseHits, tuned.falseOf)}`,
      openers: share(tuned.openerHits, tuned.openerOf),
      spellings: Object.keys(strict.spellings).length,
      pass: namePasses(strict) ? "yes" : namePasses(tuned) ? "with spellings" : "no",
      memory: result.rssMb ? `${result.rssMb} MB` : "n/a",
      missing: strict.missing,
      failures: result.failures ?? 0,
      detail: { spellings: strict.spellings, accepted: [NAME.toLowerCase(), ...spellings] }
    };
  });
}

function loadResults(dir) {
  const folder = path.join(dir, "results");
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(fs.readFileSync(path.join(folder, f), "utf8")));
}

export function markdownTable(rows) {
  const head = ["Model", "Short take s (median / slowest)", "10 s take", "60 s take", "180 s take", "Word errors", "Long take errors", "Terms right", "Name, strict", "Name, with its spellings", "\"So, to\" read as the name", "Spellings", "Name passes", "Memory", "Lines missing", "Failures"];
  const body = rows.map((r) => [r.label, r.short, r.t10, r.t60, r.t180, r.wordErrors, r.longWordErrors, r.terms, r.name, r.nameTuned, r.openers, r.spellings, r.pass, r.memory, r.missing, r.failures]);
  return [head, head.map(() => "---"), ...body].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
}

/**
 * The app's own rule for "this text holds a direction", asked of this checkout's build, so the
 * table counts with the code the key runs. Null when no build answers: an older build would
 * open the menu bar app instead, so it gets five seconds and is then stopped.
 */
async function appNameRule() {
  const { sottoBinary } = await import("./sotto/models.mjs");
  const bin = sottoBinary();
  if (!bin) return null;
  const known = new Map();
  const find = (text, accept) => {
    const key = JSON.stringify([text, accept]);
    if (!known.has(key)) {
      const out = spawnSync(bin, ["--split"], { input: `${JSON.stringify({ text, spellings: accept })}\n`, encoding: "utf8", timeout: 5000 });
      const count = out.status === 0 ? JSON.parse(out.stdout.split("\n")[0] || "{}").directions : undefined;
      if (!Number.isInteger(count)) throw new Error("This Sotto build has no split mode.");
      known.set(key, count > 0);
    }
    return known.get(key);
  };
  try {
    find(`${NAME}, check.`, [NAME]);
  } catch {
    return null;
  }
  return find;
}

async function table(dir) {
  const results = loadResults(dir);
  if (!results.length) throw new Error("Nothing measured yet. Run: node ops/sotto-bakeoff.mjs run");
  const find = await appNameRule();
  const rows = tableRows(results, find ?? undefined);
  console.log(markdownTable(rows));
  console.log(find ? "\nThe name is counted with the app's own rule (this checkout's build)." : "\nSotto is not built here, so the name is counted with the script's simple rule: node ops/build-sotto-app.mjs");
  const detail = ["# Sotto bake-off detail (stays on this Mac)", ""];
  for (const [i, result] of results.entries()) {
    detail.push(`## ${result.label}`, "", `Accepted spellings: ${rows[i].detail.accepted.join(", ")}`, "", "Name written as: " + Object.entries(rows[i].detail.spellings).map(([s, n]) => `${s} ×${n}`).join(", "), "");
    for (const line of SHEET) {
      const got = result.lines[line.id];
      if (got && normalizeWords(got.text, TERMS).join(" ") !== normalizeWords(line.text, TERMS).join(" ")) detail.push(`- ${line.id}: ${got.text}`);
    }
    detail.push("");
  }
  fs.writeFileSync(path.join(dir, "detail.md"), detail.join("\n"));
  console.log(`\nSpellings and the lines each model got wrong: ${path.join(dir, "detail.md")} (local only)`);
}

/**
 * What `accept` writes for the app: the one-word spellings a model wrote the name with, one per
 * line. Null when that model does not pass with them, so a failed hearing test tunes nothing.
 */
export function spellingsFile(row) {
  if (row.pass === "no") return null;
  const spellings = row.detail.accepted.filter((s) => s !== NAME.toLowerCase());
  return ["# How this Mac's speech model writes the name, measured by the hearing test.", "# Written by: npm run sotto:bakeoff -- accept. It stays on this Mac.", ...spellings, ""].join("\n");
}

/** Where the app reads the spellings from. */
const appSpellings = () => path.join(os.homedir(), "Library", "Application Support", "Sotto", "name-spellings.txt");

/** Hands the measured spellings to the app. Prints how many, never which. */
async function accept(dir, { models: wanted, to }) {
  const { MODELS } = await import("./sotto/models.mjs");
  const results = loadResults(dir);
  const id = wanted?.[0] ?? MODELS[0].id;
  const at = results.findIndex((r) => r.id === id);
  if (at < 0) throw new Error(`"${id}" is not measured yet. Run: node ops/sotto-bakeoff.mjs run --models ${id}`);
  const row = tableRows(results, (await appNameRule()) ?? undefined)[at];
  const text = spellingsFile(row);
  if (text === null) throw new Error(`The name does not pass for ${row.label} (${row.nameTuned} with its spellings, openers ${row.openers}), so nothing was written.`);
  const file = path.resolve(to ?? appSpellings());
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  console.log(`${row.label}: ${row.detail.accepted.length - 1} measured spelling(s) written for the app, beside the name itself: ${file} (local only)`);
}

function status(dir) {
  const have = recorded(dir);
  const kinds = ["tech", "direction", "mention", "near", "opener"];
  console.log(`Folder: ${dir}`);
  console.log(`Recorded: ${have.length}/${SHEET.length} (${kinds.map((k) => `${k} ${have.filter((l) => l.kind === k).length}/${SHEET.filter((l) => l.kind === k).length}`).join(", ")})`);
  const quiet = have.filter((line) => peak(readWav(fs.readFileSync(clipPath(dir, line.id)))) < 0.02).map((l) => l.id);
  if (quiet.length) console.log(`Very quiet takes: ${quiet.join(", ")}`);
  console.log(`Measured models: ${loadResults(dir).map((r) => r.id).join(", ") || "none"}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const dir = path.resolve(args.dir ?? defaultDir());
  try {
    if (args.command === "record") record(dir, args);
    else if (args.command === "run") await run(dir, args);
    else if (args.command === "table") await table(dir);
    else if (args.command === "accept") await accept(dir, args);
    else if (args.command === "status") status(dir);
    else throw new Error(`Unknown command "${args.command}". Use record, status, run, table or accept.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
