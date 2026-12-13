/**
 * Attachment drag-and-drop QA script (PR 7 / ADR 0064).
 *
 * Run against a throwaway hub with `HUB_ATTACHMENTS_TEST_ONLY=on`:
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route "/" --script ops/qa/scripts/attachment-drop.mjs
 *
 * Verifies flag-off renders no drop overlay, and flag-on handles text drags without
 * hijacking selection, renders ONE destination highlight over thread/composer, cancels
 * cleanly on Escape, and drops mixed batches in exact order without duplicate tiles.
 */
const COMPOSER = 'textarea[aria-label="Message"]';

export default async function ({ page, width, assert, control }) {
  await page.waitFor(COMPOSER, 10_000);

  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  if (!policy?.attachments) {
    const overlay = await page.evaluate(
      `Boolean(document.querySelector('[data-attachment-drop-overlay]'))`
    );
    assert.equal(overlay, false, "drop overlay must stay absent when attachments flag is off");
    return;
  }

  // Navigate from Hub home into the Rhythm thread if needed so thread main + composer are mounted.
  const desktop = width >= 900;
  const inThread = await page.evaluate(`Boolean(document.querySelector('main[aria-label="Conversation"]'))`);
  if (!inThread) {
    if (!desktop) await page.click('button[aria-label="Open projects and threads"]');
    const scope = desktop ? "aside" : '[role="dialog"]';
    await page.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
    await page.evaluate(`(() => {
      document.querySelector(${JSON.stringify(`${scope} button[aria-label="Open Rhythm"]`)})?.click();
      return true;
    })()`);
    await page.sleep(250);
    await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})]
        .find((b) => b.textContent.includes("Practice streaks on the home screen"));
      btn?.click();
      return true;
    })()`);
    await page.waitFor('main[aria-label="Conversation"]', 10_000);
    await page.waitFor(COMPOSER, 10_000);
  }

  await control(`${width}px: text drags do not activate file drop highlight`, async () => {
    const overlayShown = await page.evaluate(`(() => {
      const target = document.querySelector('main[aria-label="Conversation"]');
      const dt = new DataTransfer();
      dt.setData("text/plain", "selected message prose");
      target.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
      target.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
      const shown = Boolean(document.querySelector('[data-attachment-drop-overlay]'));
      target.dispatchEvent(new DragEvent("dragleave", { dataTransfer: dt, bubbles: true, cancelable: true }));
      return shown;
    })()`);
    assert.equal(overlayShown, false, "text-only drag does not activate file drop overlay");
  });

  await control(`${width}px: Esc cancels drag highlight and blocks drop attachment`, async () => {
    await page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      t.value = "Draft stays during drop";
      t.dispatchEvent(new Event("input", { bubbles: true }));

      const main = document.querySelector('main[aria-label="Conversation"]');
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([1, 2, 3])], "cancel-drop.txt", { type: "text/plain" }));
      main.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
      main.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
      return true;
    })()`);

    await page.waitFor('[data-attachment-drop-overlay]', 5_000);
    const overlayCount = await page.evaluate(
      `document.querySelectorAll('[data-attachment-drop-overlay]').length`
    );
    assert.equal(overlayCount, 1, "at most one drop highlight overlay is mounted");

    await page.press("Escape");
    await page.sleep(80);
    const hiddenAfterEsc = await page.evaluate(
      `!document.querySelector('[data-attachment-drop-overlay]')`
    );
    assert.equal(hiddenAfterEsc, true, "Escape hides the drop overlay immediately");

    // Subsequent drop in the same Escape-cancelled drag must attach 0 files.
    await page.evaluate(`(() => {
      const form = document.querySelector('[data-craft="composer"]');
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([1, 2, 3])], "cancel-drop.txt", { type: "text/plain" }));
      form.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      return true;
    })()`);
    await page.sleep(80);

    const tilesAfterEsc = await page.evaluate(
      `document.querySelectorAll('[data-attachment-tile]').length`
    );
    assert.equal(tilesAfterEsc, 0, "Escape-cancelled drop attaches zero tiles");
  });

  await control(`${width}px: mixed batch drop on thread message creates one ordered batch without duplicates`, async () => {
    await page.evaluate(`(() => {
      const msgOrMain =
        document.querySelector('article[data-message-id]') ??
        document.querySelector('main[aria-label="Conversation"]');
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "drop-one.png", { type: "image/png" }));
      dt.items.add(new File([new Uint8Array([104, 101, 108, 108, 111])], "drop-two.txt", { type: "text/plain" }));
      msgOrMain.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
      msgOrMain.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
      msgOrMain.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      return true;
    })()`);

    await page.waitFor('[data-attachment-tile]', 5_000);
    await page.sleep(100);

    const summary = await page.evaluate(`(() => ({
      overlayGone: !document.querySelector('[data-attachment-drop-overlay]'),
      names: [...document.querySelectorAll('[data-attachment-tile]')].map((el) => el.textContent ?? ""),
      draft: document.querySelector(${JSON.stringify(COMPOSER)}).value
    }))()`);
    assert.equal(summary.overlayGone, true, "overlay closes after drop");
    assert.equal(summary.names.length, 2, "exactly two tiles attached without duplicates");
    assert.equal(summary.names[0]?.includes("drop-one.png"), true, "first dropped file keeps position 1");
    assert.equal(summary.names[1]?.includes("drop-two.txt"), true, "second dropped file keeps position 2");
    assert.equal(summary.draft, "Draft stays during drop", "composer draft stays intact");
  });
}
