#!/usr/bin/env node
/* global console */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { checkRatchets, evaluateMetricRatchets } from "./ratchets.mjs";

/**
 * Architectural guard rails (ADR 0070, slice A1):
 * 1. File line-count ratchets (`ratchets.toml` via `ops/qa/ratchets.mjs`)
 * 2. Module/package/sqlite/cycle/orphan boundaries (`dependency-cruiser`)
 * 3. Unused files/dependencies (strict 0) + unused exports/types ratchet (`knip` v6)
 * 4. Type-1 & Type-2 code duplication ratchet (`jscpd`)
 */

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const BIN_DIR = path.join(ROOT, "node_modules", ".bin");

function bin(name) {
  const ext = process.platform === "win32" ? ".cmd" : "";
  return path.join(BIN_DIR, `${name}${ext}`);
}

function runSubcheck(label, fn) {
  const started = Date.now();
  const res = fn();
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  if (res.ok) {
    console.log(`ok   ${label.padEnd(14)} ${secs} s${res.note ? `  (${res.note})` : ""}`);
    for (const line of res.notices ?? []) console.log(`  ${line}`);
    return true;
  }
  console.log(`FAIL ${label.padEnd(14)} ${secs} s`);
  for (const line of res.details ?? []) console.log(`  ${line}`);
  return false;
}

function checkDepcruise(rootDir) {
  const args = [
    "--config",
    ".dependency-cruiser.cjs",
    "--ignore-known",
    ".dependency-cruiser-known-violations.json",
    "packages/core/src",
    "apps/server/src",
    "apps/web/src"
  ];
  const proc = spawnSync(bin("depcruise"), args, { cwd: rootDir, encoding: "utf8" });
  const combined = `${proc.stdout ?? ""}\n${proc.stderr ?? ""}`.trim();
  if (proc.status === 0) {
    const summary = combined.split("\n").find((l) => l.includes("modules,"))?.trim() ?? "";
    return { ok: true, note: summary.replace(/^✔\s*/, "") };
  }
  const details = combined.split("\n").filter((l) => l.trim()).slice(0, 40);
  return { ok: false, details: details.length ? details : [`depcruise exited with code ${proc.status}`] };
}

function checkKnip(rootDir, metricSpecs) {
  const proc = spawnSync(bin("knip"), ["--treat-config-hints-as-errors", "--reporter", "json"], {
    cwd: rootDir,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024
  });
  if (proc.error) {
    return { ok: false, details: [`failed to spawn knip: ${proc.error.message}`] };
  }
  let data;
  try {
    data = JSON.parse(proc.stdout);
  } catch {
    const raw = `${proc.stdout ?? ""}\n${proc.stderr ?? ""}`.trim().split("\n").filter(Boolean);
    return { ok: false, details: raw.length ? raw.slice(0, 30) : [`knip exited with code ${proc.status}`] };
  }

  const hardErrors = [];
  for (const hint of data.configurationHints ?? []) {
    hardErrors.push(`config hint (${hint.type}): ${hint.identifier} in ${hint.filePath ?? "knip.json"}`);
  }
  for (const file of data.files ?? []) {
    hardErrors.push(`unused file: ${file} (remove unused file or register its entry point in knip.json)`);
  }

  let unusedExports = 0;
  let unusedTypes = 0;
  let duplicateExports = 0;
  for (const issue of data.issues ?? []) {
    for (const dep of issue.dependencies ?? []) {
      hardErrors.push(`unused dependency: ${dep.name} in ${issue.file}`);
    }
    for (const dep of issue.devDependencies ?? []) {
      hardErrors.push(`unused devDependency: ${dep.name} in ${issue.file}`);
    }
    for (const dep of issue.unlisted ?? []) {
      hardErrors.push(`unlisted dependency: ${dep.name} in ${issue.file}`);
    }
    for (const b of issue.binaries ?? []) {
      hardErrors.push(`unlisted binary: ${b.name} in ${issue.file}`);
    }
    unusedExports += (issue.exports ?? []).length;
    unusedTypes += (issue.types ?? []).length;
    duplicateExports += (issue.duplicates ?? []).length;
  }

  const metricResults = evaluateMetricRatchets(metricSpecs, {
    knip_unused_exports: unusedExports,
    knip_unused_types: unusedTypes,
    knip_duplicate_exports: duplicateExports
  });
  const metricFails = metricResults.filter((r) => r.status === "fail").map((r) => r.message);
  const notices = metricResults.filter((r) => r.status === "warn" || r.status === "tighten").map((r) => r.message);

  if (hardErrors.length > 0 || metricFails.length > 0) {
    return { ok: false, details: [...hardErrors.slice(0, 25), ...metricFails] };
  }
  return {
    ok: true,
    note: `0 unused files/deps; exports ${unusedExports}, types ${unusedTypes}, duplicates ${duplicateExports}`,
    notices
  };
}

function checkJscpd(rootDir, metricSpecs) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-jscpd-"));
  try {
    const args = [
      "--min-lines",
      "5",
      "--min-tokens",
      "50",
      "--ignore-identifiers",
      "--ignore-literals",
      "--format",
      "typescript,tsx,javascript,css",
      "--silent",
      "--reporters",
      "json",
      "--output",
      outDir,
      "packages/core/src",
      "apps/server/src",
      "apps/web/src",
      "ops"
    ];
    const proc = spawnSync(bin("jscpd"), args, { cwd: rootDir, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (proc.error) {
      return { ok: false, details: [`failed to spawn jscpd: ${proc.error.message}`] };
    }
    const reportPath = path.join(outDir, "jscpd-report.json");
    if (!fs.existsSync(reportPath)) {
      const raw = `${proc.stdout ?? ""}\n${proc.stderr ?? ""}`.trim().split("\n").filter(Boolean);
      return { ok: false, details: raw.length ? raw.slice(0, 20) : [`jscpd exited with code ${proc.status}`] };
    }
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    const rawPct = report?.statistics?.total?.percentage;
    if (typeof rawPct !== "number" || !Number.isFinite(rawPct)) {
      return { ok: false, details: ["jscpd-report.json missing statistics.total.percentage"] };
    }
    const pct = Number(rawPct.toFixed(2));
    const metricResults = evaluateMetricRatchets(metricSpecs, { jscpd_clone_percent: pct });
    const fails = metricResults.filter((r) => r.status === "fail").map((r) => r.message);
    const notices = metricResults.filter((r) => r.status === "warn" || r.status === "tighten").map((r) => r.message);
    if (fails.length > 0) {
      return { ok: false, details: fails };
    }
    const clones = report.statistics.total.clones ?? 0;
    return { ok: true, note: `${pct.toFixed(2)}% duplicated lines (${clones} clones)`, notices };
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

export function runArchChecks(rootDir = ROOT) {
  let ratchetsReport;
  const ratchetsOk = runSubcheck("ratchets", () => {
    ratchetsReport = checkRatchets({ rootDir });
    const notices = ratchetsReport.results
      .filter((r) => r.status === "warn" || r.status === "tighten")
      .map((r) => r.message);
    if (!ratchetsReport.ok) {
      return { ok: false, details: ratchetsReport.failed.map((r) => r.message) };
    }
    return {
      ok: true,
      note: `${ratchetsReport.results.length} tracked files`,
      notices
    };
  });

  const metricSpecs = ratchetsReport?.config?.metrics ?? {};
  const depcruiseOk = runSubcheck("depcruise", () => checkDepcruise(rootDir));
  const knipOk = runSubcheck("knip", () => checkKnip(rootDir, metricSpecs));
  const jscpdOk = runSubcheck("jscpd", () => checkJscpd(rootDir, metricSpecs));

  return ratchetsOk && depcruiseOk && knipOk && jscpdOk;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const ok = runArchChecks(ROOT);
  process.exit(ok ? 0 : 1);
}
