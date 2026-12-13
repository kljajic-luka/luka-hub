#!/usr/bin/env node
/* global console, process */
/**
 * Which size of the project word list helps whisper most (ADR 0061)? Made-up sentences are
 * spoken with `say`, and the hub's own transcriber reads them with 0, 20 and 100 terms from
 * the index of this repository. A false hit is a listed term that nobody said.
 *
 * Two runs on 2026-12-13, both repositories together, as false hits / names heard / word errors:
 *   0 terms: 0 / 138 of 154 / 62    and  0 / 132 of 146 / 58
 *  20 terms: 2 / 134 of 154 / 59    and  0 / 130 of 146 / 55
 * 100 terms: 0 / 141 of 154 / 65    and  0 / 130 of 146 / 62 (and past whisper's 224-token prompt)
 * No size helped in both runs, so the hub sends no word list and the ranking lives only here.
 * Synthetic voices, not Luka's.
 *
 * Build the server first. Usage: node ops/tidy-whisper-words.mjs [repoRoot]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../apps/server/dist/config.js";
import { TidyIndex } from "../apps/server/dist/tidy/tidyIndex.js";
import { parseMarkdown } from "../apps/server/dist/tidy/indexParse.js";
import { WhisperServerTranscriber } from "../apps/server/dist/transcribe.js";

const WITH_NAMES = [
  "Can you check the tidy row component and the prompt tidy file in the worktree?",
  "Open the Antigravity thread and look at the sidebar over Tailscale.",
  "Grok should read the handoff and write the changelogs.",
  "The auto run supervisor needs a retro after the quota wall.",
  "Add it to brain capture, then to the brain review.",
  "The Claude guard and the Codex adapter disagree on the workspace.",
  "Little Rhythm needs a CloudKit sync before the TestFlight build on my iPhone.",
  "Move the live changes feed into the diff review on the MacBook."
];
const WITHOUT_NAMES = [
  "I had a tidy room and a row of boxes on the desk.",
  "We should grab a coffee and talk about the weekend.",
  "My mom is going to Belgrade tomorrow morning, so I will call her tonight.",
  "Please don't forget to pay the electricity bill before Friday.",
  "The picture on the wall looks a little strange from here.",
  "Can you drop the address into a message later today?",
  "It rained all night, and the garden gate was left open.",
  "He handed off the keys and walked to the station.",
  "The tail of the fish was on the kitchen scale.",
  "She planted a new tree next to the shed where we work.",
  "Read me the story about the little fairy again.",
  "The hotel front desk has a side door and a bar.",
  "Our neighbor's dog barked at the mail carrier this morning.",
  "I need to book a dentist appointment for next week."
];
/** How a name is said: "autoRunSupervisor" is three words. */
const TEMPLATES = ["Please open {} and check the last change.", "I think {} is what broke this morning.", "Can we move that into {} before we ship?"];
const VOICES = ["Samantha", "Daniel"];
const SIZES = [0, 20, 100];

/** File extensions, and everyday words an old system word list does not have. */
const PLAIN = new Set(
  "png svg jpg jpeg heic webp gif pdf mp4 wav txt yml yaml json jsonl toml plist css html tsx jsx mjs cjs has app apps mini multi api config auth paid pre newest earlier verified mapped inline demo metadata database checklist".split(" ")
);
const DICTIONARY = new Set(fs.readFileSync("/usr/share/dict/words", "utf8").toLowerCase().split("\n"));
const ENDINGS = [[/s$/, ""], [/es$/, ""], [/ies$/, "y"], [/ied$/, "y"], [/ed$/, ""], [/ed$/, "e"], [/d$/, ""], [/ing$/, ""], [/ing$/, "e"], [/er$/, ""], [/ly$/, ""]];
/** A plural or a verb form of a dictionary word is a dictionary word. */
const known = (word) =>
  DICTIONARY.has(word) || ENDINGS.map(([end, put]) => word.replace(end, put)).some((stem) => stem !== word && stem.length > 2 && DICTIONARY.has(stem));

/** The project's own names (not dictionary words, or a capital inside), by how many files use them. */
function rankedTerms(texts, limit) {
  const seen = new Map();
  for (const text of texts) {
    const inThis = new Set();
    for (const word of text.match(/\b[A-Za-z][A-Za-z0-9]{2,23}\b/g) ?? []) {
      const key = word.toLowerCase();
      // Hashes, run ids and version tags are not words anyone says.
      if (PLAIN.has(key) || /\d.*\d/.test(word) || /^[0-9a-f]{6,}$/.test(key)) continue;
      if (!/[a-z][A-Z]/.test(word) && known(key)) continue;
      const entry = seen.get(key) ?? { files: 0, spellings: new Map() };
      if (!inThis.has(key)) entry.files++;
      inThis.add(key);
      entry.spellings.set(word, (entry.spellings.get(word) ?? 0) + 1);
      seen.set(key, entry);
    }
  }
  return [...seen.entries()]
    .filter(([, e]) => e.files >= 2)
    .sort((a, b) => b[1].files - a[1].files || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([, e]) => [...e.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0]);
}

/** File names, titles and first paragraphs of the indexed files. */
const textsOf = (index) =>
  index.files().map((file) => {
    const name = path.basename(file).replace(/\.[^.]+$/, "");
    if (!file.endsWith(".md")) return name;
    let content = "";
    try {
      content = fs.readFileSync(path.join(index.root, file), "utf8");
    } catch {
      // Tracked but not on disk.
    }
    return [name, ...parseMarkdown(file, content).flatMap((r) => [r.title, r.paragraph])].join("\n");
  });

const repo = path.resolve(process.argv[2] ?? ".");
const config = loadConfig(os.tmpdir());
const work = fs.mkdtempSync(path.join(os.tmpdir(), "tidy-words-"));

const split = (text) =>
  text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
/** "Tidy Row", "tidyrow" and "TidyRow" are one thing. */
const squash = (text) => split(text).join("");
const says = (text, term) => {
  const words = split(text);
  const target = squash(term);
  for (let i = 0; i < words.length; i++) {
    let joined = "";
    for (let j = i; j < words.length && joined.length < target.length; j++) joined += words[j];
    if (joined === target || joined === `${target}s`) return true;
  }
  return false;
};
/** Word edits between what was said and what came out, names compared without their spaces. */
function errors(said, heard) {
  const a = split(said);
  const b = split(heard);
  let row = b.map((_, j) => j + 1);
  row.unshift(0);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

const index = new TidyIndex(repo, path.join(work, "index.sqlite"));
await index.refresh();
const all = rankedTerms(textsOf(index), Math.max(...SIZES));
// Every fifth name of the list, so names inside the first 20 and names far down are both said.
const named = all.filter((_, i) => i % 5 === 1).map((term, i) => TEMPLATES[i % TEMPLATES.length].replace("{}", split(term).join(" ")));

const audio = [];
for (const voice of VOICES) {
  for (const [i, text] of [...WITH_NAMES, ...named, ...WITHOUT_NAMES].entries()) {
    const file = path.join(work, `${voice}-${i}.wav`);
    execFileSync("say", ["-v", voice, "-o", file, "--file-format=WAVE", "--data-format=LEI16@16000", text]);
    audio.push({ text, wav: fs.readFileSync(file) });
  }
}
console.log(`${repo}: ${audio.length} recordings, ${all.length} terms`);
const results = [];
for (const size of SIZES) {
  const terms = all.slice(0, size);
  const prompt = size ? `${config.whisperPrompt} Today we're working on ${terms.join(", ")}.` : config.whisperPrompt;
  const transcriber = new WhisperServerTranscriber({
    bin: config.whisperBin,
    modelPath: config.whisperModel,
    vadModelPath: config.whisperVadModel,
    language: config.whisperLanguage,
    socketPath: path.join(os.tmpdir(), `tidy-words-${process.pid}-${size}.sock`),
    prompt,
    idleMs: 0
  });
  let falseHits = 0;
  let found = 0;
  let spoken = 0;
  let wordErrors = 0;
  let punctuation = 0;
  let ms = 0;
  const invented = [];
  try {
    for (const { text, wav } of audio) {
      const heard = await transcriber.transcribe(wav);
      ms += heard.ms;
      wordErrors += errors(text, heard.text);
      punctuation += (heard.text.match(/[.,?!]/g) ?? []).length;
      // Judged against the whole list, so every size is measured on the same names.
      for (const term of all) {
        const said = says(text, term);
        const got = says(heard.text, term);
        if (said) spoken++;
        if (said && got) found++;
        if (!said && got) {
          falseHits++;
          invented.push(`${term} <- "${text}" -> "${heard.text}"`);
        }
      }
    }
  } finally {
    transcriber.close();
  }
  results.push({ size, falseHits, namesHeard: `${found}/${spoken}`, wordErrors, punctuation, promptChars: prompt.length, meanMs: Math.round(ms / audio.length), invented });
  console.log(JSON.stringify(results.at(-1), null, 2));
}
console.table(results.map((r) => ({ ...r, invented: r.invented.length })));
fs.rmSync(work, { recursive: true, force: true });
