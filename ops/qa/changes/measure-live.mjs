/* global console, fetch, performance, setTimeout */
// ADR 0058 slice 4. Warm and cold captures over HTTP for every fixture, and the time from a saved
// file to the first frame that shows it, with the processes, CPU, memory and bytes they cost.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { ensureBuild } from "../hub.mjs";
import { cleanGitEnv, countProcesses, hubCpu, hubRss, liveHub, quantiles } from "./live.mjs";

const RUNS = 31;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "changes-live-"));
cleanGitEnv();
const lines = (n, tag) => Array.from({ length: n }, (_, i) => `export const value_${i} = "${tag} ${i}";\n`).join("");
/** The name, what is on disk before the runs, and the file each run rewrites. */
const FIXTURES = {
  "1 file": (w) => w("a.ts", lines(40, "x")),
  // About 1 MiB changed in all, 40 KiB a file, as in the slice 1 and 2 measurements.
  "25 files, 1 MiB": (w) => { for (let i = 0; i < 25; i++) w(`m/${i}.ts`, lines(1100, `x${i}`)); },
  "250 files": (w) => { for (let i = 0; i < 250; i++) w(`m/${i}.ts`, lines(20, `x${i}`)); },
  "1,000 files": (w) => { for (let i = 0; i < 1000; i++) w(`m/${i}.ts`, lines(8, `x${i}`)); },
  "one 1 MiB file": (w) => w("a.ts", lines(28_000, "x").slice(0, 1024 ** 2 - 100)),
  // The private review takes up to 2,048 files. Past that it says so instead of showing a part.
  "1,900 untracked": (w) => { for (let i = 0; i < 1900; i++) w(`u/${i % 50}/${i}.txt`, `${i}\n`); }
};
const TARGET = { "1 file": "a.ts", "one 1 MiB file": "a.ts", "1,900 untracked": "u/0/0.txt" };

async function captures(name) {
  const root = path.join(scratch, name.replace(/\W+/g, "-"));
  fs.mkdirSync(root, { recursive: true });
  const counter = countProcesses(root);
  const hub = await liveHub(path.join(root, "hub"));
  const { cwd, id } = hub.threads.A;
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); fs.writeFileSync(path.join(cwd, file), text); };
  try {
    FIXTURES[name](write);
    // Tracked files, so both sides exist. The untracked fixture stays untracked.
    if (name !== "1,900 untracked") {
      execFileSync("git", ["add", "-A"], { cwd });
      execFileSync("git", ["commit", "-qm", "base"], { cwd });
      for (const file of execFileSync("git", ["ls-files", "m", "a.ts"], { cwd, encoding: "utf8" }).trim().split("\n")) {
        write(file, fs.readFileSync(path.join(cwd, file), "utf8").replaceAll("value_", "item_"));
      }
    }
    const target = TARGET[name] ?? "m/0.ts";
    const text = fs.readFileSync(path.join(cwd, target), "utf8");
    const url = `${hub.base}/api/git/changes?workspaceId=qa-rhythm&threadId=${id}`;
    const samples = [];
    let bytes = 0;
    let files = 0;
    counter.reset();
    const cpu = hubCpu(hub.child.pid);
    for (let i = 0; i < RUNS; i++) {
      write(target, text + `// ${i}\n`);
      const start = performance.now();
      const response = await fetch(`${url}&fresh=1`);
      const body = await response.text();
      samples.push(performance.now() - start);
      const p = JSON.parse(body);
      assert.equal(p.error, null);
      bytes = body.length;
      files = p.uncommitted.files.length;
    }
    const used = counter.read();
    const out = { name, files, coldMs: Math.round(samples[0]), warm: quantiles(samples.slice(1)), gitPerCapture: +(used.git / RUNS).toFixed(1), hubCpuMsPerCapture: Math.round((hubCpu(hub.child.pid) - cpu) * 1000 / RUNS), hubRssMiB: hubRss(hub.child.pid), bytes };
    // The same question with nothing changed is answered from the kept publication.
    const etag = (await fetch(url)).headers.get("etag");
    const same = await fetch(url, { headers: { "if-none-match": etag } });
    out.unchanged = { status: same.status, bytes: (await same.text()).length };
    // Writes land while it captures. Every answer is either whole or says it lost the race.
    let on = true;
    let writes = 0;
    const writer = (async () => { while (on) { write(target, text + `// race ${writes++}\n`); await new Promise((r) => setTimeout(r, 15)); } })();
    const raced = [];
    let refused = 0;
    for (let i = 0; i < 12; i++) {
      const start = performance.now();
      const p = await (await fetch(`${url}&fresh=1`)).json();
      raced.push(performance.now() - start);
      if (p.error) refused++;
      else assert.equal(p.uncommitted.files.reduce((n, f) => n + f.additions, 0), p.uncommitted.totalAdditions);
    }
    on = false;
    await writer;
    out.duringWrites = { ...quantiles(raced), refused, writes };
    console.log(JSON.stringify(out));
    return out;
  } finally {
    hub.stop();
    counter.restore();
  }
}

/** Saved file to first frame, with the page idle before each edit. */
async function visible(browser, name) {
  const root = path.join(scratch, "seen-" + name.replace(/\W+/g, "-"));
  fs.mkdirSync(root, { recursive: true });
  const counter = countProcesses(root);
  const hub = await liveHub(path.join(root, "hub"));
  const page = await browser.page();
  const { cwd, title } = hub.threads.A;
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); fs.writeFileSync(path.join(cwd, file), text); };
  try {
    FIXTURES[name](write);
    const target = TARGET[name] ?? "m/0.ts";
    const text = fs.readFileSync(path.join(cwd, target), "utf8");
    await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
    await page.addInitScript("localStorage.clear()");
    await page.goto(hub.base);
    await page.clickText(title);
    await page.press("Meta+Shift+d");
    const list = `document.querySelector('[data-craft="changes-review"]')`;
    const until = async (expr) => {
      for (let n = 0; n < 500; n++) { if (await page.evaluate(`Boolean(${expr})`)) return; await page.sleep(20); }
      throw new Error("Timeout: " + expr);
    };
    await until(`${list}?.querySelector("[data-uncommitted-count]")`);
    await page.evaluate(`[...${list}.querySelectorAll("[role=tab]")].find((b) => b.textContent.startsWith("Uncommitted")).click()`);
    await until(`document.querySelector("[data-review-badge]")?.dataset.scope === "uncommitted"`);
    await page.sleep(2500);
    // Both clocks are this Mac's. The page notes the first frame with the new counts in badge and list.
    await page.evaluate(`(() => { let last = ""; window.seen = []; requestAnimationFrame(function look() {
      const now = document.querySelector("[data-review-badge]")?.title + "|" + ${list}?.dataset.revision;
      if (now !== last) { last = now; window.seen.push(Date.now()); } requestAnimationFrame(look); }); return true; })()`);
    await page.sleep(100);
    const samples = [];
    counter.reset();
    const cpu = hubCpu(hub.child.pid);
    for (let i = 0; i < RUNS; i++) {
      await page.evaluate("window.seen.length = 0");
      const at = Date.now();
      write(target, text + "// more\n".repeat(i + 1));
      await until("window.seen.length > 0");
      samples.push(await page.evaluate("window.seen[0]") - at);
      await page.sleep(1300);
    }
    const used = counter.read();
    const active = { capturesPerEdit: +(used.captures / RUNS).toFixed(2), gitPerEdit: +(used.git / RUNS).toFixed(1), hubCpuMsPerEdit: Math.round((hubCpu(hub.child.pid) - cpu) * 1000 / RUNS) };
    // Then nothing changes for half a minute.
    await page.sleep(1500);
    counter.reset();
    const idleCpu = hubCpu(hub.child.pid);
    await page.sleep(30_000);
    const out = { name: `visible, ${name}`, coldMs: samples[0], warm: quantiles(samples.slice(1)), ...active, idle30s: { ...counter.read(), hubCpuMs: Math.round((hubCpu(hub.child.pid) - idleCpu) * 1000) } };
    console.log(JSON.stringify(out));
    return out;
  } finally {
    hub.stop();
    counter.restore();
    await page.close();
  }
}

let chrome, browser;
try {
  ensureBuild(scratch);
  for (const name of Object.keys(FIXTURES)) await captures(name);
  const { wsUrl } = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
  browser = await connect(wsUrl);
  for (const name of ["1 file", "25 files, 1 MiB"]) await visible(browser, name);
} finally {
  await browser?.shutdown();
  browser?.close();
  chrome?.kill("SIGKILL");
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
