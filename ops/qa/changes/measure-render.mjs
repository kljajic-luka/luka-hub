/* global console, window, performance, PerformanceObserver, requestAnimationFrame */
// ADR 0058 slice 4. Long tasks, scrolling, disclosure and heap with large lists and large diffs,
// in the real app. Pass a CPU slowdown (4 is roughly a phone) as the first argument.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { bootHub, ensureBuild } from "../hub.mjs";

for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
const slow = Number(process.argv[2] ?? 1);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "changes-render-"));
const TITLE = "Onboarding copy for the first lesson";
const line = (i, v) => `  const value${i} = compute(${i}, "${v}", { retries: ${i % 7}, label: "row ${i}" });\n`;
const FIXTURES = {
  "25 files": (cwd) => { for (let i = 0; i < 25; i++) fs.writeFileSync(path.join(cwd, `f${String(i).padStart(4, "0")}.ts`), Array.from({ length: 200 }, (_, n) => line(n, "new")).join("")); },
  "250 files": (cwd) => { for (let i = 0; i < 250; i++) fs.writeFileSync(path.join(cwd, `f${String(i).padStart(4, "0")}.ts`), Array.from({ length: 20 }, (_, n) => line(n, "new")).join("")); },
  "1000 files": (cwd) => { for (let i = 0; i < 1000; i++) fs.writeFileSync(path.join(cwd, `f${String(i).padStart(4, "0")}.ts`), Array.from({ length: 5 }, (_, n) => line(n, "new")).join("")); },
  "11,000 lines": (cwd) => fs.writeFileSync(path.join(cwd, "f0000.ts"), Array.from({ length: 11000 }, (_, n) => line(n, "new")).join(""))
};

function watchPage() {
  const s = (window.perf = { tasks: [], frames: [] });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) s.tasks.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask", buffered: true });
  let last = performance.now();
  requestAnimationFrame(function tick(t) { s.frames.push(t - last); last = t; requestAnimationFrame(tick); });
  window.mark = () => { s.tasks.length = 0; s.frames.length = 0; return true; };
  window.report = () => {
    const f = [...s.frames].sort((a, b) => a - b);
    return { longest: Math.max(0, ...s.tasks.map((t) => t[1])), over50: s.tasks.length, frameP95: Math.round(f[Math.floor(f.length * 0.95)] ?? 0), worstFrame: Math.round(f.at(-1) ?? 0) };
  };
}

async function run(browser, name) {
  const root = path.join(scratch, name.replace(/\W+/g, "-"));
  const hub = await bootHub(root, {});
  const page = await browser.page();
  try {
    const { HubDatabase } = await import("../../../apps/server/dist/db.js");
    const { ensureThreadWorktree } = await import("../../../apps/server/dist/git.js");
    const db = new HubDatabase(path.join(root, ".hub/hub.sqlite"));
    const { id } = db.listThreads("qa-rhythm").find((t) => t.title === TITLE);
    const { worktreePath, worktreeBranch } = await ensureThreadWorktree({ repoPath: path.join(root, "projects/rhythm"), threadId: id, threadTitle: TITLE });
    db.updateThread(id, { worktreePath, worktreeBranch });
    db.close();
    FIXTURES[name](worktreePath);
    const until = async (expr) => {
      for (let n = 0; n < 1500; n++) { if (await page.evaluate(expr)) return; await page.sleep(20); }
      throw new Error("Timeout: " + expr);
    };
    const heap = async () => {
      await page.cdp("HeapProfiler.collectGarbage");
      const { metrics } = await page.cdp("Performance.getMetrics");
      const v = (k) => metrics.find((m) => m.name === k)?.value ?? 0;
      return { heapMiB: +(v("JSHeapUsedSize") / 1024 ** 2).toFixed(1), nodes: v("Nodes") };
    };
    await page.cdp("Performance.enable");
    await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
    await page.addInitScript(`localStorage.clear(); (${watchPage})()`);
    await page.goto(hub.base);
    await page.clickText(TITLE);
    await page.press("Meta+Shift+d");
    const list = `document.querySelector('[data-craft="changes-review"]')`;
    await until(`Boolean(${list}) && !!${list}.querySelector('[data-uncommitted-count]')`);
    await page.sleep(400);
    const before = await heap();
    if (slow > 1) await page.cdp("Emulation.setCPUThrottlingRate", { rate: slow });
    const step = async (action, done) => {
      await page.evaluate("window.mark()");
      // Time from the click to the first frame that shows the result, inside the page.
      const ms = await page.evaluate(`new Promise((resolve) => { const t = performance.now(); (${action})(); requestAnimationFrame(function look() { if (${done}) return resolve(Math.round(performance.now() - t)); requestAnimationFrame(look); }); })`);
      await page.sleep(500 * Math.max(1, slow / 2));
      return { ms, ...(await page.evaluate("window.report()")) };
    };
    const rows = `document.querySelectorAll("[data-net-list] [data-review-file]").length`;
    const out = { name, slow };
    out.list = await step(`() => [...${list}.querySelectorAll("[role=tab]")].find((b) => b.textContent.startsWith("Uncommitted")).click()`, `${rows} > 0`);
    out.open = await step(`() => document.querySelector("[data-net-list] [data-review-file] button").click()`, `document.querySelector('[data-net-list] [data-review-file] button').getAttribute("aria-expanded") === "true"`);
    await until(`Boolean(document.querySelector("[data-net-list] [data-hunk]"))`);
    await page.sleep(600);
    out.bodyTask = await page.evaluate("window.report()");
    const scroller = `(() => { let e = ${list}; while (e && !(e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; return e; })()`;
    await page.evaluate("window.mark()");
    await page.evaluate(`new Promise((resolve) => { const e = ${scroller}; if (!e) return resolve(0); const end = performance.now() + 2500; (function go() { e.scrollTop += 240; if (performance.now() < end && e.scrollTop + e.clientHeight < e.scrollHeight - 1) requestAnimationFrame(go); else resolve(e.scrollTop); })(); })`);
    out.scroll = await page.evaluate("window.report()");
    out.opened = await heap();
    if (slow > 1) await page.cdp("Emulation.setCPUThrottlingRate", { rate: 1 });
    out.fold = await step(`() => [...${list}.querySelectorAll("button")].find((b) => b.textContent === "Collapse all").click()`, `!document.querySelector("[data-net-list] [data-hunk]")`);
    await page.press("Meta+Shift+d");
    await page.sleep(700);
    out.before = before;
    out.after = await heap();
    console.log(JSON.stringify(out));
  } finally {
    hub.child.kill("SIGKILL");
    await page.close();
  }
}

let chrome, browser;
try {
  ensureBuild(scratch);
  const { wsUrl } = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
  browser = await connect(wsUrl);
  for (const name of Object.keys(FIXTURES)) await run(browser, name);
} finally {
  await browser?.shutdown();
  browser?.close();
  chrome?.kill("SIGKILL");
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
