#!/usr/bin/env node
/* global console */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

/**
 * QA kit: the repo checks with a short summary (ADR 0028), plus the craft gate (ADR 0048).
 *
 * Runs `typecheck`, `lint`, `test`, `build` and `craft` in order and prints one line per check.
 * The full output goes to a log file; on a failure only its last lines are printed. Agents
 * pay for every line of tool output they read, so a green run costs five lines, not five
 * hundred.
 *
 *   node ops/qa/checks.mjs                 all five
 *   node ops/qa/checks.mjs --only lint,test
 *   node ops/qa/checks.mjs --log /tmp/checks.log
 */

const ALL = ["typecheck", "lint", "test", "build", "craft"];
const ROOT = path.resolve(import.meta.dirname, "..", "..");

function parse(argv) {
  const o = { only: ALL, log: path.join(os.tmpdir(), `luka-hub-checks-${path.basename(ROOT)}.log`) };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--only") o.only = (argv[++i] ?? "").split(",").filter((s) => ALL.includes(s));
    else if (argv[i] === "--log") o.log = path.resolve(argv[++i] ?? o.log);
    else if (argv[i] === "--help" || argv[i] === "-h") o.help = true;
  }
  return o;
}

function run(script, log) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn("npm", ["run", script], { cwd: ROOT, env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    const onData = (d) => {
      out += d.toString();
      fs.appendFileSync(log, d);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

const o = parse(process.argv.slice(2));
if (o.help) {
  console.log("Usage: node ops/qa/checks.mjs [--only typecheck,lint,test,build,craft] [--log FILE]");
  process.exit(0);
}
fs.writeFileSync(o.log, "");
let failed = false;
for (const script of o.only) {
  const started = Date.now();
  fs.appendFileSync(o.log, `\n===== npm run ${script} =====\n`);
  const { code, out } = await run(script, o.log);
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  if (code === 0) {
    const tests = script === "test" ? out.match(/Tests\s+(\d+ passed[^\n]*)/)?.[1] : null;
    console.log(`ok   ${script.padEnd(9)} ${secs} s${tests ? `  (${tests.trim()})` : ""}`);
    continue;
  }
  failed = true;
  console.log(`FAIL ${script.padEnd(9)} ${secs} s`);
  // eslint-disable-next-line no-control-regex
  const lines = out.replace(/\u001b\[[0-9;]*m/g, "").split("\n").filter((l) => l.trim());
  console.log(lines.slice(-40).join("\n"));
  break;
}
console.log(failed ? `Full log: ${o.log}` : `All ${o.only.length} checks passed. Full log: ${o.log}`);
process.exit(failed ? 1 : 0);
