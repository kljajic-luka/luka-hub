/* global console, window, document, performance, setTimeout, MutationObserver, requestAnimationFrame, Response, ReadableStream, Event, getComputedStyle */
// ADR 0058 slice 4, part of reproduce.mjs: one shared watch, coming back, and reading while files
// change. The observer of reproduce.mjs checks every commit, mutation and frame meanwhile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { countProcesses, liveHub } from "./live.mjs";

/** Runs in the page, after `observe`. Nothing here reads file content. */
function control() {
  let hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  const original = window.fetch;
  const qa = window.qa = {
    stall: false, streams: 0, said: [], zero: 0,
    setHidden: (on) => { hidden = on; document.dispatchEvent(new Event("visibilitychange")); },
    /** What a phone does on the way back: several events at once. */
    comeBack: () => { qa.setHidden(false); window.dispatchEvent(new Event("pageshow")); window.dispatchEvent(new Event("online")); },
    list: () => document.querySelector('[data-craft="changes-review"]'),
    scroller: () => { let e = qa.list()?.parentElement; while (e && !/auto|scroll/.test(getComputedStyle(e).overflowY)) e = e.parentElement; return e; },
    row: (key) => qa.list()?.querySelector(`[data-review-file="${key}"]`),
    top: (key) => qa.row(key)?.getBoundingClientRect().top,
    pill: () => document.querySelector('[data-craft="updates-available"]'),
    /** Time from now to the first frame in which `test` holds. */
    seen: (test) => new Promise((resolve) => {
      const t = performance.now();
      requestAnimationFrame(function look() { if (test()) resolve(Math.round(performance.now() - t)); else requestAnimationFrame(look); });
    })
  };
  window.fetch = async (...args) => {
    const response = await original(...args);
    if (!String(args[0].url ?? args[0]).includes("/api/git/changes/stream") || !response.body) return response;
    qa.streams++;
    const reader = response.body.getReader();
    // A stalled connection: still open, nothing arrives, no error either.
    return new Response(new ReadableStream({
      async pull(out) {
        const { value, done } = await reader.read().catch(() => ({ done: true }));
        if (window.qa.stall) return new Promise(() => undefined);
        if (done) out.close();
        else out.enqueue(value);
      },
      cancel: () => reader.cancel()
    }), { status: response.status, headers: response.headers });
  };
  new MutationObserver(() => {
    const text = document.querySelector('[data-craft="review-status"]')?.textContent;
    if (text && text !== qa.last) qa.said.push(qa.last = text);
    const badge = document.querySelector("[data-review-badge]");
    if (window.expectFiles && (!badge || / 0 changed files/.test(badge.title))) qa.zero++;
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
}

/** A small repeatable generator, so a failing history can be run again. */
function random(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)] };
}

export async function liveReview(browser, root, { observe, helpers, truth, seeds = [1, 2, 3, 4], steps = 60 }) {
  fs.mkdirSync(root, { recursive: true });
  const counter = countProcesses(root);
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp);
  const oldTmp = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  // Every armed watch owns one canary folder there.
  const watches = () => fs.readdirSync(tmp).filter((n) => n.startsWith("luka-watch-")).length;
  const hub = await liveHub(path.join(root, "hub"));
  const pages = [];
  const result = {};
  try {
    const { A, B } = hub.threads;
    const git = (...args) => execFileSync("git", args, { cwd: A.cwd, encoding: "utf8" }).trim();
    const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(A.cwd, name)), { recursive: true }); fs.writeFileSync(path.join(A.cwd, name), text); };
    const name = (n) => `f${String(n).padStart(3, "0")}.txt`;
    const open = async () => {
      const page = await browser.page();
      pages.push(page);
      await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
      await page.addInitScript(`localStorage.clear(); (${observe})(${JSON.stringify({ [A.id]: "A", [B.id]: "B" })}); (${control})()`);
      await page.goto(hub.base);
      await page.clickText(A.title);
      await page.press("Meta+Shift+d");
      const h = helpers(page);
      await h.until(`qa.list()?.dataset.scope === "thread"`);
      await h.scope("Uncommitted");
      return { page, ...h };
    };
    for (let n = 10; n < 50; n++) write(name(n), `first ${n}\n`.repeat(12));
    const one = await open();
    const { page, until, scope } = one;
    const title = (t) => `Review Uncommitted: ${t.files} changed file${t.files === 1 ? "" : "s"} (+${t.add} −${t.del})`;
    const agrees = async (on = one) => {
      const t = truth(A.cwd, "HEAD");
      await on.until(`document.querySelector("[data-review-badge]")?.title === ${JSON.stringify(title(t))} && qa.list().querySelectorAll("[data-net-list] [data-review-file]").length === ${t.files}`);
    };
    const asked = (on = page) => on.evaluate("window.stats.asked");
    const pending = () => until("Boolean(qa.pill())");
    const accept = () => page.evaluate("qa.pill().click()");
    const key = (n) => `net:${name(n)}`;
    await agrees();
    await page.evaluate("window.expectFiles = true");
    // Sent after the first answer; a moment later the watch is armed and the page is quiet.
    await page.sleep(1200);

    // 1. Two pages of one folder: one watch, and one capture for both.
    const two = await open();
    await agrees(two);
    await page.sleep(1500);
    assert.equal(watches(), 1, "one watch for two pages");
    counter.reset();
    write(name(10), "second\n".repeat(12));
    await agrees();
    await agrees(two);
    await page.sleep(1200);
    result.twoPages = { watches: watches(), captures: counter.read().captures };
    assert.equal(result.twoPages.captures, 1, "one capture for two pages");
    await two.page.close();
    pages.splice(pages.indexOf(two.page), 1);

    // 2. Quiet: no captures and no requests while nothing changes. Closing the other tab brings this
    // one to the front, which is a reason to look once, so that settles first.
    await page.sleep(1500);
    counter.reset();
    const quiet = await asked();
    await page.sleep(6000);
    result.quiet = { ...counter.read(), requests: await asked() - quiet, seconds: 6 };
    assert.deepEqual([result.quiet.git, result.quiet.requests], [0, 0], "an idle page costs nothing");

    // 3. Reading: the same badge, rows, lines, offset, focus and selection while files change.
    await page.evaluate(`qa.row("${key(30)}").querySelector("button").click()`);
    await until(`Boolean(qa.row("${key(30)}").querySelector("[data-hunk]"))`);
    await page.evaluate(`(() => { const s = qa.scroller(); s.scrollTop += qa.top("${key(30)}") - 320; qa.row("${key(30)}").querySelector("button").focus({ preventScroll: true });
      const lines = qa.row("${key(30)}").querySelectorAll("[data-line]"); const r = document.createRange(); r.setStart(lines[1], 0); r.setEnd(lines[4], 1); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); qa.said.length = 0; return true; })()`);
    assert.ok(await page.evaluate("window.getSelection().toString().length") > 20, "no text was selected");
    const held = `JSON.stringify([document.querySelector("[data-review-badge]").title, qa.list().dataset.revision, qa.list().querySelector("[data-uncommitted-count]").textContent, qa.list().querySelectorAll("[data-review-file]").length, qa.row("${key(30)}").querySelectorAll("[data-line]").length, qa.row("${key(30)}").innerText.length, Math.round(qa.top("${key(30)}")), Math.round(qa.scroller().scrollTop), document.activeElement.getAttribute("aria-label"), window.getSelection().toString().length])`;
    const before = await page.evaluate(held);
    for (let n = 0; n < 4; n++) {
      write(name(n), "above\n".repeat(5));
      write(name(30), `changed ${n}\n`.repeat(14));
      fs.rmSync(path.join(A.cwd, name(45 - n)));
      await page.sleep(1300);
      assert.equal(await page.evaluate(held), before, "nothing moves while reading");
    }
    await pending();
    assert.deepEqual(await page.evaluate("qa.said"), ["Updates available"], "said once");

    // 4. One action takes the newest complete one. The open row stays where it was, with its new lines.
    const top = await page.evaluate(`qa.top("${key(30)}")`);
    await accept();
    await agrees();
    assert.ok(Math.abs(await page.evaluate(`qa.top("${key(30)}")`) - top) < 2, "the row being read moved");
    await until(`qa.row("${key(30)}").textContent.includes("changed 3")`);
    assert.equal(await page.evaluate("document.activeElement.closest('[data-review-file]')?.dataset.reviewFile"), key(30));
    assert.equal(await page.evaluate("Boolean(qa.pill())"), false);

    // 5. The row being read disappears: its nearest neighbour takes its place, with the focus.
    fs.rmSync(path.join(A.cwd, name(30)));
    for (let n = 4; n < 8; n++) write(name(n), "above\n");
    await pending();
    await accept();
    await agrees();
    assert.ok(Math.abs(await page.evaluate(`qa.top("${key(31)}")`) - top) < 2, "the nearest row is not where the old one was");
    assert.equal(await page.evaluate("document.activeElement.closest('[data-review-file]')?.dataset.reviewFile"), key(31));

    // 6. The badge opens its own exact list, also while the reader holds an older one.
    await page.evaluate(`qa.row("${key(31)}").querySelector("button").click()`);
    write(name(1), "held\n".repeat(3));
    await pending();
    const kept = await page.evaluate("qa.list().dataset.revision");
    await page.evaluate('document.querySelector("[data-review-badge]").click()');
    await page.sleep(400);
    assert.equal(await page.evaluate("qa.list().dataset.revision"), kept);
    assert.ok(await page.evaluate(`Boolean(qa.row("${key(31)}").querySelector("[data-hunk]"))`), "the open row was folded");
    // Closing the review gives the badge the newest state, and opening it again shows exactly that.
    await page.click('[data-craft="inspector"] button[aria-keyshortcuts="Escape"]');
    await until("!qa.list()");
    await until(`document.querySelector("[data-review-badge]").title === ${JSON.stringify(title(truth(A.cwd, "HEAD")))}`);
    await page.evaluate('document.querySelector("[data-review-badge]").click()');
    await until("qa.list()?.dataset.state === 'ready'");
    await agrees();

    // 7. Away and back. Several signs of return make one request, and old numbers stay until it answers.
    const away = async (seconds) => {
      await page.evaluate("qa.setHidden(true)");
      write(name(2), `away ${seconds}\n`.repeat(seconds));
      await page.sleep(seconds * 1000);
      const n = await asked();
      const ms = page.evaluate(`qa.seen(() => document.querySelector("[data-review-badge]")?.title === ${JSON.stringify(title(truth(A.cwd, "HEAD")))})`);
      await page.evaluate("qa.comeBack()");
      const seen = await ms;
      await page.sleep(1500);
      return { seconds, requests: await asked() - n, seenMs: seen, watches: watches() };
    };
    result.away = [await away(2), await away(10)];
    for (const a of result.away) assert.deepEqual([a.requests, a.watches], [1, 1], JSON.stringify(a));
    // Nobody looks: the watch goes away.
    await page.evaluate("qa.setHidden(true)");
    await page.sleep(17_000);
    assert.equal(watches(), 0, "no watch without a reader");
    await page.evaluate("qa.comeBack()");
    await agrees();

    // 8. Offline, then back.
    await page.cdp("Network.enable");
    const offline = (on) => page.cdp("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await offline(true);
    write(name(3), "offline\n".repeat(4));
    await page.sleep(8000);
    const back = await asked();
    await offline(false);
    await page.evaluate("qa.comeBack()");
    await agrees();
    await page.sleep(1500);
    result.offline = { requests: await asked() - back, streams: await page.evaluate("qa.streams") };
    assert.equal(result.offline.requests, 1, "one request after being offline");

    // 9. A stream that stays open and silent. The page notices and asks by itself.
    await page.sleep(4000);
    await page.evaluate("qa.stall = true");
    const stalledAt = Date.now();
    write(name(4), "stalled\n".repeat(9));
    const want = title(truth(A.cwd, "HEAD"));
    for (let n = 0; n < 400 && await page.evaluate("document.querySelector('[data-review-badge]').title") !== want; n++) await page.sleep(100);
    result.stalledMs = Date.now() - stalledAt;
    assert.ok(result.stalledMs < 35_000, "a stalled stream was not noticed");
    await page.evaluate("qa.stall = false");
    await agrees();
    assert.equal(await page.evaluate("qa.zero"), 0, "a false zero");

    // A writer that never pauses: no capture can be whole. The last complete list stays and says it is old.
    const racing = Date.now() + 4000;
    let writes = 0;
    while (Date.now() < racing) { write(name(5), "race\n".repeat(1 + (writes++ % 40))); await new Promise((r) => setTimeout(r, 15)); }
    await agrees();
    result.nonstopWrites = writes;
    assert.equal(await page.evaluate("qa.zero"), 0, "a false zero while files keep changing");

    // 10. Generated histories: random edits, commits and stages against random reading.
    await page.evaluate("window.expectFiles = false");
    result.histories = [];
    for (const seed of seeds) {
      const rnd = random(seed);
      const files = () => fs.readdirSync(A.cwd).filter((f) => f.endsWith(".txt"));
      let edits = 0;
      for (let n = 0; n < steps; n++) {
        const r = rnd.next();
        const some = files();
        if (r < 0.3) write(name(rnd.int(60)), `${seed}.${n}\n`.repeat(1 + rnd.int(20)));
        else if (r < 0.4 && some.length) fs.appendFileSync(path.join(A.cwd, rnd.pick(some)), "more\n");
        else if (r < 0.48 && some.length > 3) fs.rmSync(path.join(A.cwd, rnd.pick(some)));
        else if (r < 0.54 && some.length) fs.renameSync(path.join(A.cwd, rnd.pick(some)), path.join(A.cwd, name(100 + rnd.int(50))));
        else if (r < 0.59) git("add", "-A");
        else if (r < 0.62) { git("add", "-A"); git("commit", "-qm", "step", "--allow-empty"); }
        else if (r < 0.64) git("reset", "-q");
        else if (r < 0.76) await page.evaluate(`(() => { const all = [...qa.list()?.querySelectorAll("[data-net-list] [data-review-file] button") ?? []]; all[${rnd.int(40)} % (all.length || 1)]?.click(); })()`);
        else if (r < 0.84) await page.evaluate("qa.pill()?.click()");
        else if (r < 0.9) await page.evaluate(`{ const s = qa.scroller(); if (s) s.scrollTop = ${rnd.int(1200)}; }`);
        else if (r < 0.94) await page.evaluate(`(() => { const t = [...qa.list()?.querySelectorAll("[role=tab]") ?? []].find(b => b.textContent.startsWith(${JSON.stringify(rnd.pick(["This thread", "Uncommitted"]))})); t?.click(); })()`);
        else if (r < 0.97) { await page.clickText(B.title); await page.sleep(rnd.int(200)); await page.clickText(A.title); }
        else await page.evaluate(`window.hold = "A"; setTimeout(() => window.release?.(), ${200 + rnd.int(400)})`);
        if (r < 0.64) edits++;
        await page.sleep(rnd.int(120));
      }
      await page.evaluate("window.hold = null; window.release?.()");
      if (!(await page.evaluate("Boolean(qa.list())"))) await page.press("Meta+Shift+d");
      await until("Boolean(qa.list())");
      await scope("Uncommitted");
      // Writers stopped. Taking the update, if one waits, must give exactly what Git says.
      await page.sleep(1500);
      await page.evaluate("qa.pill()?.click()");
      const t = truth(A.cwd, "HEAD");
      if (t.files) await agrees();
      else await until(`qa.list().querySelectorAll("[data-net-list] [data-review-file]").length === 0`);
      result.histories.push({ seed, edits, files: t.files });
    }
    await page.sleep(200);
    const stats = await page.evaluate("window.stats");
    console.log(JSON.stringify({ name: "live", ...result, commits: stats.commits, mutations: stats.mutations, frames: stats.frames, pairs: stats.pairs, requests: stats.asked, bodies: stats.bodies, errors: stats.errors, folded: stats.folded }));
    assert.deepEqual(stats.errors, []);
    assert.equal(stats.folded, 0);
  } finally {
    hub.stop();
    counter.restore();
    process.env.TMPDIR = oldTmp;
    for (const page of pages) await page.close();
  }
}
