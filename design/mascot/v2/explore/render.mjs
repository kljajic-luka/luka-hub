#!/usr/bin/env node
/* global console */
// Renders the exploration sheets to PNG with headless Chrome (mock keychain, as ops/qa does).
//   node design/mascot/v2/explore/render.mjs [outDir]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { findChrome } from "../../../../ops/qa/cdp.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "out"));
fs.mkdirSync(out, { recursive: true });
const chrome = findChrome();
const sheets = { A: [1600, 1240], B: [1600, 1240], C: [1600, 1240], compare: [1600, 1180], soot32: [1600, 1120] };
for (const [name, [w, h]] of Object.entries(sheets)) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "buddy-sheet-"));
  const file = path.join(out, `companion-${name}.png`);
  execFileSync(chrome, [
    "--headless=new", "--use-mock-keychain", "--password-store=basic", "--no-first-run", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files",
    `--user-data-dir=${profile}`, `--window-size=${w},${h}`, "--force-device-scale-factor=2", `--screenshot=${file}`,
    name === "soot32" ? `file://${path.join(here, "soot32.html")}` : `file://${path.join(here, "sheet.html")}?sheet=${name}`
  ], { stdio: "ignore" });
  fs.rmSync(profile, { recursive: true, force: true });
  console.log(file);
}
