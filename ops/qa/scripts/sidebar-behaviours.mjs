/**
 * Sidebar behaviours (ADR 0048 B4, report slice 8): pinned, archive and filter, width 270–460 (ADR 0079)
 * remembered, ⌃⌘S, and auto-hide below 900 px.
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/sidebar-behaviours.mjs --route /
 *   npm run craft:gallery -- --slice b4-sidebar-behaviours --route / --script ops/qa/scripts/sidebar-behaviours.mjs
 *
 * The QA hub seeds a pinned "Release checklist" and an archived "Old tempo experiments"
 * (`ops/qa/fixtures.mjs`). Phones check pinned, archive and filter in the drawer; the Mac
 * width also checks resizing, the shortcut and the 900 px threshold, then puts things back.
 */
export default async function ({ page, width, assert, control }) {
  const desktop = width >= 900;
  if (!desktop) await page.click('button[aria-label="Open projects and threads"]');
  const scope = desktop ? "aside" : '[role="dialog"]';
  const texts = (sel) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(`${scope} ${sel}`)})].map((e) => e.innerText.trim())`);

  await control("a pinned thread sits under Pinned, not in its project", async () => {
    await page.waitFor(`${scope} section[aria-label="Pinned"]`, 15_000);
    const pinned = await texts('section[aria-label="Pinned"] [data-craft="sidebar-row"]');
    assert.equal(pinned.length, 1);
    assert.match(pinned[0], /Release checklist/);
    const projectRows = await texts('section[aria-label="Projects"] [data-craft="sidebar-row"]');
    assert.ok(!projectRows.some((t) => /Release checklist/.test(t)), "pinned thread is not repeated in Rhythm");
  });

  await control("archived threads leave the sidebar; the filter finds them, live first", async () => {
    const all = await texts('[data-craft="sidebar-row"]');
    assert.ok(!all.some((t) => /Old tempo experiments/.test(t)), "archived thread hidden");
    await page.click(`${scope} button[aria-label="Filter threads"]`);
    await page.type(`${scope} input[type="search"]`, "tempo");
    const hits = await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(`${scope} section[aria-label="Projects"] [data-craft="sidebar-row"] button[title]:not([aria-label^="Actions for"])`)})].map((b) => b.title)`);
    assert.equal(hits.length, 1, JSON.stringify(hits));
    assert.match(hits[0], /Old tempo experiments[\s\S]*Archived/);
    await page.press("Escape");
    assert.equal(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(`${scope} input[type="search"]`)}))`), false, "Escape closes the filter");
  });

  if (!desktop) return;

  const asideWidth = () => page.evaluate(`Math.round(document.querySelector("aside").getBoundingClientRect().width)`);
  await control("the sidebar resizes between 270 and 460 px and remembers its width", async () => {
    const start = await asideWidth();
    const edge = await page.evaluate(`(() => { const r = document.querySelector('[data-craft="sidebar-resize"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 300 }; })()`);
    await page.drag(edge, { x: edge.x + 60, y: edge.y });
    assert.equal(await asideWidth(), Math.min(460, start + 60));
    await page.drag({ x: edge.x + 60, y: edge.y }, { x: edge.x + 400, y: edge.y });
    assert.equal(await asideWidth(), 460);
    await page.drag({ x: edge.x + 460 - start, y: edge.y }, { x: 10, y: edge.y });
    assert.equal(await asideWidth(), 270);
    assert.equal(await page.evaluate(`localStorage.getItem("luka_hub_sidebar_width")`), "270");
    await page.evaluate(`localStorage.setItem("luka_hub_sidebar_width", "300"); location.reload(); true`);
    await page.waitFor('aside [data-craft="sidebar-resize"]', 15_000);
    assert.equal(await asideWidth(), 300);
    await page.evaluate(`localStorage.removeItem("luka_hub_sidebar_width"); location.reload(); true`);
    await page.waitFor('aside [data-craft="sidebar-resize"]', 15_000);
  });

  await control("⌃⌘S folds the sidebar to its rail and back", async () => {
    await page.press("Control+Meta+s");
    await page.sleep(400);
    assert.equal(await asideWidth(), 48);
    await page.press("Control+Meta+s");
    await page.sleep(400);
    assert.equal(await asideWidth(), 350);
  });

  await control("the sidebar hides below 900 px and returns at 900", async () => {
    const shown = () => page.evaluate(`getComputedStyle(document.querySelector("aside")).display !== "none"`);
    await page.setViewport({ width: 899, height: 900, mobile: false, scale: 1 });
    await page.sleep(200);
    assert.equal(await shown(), false, "hidden at 899 px");
    assert.ok(await page.evaluate(`Boolean(document.querySelector('button[aria-label="Open projects and threads"]').offsetParent)`), "menu button at 899 px");
    await page.setViewport({ width: 900, height: 900, mobile: false, scale: 1 });
    await page.sleep(200);
    assert.equal(await shown(), true, "shown at 900 px");
    await page.setViewport({ width, height: 900, mobile: false, scale: 1 });
    await page.sleep(200);
  });
}
