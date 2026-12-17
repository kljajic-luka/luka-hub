/* global console */
// ADR 0058 slice 4. The review with a finger: every control's real size, nothing cut off or hidden
// behind hover, the full-screen file and the way back, at phone widths and in the 340 px inspector at 1440 and 2200 px.
// Chrome with touch emulation. It proves layout and behaviour, not how iOS or VoiceOver feel.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { ensureBuild } from "../hub.mjs";
import { cleanGitEnv, liveHub } from "./live.mjs";

const shots = process.argv[2];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "changes-phone-"));
cleanGitEnv();
const long = "src/components/inspector/a-rather-long-folder-name/another-quite-long-folder/TheLongestFileNameInThisProject.test.tsx";

/** In the page: every visible control under `root`, with what is wrong with it. */
const audit = (root, touch) => `(() => {
  const out = [];
  const view = document.documentElement.clientWidth;
  for (const r of document.querySelectorAll(${JSON.stringify(root)})) {
    for (const el of r.querySelectorAll('button, a[href], label, summary, textarea, [role=tab]')) {
      if (el.closest(".sr-only") || (el.matches("input") && el.closest("label"))) continue;
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      const name = (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40);
      if (${touch} && (b.width < 45.5 || b.height < 45.5)) out.push(name + " is " + Math.round(b.width) + "×" + Math.round(b.height));
      if (b.left < -0.5 || b.right > view + 0.5) out.push(name + " leaves the screen");
      if (el.scrollWidth > el.clientWidth + 1 && !el.querySelector(".truncate") && !/auto|scroll/.test(getComputedStyle(el).overflowX)) out.push(name + " is cut off");
      if (!(el.getAttribute("aria-label") || el.textContent.trim() || el.querySelector("input"))) out.push("a control has no name");
    }
    // The header reaches into the pane's own padding, so the pane is what must not scroll sideways.
    let pane = r; while (pane.parentElement && !/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    if (pane.scrollWidth > pane.clientWidth + 1) out.push("sideways scrolling " + pane.scrollWidth + ">" + pane.clientWidth);
  }
  return [...new Set(out)];
})()`;

const problems = [];
const checked = [];
let chrome, browser, hub;
try {
  ensureBuild(scratch);
  hub = await liveHub(path.join(scratch, "hub"));
  const { A, B } = hub.threads;
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(A.cwd, name)), { recursive: true }); fs.writeFileSync(path.join(A.cwd, name), text); };
  write(long, "const a = 1;\n".repeat(20));
  for (let n = 10; n < 30; n++) write(`z${n}.ts`, `export const z${n} = "a fairly long line that has to wrap on a phone, again and again and again";\n`.repeat(30));
  write("README.md", fs.readFileSync(path.join(A.cwd, "README.md"), "utf8") + "more\n");
  const { wsUrl } = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
  browser = await connect(wsUrl);

  for (const { width, height = 800, theme = "dark", contrast = false, large = false, thread = A } of [
    { width: 320, height: 640 }, { width: 390, theme: "light" }, { width: 430, contrast: true }, { width: 390, large: true },
    { width: 390, thread: B }, { width: 1440, height: 900 }, { width: 1440, height: 900, theme: "light", contrast: true }, { width: 2200, height: 900 }
  ]) {
    const touch = width < 800;
    const at = `${width}${theme === "light" ? " light" : ""}${contrast ? " contrast" : ""}${large ? " large type" : ""}${thread === B ? " main" : ""}`;
    const page = await browser.page();
    await page.setViewport({ width, height, mobile: touch, scale: 2 });
    await page.setMedia({ theme, reducedMotion: true });
    await page.addInitScript(`for (const k of Object.keys(localStorage)) if (!k.startsWith("luka_hub_theme")) localStorage.removeItem(k);`);
    await page.goto(hub.base);
    if (contrast) await page.evaluate(`document.documentElement.setAttribute("data-increase-contrast", "true")`);
    if (large) await page.evaluate(`(() => { const s = document.documentElement.style; s.fontSize = "125%"; for (const k of ["caption", "meta", "ui", "body"]) { const v = getComputedStyle(document.documentElement).getPropertyValue("--text-" + k); if (v) s.setProperty("--text-" + k, "calc(" + v + " * 1.3)"); } })()`);
    const until = async (expr) => {
      for (let n = 0; n < 250; n++) { if (await page.evaluate(`Boolean(${expr})`)) return; await page.sleep(40); }
      if (shots) await page.screenshot(path.join(shots, "failed.png"));
      throw new Error(`${at}: timeout: ${expr}`);
    };
    const list = `document.querySelector('[data-craft="changes-review"]')`;
    const shot = async (name) => { if (shots) await page.screenshot(path.join(shots, `${at.replace(/ /g, "-")}-${name}.png`)); };
    const check = async (state, root = '[data-craft="changes-review"]') => {
      await page.sleep(250);
      for (const p of await page.evaluate(audit(root, touch))) problems.push(`${at}, ${state}: ${p}`);
      checked.push(`${at}, ${state}`);
      await shot(state.replace(/ /g, "-"));
    };
    const press = (text, root = list) => page.evaluate(`[...${root}.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)})).click()`);
    // A phone starts on the list of threads behind its menu.
    if (!(await page.evaluate(`[...document.querySelectorAll("button")].some((b) => b.offsetParent && b.textContent.includes(${JSON.stringify(thread.title)}))`))) {
      await page.evaluate(`document.querySelector('[aria-label*="idebar"], [aria-label*="threads"], [aria-label*="menu"]')?.click()`);
      await page.sleep(500);
    }
    await page.clickText(thread.title);
    await page.sleep(700);
    await page.press("Meta+Shift+d");
    await until(`${list}?.dataset.scope === "thread" && ${list}.querySelector("[data-uncommitted-count]")`);
    await check("this thread");
    await page.evaluate(`${list}.querySelector('[aria-label^="More comparisons"]').click()`);
    await until(`document.querySelector('[data-craft="scope-more"]')`);
    await check("more menu", '[data-craft="scope-more"]');
    await page.press("Escape");
    await page.evaluate(`[...${list}.querySelectorAll("[role=tab]")].find((b) => b.textContent.startsWith("Uncommitted")).click()`);
    await until(`${list}.dataset.scope === "uncommitted" && ${list}.dataset.state === "ready"`);
    await check("uncommitted");
    if (thread === B) {
      await page.evaluate(`document.querySelector('[data-craft="main-folder"]').click()`);
      await until(`${list}.dataset.folder === "main"`);
      await check("main folder");
      await page.close();
      continue;
    }
    const row = `${list}.querySelector('[data-review-file="net:${long}"]')`;
    await page.evaluate(`${row}.querySelector("button").click()`);
    await until(`${row}.querySelector("[data-hunk]")`);
    await check("open file");
    const pane = await page.evaluate(`({ split: ${list}.dataset.split, width: ${list}.clientWidth })`);
    assert.equal(pane.split, pane.width >= 900 ? "true" : "false");

    if (touch) {
      // A tap picks the line. Nothing needs hover, and the arrows reach the lines beside it.
      const tap = async (expr) => {
        const p = await page.evaluate(`(() => { const e = ${expr}; e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + Math.min(8, b.height / 2) }; })()`);
        await page.cdp("Input.synthesizeTapGesture", { ...p, duration: 60 });
      };
      assert.equal(await page.evaluate(`${list}.querySelectorAll('[data-craft="comment-plus"]').length`), 0);
      await tap(`${row}.querySelectorAll("[data-line]")[3]`);
      await until(`document.querySelector('[data-craft="line-bar"]')`);
      await page.evaluate(`document.querySelector('[data-craft="line-bar"] [aria-label="Next line"]').click()`);
      await until(`document.querySelector('[data-craft="line-bar"]').textContent.includes("Line 5")`);
      await check("tapped line");
      await press("Comment", `document.querySelector('[data-craft="line-bar"]')`);
      await page.waitFor('[data-craft="review-comment"] textarea');
      await page.type('[data-craft="review-comment"] textarea', "Phone comment");
      await check("comment box");
      await press("Add comment");
      await until(`${list}.querySelector('[data-craft="comment-batch"]')`);
      await check("comment");

      // Full screen, and back to exactly the same place.
      const scroller = `(() => { let e = ${list}.parentElement; while (!/auto|scroll/.test(getComputedStyle(e).overflowY)) e = e.parentElement; return e; })()`;
      await page.evaluate(`${list}.querySelector('[data-review-file="net:z14.ts"] button').click()`);
      await until(`${list}.querySelector('[data-review-file="net:z14.ts"] [data-hunk]')`);
      await page.evaluate(`${scroller}.scrollTop += ${list}.querySelector('[data-review-file="net:z14.ts"]').getBoundingClientRect().top - 260`);
      await page.sleep(200);
      const before = await page.evaluate(`${scroller}.scrollTop`);
      await page.evaluate(`${list}.querySelector('[data-review-file="net:z14.ts"] [data-craft="full-screen"]').click()`);
      const screen = `document.querySelector('[data-craft="review-screen"]')`;
      await until(`${screen}?.querySelector("[data-hunk]")`);
      await check("full screen", '[data-craft="review-screen"]');
      await page.evaluate(`${screen}.querySelector('[aria-label="Next file"]').click()`);
      await until(`${screen}.dataset.file === "net:z15.ts" && ${screen}.querySelector("[data-hunk]")`);
      await page.evaluate(`${screen}.querySelector('[aria-label="Previous file"]').click()`);
      await until(`${screen}.dataset.file === "net:z14.ts"`);
      // An agent keeps writing. The file on screen does not move until the reader takes the update.
      write("a-new-file.ts", `${width} ${theme}\n`);
      await until(`${screen}.querySelector('[data-craft="updates-available"]')`);
      await check("update over full screen", '[data-craft="review-screen"]');
      await page.evaluate(`${screen}.querySelector('[aria-label="Close full screen"]').click()`);
      await until(`!${screen}`);
      await page.sleep(300);
      assert.equal(await page.evaluate(`${scroller}.scrollTop`), before, `${at}: the list moved`);
      assert.equal(await page.evaluate(`document.activeElement.closest("[data-review-file]")?.dataset.reviewFile`), "net:z14.ts", `${at}: focus did not come back`);
      await check("update waiting");
      fs.rmSync(path.join(A.cwd, "a-new-file.ts"));
      await page.evaluate(`localStorage.clear()`);
    } else {
      // The keyboard: one stop for the tabs, arrows between them, Enter opens a row, arrows walk lines.
      const focus = () => page.evaluate(`document.activeElement.textContent.trim().slice(0, 20) || document.activeElement.getAttribute("aria-label")`);
      await page.evaluate(`${list}.querySelector("[role=tab][aria-selected=true]").focus()`);
      await page.press("ArrowLeft");
      assert.match(await focus(), /^This thread/);
      await page.press("ArrowRight");
      const key = `${list}.querySelector('[data-review-file="net:z12.ts"] button')`;
      await page.evaluate(`${key}.focus()`);
      await page.press("Enter");
      await until(`${key}.getAttribute("aria-expanded") === "true" && ${list}.querySelector('[data-review-file="net:z12.ts"] [data-hunk]')`);
      await page.evaluate(`${list}.querySelector('[data-review-file="net:z12.ts"] [data-craft="comment-plus"][tabindex="0"]').focus()`);
      await page.press("ArrowDown");
      assert.match(await page.evaluate(`document.activeElement.getAttribute("aria-label")`), /line 2$/);
      await check("keyboard line");
    }
    await page.close();
  }
  console.log(JSON.stringify({ states: checked.length, problems }, null, 1));
  assert.deepEqual(problems, []);
} finally {
  hub?.stop();
  await browser?.shutdown();
  browser?.close();
  chrome?.kill("SIGKILL");
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
