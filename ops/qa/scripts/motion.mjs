/**
 * Motion gallery (ADR 0048 E1): a thread with its inspector open, plus a recording of what a
 * click animates: the inspector sliding shut and open again on the slide spring, then a click
 * on another thread (the header settles), then a menu growing from its button.
 *
 *   npm run craft:gallery -- --slice e1-motion-tokens --route / --script ops/qa/scripts/motion.mjs --record
 *
 * Uses only controls that exist on main too, so the "before" build shows the old motion.
 */
export default async function ({ page, width, base, record }) {
  const desktop = width >= 1024;
  await page.evaluate(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("luka_hub_inspector")) localStorage.removeItem(k); return true; })()`);
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);
  for (let i = 0; i < 4; i += 1) {
    if (!desktop) {
      await page.click('button[aria-label="Open projects and threads"]');
      await page.sleep(500);
    }
    await page.clickText("Metronome click sound");
    const opened = await page.waitFor('textarea[aria-label="Message"]', 4_000).then(() => true, () => false);
    if (opened) break;
    if (i === 3) throw new Error("the thread did not open");
  }
  await page.sleep(500);
  if (!desktop) return;
  const inspector = 'button[aria-pressed][aria-label*="nspector"]';
  await page.click(inspector);
  await page.sleep(600);
  const steps = (async () => {
    await page.sleep(400);
    await page.click(inspector);
    await page.sleep(700);
    await page.click(inspector);
    await page.sleep(700);
    // Another thread in the sidebar: the header title settles (a click, so it may animate).
    await page.evaluate(`(() => { const rows = [...document.querySelectorAll('[data-craft="sidebar-row"] button, button[data-craft="sidebar-row"]')].filter((b) => b.getBoundingClientRect().height > 0 && !/Metronome click sound/.test(b.textContent || "") && !b.getAttribute("aria-expanded")); const r = rows[0] && rows[0].getBoundingClientRect(); return r ? { x: r.left + 40, y: r.top + r.height / 2 } : null; })()`).then(async (at) => {
      if (!at) return;
      await page.mouseDown?.(at.x, at.y);
      await page.mouseUp?.(at.x, at.y);
    });
    await page.sleep(900);
  })();
  await Promise.all([record("inspector-and-thread-switch", { seconds: 4, fps: 20 }), steps]);
}
