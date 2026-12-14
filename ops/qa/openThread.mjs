/** Opens the sample thread "Practice streaks" (Antigravity) from the sidebar. The home page has no composer. */
export async function openSampleThread(page, width) {
  const desktop = width >= 900;
  const scope = desktop ? "aside" : '[role="dialog"]';
  if (!desktop) {
    await page.waitFor('button[aria-label="Open projects and threads"]', 10_000);
    await page.click('button[aria-label="Open projects and threads"]');
  }
  await page.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
  await page.evaluate(`(() => { document.querySelector(${JSON.stringify(`${scope} button[aria-label^="Open Rhythm"]`)})?.click(); return true; })()`);
  await page.sleep(300);
  await page.evaluate(`(() => {
    [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})]
      .find((b) => b.textContent.includes("Practice streaks on the home screen")).click();
    return true;
  })()`);
  await page.waitFor("article[data-message-id]", 10_000);
  await page.waitFor('textarea[aria-label="Message"]', 10_000);
}

/** Writes the composer's text the way typing does: React ignores a plain `value =`. */
export async function setDraft(page, text) {
  await page.evaluate(`(() => {
    const t = document.querySelector('textarea[aria-label="Message"]');
    t.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ${JSON.stringify(text)});
    t.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  await page.sleep(50);
}

/** Every shot shares one hub, and drafts sync: takes out the tiles an earlier shot left. */
export async function clearTiles(page) {
  await page.sleep(400);
  for (let i = 0; i < 20; i += 1) {
    const left = await page.evaluate(`(() => {
      const button = document.querySelector('[data-attachment-tile] button[aria-label^="Remove "]');
      button?.click();
      return Boolean(button);
    })()`);
    if (!left) break;
    await page.sleep(80);
  }
  await page.evaluate(`(document.querySelector('button[aria-label="Dismiss undo"]')?.click(), true)`);
  await page.sleep(400);
}
