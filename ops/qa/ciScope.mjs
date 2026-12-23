#!/usr/bin/env node
/* global console */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * Which CI path a change takes (engineering audit slice 4, ADR 0069).
 *
 * `docs`: every changed file is a document. CI runs preflight, typecheck and all tests, and skips
 * lint, build and craft, because none of those three reads a document. `sotto`: every changed file
 * is Sotto's own or a document, and at least one is Sotto's. CI runs everything but build and craft,
 * because neither loads a Swift source, a Sotto test or a Sotto tool. `full`: everything.
 *
 * This is a fixed list, not the affected-check selection in `affected.mjs`, which is still in
 * observation. Anything the list does not name, an empty change and any error mean `full`.
 *
 *   node ops/qa/ciScope.mjs          compares HEAD with its first parent, as CI checks it out
 *   node ops/qa/ciScope.mjs BASE     compares HEAD with where it left BASE; commit first
 */

/** Text, pictures and archived reports under docs/, and the two root files that only people read. */
const DOCUMENT = /^(?:docs\/.+\.(?:md|png|jpe?g|gif|webp|pdf|gz)|README\.md|STATE\.md)$/;
/** Instructions that agents run on, wherever they are. */
const INSTRUCTIONS = /(?:^|\/)(?:AGENTS|CLAUDE|GEMINI|SKILL)(?:\.local)?\.md$/i;

export const isDocument = (file) => DOCUMENT.test(file) && !INSTRUCTIONS.test(file);

/** The Sotto Swift package, the tests that guard it and its own tools. Nothing the web app is built from. */
const SOTTO = /^(?:apps\/sotto\/|apps\/server\/test\/sotto[^/]*\.test\.ts$|ops\/sotto\/|ops\/sotto-[^/]+\.mjs$|ops\/build-sotto-app\.mjs$)/;
const MANIFEST = /(?:^|\/)(?:package(?:-lock)?\.json|tsconfig[^/]*\.json)$/;

export const isSotto = (file) => SOTTO.test(file) && !INSTRUCTIONS.test(file) && !MANIFEST.test(file);

export function ciScope(files) {
  if (files.length === 0) return { scope: "full", why: "no changed files found" };
  const other = files.find((f) => !isDocument(f) && !isSotto(f));
  if (other) return { scope: "full", why: `${other} is not a document or one of Sotto's files` };
  return files.every(isDocument) ? { scope: "docs", why: `${files.length} document(s), nothing else` } : { scope: "sotto", why: `${files.length} file(s), all Sotto's or documents` };
}

/** A rename counts twice, so a script that becomes a document is not only a document. */
export function changedSince(base, cwd) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 32 * 1024 ** 2, stdio: ["ignore", "pipe", "ignore"] });
  return git("diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`, "--").split("\0").filter(Boolean);
}

export function scopeOfCheckout(base = "HEAD^1", cwd = process.cwd()) {
  try {
    return ciScope(changedSince(base, cwd));
  } catch {
    return { scope: "full", why: `cannot compare with ${base}` };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { scope, why } = scopeOfCheckout(process.argv[2]);
  console.log(`ci scope: ${scope} (${why})`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `scope=${scope}\n`);
}
