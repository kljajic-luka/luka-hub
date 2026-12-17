#!/usr/bin/env node
/* global console */
/**
 * Session 11b reading proof (ADR 0073 F01 B and F04 A, audit S07) on a throwaway hub with
 * replayed Antigravity streams, for before and after numbers. The craft check `reading-follow`
 * enforces the same probes. Web proof only: the iPhone app run is separate.
 *
 *   node ops/qa/reading-follow.mjs                       this checkout's web build
 *   node ops/qa/reading-follow.mjs --web /path/to/dist   another build (the "before")
 *   node ops/qa/reading-follow.mjs --reduced-motion --only follow --json out.json
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "./cdp.mjs";
import { withHub } from "./craft/calmPage.mjs";
import { followCase, readingCase, readingFollowProblems } from "./craft/readingFollow.mjs";
import { writeLongStream } from "./fixtures/longStream.mjs";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const reducedMotion = args.includes("--reduced-motion");
const webDist = opt("--web");
const only = opt("--only");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "reading-follow-"));
const replay = writeLongStream(path.join(scratch, "replay.jsonl"), { seconds: 5 });
const chrome = await launchChrome(findChrome(), path.join(scratch, "browser"));
const browser = await connect(chrome.wsUrl);
const report = { web: webDist ?? "this checkout", reducedMotion };
try {
  await withHub(path.join(scratch, "hub"), { agyReplay: replay, ...(webDist ? { webDist } : {}) }, async ({ base }) => {
    if (only !== "reading") report.follow = await followCase(browser, base, replay, { reducedMotion });
    if (only !== "follow") {
      report.reading = {};
      for (const width of [390, 1440]) report.reading[width] = await readingCase(browser, base, replay, width, { reducedMotion });
    }
  });
} finally {
  await browser.shutdown?.();
  chrome.child?.kill?.("SIGKILL");
}
report.problems = readingFollowProblems(report);
const out = JSON.stringify(report, null, 2);
if (opt("--json")) fs.writeFileSync(opt("--json"), out);
console.log(out);
// Chrome may still be writing its profile: cleanup never decides the result.
try {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 4 });
} catch { /* left in the temp folder */ }
process.exit(report.problems.length ? 1 : 0);
