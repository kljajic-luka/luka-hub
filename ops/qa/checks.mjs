#!/usr/bin/env node
/* global console */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * QA kit: the repo checks with a short summary (ADR 0028), plus the craft gate (ADR 0048)
 * and fast preflight (engineering audit slice 1).
 *
 * Runs `preflight`, `typecheck`, `lint`, `test`, `build` and `craft` in order and prints
 * one line per check. The full output goes to a log file; on a failure only its last lines
 * are printed.
 *
 *   node ops/qa/checks.mjs                 all six
 *   node ops/qa/checks.mjs --only lint,test
 *   node ops/qa/checks.mjs --log /tmp/checks.log
 */

export const ALL = ["preflight", "typecheck", "lint", "test", "build", "craft"];
const ROOT = path.resolve(import.meta.dirname, "..", "..");

export function parseChecksArgs(argv, validIds = ALL, rootDir = ROOT) {
  const o = {
    only: [...validIds],
    explicitOnly: false,
    log: path.join(os.tmpdir(), `luka-hub-checks-${path.basename(rootDir)}.log`),
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--only") {
      const raw = argv[++i];
      if (raw === undefined || raw.startsWith("--")) {
        throw new Error(`--only requires a comma-separated list of checks (${validIds.join(",")})`);
      }
      const parts = raw.split(",").map((s) => s.trim());
      if (parts.length === 0 || parts.some((p) => p.length === 0)) {
        throw new Error(`--only received an empty check id in "${raw}". Valid checks: ${validIds.join(", ")}`);
      }
      const unknown = parts.filter((id) => !validIds.includes(id));
      if (unknown.length > 0) {
        throw new Error(`Unknown check id(s): ${unknown.join(", ")}. Valid checks: ${validIds.join(", ")}`);
      }
      const unique = [...new Set(parts)];
      o.only = validIds.filter((id) => unique.includes(id));
      o.explicitOnly = true;
    } else if (arg === "--log") {
      const val = argv[++i];
      if (!val || val.startsWith("--")) throw new Error("--log requires a file path");
      o.log = path.resolve(val);
    } else if (arg === "--help" || arg === "-h") {
      o.help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!o.help && o.only.length === 0) {
    throw new Error(`Zero checks selected. Valid checks: ${validIds.join(", ")}`);
  }
  return o;
}

const INFRA_PATTERNS = [
  /FAIL \[infra\]/i,
  /\binfra:/i,
  /no Chrome found/i,
  /Chrome did not start/i,
  /Chrome exited/i,
  /QA hub (?:failed|did not start|exited)/i,
  /spawn \S+ ENOENT/i,
  /\bECONNREFUSED\b/,
  /\bEADDRINUSE\b/,
  /Failed to launch Chrome/i,
  /WebSocket .* closed/i
];

export function classifyCheckFailure({ out = "", spawnError = null } = {}) {
  if (spawnError) return "infra";
  // eslint-disable-next-line no-control-regex
  const clean = out.replace(/\u001b\[[0-9;]*m/g, "");
  if (INFRA_PATTERNS.some((re) => re.test(clean))) return "infra";
  return "app";
}

export function parseCraftSummary(out = "") {
  // Matches: Summary: 3 passed, 0 failed (0 app, 0 infra), 0 skipped, 27 unavailable
  // eslint-disable-next-line no-control-regex
  const clean = out.replace(/\u001b\[[0-9;]*m/g, "");
  const m = clean.match(
    /Summary:\s*(\d+)\s+passed,\s*(\d+)\s+failed\s*\((\d+)\s+app,\s*(\d+)\s+infra\),\s*(\d+)\s+skipped,\s*(\d+)\s+unavailable/
  );
  if (!m) return null;
  return {
    passed: Number(m[1]),
    failed: Number(m[2]),
    appFailed: Number(m[3]),
    infraFailed: Number(m[4]),
    skipped: Number(m[5]),
    unavailable: Number(m[6])
  };
}

export function summarizeChecks({ results = [], skippedIds = [], logPath = "" }) {
  const passed = results.filter((r) => r.status === "passed").length;
  const failed = results.filter((r) => r.status === "failed").length;
  const appFailed = results.filter((r) => r.status === "failed" && r.failureKind !== "infra").length;
  const infraFailed = results.filter((r) => r.status === "failed" && r.failureKind === "infra").length;
  const unavailable = results.filter((r) => r.status === "unavailable").length;
  const skipped = skippedIds.length + results.filter((r) => r.status === "skipped").length;
  const executed = passed + failed;
  const subUnavailable = results.reduce((sum, r) => sum + (r.subUnavailable ?? 0), 0);
  const ok = failed === 0 && executed > 0;
  const tail = logPath ? ` Full log: ${logPath}` : "";
  const subNote = subUnavailable > 0 ? ` (craft reported ${subUnavailable} unavailable check(s))` : "";
  const line = ok
    ? `Summary: ${passed} passed, 0 failed (0 app, 0 infra), ${skipped} skipped, ${unavailable} unavailable${subNote}.${tail}`
    : executed === 0
      ? `Summary: FAILED (zero checks executed) — 0 passed, ${failed} failed (${appFailed} app, ${infraFailed} infra), ${skipped} skipped, ${unavailable} unavailable${subNote}.${tail}`
      : `Summary: FAILED — ${passed} passed, ${failed} failed (${appFailed} app, ${infraFailed} infra), ${skipped} skipped, ${unavailable} unavailable${subNote}.${tail}`;
  return { ok, passed, failed, appFailed, infraFailed, skipped, unavailable, executed, subUnavailable, line };
}

function run(script, log) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn("npm", ["run", script], {
      cwd: ROOT,
      env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    const onData = (d) => {
      out += d.toString();
      fs.appendFileSync(log, d);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (err) => {
      const msg = `spawn npm run ${script} failed: ${err.message}\n`;
      out += msg;
      fs.appendFileSync(log, msg);
      resolve({ code: 1, out, spawnError: err });
    });
    child.on("close", (code) => resolve({ code: code ?? 1, out, spawnError: null }));
  });
}

async function main() {
  let o;
  try {
    o = parseChecksArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`checks: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
  if (o.help) {
    console.log(`Usage: node ops/qa/checks.mjs [--only ${ALL.join(",")}] [--log FILE]`);
    process.exit(0);
  }

  const skippedIds = ALL.filter((id) => !o.only.includes(id));
  fs.writeFileSync(o.log, "");
  const results = [];

  for (let i = 0; i < o.only.length; i += 1) {
    const script = o.only[i];
    const started = Date.now();
    fs.appendFileSync(o.log, `\n===== npm run ${script} =====\n`);
    const { code, out, spawnError } = await run(script, o.log);
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    const craftCounts = script === "craft" ? parseCraftSummary(out) : null;

    if (code === 0) {
      const tests = script === "test" ? out.match(/Tests\s+(\d+ passed[^\n]*)/)?.[1] : null;
      const unavNote = craftCounts?.unavailable
        ? ` (${craftCounts.passed} passed, ${craftCounts.unavailable} unavailable: no Chrome)`
        : "";
      const note = tests ? `  (${tests.trim()})` : unavNote;
      results.push({ id: script, status: "passed", secs, subUnavailable: craftCounts?.unavailable ?? 0 });
      console.log(`ok   ${script.padEnd(10)} ${secs} s${note}`);
      continue;
    }

    const failureKind =
      craftCounts && craftCounts.infraFailed > 0 && craftCounts.appFailed === 0
        ? "infra"
        : classifyCheckFailure({ out, spawnError });
    results.push({ id: script, status: "failed", failureKind, secs, subUnavailable: craftCounts?.unavailable ?? 0 });
    console.log(`FAIL [${failureKind}] ${script.padEnd(10)} ${secs} s`);
    // eslint-disable-next-line no-control-regex
    const lines = out.replace(/\u001b\[[0-9;]*m/g, "").split("\n").filter((l) => l.trim());
    console.log(lines.slice(-40).join("\n"));
    for (const remaining of o.only.slice(i + 1)) {
      results.push({ id: remaining, status: "skipped" });
    }
    break;
  }

  for (const id of skippedIds) {
    console.log(`skip ${id.padEnd(10)} (not in --only)`);
  }

  const summary = summarizeChecks({ results, skippedIds, logPath: o.log });
  console.log(summary.line);
  process.exit(summary.ok ? 0 : 1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
