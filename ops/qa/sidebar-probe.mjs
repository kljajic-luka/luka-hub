#!/usr/bin/env node
/* global console, URL, setTimeout, clearTimeout */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { compileMacApp } from "../mac-compile.mjs";
import { bootHub, ensureBuild, ROOT } from "./hub.mjs";

process.removeAllListeners("warning");

/**
 * What the Mac app's native sidebar costs (ADR 0048 F3, report slice 28).
 *
 *   node ops/qa/sidebar-probe.mjs [--runs 3]
 *
 * Starts the real app with the sidebar drawn by the page and with the native one, opens twelve
 * threads from it, and compares: memory of the app, page and GPU processes together (limit 150 MB
 * more), and the time between the page and the sidebar showing a change (limit 50 ms). It uses
 * the QA kit's throwaway hub, never the live one. A window shows for about 35 seconds per run.
 */

if (process.platform !== "darwin") {
  console.log("sidebar-probe: macOS only");
  process.exit(0);
}

const at = process.argv.indexOf("--runs");
const runs = at > 0 ? Number(process.argv[at + 1]) : 3;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-sidebar-"));
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
let hub;
try {
  console.log(`sidebar-probe: build ${ensureBuild(scratch)}`);
  const bin = path.join(scratch, "LukaHub");
  compileMacApp(ROOT, bin);
  hub = await bootHub(scratch, {});
  const run = async (native) => {
    const out = path.join(scratch, "probe.json");
    fs.rmSync(out, { force: true });
    await new Promise((resolve) => {
      const child = spawn(bin, [], {
        env: { ...process.env, LUKA_HUB_PORT: new URL(hub.base).port, LUKA_HUB_ROOT: ROOT, LUKA_HUB_NATIVE_PROBE: out, LUKA_HUB_PROBE_PART: "sidebar", LUKA_HUB_NATIVE_SIDEBAR: native ? "1" : "0" },
        stdio: "ignore"
      });
      const timer = setTimeout(() => child.kill("SIGKILL"), 90_000);
      child.on("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (!fs.existsSync(out)) throw new Error("the app wrote no report");
    return JSON.parse(fs.readFileSync(out, "utf8"));
  };
  const total = (r) => Object.values(r.memoryMB).reduce((a, b) => a + b, 0);
  const results = { web: [], native: [] };
  for (let i = 0; i < runs; i += 1) {
    for (const kind of ["web", "native"]) {
      const r = await run(kind === "native");
      results[kind].push(r);
      console.log(`  ${kind.padEnd(6)} run ${i + 1}: ${total(r)} MB (${Object.entries(r.memoryMB).map(([k, v]) => `${k} ${v}`).join(", ")})`);
    }
  }
  const gaps = results.native.flatMap((r) => r.sync.map((s) => JSON.parse(s))).filter((s) => s.main !== null && s.side !== null).map((s) => Math.abs(s.main - s.side));
  const added = median(results.native.map(total)) - median(results.web.map(total));
  const worst = Math.max(...gaps);
  const same = results.native.every((r) => r.sameProcess);
  const problems = [];
  const check = (good, text) => {
    console.log(`  ${good ? "ok  " : "FAIL"} ${text}`);
    if (!good) problems.push(text);
  };
  const look = results.native.at(-1).look;
  for (const [i, widths] of look.collapse.entries()) check(widths.length > 5, `${i ? "opening" : "closing"} it moves through ${widths.length} widths (${widths[0]} to ${widths.at(-1)} px)`);
  for (const d of look.dialogs) check(d.left >= d.sidebar && d.dimmed === "true", `at ${d.width} px the palette starts at ${Math.round(d.left)} px, clear of the ${Math.round(d.sidebar)} px sidebar, which dims`);
  check(/\/\s*0\.|, 0\./.test(look.clear) && !/\/\s*0\.|, 0\.\d+\)$/.test(look.solid), `Reduce Transparency makes it solid (${look.clear} to ${look.solid})`);
  check(look.focusAfterClick === "page", `after a click on a row the page has the keyboard (${look.focusAfterClick})`);
  const ok = problems.length === 0 && added <= 150 && worst < 50 && gaps.length >= runs * 6 && same;
  console.log(`  added memory: ${added} MB (limit 150); sidebar and page share one process: ${same ? "yes" : "no"}`);
  console.log(`  sync: ${gaps.length} changes, median ${median(gaps).toFixed(1)} ms, worst ${worst.toFixed(1)} ms between the two windows (limit 50)`);
  console.log(`sidebar-probe: ${ok ? "passed" : "FAILED"}`);
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  console.error(`sidebar-probe failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  hub?.child.kill("SIGTERM");
  fs.rmSync(scratch, { recursive: true, force: true });
}
