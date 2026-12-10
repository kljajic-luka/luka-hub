/**
 * Status-first sidebar and manual rename (ADR 0038, PR 2).
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/sidebar-names.mjs --route /
 *
 * Checks the groups, renames a thread with F2 (desktop) or the pencil (phone), cancels a
 * rename with Escape, and makes a failed rename keep the old name with a plain message.
 * Desktop ends with the rail collapsed; phones end with the drawer open.
 */
export default async function ({ page, width, base, assert, control }) {
  const desktop = width >= 1024;
  // The throwaway hub is shared by every view: put the thread's name back first.
  await page.evaluate(`fetch("/api/threads").then((r) => r.json()).then(async (d) => {
    const t = d.threads.find((x) => x.title === "Honest practice streaks" || x.title === "Practice streaks on the home screen");
    if (t) await fetch("/api/threads/" + t.id, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Practice streaks on the home screen" }) });
    return true;
  })`);
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);
  if (!desktop) {
    await page.click('button[aria-label="Open projects and threads"]');
    await page.waitFor('[role="dialog"] [role="group"]', 10_000);
  }
  const scope = desktop ? "aside" : '[role="dialog"]';
  if (desktop) await page.waitFor('aside [role="group"]', 10_000);
  const groupLabels = () =>
    page.evaluate(`[...document.querySelectorAll(${JSON.stringify(`${scope} [role="group"] h3`)})].map((h) => h.textContent.replace(/[,\\s\\d]+$/, "").trim())`);

  await control("groups show Needs you first and hide empty groups", async () => {
    assert.deepEqual(await groupLabels(), ["Needs you", "Earlier"]);
    const text = await page.evaluate(`document.querySelector(${JSON.stringify(scope)}).innerText`);
    assert.match(text, /Asks: Use the woodblock or the rimshot/);
    assert.doesNotMatch(text, /\bEdit\b/);
    assert.match(text, /Read-only/);
  });

  const renameTo = async (from, to, { escape = false } = {}) => {
    if (desktop) {
      await page.evaluate(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${scope} [role="group"] button[aria-keyshortcuts="F2"]`)})].find((e) => e.innerText.includes(${JSON.stringify(from)})); b.focus(); return true; })()`);
      await page.press("F2");
    } else {
      await page.click(`${scope} button[aria-label="Actions for thread ${from}"]`);
      await page.clickText("Rename");
    }
    await page.waitFor(`${scope} input[aria-label="Thread name"]`, 5_000);
    await page.evaluate(`(() => { const i = document.querySelector(${JSON.stringify(`${scope} input[aria-label="Thread name"]`)}); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ""); i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await page.type(`${scope} input[aria-label="Thread name"]`, to);
    await page.press(escape ? "Escape" : "Enter");
    await page.sleep(400);
  };

  await control("Escape cancels a rename", async () => {
    await renameTo("Practice streaks on the home screen", "Should not stick", { escape: true });
    const text = await page.evaluate(`document.querySelector(${JSON.stringify(scope)}).innerText`);
    assert.match(text, /Practice streaks on the h/);
    assert.doesNotMatch(text, /Should not stick/);
  });

  await control("a typed name saves and is marked as Luka's", async () => {
    await renameTo("Practice streaks on the home screen", "Honest practice streaks");
    const saved = await page.evaluate(`fetch("/api/threads").then((r) => r.json()).then((d) => d.threads.find((t) => t.title === "Honest practice streaks"))`);
    assert.ok(saved, "renamed thread should be saved");
    assert.equal(saved.titleSource, "manual");
  });

  await control("a failed rename keeps the old name and says so", async () => {
    await page.evaluate(`(() => { const orig = window.fetch; window.__origFetch = orig; window.fetch = (url, init) => (init && init.method === "PATCH" ? Promise.reject(new TypeError("Load failed")) : orig(url, init)); return true; })()`);
    await renameTo("Honest practice streaks", "Will fail");
    const text = await page.evaluate(`document.body.innerText`);
    assert.match(text, /Couldn't rename "Honest practice streaks"/);
    const side = await page.evaluate(`document.querySelector(${JSON.stringify(scope)}).innerText`);
    assert.match(side, /Honest practice streaks/);
    await page.evaluate(`(() => { window.fetch = window.__origFetch; return true; })()`);
  });

  if (desktop) {
    await control("the collapsed rail keeps the groups as labelled icons", async () => {
      await page.click('button[aria-label="Collapse sidebar (⌘B)"]');
      await page.waitFor('button[aria-label^="Metronome click sound: Needs you"]', 5_000);
    });
  }
}
