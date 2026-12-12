/**
 * Scroll pinning (ADR 0048 C3, report slice 12), visual check.
 *
 *   node -e 'import("./ops/qa/fixtures/longStream.mjs").then((m) => m.writeLongStream("/tmp/long.jsonl", { seconds: 90, wordsPerSecond: 60, toolEvery: 20, edits: true }))'
 *   npm run craft:gallery -- --slice c3-scroll-pinning --route / --script ops/qa/scripts/scroll-pinning.mjs --agy-replay /tmp/long.jsonl --record
 *
 * Streams a long answer in "Practice streaks" (the replay adds edit chips and thought rows
 * above the prose as it goes), waits until the turn is taller than the thread, then scrolls
 * up 400 px: the shot is the thread held still with "Jump to latest" showing. The recording
 * is two seconds following the stream, the scroll up, then the text standing still.
 */
export default async function ({ page, width, theme, assert, control, record }) {
  const desktop = width >= 900;
  if (!desktop) await page.click('button[aria-label="Open projects and threads"]');
  const scope = desktop ? "aside" : '[role="dialog"]';
  await page.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
  await page.evaluate(`(() => { document.querySelector(${JSON.stringify(`${scope} button[aria-label="Open Rhythm"]`)})?.click(); return true; })()`);
  await page.sleep(300);
  await page.evaluate(`(() => {
    [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})]
      .find((b) => b.textContent.includes("Practice streaks on the home screen")).click();
    return true;
  })()`);
  await page.waitFor('textarea[aria-label="Message"]', 10_000);
  await page.waitFor("article[data-message-id]", 10_000);
  // Shots share one QA hub: stop the previous shot's run, or this prompt would queue.
  await page.evaluate(`(() => { document.querySelector('button[aria-label="Stop generation"]')?.click(); return true; })()`);
  const idleBy = Date.now() + 20_000;
  while (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'))`)) {
    assert.ok(Date.now() < idleBy, "the previous shot's run stopped");
    await page.sleep(200);
  }
  const before = await page.evaluate(`[...document.querySelectorAll("article[data-message-id]")].map((el) => el.dataset.messageId)`);
  await page.type('textarea[aria-label="Message"]', "Walk me through every cache key in the pipeline");
  await page.press("Enter");

  const main = `document.querySelector('main[aria-label="Conversation"]')`;
  const turn = `[...document.querySelectorAll("article[data-message-id]")].find((el) => !${JSON.stringify(before)}.includes(el.dataset.messageId))`;
  await page.waitFor("[data-prompt-key]", 10_000);
  await control("a new prompt starts at the reading edge", async () => {
    const top = await page.evaluate(`(() => {
      const row = [...document.querySelectorAll("[data-user-prompt]")].at(-1);
      return row.getBoundingClientRect().top - ${main}.getBoundingClientRect().top;
    })()`);
    assert.ok(Math.abs(top - 16) < 1, `prompt started at ${top}px`);
  });
  const tallBy = Date.now() + 40_000;
  while (!(await page.evaluate(`(() => { const t = ${turn}; return Boolean(t) && t.getBoundingClientRect().height > ${main}.clientHeight + 500; })()`))) {
    assert.ok(Date.now() < tallBy, "the streaming turn grew taller than the thread");
    await page.sleep(100);
  }

  if (theme === "dark") {
    // Two seconds following, then the same intent a 400 px wheel gives, then holding still.
    // Without --record, record() returns immediately. Always await the gesture
    // before measuring the detached reader, even in a screenshots-only run.
    await Promise.all([
      record("scroll-up", { seconds: 7, fps: 12, selector: 'main[aria-label="Conversation"]' }),
      page.sleep(2000).then(() => page.evaluate(`(() => { const m = ${main}; m.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true })); m.scrollBy(0, -400); return true; })()`))
    ]);
  } else {
    const at = await page.evaluate(`(() => { const r = ${main}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await page.wheel(at.x, at.y, -400);
  }
  await page.waitFor('button[aria-label="Jump to latest"]', 1000);
  await page.sleep(600);

  await control("scrolled up while streaming: Jump to latest shows and the top line holds still", async () => {
    const pick = `(() => { const m = ${main}; const b = m.getBoundingClientRect(); const c = m.firstElementChild.getBoundingClientRect(); const el = document.elementFromPoint(c.left + c.width / 2, b.top + 12); window.__qaLine = el; return el ? el.getBoundingClientRect().top : null; })()`;
    const top = await page.evaluate(pick);
    assert.ok(top !== null, "a line at the top of the thread");
    await page.sleep(1500);
    const r = await page.evaluate(`(() => ({ top: window.__qaLine.isConnected ? window.__qaLine.getBoundingClientRect().top : null, pill: (document.querySelector('button[aria-label="Jump to latest"]') || {}).textContent || "" }))()`);
    assert.match(r.pill, /Streaming…|Jump to latest/);
    assert.ok(r.top !== null && Math.abs(r.top - top) <= 0.5, `the top line moved (${top} → ${r.top})`);
  });
}
