#!/usr/bin/env node
/* global console */
/**
 * An appearance change in one frame (iPhone audit 17; ADR 0073 F70 A, M11). A throwaway hub
 * with fake engine commands first in PATH and a phone-width Chromium page that follows the
 * system (no saved theme). The system flips light to dark and back on Home, the plan card,
 * a thread with Soot, a failure card and Projects; for each flip it records every frame for
 * half a second and fails when
 *   - an element runs its own colour transition (background, colour, border, fill, shadow): the
 *     audit's pills fading at their own pace over a page that already flipped;
 *   - a frame's page colour is neither the old theme's nor the new one's (a frame between);
 *   - more than one frame passes between the system's change and the page's new theme (the
 *     first can come before the browser delivers the change event; it shows the old theme whole);
 *   - Soot's canvas is empty in any frame where it was drawn before.
 *
 *   node ops/qa/scripts/theme-switch.mjs --out /tmp/theme                assert (the after)
 *   node ops/qa/scripts/theme-switch.mjs --measure --web /path/to/dist   print what an older page does (a before)
 *   node ops/qa/scripts/theme-switch.mjs --reduced-motion
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { parseOptions, run, verdict, withPhonePage } from "./phonePage.mjs";

process.removeAllListeners("warning");

const parseArgs = (argv) => parseOptions(argv, { reducedMotion: false }, { "--reduced-motion": true });

/** Starts watching: transitions that start, and the page's colour and Soot in every frame. */
const ARM = `(() => {
  const w = window.__qaTheme = { runs: [], frames: [], until: performance.now() + 600 };
  const colour = /color|background|border|fill|stroke|shadow|outline/;
  document.addEventListener("transitionrun", (e) => {
    if (performance.now() > w.until || !colour.test(e.propertyName)) return;
    const el = e.target;
    w.runs.push((el.getAttribute("class") || el.tagName).split(" ").slice(0, 3).join(".") + " " + e.propertyName);
  }, true);
  const soot = () => {
    const c = document.querySelector(".action-scene canvas, [data-mascot-renderer] canvas");
    if (!c || !c.width) return null;
    try {
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 16) if (d[i] > 20) n += 1;
      return n;
    } catch { return null; }
  };
  const tick = () => {
    w.frames.push({ t: Math.round(performance.now()), media: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light", theme: document.documentElement.getAttribute("data-theme"), bg: getComputedStyle(document.body).backgroundColor, soot: soot() });
    if (performance.now() < w.until) requestAnimationFrame(tick);
  };
  w.sootBefore = soot();
  w.bgBefore = getComputedStyle(document.body).backgroundColor;
  requestAnimationFrame(tick);
  return true;
})()`;

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const out = o.out ?? fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-theme-"));
  const report = { web: o.web ? "before" : "after", reducedMotion: o.reducedMotion, places: {} };
  const failures = [];
  await withPhonePage({ name: "theme-switch", out, web: o.web }, async ({ hub, page, byTitle }) => {
    const id = (title) => byTitle(title).id;
    await page.setViewport({ width: 390, height: 844, mobile: true, scale: 2 });
    // Follows the system: no saved theme (the iPhone has no switch of its own).
    await page.addInitScript(`try { localStorage.setItem("luka_hub_theme_v2", "1"); localStorage.removeItem("luka_hub_theme"); } catch {}`);
    const system = (theme) => page.cdp("Emulation.setEmulatedMedia", { features: [
      { name: "prefers-color-scheme", value: theme },
      { name: "prefers-reduced-transparency", value: "no-preference" },
      { name: "prefers-reduced-motion", value: o.reducedMotion ? "reduce" : "no-preference" }
    ] });
    const places = [
      ["home", ""],
      ["plan", `?thread=${id("Lesson plan for week two")}`],
      ["soot", `?thread=${id("Practice streaks on the home screen")}`],
      ["failure", `?thread=${id("Sync the practice log to iCloud")}`],
      ["question", `?thread=${id("Metronome click sound")}`]
    ];
    for (const [name, query] of places) {
      await system("light");
      await page.goto(`${hub.base}/${query}`);
      await page.waitFor("#root *", 20_000);
      await page.sleep(1800);
      if (name === "plan") await page.evaluate(`(() => { [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Review plan")?.click(); return true; })()`);
      await page.sleep(400);
      for (const to of ["dark", "light"]) {
        await page.evaluate(ARM);
        await system(to);
        await page.sleep(800);
        const w = await page.evaluate("window.__qaTheme");
        const themes = [...new Set(w.frames.map((f) => f.theme))];
        const bgs = [...new Set(w.frames.map((f) => f.bg))];
        // Frames painted after the system changed but before the page took the new theme.
        const changed = w.frames.findIndex((f) => f.media === to);
        const lateTheme = changed < 0 ? -1 : w.frames.slice(changed).findIndex((f) => f.theme === to);
        const sootGone = w.sootBefore > 0 && w.frames.some((f) => f.soot !== null && f.soot < w.sootBefore * 0.5);
        const r = { to, frames: w.frames.length, transitions: w.runs.length, sample: [...new Set(w.runs)].slice(0, 8), themes, colours: bgs, firstNewFrame: lateTheme, sootBefore: w.sootBefore, sootGone };
        (report.places[name] ??= []).push(r);
        await page.screenshot(path.join(out, `${name}-${to}${o.reducedMotion ? "-reduced" : ""}.png`));
        const say = (m) => failures.push(`${name} → ${to}: ${m}`);
        if (r.transitions) say(`${r.transitions} colour transitions ran through the change: ${r.sample.join(", ")}`);
        if (bgs.length > 2) say(`the page passed through ${bgs.length} colours: ${bgs.join(" | ")}`);
        if (changed < 0) say("the system change never reached the page");
        // The media query can read the new value one frame before its change event is delivered;
        // that frame still shows the whole old theme. A second such frame is the page's own lag.
        else if (lateTheme > 1) say(`the theme landed ${lateTheme} frames after the system changed`);
        if (sootGone) say("Soot's canvas emptied during the change");
        console.log(`theme-switch: ${name} → ${to} frames=${r.frames} transitions=${r.transitions} colours=${bgs.length} firstNewFrame=${lateTheme} soot=${w.sootBefore}${sootGone ? " GONE" : ""}`);
      }
    }
    fs.writeFileSync(path.join(out, `theme-switch${o.reducedMotion ? "-reduced" : ""}.json`), JSON.stringify(report, null, 2));
  });
  return verdict("theme-switch", failures, o.measure);
}

run(main);
