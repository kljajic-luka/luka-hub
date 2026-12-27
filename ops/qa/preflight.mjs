#!/usr/bin/env node
/* global console */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { checkLibrary } from "../research/research.mjs";
import { STATE_GENERATED_MARKER, STATE_ITEM_MAX_CHARS, STATE_ITEMS_DIR, STATE_SECTION_DIRS, stateItemText } from "../../packages/core/src/store/stateMarkdown.ts";

/**
 * Fast repository preflight (engineering audit slice 1):
 * checks the session state (STATE.md and docs/state/), docs/LESSONS.md entry limit,
 * docs/research ledger references, the iPhone app's transport settings (ADR 0072), the
 * one-way count of Calm UI branches (slice 20b) and real mail addresses in this public
 * repository in milliseconds without booting Vitest or TypeScript.
 *
 *   npm run preflight
 *   node ops/qa/preflight.mjs [--root DIR] [--json]
 */

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const STATE_MAX_CHARS = 2400;
export const LESSONS_MAX = 40;
const LESSON_LINE = /^-\s*\d{4}-\d{2}-\d{2}:/;

export function countLessons(text) {
  return text.split(/\r?\n/).filter((l) => LESSON_LINE.test(l.trim())).length;
}

export function checkStateCap(root = ROOT, maxChars = STATE_MAX_CHARS) {
  const file = path.join(root, "STATE.md");
  if (!fs.existsSync(file)) {
    return { id: "state-cap", pass: false, summary: "STATE.md missing", details: [`Missing ${file}`] };
  }
  const text = fs.readFileSync(file, "utf8");
  const len = text.length;
  if (len > maxChars) {
    return {
      id: "state-cap",
      pass: false,
      summary: `STATE.md ${len}/${maxChars} chars (+${len - maxChars} over cap)`,
      details: [`STATE.md is ${len} characters; cap is ${maxChars} (move older Done entries to docs/archive/state-log.md)`]
    };
  }
  return { id: "state-cap", pass: true, summary: `STATE.md ${len}/${maxChars} chars` };
}

/**
 * A generated state (ADR 0068): STATE.md stays a pointer, and every item is one short file in a
 * known folder. Each file is judged alone, so two pull requests that pass can't fail together.
 */
export function checkGeneratedState(root = ROOT) {
  const details = [];
  if (/^## /m.test(fs.readFileSync(path.join(root, "STATE.md"), "utf8"))) {
    details.push(`STATE.md is a pointer and nobody edits it. Restore it (git checkout origin/main -- STATE.md) and put the open item in ${STATE_ITEMS_DIR}/`);
  }
  const dir = path.join(root, STATE_ITEMS_DIR);
  const known = Object.values(STATE_SECTION_DIRS);
  let count = 0;
  for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }) : []) {
    if (entry.isDirectory()) continue;
    const abs = path.join(entry.parentPath, entry.name);
    const rel = path.relative(dir, abs).split(path.sep).join("/");
    const [section, name, ...deeper] = rel.split("/");
    if (!known.includes(section) || !name || deeper.length || !/^[a-z0-9][a-z0-9-]*\.md$/.test(name)) {
      details.push(`${STATE_ITEMS_DIR}/${rel}: not read by anything. Use ${known.map((k) => `${k}/<name>.md`).join(", ")}`);
      continue;
    }
    count += 1;
    const length = stateItemText(fs.readFileSync(abs, "utf8")).length;
    if (length === 0) details.push(`${STATE_ITEMS_DIR}/${rel}: empty. Delete the file when the item is finished`);
    if (length > STATE_ITEM_MAX_CHARS) details.push(`${STATE_ITEMS_DIR}/${rel}: its first paragraph is ${length} characters; the limit is ${STATE_ITEM_MAX_CHARS}. Put the detail below a blank line`);
  }
  return details.length
    ? { id: "state", pass: false, summary: `${details.length} problem(s) in the session state`, details }
    : { id: "state", pass: true, summary: `STATE.md is generated; ${count} open item(s)` };
}

export function checkState(root = ROOT, maxChars = STATE_MAX_CHARS) {
  const file = path.join(root, "STATE.md");
  return fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(STATE_GENERATED_MARKER) ? checkGeneratedState(root) : checkStateCap(root, maxChars);
}

export function checkLessonsCap(root = ROOT, maxLessons = LESSONS_MAX) {
  const file = path.join(root, "docs", "LESSONS.md");
  if (!fs.existsSync(file)) {
    return { id: "lessons-cap", pass: false, summary: "docs/LESSONS.md missing", details: [`Missing ${file}`] };
  }
  const text = fs.readFileSync(file, "utf8");
  const count = countLessons(text);
  if (count > maxLessons) {
    return {
      id: "lessons-cap",
      pass: false,
      summary: `docs/LESSONS.md ${count}/${maxLessons} lessons (+${count - maxLessons} over limit)`,
      details: [`docs/LESSONS.md has ${count} lessons; limit is ${maxLessons} (move oldest to docs/archive/lessons-log.md)`]
    };
  }
  return { id: "lessons-cap", pass: true, summary: `docs/LESSONS.md ${count}/${maxLessons} lessons` };
}

const IOS_DIR = path.join("apps", "ios");
const IOS_SETTINGS = /\.(?:plist|pbxproj|xcconfig|entitlements)$/;
const OPEN_TRANSPORT = /NSAllows(?:LocalNetworking|ArbitraryLoads(?:InWebContent|ForMedia)?)/;

/**
 * The shipped iPhone app never loads plain http (ADR 0072, from the lesson of 2026-12-11):
 * `ops/qa/iphone-sim.mjs` adds the App Transport Security exception to its scratch build only.
 */
export function checkIosTransport(root = ROOT) {
  const dir = path.join(root, IOS_DIR);
  const details = [];
  const files = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }) : [];
  for (const entry of files) {
    if (!entry.isFile() || !IOS_SETTINGS.test(entry.name)) continue;
    const abs = path.join(entry.parentPath, entry.name);
    const hit = fs.readFileSync(abs, "utf8").match(OPEN_TRANSPORT);
    if (!hit) continue;
    details.push(
      `${path.relative(root, abs).split(path.sep).join("/")}: ${hit[0]} lets the shipped app load plain http. Remove it; to check a web change against a plain-http QA hub, run \`node ops/qa/iphone-sim.mjs\`, which adds the key to its scratch build only`
    );
  }
  return details.length
    ? { id: "ios-ats", pass: false, summary: `${details.length} iPhone setting(s) open plain http`, details }
    : { id: "ios-ats", pass: true, summary: "the iPhone app keeps App Transport Security on" };
}

/** The stored ceiling for `checkCalmBranches`, in the repo so a pull request that changes it shows it. */
const CALM_BRANCHES_FILE = path.join("ops", "qa", "calm-branches.json");
const CALM_BRANCH = /\b(?:calmUi|useCalmUi|readCalmUi)\b/g;
const CALM_SOURCE = /\.(?:ts|tsx|mts|js|mjs|jsx|swift|css)$/;
const CALM_NOT_CODE = /^\s*(?:\/\/|\/\*|\*|import\s)/;
const CALM_TEST = /(?:^|\/)(?:test|tests|[A-Za-z]+UITests|node_modules|dist)\/|\.test\.[a-z]+$/;

/** Every place under apps/ outside tests that reads the Calm UI switch, by file. */
export function countCalmBranches(root = ROOT) {
  const dir = path.join(root, "apps");
  const files = {};
  let total = 0;
  for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }) : []) {
    if (!entry.isFile() || !CALM_SOURCE.test(entry.name)) continue;
    const rel = path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    if (CALM_TEST.test(rel)) continue;
    // Imports and comments only name the switch; a branch is code that reads it.
    const code = fs.readFileSync(path.join(root, rel), "utf8").split(/\r?\n/).filter((l) => !CALM_NOT_CODE.test(l));
    const n = code.reduce((sum, l) => sum + (l.match(CALM_BRANCH)?.length ?? 0), 0);
    if (n === 0) continue;
    files[rel] = n;
    total += n;
  }
  return { total, files };
}

/**
 * One way only (Calm slice 20b, ADR 0071): the number of `calmUi` branches in apps/ may fall and
 * never rise. New UI is built on the Calm path, so a pull request that adds a branch fails here.
 * When it falls the check passes and asks for the stored number to follow it down.
 */
export function checkCalmBranches(root = ROOT) {
  const file = path.join(root, CALM_BRANCHES_FILE);
  if (!fs.existsSync(file)) return { id: "calm-ui", pass: false, summary: `${CALM_BRANCHES_FILE} missing`, details: [`Restore ${CALM_BRANCHES_FILE} from origin/main`] };
  const max = JSON.parse(fs.readFileSync(file, "utf8")).max;
  const { total, files } = countCalmBranches(root);
  if (total > max) {
    return {
      id: "calm-ui",
      pass: false,
      summary: `${total} calmUi branches in apps/, ${total - max} over the stored ${max}`,
      details: [
        `Build on the Calm path only: remove the new calmUi / useCalmUi / readCalmUi read and let the Calm layout serve every width it covers (ADR 0071, slice 20b). Don't raise "max" in ${CALM_BRANCHES_FILE}.`,
        ...Object.entries(files).map(([rel, n]) => `${rel}: ${n}`)
      ]
    };
  }
  if (total < max) return { id: "calm-ui", pass: true, summary: `${total} calmUi branches, below the stored ${max}: lower "max" in ${CALM_BRANCHES_FILE} to ${total}` };
  return { id: "calm-ui", pass: true, summary: `${total} calmUi branches in apps/ (stored ${max}, may only fall)` };
}

export function checkLedgerReferences(root = ROOT) {
  const problems = checkLibrary(root);
  if (problems.length > 0) {
    return {
      id: "ledgers",
      pass: false,
      summary: `${problems.length} ledger problem(s)`,
      details: problems
    };
  }
  return { id: "ledgers", pass: true, summary: "research ledgers ok (0 problems)" };
}

// Braces and ")" catch an address built in code, such as name${n} followed by the domain.
const MAIL = "[A-Za-z0-9._%+{})-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}";
/** Domains kept for examples (RFC 2606), so an address there belongs to nobody. */
const MADE_UP_DOMAIN = /(?:^|\.)(?:example\.(?:com|net|org)|example|invalid|localhost|test)$/i;
const IMAGE_SCALE = /@\dx\.(?:png|jpe?g)$/i;
const URL_SIGN_IN = /\/\/(?:[^\s/"'@]*:)?$/;

function looksReal(line, { 0: found, index }) {
  const [name, domain] = found.split("@");
  if (MADE_UP_DOMAIN.test(domain) || IMAGE_SCALE.test(found)) return false;
  if (URL_SIGN_IN.test(line.slice(0, index))) return false; // https://name@host
  return !(name === "git" && line[index + found.length] === ":"); // git@host:owner/repo
}

/**
 * This repository is public, so no file in it holds a real mail address. Reads text files that are
 * tracked or about to be added, not the inside of pictures or archives. The message never repeats
 * the address, because CI logs are public too.
 */
export function checkMailAddresses(root = ROOT) {
  let found = "";
  try {
    found = execFileSync("git", ["grep", "--untracked", "--no-color", "-I", "-z", "-n", "-E", "-e", MAIL], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 ** 2, stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    // Exit 1 is git's "no match". Anything else means nothing was searched.
    if (err.status !== 1) return { id: "mail", pass: false, summary: "could not search for mail addresses", details: [`git grep failed in ${root}: run the check inside a git checkout`] };
  }
  const details = [];
  for (const record of found.split("\n")) {
    const [file, number, line] = record.split("\0");
    if (line === undefined || ![...line.matchAll(new RegExp(MAIL, "g"))].some((m) => looksReal(line, m))) continue;
    details.push(`${file}:${number}: use a made up address at example.com; this repository is public`);
  }
  return details.length
    ? { id: "mail", pass: false, summary: `${details.length} line(s) hold a real-looking mail address`, details }
    : { id: "mail", pass: true, summary: "no real mail address in the files" };
}

export function runPreflight(root = ROOT, opts = {}) {
  const results = [
    checkState(root, opts.stateMaxChars ?? STATE_MAX_CHARS),
    checkLessonsCap(root, opts.lessonsMax ?? LESSONS_MAX),
    checkLedgerReferences(root),
    checkIosTransport(root),
    checkCalmBranches(root),
    checkMailAddresses(root)
  ];
  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  return {
    pass: failed === 0,
    results,
    summary: { passed, failed, skipped: 0, unavailable: 0 }
  };
}

function parse(argv) {
  const o = { root: ROOT, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--root") {
      const val = argv[++i];
      if (!val) throw new Error("--root requires a directory path");
      o.root = path.resolve(val);
    } else if (a === "--json") {
      o.json = true;
    } else if (a === "--help" || a === "-h") {
      o.help = true;
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return o;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let o;
  try {
    o = parse(process.argv.slice(2));
  } catch (err) {
    console.error(`preflight: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
  if (o.help) {
    console.log("Usage: node ops/qa/preflight.mjs [--root DIR] [--json]");
    process.exit(0);
  }
  const out = runPreflight(o.root);
  if (o.json) {
    console.log(JSON.stringify(out, null, 2));
  } else {
    for (const r of out.results) {
      console.log(`${r.pass ? "ok  " : "FAIL"} ${r.id.padEnd(11)} ${r.summary}`);
      if (!r.pass && r.details) for (const d of r.details) console.log(`     ${d}`);
    }
    console.log(
      out.pass
        ? `preflight: ${out.summary.passed} passed, 0 failed`
        : `preflight: FAILED (${out.summary.passed} passed, ${out.summary.failed} failed)`
    );
  }
  process.exit(out.pass ? 0 : 1);
}
