#!/usr/bin/env node
/* global console, process */
/**
 * The job page in the states of the approved pictures and in every other ending (ADR 0065,
 * slice 4), for the comparison with `docs/ideas/2026-12-13-auto-runs-glance/job.png` and
 * `jobs.png`.
 *
 *   node ops/qa/rehearsals/auto-run-page-pictures.mjs [--out DIR]
 *
 * A scratch hub with inert agents serves the real app; each page is fed to it in place of the
 * hub's own state (`ops/qa/autoRunPage.mjs`) and opened with a real press on the card. Every
 * page is shot at 1440x900 (also with Calm UI) and 390x844, dark and light, at 2x. The four approved pages are
 * also measured against `mockup.html` in the same Chrome: each row's place, size and type
 * may differ by at most one pixel. Every page is checked for what may never be in the result
 * block, for colour, and for the size of its buttons on the phone. Output goes to --out, by
 * default qa-gallery/auto-run-glance/page. Exits 1 on any problem. The live hub is never touched.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { anyWorkspace, blockRows, jobPageProblems, openJobPage, pageStates } from "../autoRunPage.mjs";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { ROOT, bootHub, ensureBuild } from "../hub.mjs";

const argv = process.argv.slice(2);
const outAt = argv.indexOf("--out");
const OUT = path.resolve(outAt >= 0 ? argv[outAt + 1] : path.join(ROOT, "qa-gallery", "auto-run-glance", "page"));
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-page-pictures-"));
const MOCKUP = pathToFileURL(path.join(ROOT, "docs/ideas/2026-12-13-auto-runs-glance/mockup.html")).href;

const VIEWS = [
  { name: "mac", width: 1440, height: 900, mobile: false },
  // Calm UI brings its own title bar and message bar (ADR 0066).
  { name: "mac-calm", width: 1440, height: 900, mobile: false, calm: true },
  { name: "iphone", width: 390, height: 844, mobile: true }
];

let hub;
let chrome;
const stop = () => {
  hub?.child.kill("SIGKILL");
  chrome?.kill("SIGKILL");
  fs.rmSync(scratch, { recursive: true, force: true });
};
process.on("exit", stop);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));

const built = ensureBuild(OUT);
if (built !== "up to date") console.log(`build: ${built}`);
hub = await bootHub(scratch, {});
const chromeBin = findChrome();
if (!chromeBin) throw new Error("Chrome is not installed (set CHROME_BIN).");
const { wsUrl } = await launchChrome(chromeBin, path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
const browser = await connect(wsUrl);

// ---- The mockup's own numbers ----
const mock = {};
for (const view of ["job", "jobs"]) {
  const page = await browser.page();
  await page.setViewport({ width: 1480, height: 1000, mobile: false, scale: 2 });
  await page.goto(`${MOCKUP}?v=${view}`);
  await page.waitFor(".thr", 10_000);
  await page.sleep(300);
  const n = await page.evaluate(`document.querySelectorAll(".thr").length`);
  for (let i = 0; i < n; i += 1) mock[`${view}:${i}`] = await page.evaluate(`(${blockRows.toString()})(".thr", ${i})`);
  await page.close();
}
/** Which block of the mockup a page is drawn as, on the Mac or the phone. */
const mockOf = (m, mobile) => (m?.view === "job" ? mock[`job:${mobile ? 1 : 0}`] : m && mobile ? mock[`jobs:${m.phone}`] : undefined);

const workspaceId = await anyWorkspace(hub.base);

const problems = [];
const compared = {};
for (const [name, state] of Object.entries(pageStates())) {
  for (const view of VIEWS) {
    for (const theme of ["dark", "light"]) {
      const id = `${name}-${view.name}-${theme}`;
      const page = await browser.page();
      const bad = [];
      try {
        await page.setViewport({ width: view.width, height: view.height, mobile: view.mobile, scale: 2 });
        await page.setMedia({ theme, reducedMotion: false });
        if (view.calm) await page.addInitScript(`try { localStorage.setItem("calmUi", "1"); } catch {}`);
        await openJobPage(page, { base: hub.base, workspaceId, state });
        fs.writeFileSync(path.join(OUT, `${id}.png`), await page.capture());
        bad.push(...(await jobPageProblems(page, state)));
        if (view.mobile) {
          const small = await page.evaluate(`[...document.querySelectorAll("[data-job-page] button, header button")].filter((b) => b.getBoundingClientRect().width > 0).map((b) => { const r = b.getBoundingClientRect(); const a = getComputedStyle(b, "::after"); return { name: (b.getAttribute("aria-label") || b.textContent).trim(), w: Math.max(r.width, parseFloat(a.width) || 0), h: Math.max(r.height, parseFloat(a.height) || 0) }; }).filter((b) => b.h < 44 || b.w < 44)`);
          for (const s of small) bad.push(`"${s.name}" is ${Math.round(s.w)}x${Math.round(s.h)} on the phone`);
        }

        const want = mockOf(state.mock, view.mobile);
        if (want && theme === "dark") {
          const got = await page.evaluate(`(${blockRows.toString()})("[data-job-page]")`);
          compared[id] = { want, got };
          for (const [row, w] of Object.entries(want.rows)) {
            const g = got.rows[row];
            if (!g) {
              bad.push(`${row} is missing`);
              continue;
            }
            // The app's block is as wide as the phone allows; the mockup's phone is 390 as well.
            for (const k of ["x", "y", "w", "h"]) if (Math.abs(g[k] - w[k]) > 1) bad.push(`${row} ${k}: ${g[k]}, the mockup has ${w[k]}`);
            if (["bar", "before", "frame"].includes(row)) continue; // No text of their own.
            for (const k of ["font", "weight"]) if (g[k] !== w[k]) bad.push(`${row} ${k}: ${g[k]}, the mockup has ${w[k]}`);
          }
        }

        // Details, once per view.
        await page.evaluate(`document.querySelector(".job-details-toggle").click()`);
        await page.waitFor("#job-details", 5_000);
        await page.sleep(500);
        if (await page.evaluate(`document.querySelector("main").scrollTop`)) bad.push("opening Details moved the page");
        if (name === "merged") fs.writeFileSync(path.join(OUT, `${id}-details.png`), await page.capture());
        const errs = (page.errors ?? []).filter((e) => !/favicon/.test(e));
        if (errs.length) bad.push(`page errors: ${errs.join(" | ").slice(0, 300)}`);
      } catch (err) {
        bad.push(err.message);
      } finally {
        await page.close();
      }
      for (const b of bad) problems.push(`${id}: ${b}`);
      console.log(`${bad.length ? "FAIL" : "ok  "} ${id}`);
    }
  }
}

fs.writeFileSync(path.join(OUT, "compared.json"), `${JSON.stringify({ at: new Date().toISOString(), problems, compared }, null, 2)}\n`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(`- ${p}`);
}
console.log(`\nshots in ${OUT}`);
browser.close();
process.exit(problems.length ? 1 : 0);
