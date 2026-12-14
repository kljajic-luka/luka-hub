#!/usr/bin/env node
/* global console, process */
/**
 * The Auto-runs card in the states of the approved pictures (ADR 0065, look B), for the
 * comparison with `docs/ideas/2026-12-13-auto-runs-glance/b.png` and `states.png`.
 *
 *   node ops/qa/rehearsals/auto-run-card-pictures.mjs [--out DIR]
 *
 * A scratch hub with inert agents serves the real app; each state of the pictures is fed to
 * it in place of the hub's own state stream (`ops/qa/autoRunCard.mjs`). Every state is shot
 * at 1440x900 and 390x844, dark and light, at 2x like the pictures, as the whole window and
 * as the card alone. At rest each one is also measured against the card's limits: at most
 * 60 words and 8 things to press, no scrolling, nothing banned, and no colour but the amber
 * of "Needs you". Output goes to --out, by default qa-gallery/auto-run-glance/pictures.
 * Exits 1 when a limit is broken. The live hub is never touched.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { BANNED_ON_CARD, cardLimitsInPage, glanceInitScript, glanceStates, stateWith } from "../autoRunCard.mjs";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { ROOT, bootHub, ensureBuild } from "../hub.mjs";

const argv = process.argv.slice(2);
const outAt = argv.indexOf("--out");
const OUT = path.resolve(outAt >= 0 ? argv[outAt + 1] : path.join(ROOT, "qa-gallery", "auto-run-glance", "pictures"));
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-card-pictures-"));

const VIEWS = [
  { name: "mac", width: 1440, height: 900, mobile: false },
  { name: "iphone", width: 390, height: 844, mobile: true }
];
const THEMES = ["dark", "light"];
const NOTE = "Search forgets my last filter";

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

const problems = [];
const report = [];
const states = glanceStates();
for (const view of VIEWS) {
  for (const theme of THEMES) {
    for (const [name, glance] of Object.entries(states)) {
      const page = await browser.page();
      const id = `${name}-${view.name}-${theme}`;
      try {
        await page.setViewport({ width: view.width, height: view.height, mobile: view.mobile, scale: 2 });
        await page.setMedia({ theme, reducedMotion: false });
        await page.addInitScript(glanceInitScript(stateWith(glance)));
        await page.goto(`${hub.base}/?autoRuns=1`);
        await page.waitFor(".glance-card, .glance-sheet", 15_000);
        await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
        await page.sleep(700);

        // At rest: the limits.
        const m = await page.evaluate(`(${cardLimitsInPage.toString()})()`);
        const bad = [];
        if (!m) bad.push("no card on the page");
        else {
          if (m.words > 60) bad.push(`${m.words} words (limit 60)`);
          if (m.pressables.length > 8) bad.push(`${m.pressables.length} things to press (limit 8): ${m.pressables.join(" | ")}`);
          if (m.scrolls) bad.push("the card scrolls");
          if (!m.inside) bad.push("the card leaves the window");
          if (m.pageScrolls) bad.push("the page scrolls");
          if (!view.mobile && m.width !== 372) bad.push(`the card is ${m.width} px wide, not 372`);
          for (const re of BANNED_ON_CARD) if (re.test(m.text)) bad.push(`banned on the card: ${re} in "${m.text}"`);
          for (const c of m.coloured) bad.push(`colour that is not "needs you": ${c}`);
          const dots = glance.needsYou.length + (glance.moreNeedYou > 0 ? 1 : 0);
          if (m.amber !== dots) bad.push(`${m.amber} amber dot(s), expected ${dots}`);
        }
        for (const b of bad) problems.push(`${id}: ${b}`);
        report.push({ id, words: m?.words, pressables: m?.pressables.length, width: m?.width, height: m?.height, problems: bad });

        // The moments of the pictures that need a press.
        if (name === "day-unfolded") await page.clickText("3 fixed today");
        if (name === "pick") {
          await page.type(".glance-card textarea, .glance-sheet textarea", NOTE);
          // A real press: a scripted click would leave a keyboard focus ring on the chip.
          const at = await page.evaluate(`(() => { const r = document.querySelector(".glance-chip").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
          await page.mouseDown(at.x, at.y);
          await page.mouseUp(at.x, at.y);
        }
        await page.sleep(450);
        fs.writeFileSync(path.join(OUT, `${id}.png`), await page.capture());
        const r = await page.evaluate(`(() => { const r = document.querySelector(".glance-card, .glance-sheet").getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
        const pad = 12;
        const clip = { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: Math.min(view.width, r.width + 2 * pad), height: Math.min(view.height - Math.max(0, r.y - pad), r.height + 2 * pad) };
        fs.writeFileSync(path.join(OUT, `${id}-card.png`), await page.capture(clip));
        const errs = (page.errors ?? []).filter((e) => !/favicon/.test(e));
        if (errs.length) problems.push(`${id}: page errors: ${errs.join(" | ").slice(0, 300)}`);
      } catch (err) {
        problems.push(`${id}: ${err.message}`);
      } finally {
        await page.close();
      }
    }
  }
}

fs.writeFileSync(path.join(OUT, "limits.json"), `${JSON.stringify({ at: new Date().toISOString(), report, problems }, null, 2)}\n`);
for (const r of report) console.log(`${r.problems.length ? "FAIL" : "ok  "} ${r.id}: ${r.words} words, ${r.pressables} to press, ${r.width}x${r.height}`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(`- ${p}`);
}
console.log(`\nshots in ${OUT}`);
browser.close();
process.exit(problems.length ? 1 : 0);
