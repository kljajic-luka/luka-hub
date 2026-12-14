#!/usr/bin/env node
/* global console */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { checkLibrary } from "../research/research.mjs";

/**
 * Fast repository preflight (engineering audit slice 1):
 * checks the STATE.md character cap, docs/LESSONS.md entry limit, and
 * docs/research ledger references in milliseconds without booting Vitest or TypeScript.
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

export function runPreflight(root = ROOT, opts = {}) {
  const results = [
    checkStateCap(root, opts.stateMaxChars ?? STATE_MAX_CHARS),
    checkLessonsCap(root, opts.lessonsMax ?? LESSONS_MAX),
    checkLedgerReferences(root)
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
