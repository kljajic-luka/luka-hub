/**
 * Foldable sidebar groups.
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/sidebar-fold.mjs --route /
 *
 * Folds Earlier with a click, checks the rows hide and the count stays, reloads to see the
 * fold kept, opens it again from the keyboard, and ends with Earlier folded for the shot.
 */
export default async function ({ page, width, base, assert, control }) {
  const desktop = width >= 1024;
  const scope = desktop ? "aside" : '[role="dialog"]';
  const open = async () => {
    await page.goto(`${base}/`);
    await page.waitFor("#root > *", 15_000);
    if (!desktop) {
      await page.click('button[aria-label="Open projects and threads"]');
    }
    await page.waitFor(`${scope} [role="group"] h3 button`, 10_000);
  };
  const header = (label) =>
    page.evaluate(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${scope} [role="group"] h3 button`)})].find((x) => x.innerText.trim().toUpperCase().startsWith(${JSON.stringify(label.toUpperCase())})); if (!b) return null; const list = document.getElementById(b.getAttribute("aria-controls")); return { expanded: b.getAttribute("aria-expanded"), hidden: list.hidden, text: b.innerText.replace(/\\s+/g, " ").trim(), height: b.getBoundingClientRect().height }; })()`);
  const clickHeader = (label) =>
    page.evaluate(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${scope} [role="group"] h3 button`)})].find((x) => x.innerText.trim().toUpperCase().startsWith(${JSON.stringify(label.toUpperCase())})); b.click(); return true; })()`);

  // The throwaway hub is shared by every view: start with nothing folded.
  await page.goto(`${base}/`);
  await page.evaluate(`(() => { localStorage.removeItem("luka_hub_sidebar_folded_groups"); return true; })()`);
  await open();

  await control("group headings are buttons that say whether they are open", async () => {
    const earlier = await header("Earlier");
    assert.ok(earlier, "Earlier heading should be there");
    assert.equal(earlier.expanded, "true");
    assert.equal(earlier.hidden, false);
    if (!desktop) assert.ok(earlier.height >= 44, `touch target is ${earlier.height}px`);
  });

  await control("a click folds a group and keeps its count", async () => {
    await clickHeader("Earlier");
    await page.sleep(200);
    const earlier = await header("Earlier");
    assert.equal(earlier.expanded, "false");
    assert.equal(earlier.hidden, true);
    assert.match(earlier.text, /EARLIER\W*\d+/i);
  });

  await control("the fold survives a reload", async () => {
    await open();
    const earlier = await header("Earlier");
    assert.equal(earlier.expanded, "false");
  });

  await control("Enter on the heading opens it again", async () => {
    await page.evaluate(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${scope} [role="group"] h3 button`)})].find((x) => x.innerText.trim().toUpperCase().startsWith("EARLIER")); b.focus(); return true; })()`);
    await page.press("Enter");
    await page.sleep(200);
    assert.equal((await header("Earlier")).expanded, "true");
    await clickHeader("Earlier");
    await page.sleep(300);
  });
}
