#!/usr/bin/env node
/* global console */
// Screenshots design/icon/review.html into the icon review sheets (headless Chrome, mock keychain).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findChrome } from "../../ops/qa/cdp.mjs";

const here = import.meta.dirname;
const out = path.join(here, "out");
fs.copyFileSync(path.join(here, "review.html"), path.join(out, "review.html"));
for (const [v, h] of [["compare", 1640], ["face", 1010], ["peek", 1010], ["ink", 1010]]) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "icon-sheet-"));
  const file = path.join(out, `icon-${v}.png`);
  execFileSync(findChrome(), ["--headless=new", "--use-mock-keychain", "--password-store=basic", "--no-first-run", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files", `--user-data-dir=${profile}`, `--window-size=1600,${h}`, "--force-device-scale-factor=2", `--screenshot=${file}`, `file://${path.join(out, "review.html")}?v=${v}`], { stdio: "ignore" });
  fs.rmSync(profile, { recursive: true, force: true });
  console.log(file);
}
