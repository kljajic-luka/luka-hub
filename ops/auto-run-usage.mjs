#!/usr/bin/env node
/* global console, process */
// Prints what past auto-runs cost: tokens, tool steps, time, repairs and outcome per run, read
// from each run's agy.log and the ledger (ADR 0032, slice 3). READ-ONLY: it never writes to the
// .hub folder it reads, so it is safe to point at the live one.
//
//   npm run build
//   node ops/auto-run-usage.mjs [--state <path to a .hub folder>]
//
// Without --state it reads this checkout's .hub. The counts are agy's: "uncached input" is
// input_tokens (the figure the report's 160k / 24k envelope means), "output" includes thinking,
// and cache reads are shown but never charged against a budget.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(repoDir, "apps/server/dist/autoRun");
if (!fs.existsSync(path.join(dist, "usageReport.js"))) {
  console.error("Build first: npm run build");
  process.exit(2);
}
const { collectRunUsage, usageSummary, usageTable } = await import(path.join(dist, "usageReport.js"));

const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log("node ops/auto-run-usage.mjs [--state <path to a .hub folder>]");
  process.exit(0);
}
const at = args.indexOf("--state");
const stateDir = path.resolve(at >= 0 ? args[at + 1] : path.join(repoDir, ".hub"));
const autoRunDir = path.join(stateDir, "auto-run");
let runs = [];
try {
  runs = JSON.parse(fs.readFileSync(path.join(autoRunDir, "ledger.json"), "utf8")).runs ?? [];
} catch {
  console.error(`No ledger at ${path.join(autoRunDir, "ledger.json")}`);
  process.exit(2);
}
const rows = collectRunUsage(path.join(autoRunDir, "runs"), runs).filter((r) => r.log !== null);
console.log(usageTable(rows));
console.log("");
console.log(usageSummary(rows));
