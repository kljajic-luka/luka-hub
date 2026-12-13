/* global console, window, document, requestAnimationFrame, MessageChannel, getComputedStyle */
// ADR 0058 slice 4. Scrolling a large file whose lines are drawn only near the screen, in the real
// app: no blank lines, no jumps, every line reachable, and selected text, an open comment and a
// saved comment survive the trip away and back. The page is sampled after every animation frame.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { ensureBuild } from "../hub.mjs";
import { cleanGitEnv, liveHub } from "./live.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "changes-scroll-"));
cleanGitEnv();

// Lines that wrap differently: plain, long, tabs, wide characters and empty. Guessed heights are wrong here.
const text = (i, v) => i % 11 === 0 ? "" : i % 7 === 0 ? `\t\t\tconst wide${i} = "${"漢字かな".repeat(i % 23)} ${v}";`
  : i % 5 === 0 ? `  // ${i} ${"a sentence that has to wrap on a phone and in a narrow pane ".repeat(1 + (i % 6))}${v}` : `  const value${i} = compute(${i}, "${v}");`;
const NEW_LINES = 6000;
const OLD_LINES = 8000;
const file = (n, v, every = 1) => Array.from({ length: n }, (_, i) => text(i, i % every ? "base" : v)).join("\n") + "\n";

/** In the page: what one open, windowed file shows after each frame. */
function probe(name) {
  const row = () => document.querySelector(`[data-net-list] [data-review-file="net:${name}"]`);
  const slots = () => row().querySelector("[data-windowed]");
  const scroller = () => { let e = slots().parentElement; while (!/auto|scroll/.test(getComputedStyle(e).overflowY)) e = e.parentElement; return e; };
  const visible = () => {
    const box = scroller().getBoundingClientRect();
    const head = document.querySelector("[data-review-head]").getBoundingClientRect().bottom;
    return { top: Math.max(box.top, head), bottom: box.bottom };
  };
  /** Pixels of the screen taken by room for lines that are not drawn. */
  const blank = () => {
    const v = visible();
    let px = 0;
    for (const s of slots().children) {
      if (s.hasAttribute("data-block")) continue;
      const b = s.getBoundingClientRect();
      px += Math.max(0, Math.min(b.bottom, v.bottom) - Math.max(b.top, v.top));
    }
    return Math.round(px);
  };
  const lines = () => [...slots().querySelectorAll("[data-line]")];
  const anchor = () => { const v = visible(); return lines().find((l) => l.getBoundingClientRect().top >= v.top + 40); };
  // A task queued from a frame runs after that frame's own work, so this is what was painted.
  const painted = () => new Promise((done) => requestAnimationFrame(() => {
    const c = new MessageChannel();
    c.port1.onmessage = () => done();
    c.port2.postMessage(0);
  }));
  window.big = {
    row, slots, scroller, blank, lines, painted,
    async scroll(step, frames, collect) {
      const s = scroller();
      const out = { frames: 0, blankFrames: 0, worstBlank: 0, jumps: 0, worstJump: 0, drawn: 0 };
      const seen = new Set();
      for (let n = 0; n < frames; n++) {
        const at = anchor();
        const top = at?.getBoundingClientRect().top;
        const before = s.scrollTop;
        s.scrollTop = before + step;
        const moved = s.scrollTop - before;
        await painted();
        const px = blank();
        out.frames++;
        if (px) out.blankFrames++;
        out.worstBlank = Math.max(out.worstBlank, px);
        if (at?.isConnected) {
          const off = Math.abs(at.getBoundingClientRect().top - (top - moved));
          if (off > 1.5) out.jumps++;
          out.worstJump = Math.max(out.worstJump, Math.round(off * 10) / 10);
        }
        out.drawn = Math.max(out.drawn, lines().length);
        if (collect) for (const l of lines()) seen.add(l.dataset.line);
        if (!moved) break;
      }
      return { ...out, seen: seen.size };
    },
    /** A jump, as with the scroll bar: how many frames until every visible line is drawn. */
    async jump(share) {
      const s = scroller();
      s.scrollTop = share * (s.scrollHeight - s.clientHeight);
      for (let n = 1; n < 60; n++) { await painted(); if (!blank()) return n; }
      return -1;
    },
    /** Selects seven or more lines, from one plain line to another, starting near the middle. */
    select() {
      const plain = lines().filter((l) => /const value/.test(l.textContent));
      const from = Math.floor(plain.length / 2);
      const all = plain.slice(from, from + 8);
      const code = (l) => [...l.children].find((c) => /pre-wrap/.test(getComputedStyle(c).whiteSpace));
      const range = document.createRange();
      range.setStart(code(all[0]).lastChild, 0);
      range.setEnd(code(all.at(-1)).lastChild, code(all.at(-1)).lastChild.length);
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return sel.toString();
    }
  };
}

let chrome, browser, hub;
const results = [];
try {
  ensureBuild(scratch);
  hub = await liveHub(path.join(scratch, "hub"));
  const { A } = hub.threads;
  const git = (...args) => execFileSync("git", ["-C", A.cwd, ...args], { encoding: "utf8" });
  fs.writeFileSync(path.join(A.cwd, "big-mod.ts"), file(OLD_LINES, "base"));
  git("add", "big-mod.ts");
  git("commit", "-qm", "A large file");
  fs.writeFileSync(path.join(A.cwd, "big-mod.ts"), file(OLD_LINES, "changed", 40));
  fs.writeFileSync(path.join(A.cwd, "big-new.ts"), file(NEW_LINES, "new"));
  const { wsUrl } = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
  browser = await connect(wsUrl);

  const views = [{ width: 1440 }, { width: 2200 }, { width: 390, height: 844, slow: 4 }];
  for (const { width, height = 900, slow = 1, name } of views.flatMap((v) => ["big-new.ts", "big-mod.ts"].map((name) => ({ ...v, name })))) {
    const touch = width < 1000;
    const page = await browser.page();
    const at = `${width} px${slow > 1 ? `, ${slow}x slower CPU` : ""}, ${name}`;
    const until = async (expr) => {
      for (let n = 0; n < 400; n++) { if (await page.evaluate(`Boolean(${expr})`)) return; await page.sleep(40); }
      throw new Error(`${at}: timeout: ${expr}`);
    };
    await page.setViewport({ width, height, mobile: touch, scale: touch ? 2 : 1 });
    await page.addInitScript("localStorage.clear()");
    await page.goto(hub.base);
    if (touch) {
      await page.evaluate(`document.querySelector('[aria-label="Open projects and threads"]')?.click()`);
      await page.sleep(500);
    }
    await page.clickText(A.title);
    await page.sleep(500);
    await page.press("Meta+Shift+d");
    const list = `document.querySelector('[data-craft="changes-review"]')`;
    await until(`${list}?.querySelector("[data-uncommitted-count]")`);
    await page.evaluate(`[...${list}.querySelectorAll("[role=tab]")].find((b) => b.textContent.startsWith("Uncommitted")).click()`);
    await until(`${list}.dataset.scope === "uncommitted" && ${list}.dataset.state === "ready"`);
    await page.evaluate(`(${probe})(${JSON.stringify(name)})`);
    await page.evaluate(`big.row().querySelector("button").click()`);
    await until(`big.row().querySelector("[data-windowed] [data-line]")`);
    await page.sleep(400);
    if (slow > 1) await page.cdp("Emulation.setCPUThrottlingRate", { rate: slow });

    const out = { at, split: await page.evaluate(`${list}.dataset.split`), blocks: await page.evaluate("big.slots().children.length") };
    // 130 px a frame is a hard flick on an iPhone (about 8,000 px a second).
    out.flick = await page.evaluate("big.scroll(130, 250)");
    out.back = await page.evaluate("big.scroll(-130, 260)");
    out.through = await page.evaluate("big.scroll(600, 5000, true)");
    if (name === "big-new.ts") assert.equal(out.through.seen, NEW_LINES, `${at}: some lines were never drawn`);
    out.jumpFrames = [];
    for (const share of [0.1, 0.8, 0.35, 0.95, 0.02, 0.5]) out.jumpFrames.push(await page.evaluate(`big.jump(${share})`));

    // Selected text, then an agent's unrelated edit while it is selected.
    await page.evaluate("big.jump(0.2)");
    const picked = await page.evaluate("big.select()");
    assert.doesNotMatch(picked, /Added line|\+$/m, `${at}: the copied text has more than the code`);
    assert.ok(picked.length > 100, `${at}: only this was selected: ${JSON.stringify(picked)}`);
    await page.evaluate("big.jump(0.9)");
    assert.equal(await page.evaluate("document.getSelection().toString()"), picked, `${at}: the selection was lost far away`);
    fs.writeFileSync(path.join(A.cwd, "other.ts"), `${at}\n`);
    await until(`${list}.querySelector('[data-craft="updates-available"]')`);
    await page.evaluate("big.jump(0.2)");
    assert.equal(await page.evaluate("document.getSelection().toString()"), picked, `${at}: the selection was lost on the way back`);
    await page.evaluate("document.getSelection().removeAllRanges()");

    // An open comment, with its text, and then the saved one.
    const id = await page.evaluate(`(() => { const all = big.lines(); return all[Math.floor(all.length / 2)].dataset.line; })()`);
    const line = `big.slots().querySelector('[data-line="${id}"]')`;
    if (touch) {
      await page.evaluate(`${line}.scrollIntoView({ block: "center" })`);
      await page.evaluate("big.painted()");
      await page.evaluate(`${line}.click()`);
      await until(`big.row().querySelector('[data-craft="line-bar"]')`);
      await page.evaluate(`[...big.row().querySelectorAll('[data-craft="line-bar"] button')].find((b) => b.textContent === "Comment").click()`);
    } else await page.evaluate(`${line}.querySelector('[data-craft="comment-plus"]').click()`);
    await until(`${line}?.querySelector("textarea")`);
    await page.type('[data-craft="review-comment"] textarea', "Keep this");
    await page.evaluate("big.jump(0.95)");
    assert.equal(await page.evaluate(`${line}?.querySelector("textarea")?.value`), "Keep this", `${at}: the open comment was lost`);
    assert.equal(await page.evaluate("document.activeElement.tagName"), "TEXTAREA", `${at}: the comment lost focus`);
    await page.evaluate(`[...${line}.querySelectorAll("button")].find((b) => b.textContent === "Add comment").click()`);
    await until(`!big.slots().querySelector("textarea")`);
    await page.evaluate("document.activeElement?.blur()");
    await page.evaluate("big.jump(0.01)");
    await page.evaluate("big.jump(0.99)");
    out.released = await page.evaluate(`!${line}`);
    await page.evaluate("big.jump(0)");
    for (let n = 0; n < 400 && !(await page.evaluate(`Boolean(${line})`)); n++) await page.evaluate("big.scroll(600, 1)");
    assert.match(await page.evaluate(`${line}?.textContent ?? ""`), /Keep this/, `${at}: the saved comment was lost`);
    fs.rmSync(path.join(A.cwd, "other.ts"));
    out.kept = "selection, open comment, saved comment";
    results.push(out);
    console.log(JSON.stringify(out));
    await page.close();
  }
  const bad = results.flatMap((r) => ["flick", "back"].filter((k) => r[k].blankFrames || r[k].jumps).map((k) => `${r.at}, ${k}: ${JSON.stringify(r[k])}`));
  assert.deepEqual(bad, [], "blank lines or jumps while scrolling");
  assert.ok(results.every((r) => r.jumpFrames.every((n) => n > 0)), "a jump never filled in");
} finally {
  hub?.stop();
  await browser?.shutdown();
  browser?.close();
  chrome?.kill("SIGKILL");
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
