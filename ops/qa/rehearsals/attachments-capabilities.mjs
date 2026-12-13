#!/usr/bin/env node
/* global console, process */
import fs from "node:fs";
import path from "node:path";
import {
  CAPABILITY_PROBE_SCHEMA_VERSION,
  claudeConfigIsolationError,
  defaultCheckBinary,
  probeAntigravityCapabilities,
  probeClaudeCapabilities,
  probeCodexCapabilities,
  probeLocalConverters,
  runOfflineCapabilitySuite
} from "@luka-ai-hub/core";

/**
 * Capability probe runner for attachments (PR 1, ADR 0064).
 *
 *   node ops/qa/rehearsals/attachments-capabilities.mjs --offline
 *   node ops/qa/rehearsals/attachments-capabilities.mjs --offline --json
 *   node ops/qa/rehearsals/attachments-capabilities.mjs --live --confirm-budget --ledger <file>
 *
 * Offline mode uses fake CLI/app-server transports with zero quota spend.
 * Live mode is strictly opt-in, refuses in CI, enforces the 12-turn ledger budget
 * per actual CLI turn before dispatch, checks Claude config isolation, and never
 * accepts API keys or silent account switches.
 */

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
};

if (has("--help") || has("-h")) {
  console.log("Usage: node ops/qa/rehearsals/attachments-capabilities.mjs [--offline|--live --confirm-budget --ledger FILE] [--json]");
  process.exit(0);
}

const wantsLive = has("--live");
const wantsJson = has("--json");

function printReport(report) {
  if (wantsJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(`Attachments Capability Report (${report.source}, schema v${report.schemaVersion})`);
  console.log(`Generated: ${report.generatedAt}`);
  console.log(`Isolation verified: ${report.isolationVerified ? "YES" : "NO"}`);
  console.log("");
  console.log("| Engine | Mode | CLI | Model | Vision | Scoped Read | Resume | Denied Isolation |");
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const a of report.agents) {
    console.log(
      `| ${a.agent} | ${a.executionMode} | ${a.cliVersion} | ${a.model} | ${a.visionDelivery} | ${a.scopedFileRead} | ${a.resumeWithAttachment} | ${a.deniedIsolation} |`
    );
  }
  console.log("");
  console.log("Local converters:");
  console.log(`- HEIC: containerDetected=${report.localConverters.heic.containerDetected}, available=${report.localConverters.heic.available} (${report.localConverters.heic.tool ?? "none"})`);
  console.log(`- PDF: available=${report.localConverters.pdf.available} (text=${report.localConverters.pdf.textTool ?? "none"}, render=${report.localConverters.pdf.renderTool ?? "none"})`);
  console.log(`- OCR: available=${report.localConverters.ocr.available} (${report.localConverters.ocr.tool ?? "none"})`);
  if (report.deviceCases?.length) {
    console.log("");
    console.log("Device / converter fixture cases:");
    for (const c of report.deviceCases) {
      console.log(`- ${c.id}: ${c.status} — ${c.detail}`);
    }
  }
}

if (!wantsLive) {
  const report = await runOfflineCapabilitySuite();
  printReport(report);
  process.exit(report.isolationVerified ? 0 : 1);
}

if (process.env.CI === "true") {
  console.error("Refusing --live capability probes inside CI.");
  process.exit(1);
}
if (!has("--confirm-budget")) {
  console.error("Live probe requires --confirm-budget.");
  process.exit(1);
}
const ledgerPath = valueOf("--ledger");
if (!ledgerPath) {
  console.error("Live probe requires --ledger <path> to enforce the 12-turn cap.");
  process.exit(1);
}

const resolvedLedger = path.resolve(ledgerPath);
const readLedger = () => JSON.parse(fs.readFileSync(resolvedLedger, "utf8"));
const writeLedger = (data) => {
  const tmp = `${resolvedLedger}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, resolvedLedger);
};

const turnBudget = {
  reserve(purpose) {
    const ledger = readLedger();
    if (ledger.spent + ledger.reserved >= ledger.max) {
      throw new Error(`Live-turn budget exhausted (${ledger.spent} spent, ${ledger.reserved} reserved, max ${ledger.max}) before ${purpose}.`);
    }
    ledger.reserved += 1;
    ledger.entries.push({
      at: new Date().toISOString(),
      action: "reserve",
      purpose
    });
    writeLedger(ledger);
  },
  finish(purpose, spent) {
    const after = readLedger();
    after.reserved = Math.max(0, after.reserved - 1);
    if (spent) after.spent += 1;
    after.entries.push({
      at: new Date().toISOString(),
      action: spent ? "complete" : "release",
      purpose
    });
    writeLedger(after);
  }
};

const claudeBin = process.env.CLAUDE_BIN || "claude";
const codexBin = process.env.CODEX_BIN || "codex";
const agyBin = process.env.AGY_BIN || "agy";

const checks = await Promise.all([
  defaultCheckBinary(claudeBin),
  defaultCheckBinary(codexBin),
  defaultCheckBinary(agyBin)
]);
const targets = [];
if (checks[0]) {
  const isoErr = claudeConfigIsolationError(process.env.CLAUDE_CONFIG_DIR);
  if (!isoErr) {
    targets.push({
      agent: "claude",
      run: () =>
        probeClaudeCapabilities({
          bin: claudeBin,
          claudeConfigDir: process.env.CLAUDE_CONFIG_DIR,
          requireIsolatedConfig: true,
          source: "live_probe",
          turnBudget
        })
    });
  } else {
    console.warn(`Skipping live Claude probe: ${isoErr}`);
  }
}
if (checks[1]) {
  targets.push({
    agent: "codex",
    run: () => probeCodexCapabilities({ bin: codexBin, source: "live_probe", turnBudget })
  });
}
if (checks[2]) {
  targets.push({
    agent: "antigravity",
    run: () => probeAntigravityCapabilities({ bin: agyBin, source: "live_probe", turnBudget })
  });
}

if (targets.length === 0) {
  console.error("No eligible personal CLI binaries found on this host for live probing.");
  process.exit(2);
}

const agents = [];
for (const target of targets) {
  try {
    const rec = await target.run();
    agents.push(rec);
  } catch (err) {
    console.error(`Stopped live probe for ${target.agent}: ${err.message}`);
    process.exit(2);
  }
}

const localConverters = await probeLocalConverters();
const report = {
  generatedAt: new Date().toISOString(),
  source: "live_probe",
  schemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
  agents,
  localConverters,
  deviceCases: [],
  isolationVerified: agents.length > 0 && agents.every((a) => a.deniedIsolation === "verified")
};
printReport(report);
process.exit(report.isolationVerified ? 0 : 1);
