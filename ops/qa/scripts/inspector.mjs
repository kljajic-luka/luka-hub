/* global process */
/**
 * Inspector gallery (ADR 0048 Phase D): opens a thread with changes and its inspector.
 *
 *   npm run craft:gallery -- --slice d1-inspector-shell --route / --script ops/qa/scripts/inspector.mjs
 *   INSPECTOR_VIEW=changes npm run craft:gallery -- ...   (opens a drill-in with ⌥⌘1–4 after opening)
 *   INSPECTOR_COMMENT=1 ...   (also drafts a line comment in the Changes review, where the build has one)
 *
 * Uses only controls that exist on main too (the thread row, the toolbar inspector button), so
 * the "before" build shows the old inspector in the same place.
 */
const VIEW_KEYS = { changes: "1", files: "2", context: "3", health: "4" };

export default async function ({ page, width, base }) {
  const desktop = width >= 1024;
  await page.evaluate(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("luka_hub_inspector")) localStorage.removeItem(k); return true; })()`);
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);
  // The first click can land while the sidebar is still settling: try a few times.
  for (let i = 0; i < 4; i += 1) {
    if (!desktop) {
      await page.click('button[aria-label="Open projects and threads"]');
      await page.sleep(400);
    }
    await page.clickText("Metronome click sound");
    const opened = await page.waitFor('textarea[aria-label="Message"]', 4_000).then(() => true, () => false);
    if (opened) break;
    if (i === 3) throw new Error("the thread did not open");
  }
  await page.sleep(400);
  await page.click(desktop ? 'button[aria-pressed][aria-label*="nspector"]' : 'button[aria-label^="Open inspector"]');
  await page.sleep(500);
  const view = process.env.INSPECTOR_VIEW;
  if (view && VIEW_KEYS[view]) {
    await page.press(`Alt+Meta+${VIEW_KEYS[view]}`);
    await page.sleep(500);
  }
  if (process.env.INSPECTOR_COMMENT) {
    const has = await page.evaluate(`Boolean(document.querySelector('[data-craft="comment-plus"]'))`);
    if (has) {
      await page.evaluate(`(() => { const b = [...document.querySelectorAll('[data-craft="comment-plus"]')].at(-1); b.click(); return true; })()`);
      await page.waitFor('[data-craft="review-comment"] textarea', 5_000);
      await page.type('[data-craft="review-comment"] textarea', "Guard against an empty week before dividing.");
      await page.clickText("Add comment");
      await page.sleep(300);
    }
  }
}
