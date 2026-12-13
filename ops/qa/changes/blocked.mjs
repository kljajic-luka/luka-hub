/* global console, fetch */
// ADR 0058, amended 2026-12-13. A protected and a too large file among normal ones: each keeps its
// own row and label, the rest stays reviewable, and every total says that it is partial.
//   node --no-warnings ops/qa/changes/blocked.mjs [folder for shots]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { ensureBuild } from "../hub.mjs";
import { cleanGitEnv, liveHub } from "./live.mjs";

const shots = process.argv[2];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "changes-blocked-"));
cleanGitEnv();
const SECRET = "never-show-this-value";
const list = `document.querySelector('[data-craft="changes-review"]')`;
const badge = `document.querySelector("[data-review-badge]")`;
let chrome, browser, hub;
try {
  ensureBuild(scratch);
  hub = await liveHub(path.join(scratch, "hub"));
  const { cwd, title, id } = hub.threads.A;
  const write = (name, text) => fs.writeFileSync(path.join(cwd, name), text);
  write("README.md", fs.readFileSync(path.join(cwd, "README.md"), "utf8") + "One more line.\n");
  write("streak.ts", "export const days = 7;\n");
  write(".env.example", `TOKEN=${SECRET}\n`);
  write("recording.wav.txt", "x".repeat(10 * 1024 ** 2 + 1));
  const { wsUrl } = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
  browser = await connect(wsUrl);
  const answer = await (await fetch(`${hub.base}/api/git/changes?workspaceId=qa-rhythm&threadId=${id}&fresh=1`)).text();
  assert.ok(!answer.includes(SECRET), "the answer never carries protected content");

  for (const { width, height, theme } of [1440, 390].flatMap((width) => ["dark", "light"].map((theme) => ({ width, height: width > 800 ? 900 : 844, theme })))) {
    const phone = width < 800;
    const page = await browser.page();
    await page.setViewport({ width, height, mobile: phone, scale: 2 });
    await page.setMedia({ theme, reducedMotion: true });
    await page.addInitScript(`for (const k of Object.keys(localStorage)) if (!k.startsWith("luka_hub_theme")) localStorage.removeItem(k);`);
    await page.goto(hub.base);
    const shot = async (name) => { if (shots) await page.screenshot(path.join(shots, `${width}-${theme}-${name}.png`)); };
    const until = async (expr) => {
      for (let n = 0; n < 250; n++) { if (await page.evaluate(`Boolean(${expr})`)) return; await page.sleep(40); }
      await shot("failed");
      throw new Error(`${width} ${theme}: timeout: ${expr}`);
    };
    if (phone) {
      await page.evaluate(`document.querySelector('[aria-label*="idebar"], [aria-label*="threads"], [aria-label*="menu"]')?.click()`);
      await page.sleep(500);
    }
    await page.clickText(title);
    await page.sleep(700);
    await page.press("Meta+Shift+d");
    await until(`${list}?.querySelector("[data-uncommitted-count], [data-state]") || ${list}`);
    await page.evaluate(`[...${list}.querySelectorAll("[role=tab]")].find((b) => b.textContent.startsWith("Uncommitted")).click()`);
    await page.sleep(1200);
    await shot("list");
    await until(`${list}.dataset.state === "ready" && ${list}.querySelectorAll("[data-review-file]").length === 4`);
    const rows = await page.evaluate(`[...${list}.querySelectorAll("[data-review-file] button:first-child")].map((b) => ({ label: b.getAttribute("aria-label"), text: b.textContent, wide: b.scrollWidth > b.clientWidth + 1 }))`);
    assert.deepEqual(rows.map((r) => r.label), [
      "Added .env.example, Protected", "Modified README.md, 1 addition, 0 deletions", "Added recording.wav.txt, Too large", "Added streak.ts, 1 addition, 0 deletions"
    ]);
    for (const r of rows) assert.ok(!r.wide, `${r.label} is cut off`);
    assert.ok(rows[0].text.endsWith("Protected") && rows[2].text.endsWith("Too large"), "the label is on the row, in words");
    const head = await page.evaluate(`({ label: ${badge}.getAttribute("aria-label"), partial: ${badge}.querySelector("[data-partial]")?.textContent.trim(), right: ${badge}.getBoundingClientRect().right })`);
    assert.match(head.label, /4 files, 2 additions, 0 deletions, partial, 2 files not counted/);
    assert.equal(head.partial, "partial");
    assert.ok(head.right <= width, "the badge stays on the screen");
    const lost = await page.evaluate(`(() => { const row = document.querySelector(".titlebar-row"), edge = row.getBoundingClientRect().right; return [...row.querySelectorAll("button")].filter((b) => b.offsetParent && b.getBoundingClientRect().right > edge + 0.5).map((b) => b.getAttribute("aria-label") + " +" + Math.round(b.getBoundingClientRect().right - edge)); })()`);
    if (phone) assert.deepEqual(lost, [], "the badge pushes no title bar button off the screen");
    await page.evaluate(`${list}.querySelector("[data-review-file] button").click()`);
    await until(`${list}.textContent.includes("is never shown")`);
    assert.equal(await page.evaluate(`${list}.querySelector("[data-review-file]").querySelectorAll("[data-hunk], [data-line]").length`), 0);
    await shot("open");
    assert.ok(!(await page.evaluate("document.body.textContent")).includes(SECRET));
    if (!phone) {
      await page.evaluate(`[...${list}.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("Commit")).click()`);
      await until(`document.querySelector('[data-craft="commit-unread"]')`);
      assert.match(await page.evaluate(`document.querySelector('[data-craft="commit-unread"]').textContent`), /\.env\.example, recording\.wav\.txt/);
      await page.sleep(400);
      await shot("commit");
    }
    await page.close();
  }
  console.log("Blocked files: four rows, two labels, partial totals. 1440 and 390 px, light and dark.");
} finally {
  await browser?.shutdown();
  browser?.close();
  // Chrome still writes its profile while it goes, so wait for it before the folder is removed.
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) await new Promise((resolve) => { chrome.once("exit", resolve); chrome.kill("SIGKILL"); });
  hub?.stop();
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
