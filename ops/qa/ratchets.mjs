#!/usr/bin/env node
/* global console */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * Monotonic architectural ratchets (ADR 0070).
 *
 * Reads `ratchets.toml`, verifies tracked file line ceilings (and optional numeric metrics),
 * fails on any growth of an `enforce` entry, warns without failing on `report` entries, and
 * prints a tighten hint whenever a tracked value drops below its ceiling.
 */

const ROOT = path.resolve(import.meta.dirname, "..", "..");

export function countLines(text) {
  if (!text) return 0;
  const parts = text.split("\n");
  return text.endsWith("\n") ? parts.length - 1 : parts.length;
}

function stripInlineComment(raw) {
  let inQuotes = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inQuotes) {
      escaped = true;
      continue;
    }
    if (ch === "\"") {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "#" && !inQuotes) return raw.slice(0, i).trim();
  }
  return raw.trim();
}

function parseTomlValue(raw, lineNo) {
  const val = stripInlineComment(raw);
  if (val.startsWith("\"") && val.endsWith("\"") && val.length >= 2) {
    return JSON.parse(val);
  }
  if (val === "true") return true;
  if (val === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(val)) return Number(val);
  throw new Error(`ratchets.toml:${lineNo}: unsupported TOML value "${val}"`);
}

function parseHeader(header, lineNo) {
  const fileMatch = /^files\."([^"]+)"$/.exec(header);
  if (fileMatch) return { group: "files", key: fileMatch[1] };
  const metricMatch = /^metrics\.([A-Za-z0-9_-]+)$/.exec(header);
  if (metricMatch) return { group: "metrics", key: metricMatch[1] };
  throw new Error(`ratchets.toml:${lineNo}: unsupported section "[${header}]"`);
}

export function parseRatchetsToml(text) {
  const config = { files: {}, metrics: {} };
  let current = null;
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed.startsWith("[")) {
      const clean = stripInlineComment(trimmed);
      if (!clean.endsWith("]")) {
        throw new Error(`ratchets.toml:${lineNo}: unclosed section header "${trimmed}"`);
      }
      const { group, key } = parseHeader(clean.slice(1, -1).trim(), lineNo);
      if (!config[group][key]) config[group][key] = {};
      current = config[group][key];
      continue;
    }

    if (!current) {
      throw new Error(`ratchets.toml:${lineNo}: key-value pair outside any section`);
    }

    const eq = trimmed.indexOf("=");
    if (eq === -1) {
      throw new Error(`ratchets.toml:${lineNo}: expected key = value, got "${trimmed}"`);
    }
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z0-9_-]+$/.test(key)) {
      throw new Error(`ratchets.toml:${lineNo}: invalid key "${key}"`);
    }
    current[key] = parseTomlValue(trimmed.slice(eq + 1), lineNo);
  }

  for (const [file, spec] of Object.entries(config.files)) {
    if (typeof spec.max_lines !== "number" || !Number.isInteger(spec.max_lines) || spec.max_lines < 0) {
      throw new Error(`ratchets.toml: [files."${file}"] requires non-negative integer max_lines`);
    }
    const mode = spec.mode ?? "enforce";
    if (mode !== "enforce" && mode !== "report") {
      throw new Error(`ratchets.toml: [files."${file}"] mode must be "enforce" or "report", got "${mode}"`);
    }
    spec.mode = mode;
    spec.hint = typeof spec.hint === "string" ? spec.hint : "";
  }

  for (const [name, spec] of Object.entries(config.metrics)) {
    if (typeof spec.max !== "number" || !Number.isFinite(spec.max) || spec.max < 0) {
      throw new Error(`ratchets.toml: [metrics.${name}] requires non-negative numeric max`);
    }
    const mode = spec.mode ?? "enforce";
    if (mode !== "enforce" && mode !== "report") {
      throw new Error(`ratchets.toml: [metrics.${name}] mode must be "enforce" or "report", got "${mode}"`);
    }
    spec.mode = mode;
    spec.hint = typeof spec.hint === "string" ? spec.hint : "";
  }

  return config;
}

function formatNumber(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export function evaluateFileRatchets(rootDir, fileSpecs) {
  const results = [];
  for (const [relPath, spec] of Object.entries(fileSpecs)) {
    const absPath = path.join(rootDir, relPath);
    if (!fs.existsSync(absPath)) {
      const status = spec.mode === "enforce" ? "fail" : "warn";
      results.push({
        kind: "file",
        target: relPath,
        mode: spec.mode,
        actual: null,
        max: spec.max_lines,
        status,
        message: `${relPath}: file missing (ratchet ceiling ${spec.max_lines}); remove or update its entry in ratchets.toml.`
      });
      continue;
    }

    const actual = countLines(fs.readFileSync(absPath, "utf8"));
    const max = spec.max_lines;
    const delta = actual - max;
    const hintTail = spec.hint ? ` Hint: ${spec.hint}` : "";

    if (delta > 0) {
      const status = spec.mode === "enforce" ? "fail" : "warn";
      const label = status === "fail" ? "FAIL" : "WARN [report]";
      results.push({
        kind: "file",
        target: relPath,
        mode: spec.mode,
        actual,
        max,
        delta,
        status,
        message: `${label} ${relPath}: ${actual} lines exceeds ceiling ${max} (+${delta}).${hintTail}`
      });
    } else if (delta < 0) {
      results.push({
        kind: "file",
        target: relPath,
        mode: spec.mode,
        actual,
        max,
        delta,
        status: "tighten",
        message: `TIGHTEN ${relPath}: ${actual}/${max} lines (${delta}); lower max_lines to ${actual} in ratchets.toml.`
      });
    } else {
      results.push({
        kind: "file",
        target: relPath,
        mode: spec.mode,
        actual,
        max,
        delta: 0,
        status: "ok",
        message: `ok   ${relPath}: ${actual}/${max} lines (${spec.mode})`
      });
    }
  }
  return results;
}

export function evaluateMetricRatchets(metricSpecs, measured = {}) {
  const results = [];
  for (const [name, actual] of Object.entries(measured)) {
    const spec = metricSpecs[name];
    if (!spec) {
      results.push({
        kind: "metric",
        target: name,
        mode: "enforce",
        actual,
        max: null,
        status: "fail",
        message: `FAIL metric ${name}: measured ${formatNumber(actual)}, but [metrics.${name}] is missing from ratchets.toml.`
      });
      continue;
    }
    const max = spec.max;
    const delta = Number((actual - max).toFixed(4));
    const hintTail = spec.hint ? ` Hint: ${spec.hint}` : "";

    if (delta > 0) {
      const status = spec.mode === "enforce" ? "fail" : "warn";
      const label = status === "fail" ? "FAIL" : "WARN [report]";
      results.push({
        kind: "metric",
        target: name,
        mode: spec.mode,
        actual,
        max,
        delta,
        status,
        message: `${label} metric ${name}: ${formatNumber(actual)} exceeds ceiling ${formatNumber(max)} (+${formatNumber(delta)}).${hintTail}`
      });
    } else if (delta < 0) {
      results.push({
        kind: "metric",
        target: name,
        mode: spec.mode,
        actual,
        max,
        delta,
        status: "tighten",
        message: `TIGHTEN metric ${name}: ${formatNumber(actual)}/${formatNumber(max)} (${formatNumber(delta)}); lower max to ${formatNumber(actual)} in ratchets.toml.`
      });
    } else {
      results.push({
        kind: "metric",
        target: name,
        mode: spec.mode,
        actual,
        max,
        delta: 0,
        status: "ok",
        message: `ok   metric ${name}: ${formatNumber(actual)}/${formatNumber(max)} (${spec.mode})`
      });
    }
  }
  return results;
}

export function checkRatchets({
  rootDir = ROOT,
  configPath = path.join(rootDir, "ratchets.toml"),
  metrics = {}
} = {}) {
  const config = parseRatchetsToml(fs.readFileSync(configPath, "utf8"));
  const fileResults = evaluateFileRatchets(rootDir, config.files);
  const metricResults = evaluateMetricRatchets(config.metrics, metrics);
  const results = [...fileResults, ...metricResults];
  const failed = results.filter((r) => r.status === "fail");
  const warned = results.filter((r) => r.status === "warn");
  const tighten = results.filter((r) => r.status === "tighten");
  return {
    ok: failed.length === 0,
    config,
    results,
    failed,
    warned,
    tighten,
    lines: results.map((r) => r.message)
  };
}

function parseCliArgs(argv) {
  const opts = { rootDir: ROOT, configPath: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") {
      const val = argv[++i];
      if (!val) throw new Error("--root requires a directory path");
      opts.rootDir = path.resolve(val);
    } else if (arg === "--config") {
      const val = argv[++i];
      if (!val) throw new Error("--config requires a file path");
      opts.configPath = path.resolve(val);
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node ops/qa/ratchets.mjs [--root DIR] [--config FILE]");
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!opts.configPath) opts.configPath = path.join(opts.rootDir, "ratchets.toml");
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const report = checkRatchets(opts);
    for (const line of report.lines) console.log(line);
    process.exit(report.ok ? 0 : 1);
  } catch (err) {
    console.error(`ratchets: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
}
