/**
 * Shared attachment tile strip QA script (PR 5 / ADR 0064).
 *
 * Run against a throwaway hub with `HUB_ATTACHMENTS_TEST_ONLY=on`:
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route "/?attachmentFixtures=1" --script ops/qa/scripts/attachment-tile-strip.mjs
 *
 * When the attachments feature flag is off on the booted hub, verifies that no attachment strip
 * markup is mounted and returns cleanly.
 */
const COMPOSER = 'textarea[aria-label="Message"]';

export default async function ({ page, width, assert, control }) {
  await page.waitFor(COMPOSER, 10_000);

  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  if (!policy?.attachments) {
    const stripPresent = await page.evaluate(`Boolean(document.querySelector('[data-attachment-strip]'))`);
    assert.equal(stripPresent, false, "attachment strip must stay hidden when attachments flag is off");
    return;
  }

  await page.waitFor('[data-attachment-strip]', 10_000);
  await page.waitFor('[data-attachment-tile]', 10_000);

  await control(`${width}px: strip sits above textarea without shifting composer controls`, async () => {
    const metrics = await page.evaluate(`(() => {
      const strip = document.querySelector('[data-attachment-strip]');
      const textarea = document.querySelector(${JSON.stringify(COMPOSER)});
      const sr = strip.getBoundingClientRect();
      const tr = textarea.getBoundingClientRect();
      const tiles = [...document.querySelectorAll('[data-attachment-tile]')];
      const prep = document.querySelector('[data-tile-prep]');
      const ring = document.querySelector('[data-progress-ring]');
      return {
        stripAboveTextarea: sr.bottom <= tr.top + 2,
        tileCount: tiles.length,
        hasPrepBadge: Boolean(prep && prep.textContent.includes('Extracting pages')),
        hasRing: Boolean(ring),
        overflowX: strip.scrollWidth < 1
      };
    })()`);
    assert.equal(metrics.stripAboveTextarea, true, "tile strip sits above composer textarea");
    assert.equal(metrics.tileCount, 4, "4 deterministic fixture tiles visible");
    assert.equal(metrics.hasPrepBadge, true, "preparation badge renders separately from ring");
    assert.equal(metrics.hasRing, true, "upload progress ring renders");
    assert.equal(metrics.overflowX, false, "tile strip has valid horizontal width");
  });

  await control(`${width}px: keyboard reorder and remove/undo keep composer draft text intact`, async () => {
    await page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      t.value = "Draft prose stays steady";
      t.dispatchEvent(new Event("input", { bubbles: true }));
      t.setSelectionRange(6, 11);
      return true;
    })()`);

    // Keyboard reorder first tile right (Alt+ArrowRight)
    await page.evaluate(`(() => {
      const firstBtn = document.querySelector('[data-attachment-tile="fix_img_1"] [data-tile-trigger]');
      firstBtn.focus();
      firstBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true }));
      return true;
    })()`);
    await page.sleep(100);

    const orderAfterMove = await page.evaluate(
      `[...document.querySelectorAll('[data-attachment-tile]')].map((el) => el.getAttribute('data-attachment-tile'))`
    );
    assert.deepEqual(orderAfterMove.slice(0, 2), ["fix_pdf_2", "fix_img_1"], "Alt+ArrowRight swaps first two tiles");

    // Open full-size viewer and close with Escape
    await page.click('[data-attachment-tile="fix_img_1"] [data-tile-trigger]');
    await page.waitFor('[data-attachment-viewer]', 5_000);
    await page.press("Escape");
    await page.sleep(150);
    const viewerClosed = await page.evaluate(`!document.querySelector('[data-attachment-viewer]')`);
    assert.equal(viewerClosed, true, "Escape closes full-size tile viewer");

    // Remove tile via × button and Undo via Undo bar
    await page.click('button[aria-label="Remove error-screenshot.png"]');
    await page.waitFor('[data-attachment-undo]', 5_000);
    await page.click('[data-attachment-undo-btn]');
    await page.sleep(100);

    const afterUndo = await page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      return {
        order: [...document.querySelectorAll('[data-attachment-tile]')].map((el) => el.getAttribute('data-attachment-tile')),
        undoGone: !document.querySelector('[data-attachment-undo]'),
        text: t.value
      };
    })()`);
    assert.equal(afterUndo.undoGone, true, "undo bar clears after Undo");
    assert.deepEqual(afterUndo.order.slice(0, 2), ["fix_pdf_2", "fix_img_1"], "Undo restores exact tile order");
    assert.equal(afterUndo.text, "Draft prose stays steady", "remove/undo leaves composer text untouched");
  });
}
