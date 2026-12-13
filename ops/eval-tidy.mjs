#!/usr/bin/env node
/* global console */
/**
 * Tidy up regression check, with no model call (ADR 0061). It runs today's guard again over
 * cleaned texts that were saved earlier, and fails when one lost a detail or a negation, or
 * names a file that does not exist. The set holds Luka's real prompts: it lives in the
 * gitignored `.hub/tidy-eval/` folder, and this script prints ids and kinds, never a text.
 *
 *   node ops/tidy-timing.mjs --hub <url> --out .hub/tidy-eval/v3-results.json   the live run
 *   node ops/eval-tidy.mjs [--set <set.json>] [--results <v3-results.json>] [--repo <path>] [--only id,id]
 *
 * The pairwise judge and the pass bar are slice 5 of the plan.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
let setPath = path.join(root, ".hub/tidy-eval/set.json");
let resultsPath = null;
let repo = root;
let only = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--set") setPath = path.resolve(args[++i]);
  else if (args[i] === "--results") resultsPath = path.resolve(args[++i]);
  else if (args[i] === "--repo") repo = path.resolve(args[++i]);
  else if (args[i] === "--only") only = new Set(args[++i].split(","));
  else if (args[i] === "--help") {
    console.log("node ops/eval-tidy.mjs [--set .hub/tidy-eval/set.json] [--results .hub/tidy-eval/v3-results.json] [--repo <path>] [--only id,id]");
    process.exit(0);
  } else throw new Error(`Unknown option ${args[i]}`);
}
resultsPath ??= path.join(path.dirname(setPath), "v3-results.json");
for (const file of [setPath, resultsPath]) {
  if (existsSync(file)) continue;
  console.log(`Nothing to check: no ${file}. Save a live run with ops/tidy-timing.mjs --out first (both files are private and never committed).`);
  process.exit(0);
}

execFileSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"), "-b", "packages/core", "apps/server"], { cwd: root, stdio: "inherit" });
const { guardTidy } = await import("../apps/server/dist/tidy/guard.js");
const { listRepoFiles } = await import("../apps/server/dist/promptTidy.js");

const set = new Map(JSON.parse(await readFile(setPath, "utf8")).map((c) => [c.id, c]));
const results = JSON.parse(await readFile(resultsPath, "utf8")).filter((r) => typeof r.cleaned === "string" && set.has(r.id) && (!only || only.has(r.id)));
const repoFiles = await listRepoFiles(repo);
let failed = 0;
for (const r of results) {
  const hits = guardTidy({ original: set.get(r.id).text, cleaned: r.cleaned, repoFiles, repoRoot: repo });
  if (hits.length) failed += 1;
  console.log(`${hits.length ? "FAIL" : "ok  "} ${r.id}${hits.length ? `  ${hits.map((h) => h.kind).join(", ")}` : ""}`);
}
console.log(`${results.length - failed} of ${results.length} saved results pass the guard.`);
if (failed) process.exit(1);
