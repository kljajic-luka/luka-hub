import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { accessibilityIssues, settleSurface } from "./calm.mjs";
import { writeApng } from "../apng.mjs";
import { writeLongStream } from "../fixtures/longStream.mjs";
import { setDraft } from "../openThread.mjs";
import { withCalmPage, withHub } from "./calmPage.mjs";
import { until } from "../wait.mjs";

const draft = "Keep this selection and the rest of my draft";
const queued = "Follow up on this answer";

export async function rollback(browser, scratch, out) {
  fs.mkdirSync(scratch, { recursive: true });
  if (out) fs.mkdirSync(out, { recursive: true });
  const agyReplay = writeLongStream(path.join(scratch, "stream.jsonl"), { seconds: 90, wordsPerSecond: 9 });
  const shot = async (page, name) => { if (out) await page.screenshot(path.join(out, `${name}.png`)); };
  await withHub(scratch, { agyReplay }, async (hub) => {
    // The switch exists only below 900 px since slice 20b (a wide window is always Calm), so the
    // rollback is exercised where it still works; the wide window's upgrade is in `defaults`.
    for (const width of [390]) await withCalmPage(browser, hub.base, { name: width, shot, width, calm: false, reducedMotion: width === 390 }, async (page) => {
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
 * ADR 0071, slices 20b and 21: with nothing stored every window starts in Calm UI. A wide window
 * offers no switch, because it has no other layout. An old Mac rollback (a stored "0" on a wide
 * window) is cleared once on upgrade, and the draft typed on the old Home is still there. A narrow
 * window's explicit choice, "0" or "1", is never overwritten, and its old Home draft is kept.
 */
async function defaults(browser, base, shot) {
  const stored = (page) => page.evaluate('localStorage.getItem("calmUi")');
  const setting = '[role="switch"][aria-label="Calm UI"]';
  const words = "Words typed on the old Home before the upgrade";
  const oldDraft = `try { if (!sessionStorage.getItem("qa-draft")) { localStorage.setItem("luka-hub-composer-drafts-v1", ${JSON.stringify(JSON.stringify({ __hub__: words }))}); sessionStorage.setItem("qa-draft", "1"); } } catch {}`;
  const field = 'document.querySelector(\'textarea[aria-label="Message"]\')?.value';
  // Slice 21: a narrow window with nothing stored is Calm, writes nothing, and shows the old Home
  // draft on the bar as a draft without a project.
  await withCalmPage(browser, base, { name: "default-390", shot, width: 390, calm: "default", thread: false, init: oldDraft }, async (page) => {
    assert.equal(await stored(page), null, "a narrow window stores nothing by itself");
    await page.waitFor('textarea[aria-label="Message"]');
    assert.equal(await page.evaluate(field), words, "the old Home draft is kept");
    await page.goto(base);
    await page.waitFor('[data-calm-ui="true"]');
    assert.equal(await stored(page), null);
    // The switch is still offered here, so the default never hides its own way back.
    await page.press("Meta+k");
    await page.type('[role="combobox"]', "Toggle Calm UI");
    await page.waitFor('[data-command="toggle-calm-ui"]');
    await page.press("Escape");
  });
  // A stored "0" from before slice 21 stays legacy, with its Home draft where it was.
  await withCalmPage(browser, base, { name: "explicit-off-390", shot, width: 390, calm: false, thread: false, init: oldDraft }, async (page) => {
    await page.goto(base);
    await page.waitFor('[data-calm-ui="false"]');
    assert.equal(await stored(page), "0");
    assert.equal(JSON.parse(await page.evaluate('localStorage.getItem("luka-hub-composer-drafts-v1")')).__hub__, words);
  });
  await withCalmPage(browser, base, { name: "default-1440", shot, width: 1440, calm: "default" }, async (page) => {
    assert.equal(await stored(page), null, "the default writes nothing");
    await page.goto(base);
    await page.waitFor('[data-calm-ui="true"]');
    assert.equal(await stored(page), null);
    // Preferences has no Calm UI switch on a wide window, and neither has ⌘K.
    await page.sleep(600);
    const appearance = `[...document.querySelectorAll("button, [role=button]")].some((b) => b.textContent.startsWith("Appearance"))`;
    await page.press("Alt+Meta+4");
    // The shortcut can land before the page binds it. Try once more instead of guessing a longer wait.
    await until(page, appearance, 4000, "Preferences").catch(async () => { await page.press("Alt+Meta+4"); await until(page, appearance, 10_000, "Preferences"); });
    assert.equal(await page.evaluate(`document.querySelectorAll(${JSON.stringify(setting)}).length`), 0, "no Calm UI switch on a wide window");
    await page.press("Meta+k");
    await page.type('[role="combobox"]', "Toggle Calm UI");
    await page.sleep(400);
    assert.equal(await page.evaluate(`document.querySelectorAll('[data-command="toggle-calm-ui"]').length`), 0, "no Toggle Calm UI in ⌘K on a wide window");
    assert.equal(await stored(page), null);
  });
  // Upgrade: an old Mac rollback with a draft typed on the old Home. The page opens in Calm, the
  // stored "0" is gone, it is marked done, and the words are on the bar as a draft with no project.
  await withCalmPage(browser, base, { name: "upgrade-1440", shot, width: 1440, calm: false, expected: true, thread: false, init: oldDraft }, async (page) => {
    assert.equal(await stored(page), null, "the old Mac rollback is cleared");
    assert.equal(await page.evaluate('localStorage.getItem("calmUiWide")'), "1");
    await page.waitFor('textarea[aria-label="Message"]');
    assert.equal(await page.evaluate('document.querySelector(\'textarea[aria-label="Message"]\').value'), words, "the old Home draft is kept");
    assert.equal(JSON.parse(await page.evaluate('localStorage.getItem("luka-hub-composer-drafts-v1")')).__hub__, words);
    await shot(page, "upgrade-1440");
    // Once: a narrow window's own "0" stored after the upgrade survives the next wide load.
    await page.evaluate('localStorage.setItem("calmUi", "0")');
    await page.goto(base);
    await page.waitFor('[data-calm-ui="true"]');
    assert.equal(await stored(page), "0", "the migration runs once");
  });
  await withCalmPage(browser, base, { name: "explicit-390", shot, width: 390, calm: true, thread: false }, async (page) => {
    await page.goto(base);
    await page.waitFor('[data-calm-ui="true"]');
    assert.equal(await stored(page), "1");
  });
}
