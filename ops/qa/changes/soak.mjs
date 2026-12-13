/* global console, performance, setTimeout */
// ADR 0058 slice 4. 200 edits with the review opened, read, pinned, updated, closed, sent to the
// background and brought back, then everything must be back where it started. A longer run
// (`soak.mjs 500`) also proves the page's heap stays level once it is warm: a slow leak of 4 KiB a
// cycle passed the 200 cycles.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { ensureBuild } from "../hub.mjs";
import { cleanGitEnv, countProcesses, hubCpu, hubRss, liveHub } from "./live.mjs";

const CYCLES = Number(process.argv[2] ?? 200);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "changes-soak-"));
cleanGitEnv();
const counter = countProcesses(scratch);
const tmp = path.join(scratch, "tmp");
fs.mkdirSync(tmp);
const oldTmp = process.env.TMPDIR;
process.env.TMPDIR = tmp;
const entries = () => fs.readdirSync(tmp);
// Private captures: the ones a page holds, and any a thread's history keeps (none here).
const store = path.join(scratch, "hub/.hub/changes");
const captured = () => fs.readdirSync(store).filter((n) => n.startsWith("luka-review-")).length;
const kib = () => Number(execFileSync("du", ["-sk", store], { encoding: "utf8" }).split("\t")[0]);
let chrome, browser, hub;
try {
  ensureBuild(scratch);
  hub = await liveHub(path.join(scratch, "hub"));
  const { wsUrl } = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
  browser = await connect(wsUrl);
  const page = await browser.page();
  const { cwd, title } = hub.threads.A;
  const write = (n, text) => fs.writeFileSync(path.join(cwd, `s${n}.txt`), text);
  for (let n = 0; n < 20; n++) write(n, `start ${n}\n`.repeat(30));
  await page.cdp("Performance.enable");
  await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
  await page.addInitScript(`localStorage.clear(); (() => { let hidden = false;
    Object.defineProperty(document, "hidden", { get: () => hidden }); Object.defineProperty(document, "visibilityState", { get: () => hidden ? "hidden" : "visible" });
    window.setHidden = (on) => { hidden = on; document.dispatchEvent(new window.Event("visibilitychange")); }; })()`);
  await page.goto(hub.base);
  await page.clickText(title);
  const list = `document.querySelector('[data-craft="changes-review"]')`;
  const until = async (expr) => {
    for (let n = 0; n < 500; n++) { if (await page.evaluate(`Boolean(${expr})`)) return; await page.sleep(20); }
    throw new Error("Timeout: " + expr);
  };
  const open = async () => {
    await page.press("Meta+Shift+d");
    await until(`${list}?.querySelector("[data-uncommitted-count]")`);
    await page.evaluate(`[...${list}.querySelectorAll("[role=tab]")].find((b) => b.textContent.startsWith("Uncommitted")).click()`);
    await until(`${list}.querySelector("[data-review-file]")`);
  };
  const close = async () => { await page.click('[data-craft="inspector"] button[aria-keyshortcuts="Escape"]'); await until(`!${list}`); };
  const sample = async (at) => {
    await page.sleep(600);
    await page.cdp("HeapProfiler.collectGarbage");
    const { metrics } = await page.cdp("Performance.getMetrics");
    const v = (k) => metrics.find((m) => m.name === k)?.value ?? 0;
    const names = entries();
    const out = {
      at, heapMiB: +(v("JSHeapUsedSize") / 1024 ** 2).toFixed(1), nodes: v("Nodes"), listeners: v("JSEventListeners"), hubRssMiB: hubRss(hub.child.pid),
      watches: names.filter((n) => n.startsWith("luka-watch-")).length, captures: captured(), storedKiB: kib()
    };
    console.log(JSON.stringify(out));
    return out;
  };
  // One full round first, so code and caches that stay are part of the start.
  await open();
  await close();
  await page.sleep(12_000);
  const start = await sample("start");
  let warm;
  counter.reset();
  const cpu = hubCpu(hub.child.pid);
  const began = performance.now();
  for (let i = 0; i < CYCLES; i++) {
    await open();
    await page.evaluate(`${list}.querySelectorAll("[data-review-file] button")[${i % 10}].click()`);
    await until(`${list}.querySelector("[data-hunk]")`);
    write(i % 20, `cycle ${i}\n`.repeat(30 + (i % 50)));
    if (i % 4 === 3) {
      await page.evaluate("window.setHidden(true)");
      write((i + 7) % 20, `hidden ${i}\n`.repeat(20));
      await page.sleep(300);
      await page.evaluate("window.setHidden(false)");
    }
    await until(`document.querySelector('[data-craft="updates-available"]')`);
    await page.evaluate(`document.querySelector('[data-craft="updates-available"]').click()`);
    await until(`!document.querySelector('[data-craft="updates-available"]')`);
    await close();
    if ((i + 1) % 50 === 0) {
      const now = await sample(i + 1);
      if (i + 1 === 250) warm = now;
    }
  }
  const used = counter.read();
  console.log(JSON.stringify({ cycles: CYCLES, minutes: +((performance.now() - began) / 60_000).toFixed(1), gitPerCycle: +(used.git / CYCLES).toFixed(1), capturesPerCycle: +(used.captures / CYCLES).toFixed(2), hubCpuS: +(hubCpu(hub.child.pid) - cpu).toFixed(1) }));
  // Replaced captures expire after ten seconds.
  await page.sleep(14_000);
  const end = await sample("end");
  assert.equal(end.watches, 1);
  assert.ok(end.captures <= start.captures + 1, "captures left behind");
  assert.ok(end.heapMiB <= start.heapMiB + 4, "page heap grew");
  if (warm) assert.ok(end.heapMiB <= warm.heapMiB + 0.5, "page heap keeps growing");
  assert.ok(end.nodes <= start.nodes * 1.2 + 200, "page nodes left behind");
  // Nobody looks any more: the watch goes, and within a minute so does the last capture.
  await page.close();
  await new Promise((r) => setTimeout(r, 90_000));
  const left = entries();
  console.log(JSON.stringify({ at: "closed", watches: left.filter((n) => n.startsWith("luka-watch-")).length, captures: captured(), storedKiB: kib(), hubRssMiB: hubRss(hub.child.pid) }));
  assert.equal(left.filter((n) => n.startsWith("luka-watch-")).length, 0);
  assert.equal(captured(), 0, "captures left after the last page closed");
} finally {
  hub?.stop();
  counter.restore();
  process.env.TMPDIR = oldTmp;
  await browser?.shutdown();
  browser?.close();
  chrome?.kill("SIGKILL");
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
