import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { accessibilityIssues, settleSurface } from "./calm.mjs";
import { writeApng } from "../apng.mjs";
import { writeLongStream } from "../fixtures/longStream.mjs";
import { bootHub } from "../hub.mjs";
import { openSampleThread, setDraft } from "../openThread.mjs";

const draft = "Keep this selection and the rest of my draft";
const queued = "Follow up on this answer";

export async function rollback(browser, scratch, out) {
  fs.mkdirSync(scratch, { recursive: true });
  if (out) fs.mkdirSync(out, { recursive: true });
  const agyReplay = writeLongStream(path.join(scratch, "stream.jsonl"), { seconds: 90, wordsPerSecond: 9 });
  const hub = await bootHub(scratch, { agyReplay });
  try {
    for (const width of [1440, 390]) {
      const page = await browser.page();
      let recording = false;
      const capture = async () => {
        const frames = [];
        let at = Date.now();
        while (recording) {
          const png = await page.capture();
          const now = Date.now();
          if (frames.length) frames.at(-1).ms = now - at;
          frames.push({ png, ms: 125 });
          at = now;
          await page.sleep(125);
        }
        writeApng(path.join(out, `rollback-${width}.png`), frames);
      };
      try {
        const mobile = width === 390;
        await page.setViewport({ width, height: mobile ? 844 : 900, mobile, scale: 1 });
        await page.setMedia({ theme: "dark", reducedMotion: mobile });
        await page.goto(hub.base);
        await page.evaluate("localStorage.clear(); sessionStorage.clear()");
        await page.goto(hub.base);
        await page.waitFor('[data-calm-ui="false"]');
        await openSampleThread(page, width);
        await page.sleep(600);
        await setDraft(page, "Explain the streak helper");
        await page.press("Enter");
        await page.waitFor('button[aria-label="Stop generation"]');
        await setDraft(page, queued);
        await page.press("Enter");
        await page.waitFor("[data-queued-chip]");
        await setDraft(page, draft);
        await page.evaluate(`(window.originalField = document.querySelector('textarea[aria-label="Message"]'),
          originalField.setSelectionRange(10, 19), true)`);
        const state = () => page.evaluate(`({
          same: originalField.isConnected, draft: originalField.value,
          selection: originalField.value.slice(originalField.selectionStart, originalField.selectionEnd),
          queue: [...document.querySelectorAll("[data-queued-chip]")].map(el => el.textContent),
          answer: [...document.querySelectorAll('article[data-message-id]')].at(-1).innerText
        })`);
        await page.sleep(1300);
        const start = await state();
        assert.equal(start.selection, "selection");
        assert.equal(start.queue.length, 1);
        assert(start.queue[0].includes(queued));
        assert.match(start.answer, /The cache key/);
        const exercise = async () => {
          for (const enabled of [true, false]) {
            await page.press("Meta+k");
            await page.type('[role="combobox"]', "Toggle Calm UI");
            await page.waitFor('[data-command="toggle-calm-ui"][aria-selected=true]');
            if (enabled) {
              await settleSurface(page);
              assert.deepEqual(await accessibilityIssues(page), []);
            }
            await page.press("Enter");
            await page.waitFor(`[data-calm-ui="${enabled}"]`);
            await page.sleep(450);
            const now = await state();
            assert(now.same);
            assert.equal(now.draft, draft);
            assert.equal(now.selection, start.selection);
            assert.deepEqual(now.queue, start.queue);
            assert.equal(await page.evaluate('localStorage.getItem("calmUi")'), enabled ? "1" : "0");
            assert(now.answer.includes("The cache key") && now.answer.length > start.answer.length, "stream did not advance");
            start.answer = now.answer;
          }
        };
        recording = Boolean(out);
        await Promise.all([out && capture(), exercise().finally(() => { recording = false; })]);
        await page.click('button[aria-label="Remove queued message"]');
        await setDraft(page, "");
        await page.click('button[aria-label="Stop generation"]');
        await page.sleep(650);
        const selection = await page.evaluate(`(() => {
          const text = document.querySelector("article[data-message-id] p");
          const range = document.createRange();
          range.selectNodeContents(text);
          const s = getSelection();
          s.removeAllRanges();
          s.addRange(range);
          return s.toString();
        })()`);
        assert(selection.includes("streak"));
        for (const enabled of [true, false]) {
          await page.press("Meta+k");
          await page.type('[role="combobox"]', "Toggle Calm UI");
          await page.press("Enter");
          await page.waitFor(`[data-calm-ui="${enabled}"]`);
          await page.sleep(400);
          assert.equal(await page.evaluate("getSelection().toString()"), selection, "selected reply text");
        }
        await page.press("Alt+Meta+4");
        const setting = '[role="switch"][aria-label="Calm UI"]';
        await page.waitFor(setting + '[aria-checked=false]');
        await page.click(setting);
        await page.waitFor(setting + '[aria-checked=true]');
        await page.press("Space");
        await page.waitFor(setting + '[aria-checked=false]');
        await page.press("Space");
        await page.waitFor(setting + '[aria-checked=true]');
        await settleSurface(page);
        if (out) await page.screenshot(path.join(out, `preferences-${width}.png`));
        assert.deepEqual(await accessibilityIssues(page), []);
        await page.goto(hub.base);
        await page.waitFor('[data-calm-ui="true"]');
      } catch (err) {
        if (out) await page.screenshot(path.join(out, `failure-${width}.png`));
        throw err;
      } finally {
        await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
        await page.close();
      }
    }
  } finally {
    hub.child.kill("SIGKILL");
  }
}
