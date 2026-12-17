// ADR 0075 F14, F16 and ledger CU16, on the attention fixture. One width and theme per run: it
// dismisses a failure, so every run needs a fresh QA hub.
//   node ops/qa/shots.mjs --calm-fixture attention --script ops/qa/scripts/calm-dismiss.mjs --widths 1200 --themes dark
//   node ops/qa/shots.mjs --calm-fixture attention --script ops/qa/scripts/calm-dismiss.mjs --widths 390 --themes light
export default async function ({ page, width, assert, control, shot }) {
  const queue = '[data-mac-inbox="queue"]';
  const text = (selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`);
  const has = (selector) => page.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
  const until = async (what, check, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) return;
      await page.sleep(200);
    }
    assert.fail("timed out waiting for " + what);
  };
  const click = async (selector) => {
    await page.waitFor(selector, 5000);
    await page.evaluate(`(document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:"nearest"}),true)`);
    await page.click(selector);
    await page.sleep(150);
  };
  // Settled: nothing spins and nothing is still loading, so a picture shows what stays.
  const settled = () =>
    until("a settled page", () => page.evaluate('![...document.querySelectorAll(".animate-spin")].some((e) => e.getClientRects().length) && !/Loading/.test(document.body.innerText)'), 20000);
  const failedKeys = () =>
    page.evaluate('[...document.querySelectorAll("[data-inbox-entry]")].filter((e) => /Failed/.test(e.innerText)).map((e) => e.dataset.inboxEntry)');
  await page.waitFor('[data-craft="home"]', 15000);
  await page.evaluate('(localStorage.setItem("calmUi","1"),window.dispatchEvent(new Event("luka:calmUi")),true)');
  const threads = await page.evaluate('fetch("/api/threads").then(r=>r.json()).then(j=>j.threads)');
  const byTitle = (title) => threads.find((t) => t.title === title);

  if (width < 900) {
    await control("Phone Home: recents leave failed threads to All work, where each failure has Dismiss", async () => {
      await page.waitFor("[data-phone-home]", 15000);
      await settled();
      await page.sleep(400);
      // F16: no failed or waiting thread as a plain recent row.
      const recents = await page.evaluate('[...document.querySelectorAll("[data-phone-recent]")].map((e) => e.dataset.phoneRecent)');
      for (const title of ["Tap tempo", "Session notes", "Lesson plan for week two"]) assert.ok(!recents.includes(byTitle(title).id), title + " is not a recent");
      await shot("home");
      await click("[data-phone-view-all]");
      await page.waitFor(queue, 5000);
      await page.sleep(400);
      const failed = await failedKeys();
      assert.equal(failed.length, 2);
      for (const t of ["Tap tempo", "Session notes"]) assert.ok(await has(`[data-inbox-dismiss="${byTitle(t).id}"]`), t + " has Dismiss");
      assert.equal(await has(`[data-inbox-dismiss="${byTitle("Lesson plan for week two").id}"]`), false, "a plan has no Dismiss");
      await shot("all-work");
      await click(`[data-inbox-dismiss="${byTitle("Session notes").id}"]`);
      await until("the dismissed row to leave", async () => (await failedKeys()).length === 1);
      assert.deepEqual(await failedKeys(), ["thread:" + byTitle("Tap tempo").id]);
      await page.sleep(300);
      await shot("all-work-dismissed");
      // The hub keeps the dismissal: a reload does not bring the failure back.
      await page.evaluate("(location.reload(),true)");
      await page.waitFor("[data-phone-home]", 15000);
      await settled();
      await click("[data-phone-view-all]");
      await page.waitFor(queue, 5000);
      await page.sleep(400);
      assert.deepEqual(await failedKeys(), ["thread:" + byTitle("Tap tempo").id]);
      // S03: an empty filter, its two buttons apart.
      await click('[data-inbox-filter="autoRuns"]');
      await page.sleep(300);
      await shot("all-work-empty-filter");
      await page.press("Escape");
    });
    return;
  }

  await control("Mac Inbox: Checking while offline, never all clear (CU16); Dismiss failure in the preview (F14)", async () => {
    await settled();
    await page.press("Meta+1");
    await page.waitFor(queue, 5000);
    await page.sleep(300);
    // An empty filter while the hub cannot be reached says Checking, not "Nothing in".
    await page.evaluate('(window.dispatchEvent(new Event("offline")),true)');
    await click('[data-inbox-filter="autoRuns"]');
    await page.sleep(300);
    const offline = await text(queue);
    assert.match(offline, /Checking [a-z, -]+…/);
    assert.doesNotMatch(offline, /Nothing (needs you|in Auto-runs)/);
    await shot("checking");
    await page.evaluate('(window.dispatchEvent(new Event("online")),true)');
    await until("the sources to answer again", async () => /Nothing in Auto-runs\./.test(await text(queue)), 30000);
    // S03: the empty state's two buttons, apart.
    await shot("empty-filter");
    await click('[data-inbox-filter="all"]');
    await page.sleep(300);
    const [first, second] = await failedKeys();
    assert.ok(first && second, "two failures listed");
    await click(`[data-inbox-entry="${first}"]`);
    await page.waitFor("[aria-label=Preview] [data-inbox-dismiss]", 5000);
    await shot("preview-dismiss");
    await click("[aria-label=Preview] [data-inbox-dismiss]");
    await until("the failure to leave the Inbox", async () => !(await failedKeys()).includes(first));
    assert.deepEqual(await failedKeys(), [second]);
    await page.sleep(300);
    await shot("dismissed");
    await page.press("Escape");
  });
}
