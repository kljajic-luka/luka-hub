import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { accessibilityIssues } from "./calm.mjs";
import { clickDrawn, setCalm, shots, withCalmPage, withHub } from "./calmPage.mjs";
import { setDraft } from "../openThread.mjs";

// ADR 0067, Calm slice 10e: Home B on the Mac. The bar is 646 × 130, centred on the canvas with
// its middle on the window's middle; five controls (the words, the project with its +,
// Engine · Model, dictate, send); a story above it never moves it; Inter comes from this hub only.
// The stories themselves run against a real hub in ops/qa/scripts/home-composer.mjs.

const BAR = '[data-craft="composer"][data-home="b"]';
const COMPOSER = 'textarea[aria-label="Message"]';

const rect = (page, selector) =>
  page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].map(Math.round) : null; })()`);
const controls = (page) =>
  page.evaluate(`[...document.querySelector(${JSON.stringify(BAR)}).querySelectorAll("button, textarea")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((e) => e.getAttribute("aria-label") || e.textContent.trim())`);

// Read the real backing pixels. A filtered atlas edge, a thread eye or a fractional
// device scale must fail even when the story text and layout are correct.
async function checkSoot(page, mode) {
  const result = await page.evaluate(`(() => {
    const lane = document.querySelector("[data-home-dock] .buddy-lane");
    const status = [...lane.querySelectorAll('[role="status"]')].map(e => e.textContent);
    const canvas = lane.querySelector("canvas");
    if (!canvas) return { status };
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const colours = new Set();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3]) colours.add([...pixels.slice(i, i + 4)].join(","));
    }
    return { status, colours: [...colours].sort(), smoothing: ctx.imageSmoothingEnabled,
      css: getComputedStyle(canvas).imageRendering, width,
      deviceWidth: Math.round(canvas.getBoundingClientRect().width * devicePixelRatio),
      decorative: !!canvas.closest('[aria-hidden="true"]') };
  })()`);
  assert.equal(result.status.length, 1, "one Home announcement");
  assert.match(result.status[0], /^Needs you/);
  if (mode !== "on") {
    assert.equal(result.width, undefined, mode + " keeps the story without a canvas");
    return;
  }
  assert.equal(result.decorative, true);
  assert.equal(result.smoothing, false);
  assert.equal(result.css, "pixelated");
  assert.equal(result.width, result.deviceWidth);
  assert.deepEqual(result.colours, ["75,75,84,255", "56,56,64,255", "98,98,108,255", "255,255,255,255", "255,174,133,255", "200,123,91,255"].sort());
}

export async function home(browser, scratch, out) {
  fs.mkdirSync(scratch, { recursive: true });
  const shot = shots(out, "home");
  const notes = [];
  await withHub(path.join(scratch, "active"), { calmFixture: "active" }, async (hub) => {
    for (const theme of ["dark", "light"]) {
      await withCalmPage(browser, hub.base, { name: theme, shot, theme, thread: false }, async (page) => {
        await page.press("Meta+n");
        await page.waitFor(BAR, 8_000);
        await page.evaluate("document.fonts.ready.then(() => true)");
        await page.sleep(400);
        const bar = await rect(page, BAR);
        const canvas = await rect(page, '[data-home="b"]');
        const height = await page.evaluate("innerHeight");
        assert.deepEqual([bar[2], bar[3]], [646, 130], `${theme}: the bar is 646 × 130 (${bar})`);
        assert.ok(Math.abs(bar[0] + 323 - (canvas[0] + canvas[2] / 2)) <= 1, `${theme}: centred on the canvas (${bar} in ${canvas})`);
        assert.ok(Math.abs(bar[1] + 65 - height / 2) <= 1, `${theme}: its middle is the window's middle (${bar})`);

        const names = await controls(page);
        assert.equal(names.length, 5, `${theme}: five controls (${names.join(" | ")})`);
        assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).placeholder`), "Describe a task or ask a question");
        assert.ok(await page.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(COMPOSER)})`), `${theme}: New puts the caret in the words`);
        assert.ok(await page.evaluate(`Boolean(document.querySelector("[data-draft-destination]"))`), `${theme}: the draft's project is marked in the sidebar`);

        // The active fixture has a wait: the story leads, and the bar stays where the clean one is.
        await page.waitFor("[data-home-story]", 10_000);
        assert.deepEqual(await rect(page, BAR), bar, `${theme}: the story moved the bar`);
        const story = await rect(page, "[data-home-story]");
        assert.ok(bar[1] - (story[1] + story[3]) >= 49, `${theme}: the story ends 50 above the bar (${story} / ${bar})`);
        const footer = await rect(page, "[data-home-footer]");
        const box = await rect(page, "[data-home-dock] .calm-passive");
        assert.ok(box && box[1] >= footer[1] && box[1] + box[3] === bar[1], "the full 40 px companion and status fit above the bar without clipping");
        await checkSoot(page, "on");
        await shot(page, `story-${theme}`);
        assert.deepEqual(await accessibilityIssues(page), [], `${theme}: Home B with a story`);

        // 10f: the same thread owns both the question and the dirty diff.
        await page.press("Meta+1");
        await page.waitFor("[data-mac-inbox] [data-inbox-review]");
        const current = () => page.evaluate('document.querySelector("[data-inbox-entry][aria-current=true]")?.dataset.inboxEntry');
        const id = await current();
        assert.match(id, /^thread:/);
        assert.deepEqual(await accessibilityIssues(page), [], theme + ": Inbox");
        await clickDrawn(page, '[data-inbox-filter="reviews"]');
        assert.equal(await current(), id);
        await clickDrawn(page, '[data-inbox-filter="all"]');
        await page.press("Escape");
        await page.sleep(200);
        assert.ok(await page.evaluate('document.activeElement.matches("textarea")'), "Inbox returns to the draft");

        // Two lines typed: the five stay put; the menu names where the draft goes.
        await setDraft(page, "Two lines for Rhythm,\nand a second one.");
        await page.sleep(150);
        assert.deepEqual(await rect(page, BAR), bar, `${theme}: two lines moved the bar`);
        await clickDrawn(page, "[data-home-project]");
        await page.waitFor('[data-attachment-plus-menu] [data-destination]', 3_000);
        const destinations = await page.evaluate(`[...document.querySelectorAll('[data-attachment-plus-menu] [data-destination]')].map((b) => b.getAttribute("aria-checked") + ":" + b.innerText.split("\\n")[1])`);
        assert.ok(destinations.includes("true:Current destination"), `${theme}: the current project is checked (${destinations})`);
        assert.ok(destinations.some((d) => d === "false:Move this draft here"), `${theme}: another project moves the draft (${destinations})`);
        await page.press("Escape");
        await page.sleep(150);

        const fonts = await page.evaluate(`({ family: getComputedStyle(document.querySelector(${JSON.stringify(COMPOSER)})).fontFamily, remote: performance.getEntriesByType("resource").map((e) => e.name).filter((n) => /\\.(woff2?|ttf|otf)/.test(n) && !n.startsWith(location.origin)) })`);
        assert.match(fonts.family, /Inter Home/, `${theme}: the words are in Inter`);
        assert.deepEqual(fonts.remote, [], `${theme}: no font from anywhere but this hub`);

        // Off again: the old layout, and the words are still there.
        await setCalm(page, false);
        await page.sleep(400);
        assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-home="b"]'))`), false, `${theme}: no Home B with Calm UI off`);
        assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)})?.value ?? null`), "Two lines for Rhythm,\nand a second one.", `${theme}: the draft survived Calm UI off`);
        notes.push(`${theme}: bar ${bar.join(",")}, 5 controls, story ends ${bar[1] - (story[1] + story[3])} px above`);
      });
    }
    for (const [companion, scale] of [["on", 1.25], ["on", 2], ["quiet", 1], ["off", 1]]) {
      await withCalmPage(browser, hub.base, { thread: false, companion, scale, reducedMotion: true }, async (page) => {
        await page.press("Meta+n");
        await page.waitFor('[data-home-story="needs"]');
        await page.sleep(400);
        await checkSoot(page, companion);
      });
    }
  });
  return notes;
}
