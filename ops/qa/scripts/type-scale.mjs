#!/usr/bin/env node
/* global console */
/**
 * The page at the iPhone's text sizes (iPhone audit 17; ADR 0075 F68). A throwaway hub with fake
 * engine commands first in PATH and a phone-width Chromium page that gets the size the way the
 * iPhone app gives it (`window.__lukaNativeType` before the page loads).
 *
 *   node ops/qa/scripts/type-scale.mjs --out /tmp/type                 every size, light; fails on a finding
 *   node ops/qa/scripts/type-scale.mjs --sizes ax5 --theme dark
 *   node ops/qa/scripts/type-scale.mjs --measure --web /path/to/dist   print what an older page does (a before)
 *   node ops/qa/scripts/type-scale.mjs --landscape --measure           844 x 390, recorded only: Chromium
 *                                                                      draws the wider (Mac) layout there,
 *                                                                      which the iPhone app does not show;
 *                                                                      the app on its side is checked by
 *                                                                      `node ops/qa/iphone-sim.mjs --themes`
 *   node ops/qa/scripts/type-scale.mjs --sizes none,l --measure        no bridge, then the default size (pictures to compare)
 *   node ops/qa/scripts/type-scale.mjs --app [--keyboard]              the page as the iPhone app shows it, under its
 *                                                                      native bar (Home, plan, question, Reply, failure)
 *
 * On Home, the plan card (opened), a question with Reply, a failure card, Projects and the
 * inspector sheet it checks: the page does not scroll sideways; no words are cut by a box that
 * hides its overflow; no words spill out of a fixed-height box; every control with words is at
 * least 44 px tall and inside the window; no two controls draw over each other; the edge above
 * the iPhone's message bar ends at or above the bar; in the app's layout a thread keeps room to
 * read above the cards; the reading text really has the size's scale.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { parseOptions, run, verdict, withPhonePage } from "./phonePage.mjs";

process.removeAllListeners("warning");

const CATEGORY = { none: "", l: "UICTContentSizeCategoryL", xl: "UICTContentSizeCategoryXL", ax3: "UICTContentSizeCategoryAccessibilityXL", ax5: "UICTContentSizeCategoryAccessibilityXXXL" };
/** Apple's Body size over its default, as `styles/tokens.css` has it. */
const SCALE = { none: 1, l: 1, xl: 1.118, ax3: 2.353, ax5: 3.118 };

const parseArgs = (argv) => parseOptions(argv, { theme: "light", sizes: ["l", "xl", "ax3", "ax5"], landscape: false, surfaces: null, app: false, keyboard: false },
  { "--theme": "value", "--sizes": "list", "--surfaces": "list", "--landscape": true, "--app": true, "--keyboard": true });

/**
 * `--app`: the page as the iPhone app shows it (402 x 874, the app's flags at document start, a
 * bridge that only listens, and the native bar's room as the app sets it: 118 px for the bar and
 * the tab bar, 454 px with the keyboard up (`--keyboard`), both read off the simulator).
 */
const APP_FLAGS = "window.webkit={messageHandlers:{lukaApp:{postMessage:()=>{}}}};window.__lukaNativeComposer=2;window.__lukaCalmComposer=1;window.__lukaNativeNav=1;window.__lukaCalmRoot=1;window.__lukaNativeSheet=1;";
const BAR_ROOM = 118;
const KEYBOARD_ROOM = 454;
/** Without the keyboard a thread keeps at least this much room to read above the cards. */
const MIN_ROOM = 200;

/** Everything the checks need, read from the page as it is now. */
const AUDIT = `(() => {
  const vw = document.documentElement.clientWidth;
  const name = (el) => (el.getAttribute("aria-label") || el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 48);
  const where = (el) => {
    const bits = [];
    for (let e = el; e && bits.length < 3; e = e.parentElement) {
      const c = (e.getAttribute("class") || "").split(/\\s+/).filter((x) => x && !x.includes(":") && !x.includes("[")).slice(0, 2).join(".");
      bits.push(e.tagName.toLowerCase() + (c ? "." + c : "") + (e.dataset.craft ? "[" + e.dataset.craft + "]" : ""));
    }
    return bits.join(" < ");
  };
  const shown = (el) => {
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) return false;
    if (el.closest("[aria-hidden='true'],[inert],.sr-only")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  /** Widths and side paddings up the tree: what squeezed a box. */
  const chain = (el) => {
    const out = [];
    for (let e = el; e && e !== document.body && out.length < 8; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const pad = Math.round(parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight));
      if (pad > 0 || e === el) out.push((e.getAttribute("class") || e.tagName).split(" ").slice(0, 3).join(".") + ":" + Math.round(e.getBoundingClientRect().width) + "/" + pad);
    }
    return out.join(" < ");
  };
  /** The first word of a text node that the layout broke over two lines (a box squeezed narrow). */
  const brokenWord = (node) => {
    const range = document.createRange();
    for (const m of node.textContent.matchAll(/[A-Za-z]{4,}/g)) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
      if (tops.size > 1) return m[0];
    }
    return null;
  };
  // What of a box is really drawn: cut by every scrolling or clipping box around it and the window.
  const seen = (el) => {
    const r = el.getBoundingClientRect();
    let v = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const c = getComputedStyle(e);
      if (c.overflowX === "visible" && c.overflowY === "visible") continue;
      const b = e.getBoundingClientRect();
      v = { left: Math.max(v.left, b.left), top: Math.max(v.top, b.top), right: Math.min(v.right, b.right), bottom: Math.min(v.bottom, b.bottom) };
    }
    v = { left: Math.max(v.left, 0), top: Math.max(v.top, 0), right: Math.min(v.right, vw), bottom: Math.min(v.bottom, innerHeight) };
    const cs = getComputedStyle(el);
    return v.right - v.left > 1 && v.bottom - v.top > 1 && cs.visibility !== "hidden" && Number(cs.opacity) > 0 ? v : null;
  };
  // A control's ink: its words and icons as drawn (seen), not its tap area.
  const ink = (el) => {
    const parts = [];
    const range = document.createRange();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!t.textContent.trim()) continue;
      range.selectNodeContents(t);
      parts.push(...range.getClientRects());
    }
    for (const g of el.querySelectorAll("svg, img, canvas")) parts.push(g.getBoundingClientRect());
    const box = seen(el);
    if (!box) return null;
    const cut = parts.map((r) => ({ left: Math.max(r.left, box.left), top: Math.max(r.top, box.top), right: Math.min(r.right, box.right), bottom: Math.min(r.bottom, box.bottom) }))
      .filter((r) => r.right - r.left > 1 && r.bottom - r.top > 1);
    if (!cut.length) return null;
    return cut;
  };
  const layerOf = (el) => el.closest("[data-radix-popper-content-wrapper], [role='dialog'], [role='menu'], [role='listbox'], header, footer, main") ?? document.body;
  const crossing = (as, bs) => {
    let best = { w: 0, h: 0 };
    for (const a of as) for (const b of bs) {
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > best.w && h > best.h) best = { w, h };
    }
    return best;
  };
  const controls = [];
  const out = { overflowX: document.scrollingElement.scrollWidth - vw, cut: [], ellipsis: [], spill: [], broken: [], small: [], outside: [], overlap: [], underBar: null, room: null, reading: null, root: document.documentElement.getAttribute("data-type-size") };
  for (const el of document.querySelectorAll("#root *, body > div:not(#root) *")) {
    if (!shown(el)) continue;
    const cs = getComputedStyle(el);
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (ownText) {
      // A word broken over lines: a box squeezed to a few letters wide.
      for (const n of el.childNodes) {
        const word = n.nodeType === 3 ? brokenWord(n) : null;
        // Only a box squeezed to about a third of the window counts: at the largest size a long
        // word may break, with a hyphen, as the system's own text does (proof.md, F68).
        if (word && el.getBoundingClientRect().width < vw * 0.35) out.broken.push({ word, text: n.textContent.trim().slice(0, 40), where: where(el), w: Math.round(el.getBoundingClientRect().width), chain: chain(el) });
      }
      const hideY = /hidden|clip/.test(cs.overflowY);
      const hideX = /hidden|clip/.test(cs.overflowX);
      // The header's thread title keeps one line, as the system's bars do (proof.md, F68).
      if (el.closest(".calm-title")) continue;
      if (hideX && cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) out.ellipsis.push({ text: name(el), where: where(el) });
      else if ((hideY && el.scrollHeight > el.clientHeight + 2) || (hideX && el.scrollWidth > el.clientWidth + 2 && cs.whiteSpace !== "pre")) {
        // A clamp (line-clamp) is an ellipsis too.
        if (cs.webkitLineClamp && cs.webkitLineClamp !== "none") out.ellipsis.push({ text: name(el), where: where(el), clamp: cs.webkitLineClamp });
        else out.cut.push({ text: name(el), where: where(el), sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth });
      } else if (!hideY && el.scrollHeight > el.clientHeight + 3 && cs.overflowY === "visible" && !/^(svg|path|canvas|img)$/i.test(el.tagName)) {
        // Words taller than a fixed-height box run over what is below it.
        out.spill.push({ text: name(el), where: where(el), sh: el.scrollHeight, ch: el.clientHeight });
      }
    }
    if (el.matches("button, [role='button'], a[href], [role='menuitem'], [role='option'], [role='tab']") && name(el)) {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) continue;
      if (r.height < 43.5 && !el.closest("[data-craft-allow-small]")) out.small.push({ text: name(el), h: Math.round(r.height), where: where(el) });
      if (r.left < -1 || r.right > vw + 1) out.outside.push({ text: name(el), left: Math.round(r.left), right: Math.round(r.right) });
      const v = ink(el);
      if (v) controls.push({ el, v, layer: layerOf(el) });
    }
  }
  // Two controls in the same layer whose drawn words or icons cross draw over each other. Touching
  // tap areas are fine, and so is a menu or the header over what it covers.
  for (let i = 0; i < controls.length; i += 1) {
    for (let j = i + 1; j < controls.length; j += 1) {
      const a = controls[i], b = controls[j];
      if (a.el.contains(b.el) || b.el.contains(a.el) || a.layer !== b.layer) continue;
      const { w, h } = crossing(a.v, b.v);
      if (w > 2 && h > 2) out.overlap.push({ a: name(a.el), b: name(b.el), w: Math.round(w), h: Math.round(h) });
    }
  }
  // In the iPhone app: the edge above the message bar ends at or above the bar's room.
  const space = document.querySelector("[data-native-composer-space]");
  const edge = document.querySelector(".phone-composer-edge");
  if (space && edge) out.underBar = Math.round(edge.getBoundingClientRect().bottom - space.getBoundingClientRect().top);
  // A thread's own room between its header and what sits above the bar.
  const foot = space?.closest("footer");
  const main = document.querySelector("main.thread-scroller");
  if (foot && main && !foot.hasAttribute("data-home-footer")) out.room = Math.round(main.getBoundingClientRect().height);
  const p = document.querySelector(".md p, [data-message-role='assistant'] p, article p");
  if (p) out.reading = parseFloat(getComputedStyle(p).fontSize);
  return out;
})()`;

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const out = o.out ?? fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-type-"));
  const report = { web: o.web ? "before" : "after", theme: o.theme, landscape: o.landscape, sizes: {} };
  const failures = [];
  await withPhonePage({ name: "type-scale", out, web: o.web }, async ({ hub, page, byTitle }) => {
    const [w, h] = o.app ? [402, 874] : o.landscape ? [844, 390] : [390, 844];
    if (o.app) await page.addInitScript(APP_FLAGS);
    await page.setViewport({ width: w, height: h, mobile: true, scale: 2 });
    await page.setMedia({ theme: o.theme, reducedMotion: false });
    await page.addInitScript(`(() => { try { const s = localStorage.getItem("qaTypeSize"); if (s) window.__lukaNativeType = { category: s }; } catch {} })()`);
    const click = (selector) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    const clickText = (words, root = "") => page.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(`${root} button`)})].find((b) => b.offsetParent && b.innerText.trim() === ${JSON.stringify(words)}); if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); return true; })()`);
    const open = async (query) => {
      await page.goto(`${hub.base}/${query}`);
      await page.waitFor("#root *", 20_000);
      if (o.app) await page.evaluate(`(() => { document.documentElement.style.setProperty("--composer-h", "${o.keyboard ? KEYBOARD_ROOM : BAR_ROOM}px"); return true; })()`);
      await page.sleep(1600);
    };
    const goHome = async () => {
      await open("");
      if (await click('button[aria-label="Back to Home"], button[aria-label="Back"]')) await page.sleep(1200);
    };
    const surfaces = [
      ["home", async () => goHome()],
      ["plan", async () => { await open(`?thread=${byTitle("Lesson plan for week two").id}`); await clickText("Review plan"); await page.sleep(500); await page.evaluate(`(() => { document.querySelector("[data-craft='kickoff-plan']")?.scrollIntoView({ block: "start" }); return true; })()`); await page.sleep(300); }],
      ["question", async () => { await open(`?thread=${byTitle("Metronome click sound").id}`); await page.evaluate(`(() => { document.querySelector("[data-question-card], [data-craft='question']")?.scrollIntoView({ block: "start" }); return true; })()`); await page.sleep(300); }],
      ["reply", async () => { await open(`?thread=${byTitle("Metronome click sound").id}`); const ok = await clickText("Reply"); await page.sleep(900); return ok; }],
      ["failure", async () => { await open(`?thread=${byTitle("Sync the practice log to iCloud").id}`); }],
      ["projects", async () => { await goHome(); const ok = await click('button[aria-label="Open projects and threads"]'); await page.sleep(900); return ok; }],
      ["settings", async () => { await goHome(); const ok = await click("[data-phone-settings]"); await page.sleep(900); return ok; }],
      ["inspector", async () => { await open(`?thread=${byTitle("Practice streaks on the home screen").id}`); const ok = await click('button[aria-label*="nspector"], button[aria-label*="Details"]'); await page.sleep(900); return ok; }],
      ["menu", async () => { await open(`?thread=${byTitle("Lesson plan for week two").id}`); const ok = await click('button[aria-label^="Attach"], button[aria-label="More"], button[aria-label^="Add"]'); await page.sleep(700); return ok; }]
    ].filter(([name]) => (o.surfaces ? o.surfaces.includes(name) : !o.app || ["home", "plan", "question", "reply", "failure"].includes(name)));
    for (const size of o.sizes) {
      await page.evaluate(`(() => { localStorage.setItem("qaTypeSize", ${JSON.stringify(CATEGORY[size])}); return true; })()`).catch(() => undefined);
      report.sizes[size] = {};
      for (const [name, go] of surfaces) {
        // The first load sets localStorage on the hub's origin; load once more so the init script reads it.
        if (name === surfaces[0][0]) { await open(""); await page.evaluate(`(() => { localStorage.setItem("qaTypeSize", ${JSON.stringify(CATEGORY[size])}); return true; })()`); }
        const reached = await go();
        const a = await page.evaluate(AUDIT);
        const tag = `${size}-${o.theme}${o.landscape ? "-landscape" : ""}${o.app ? "-app" : ""}${o.keyboard ? "-keyboard" : ""}-${name}`;
        await page.screenshot(path.join(out, `${tag}.png`));
        report.sizes[size][name] = { reached: reached !== false, ...a };
        const say = (what) => failures.push(`${size} ${name}: ${what}`);
        // "none": a browser, the Mac or an older app: nothing marked, nothing scaled.
        if (a.root !== (size === "none" ? null : size)) say(`<html> says ${a.root}`);
        if (a.overflowX > 1) say(`the page scrolls sideways by ${a.overflowX} px`);
        if (a.cut.length) say(`cut words ${JSON.stringify(a.cut.slice(0, 4))}`);
        if (a.broken.length) say(`words broken over lines ${JSON.stringify(a.broken.slice(0, 4))}`);
        if (a.spill.length) say(`words spill out of a fixed-height box ${JSON.stringify(a.spill.slice(0, 4))}`);
        // A control already under 44 px at the default size is an older finding, reported once (proof.md).
        const known = new Set((report.sizes.l?.[name]?.small ?? []).map((c) => c.text));
        const smaller = size === "l" ? [] : a.small.filter((c) => !known.has(c.text));
        if (smaller.length) say(`controls under 44 px ${JSON.stringify(smaller.slice(0, 6))}`);
        if (a.outside.length) say(`controls outside the window ${JSON.stringify(a.outside.slice(0, 4))}`);
        if (a.overlap.length) say(`controls draw over each other ${JSON.stringify(a.overlap.slice(0, 4))}`);
        if (a.underBar !== null && a.underBar > 1) say(`the edge ends ${a.underBar} px under the message bar's top`);
        if (o.app && !o.keyboard && size.startsWith("ax") && a.room !== null && a.room < MIN_ROOM) say(`the thread keeps ${a.room} px to read (under ${MIN_ROOM}) above the cards`);
        if (size !== "l" && a.ellipsis.length && size.startsWith("ax")) say(`cut short with an ellipsis ${JSON.stringify(a.ellipsis.slice(0, 6))}`);
        if (a.reading && name === "plan") {
          // The phone reads at 17 px; the wider layout (an iPhone on its side) at 15 px.
          const expected = (o.landscape ? 15 : 17) * SCALE[size];
          if (Math.abs(a.reading - expected) > 0.6) say(`reading text is ${a.reading} px, expected ${expected.toFixed(1)}`);
        }
        console.log(`type-scale: ${tag} cut=${a.cut.length} broken=${a.broken.length} ellipsis=${a.ellipsis.length} spill=${a.spill.length} small=${a.small.length} outside=${a.outside.length} overlap=${a.overlap.length} underBar=${a.underBar} room=${a.room} overflowX=${a.overflowX} reading=${a.reading}`);
      }
    }
    fs.writeFileSync(path.join(out, `type-scale-${o.theme}${o.landscape ? "-landscape" : ""}${o.app ? "-app" : ""}${o.keyboard ? "-keyboard" : ""}.json`), JSON.stringify(report, null, 2));
  });
  return verdict("type-scale", failures, o.measure);
}

run(main);
