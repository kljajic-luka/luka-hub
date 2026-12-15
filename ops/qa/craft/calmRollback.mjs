import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { accessibilityIssues, settleSurface } from "./calm.mjs";
import { writeApng } from "../apng.mjs";
import { writeLongStream } from "../fixtures/longStream.mjs";
import { setDraft } from "../openThread.mjs";
import { withCalmPage, withHub } from "./calmPage.mjs";

const draft = "Keep this selection and the rest of my draft";
const queued = "Follow up on this answer";

export async function rollback(browser, scratch, out) {
  fs.mkdirSync(scratch, { recursive: true });
  if (out) fs.mkdirSync(out, { recursive: true });
  const agyReplay = writeLongStream(path.join(scratch, "stream.jsonl"), { seconds: 90, wordsPerSecond: 9 });
  const shot = async (page, name) => { if (out) await page.screenshot(path.join(out, `${name}.png`)); };
  await withHub(scratch, { agyReplay }, async (hub) => {
    for (const width of [1440, 390]) await withCalmPage(browser, hub.base, { name: width, shot, width, calm: false, reducedMotion: width === 390 }, async (page) => {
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
      await shot(page, `preferences-${width}`);
      assert.deepEqual(await accessibilityIssues(page), []);
      await page.goto(hub.base);
      await page.waitFor('[data-calm-ui="true"]');
    });
    await defaults(browser, hub.base, shot);
  });
}

/**
 * ADR 0071: with nothing stored, a wide window starts in Calm UI and a narrow one in the old
 * layout. An explicit choice is never overwritten, and Settings and the palette roll back from
 * the default.
 */
async function defaults(browser, base, shot) {
  const stored = (page) => page.evaluate('localStorage.getItem("calmUi")');
  const setting = '[role="switch"][aria-label="Calm UI"]';
  await withCalmPage(browser, base, { name: "default-390", shot, width: 390, calm: "default", thread: false }, async (page) => {
    assert.equal(await stored(page), null, "a narrow window stores nothing by itself");
    await page.goto(base);
    await page.waitFor('[data-calm-ui="false"]');
    assert.equal(await stored(page), null);
  });
  await withCalmPage(browser, base, { name: "default-1440", shot, width: 1440, calm: "default" }, async (page) => {
    assert.equal(await stored(page), null, "the default writes nothing");
    await page.goto(base);
    await page.waitFor('[data-calm-ui="true"]');
    assert.equal(await stored(page), null);
    // Settings rolls back from the default and the choice is kept across a reload.
    await page.sleep(600);
    await page.press("Alt+Meta+4");
    // The shortcut can land before the page binds it. Try once more instead of guessing a longer wait.
    await page.waitFor(setting, 4000).catch(async () => { await page.press("Alt+Meta+4"); await page.waitFor(setting, 10_000); });
    await page.waitFor(setting + "[aria-checked=true]");
    await page.click(setting);
    await page.waitFor(setting + "[aria-checked=false]");
    assert.equal(await stored(page), "0");
    await page.goto(base);
    await page.waitFor('[data-calm-ui="false"]');
    assert.equal(await stored(page), "0", "an explicit off is not overwritten by the default");
    // The palette rolls forward again.
    await page.press("Meta+k");
    await page.type('[role="combobox"]', "Toggle Calm UI");
    await page.press("Enter");
    await page.waitFor('[data-calm-ui="true"]');
    assert.equal(await stored(page), "1");
  });
  // An explicit off at 1440 and an explicit on at 390 both survive a load.
  await withCalmPage(browser, base, { name: "explicit-1440", shot, width: 1440, calm: false, thread: false }, async (page) => {
    await page.goto(base);
    await page.waitFor('[data-calm-ui="false"]');
    assert.equal(await stored(page), "0");
  });
  await withCalmPage(browser, base, { name: "explicit-390", shot, width: 390, calm: true, thread: false }, async (page) => {
    await page.goto(base);
    await page.waitFor('[data-calm-ui="true"]');
    assert.equal(await stored(page), "1");
  });
}
