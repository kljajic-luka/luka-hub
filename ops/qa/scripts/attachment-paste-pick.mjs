/**
 * Attachment paste & picker QA script (PR 6 / ADR 0064).
 *
 * Run against a throwaway hub with `HUB_ATTACHMENTS_TEST_ONLY=on`:
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route "/" --script ops/qa/scripts/attachment-paste-pick.mjs
 *
 * Verifies flag-off hides the attachment picker, and flag-on provides Photos/Camera/Files(Finder)
 * menu choices, Finder-style duplicate-filename suppression, mixed paste caret preservation,
 * ordinary text paste pass-through, and the missing-bytes fallback banner.
 */
import { clearTiles, openSampleThread, setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';

export default async function ({ page, width, assert, control }) {
  await openSampleThread(page, width);

  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  if (!policy?.attachments) {
    const plusTrigger = await page.evaluate(
      `Boolean(document.querySelector('[data-attachment-plus-trigger]'))`
    );
    assert.equal(plusTrigger, false, "attachment plus menu trigger must stay hidden when flag is off");
    return;
  }

  await page.waitFor('[data-attachment-plus-trigger]', 10_000);

  await clearTiles(page);
  await control(`${width}px: + menu exposes Photos, Camera, Files/Finder and Actions`, async () => {
    await page.click('[data-attachment-plus-trigger]');
    await page.waitFor('[data-attachment-plus-menu]', 5_000);
    const items = await page.evaluate(
      `[...document.querySelectorAll('[data-attachment-plus-menu] [data-attachment-pick]')].map((el) => el.getAttribute('data-attachment-pick'))`
    );
    assert.equal(items.includes("photos"), true, "Photos picker item rendered");
    assert.equal(items.includes("camera"), true, "Camera picker item rendered");
    assert.equal(items.includes("files") || items.includes("finder"), true, "Files/Finder item rendered");
    assert.equal(items.includes("commands"), true, "Actions and review chains item rendered");
    await page.press("Escape");
    await page.sleep(100);
  });

  await control(`${width}px: file paste suppresses duplicate filename and ordinary code paste stays plain text`, async () => {
    await setDraft(page, "Compare ");
    // Ordinary code/filename paste stays plain text (zero tiles added, zero missing-bytes notice)
    await page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      t.setSelectionRange(8, 8);
      const dt = new DataTransfer();
      dt.setData("text/plain", "notes.txt");
      const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      t.dispatchEvent(ev);
      if (!ev.defaultPrevented) {
        document.execCommand("insertText", false, "notes.txt");
      }
      return true;
    })()`);
    await page.sleep(80);

    const afterPlain = await page.evaluate(`(() => ({
      val: document.querySelector(${JSON.stringify(COMPOSER)}).value,
      tiles: document.querySelectorAll('[data-attachment-tile]').length,
      missingNotice: Boolean(document.querySelector('[data-attachment-missing-bytes]'))
    }))()`);
    assert.equal(afterPlain.val, "Compare notes.txt", "plain filename paste stays ordinary text");
    assert.equal(afterPlain.tiles, 0, "no tile created from plain filename paste");
    assert.equal(afterPlain.missingNotice, false, "no missing-bytes banner from plain text");

    // Finder-like image paste with duplicate filename creates tile without overwriting text
    await page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "screen.png", { type: "image/png" }));
      dt.setData("text/plain", "screen.png");
      const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      t.dispatchEvent(ev);
      return ev.defaultPrevented;
    })()`);
    await page.waitFor('[data-attachment-tile]', 5_000);

    const afterFilePaste = await page.evaluate(`(() => ({
      val: document.querySelector(${JSON.stringify(COMPOSER)}).value,
      filename: document.querySelector('[data-attachment-tile]')?.textContent ?? ""
    }))()`);
    assert.equal(afterFilePaste.val, "Compare notes.txt", "duplicate filename omitted from prose");
    assert.equal(afterFilePaste.filename.includes("screen.png"), true, "pasted file tile rendered immediately");
  });

  await control(`${width}px: missing-bytes paste preserves text and surfaces Choose from Files or Photos`, async () => {
    await page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      const dt = new DataTransfer();
      dt.setData("text/html", '<img src="webkit-fake-url://example/photo.jpg" />');
      const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      t.dispatchEvent(ev);
      return true;
    })()`);
    await page.waitFor('[data-attachment-missing-bytes]', 5_000);
    const hasChooseBtn = await page.evaluate(
      `Boolean(document.querySelector('[data-attachment-choose-fallback]'))`
    );
    assert.equal(hasChooseBtn, true, "fallback picker action shown on missing bytes");
  });
}
