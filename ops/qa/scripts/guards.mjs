/* global process */
/**
 * Out of usage and the send hints (agents plan, slice d), on the sample threads `--guards` adds.
 *
 *   node ops/qa/shots.mjs --guards --widths 1440,390 --script ops/qa/scripts/guards.mjs
 *   GUARDS_VIEW=waiting|cold|dismiss|fresh|model node ops/qa/shots.mjs --guards ...   (default: wall)
 *
 * Every view clicks the controls it shows. "Continue on X" starts a real turn, so it is clicked
 * in the rehearsal (ops/qa/rehearsals/guards.mjs), not here.
 */
const WALL = ["Tap tempo from the keyboard", "Let me tap the tempo"];
const COLD = ["Weekly summary card", "Weekly summary card: keep going"];
const WARM = ["Lesson notes on the phone", "Lesson notes on the phone: keep going"];
const SMALL = ["Onboarding copy for the first lesson", "Draft three onboarding lines"];

export default async function ({ page, width, base, assert }) {
  const view = process.env.GUARDS_VIEW ?? "wall";
  const text = () => page.evaluate("document.body.innerText");
  const has = (selector) => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  const until = async (check, what, ms = 6_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await page.sleep(150)) if (await check()) return;
    throw new Error(`timed out: ${what}`);
  };
  const open = async ([title, message]) => {
    for (let i = 0; ; i += 1) {
      if (width < 900) {
        await page.click('button[aria-label="Open projects and threads"]');
        await page.sleep(400);
      }
      await page.clickText(title);
      await page.sleep(800);
      if ((await text()).includes(message)) return;
      if (i === 3) throw new Error(`the thread "${title}" did not open`);
    }
  };
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);

  if (view === "wall" || view === "waiting") {
    await open(WALL);
    await page.waitFor("[data-quota-wall]", 5_000);
    await until(async () => (await has('[data-wall-action="wait"]')) || (await has('[data-wall-action="cancel_wait"]')), "the card's actions");
    // A waiting request left by an earlier pass is cancelled with the card's own button.
    if (await has('[data-wall-action="cancel_wait"]')) {
      await page.click('[data-wall-action="cancel_wait"]');
      await until(() => has('[data-wall-action="wait"]'), "Cancel wait brings Wait for reset back");
    }
    const body = await text();
    assert(body.includes("Claude is out of usage"), "the card names the engine");
    assert(/Its 5-hour limit resets (\S+ )?at \d\d:\d\d\./.test(body), "the card states the reset time as confirmed");
    assert(/Continue on (Codex|Antigravity)/.test(body), "the card offers the engine with the most room");
    assert(!body.includes("No other pool or account has room"), "the old sentence is gone");
    const count = await page.evaluate("document.querySelectorAll('[data-quota-wall] [data-wall-action]').length");
    assert(count === 2, `the card has two actions (found ${count})`);
    // Details opens the provider's own words and closes again.
    await page.evaluate(`[...document.querySelectorAll('[data-quota-wall] button')].find((b) => b.textContent.trim() === 'Details').setAttribute('data-qa-details', '')`);
    await page.click("[data-qa-details]");
    await until(async () => (await text()).includes("You've hit your session limit"), "Details shows the raw error");
    await page.click("[data-qa-details]");
    if (view === "waiting") {
      await page.click('[data-wall-action="wait"]');
      await until(async () => /The hub sends this request to Claude (\S+ )?at \d\d:\d\d, one minute after the reset\./.test(await text()), "the card says when it sends");
      assert(await has('[data-wall-action="cancel_wait"]'), "a waiting request can be cancelled");
      assert((await text()).includes("A new message in this thread cancels it."), "the card says what cancels the wait");
    }
    return;
  }

  if (view === "cold" || view === "dismiss" || view === "fresh") {
    // Under the threshold there is no hint, however cold the thread is.
    await open(SMALL);
    assert(!(await has("[data-cold-hint]")), "a cold thread of 31k tokens shows no hint");
    await open(COLD);
    const compacted = async () => (await text()).includes("compacted");
    if (!(await has("[data-cold-hint]"))) {
      assert(view === "fresh" && (await compacted()), "the hint is gone only because an earlier pass made the brief");
      return;
    }
    assert(/Cold since \d\d:\d\d\. Sending makes Claude read about 140k tokens again\./.test(await text()), "the hint says what a send rereads");
    await page.type('textarea[aria-label="Message"]', "Add the empty state.");
    assert(await page.evaluate(`document.querySelector('button[aria-label="Send message"]')?.disabled === false`), "Send is not blocked");
    if (view === "dismiss") {
      await page.click('button[aria-label="Dismiss cold thread hint"]');
      await until(async () => !(await has("[data-cold-hint]")), "the hint leaves when dismissed");
    }
    if (view === "fresh") {
      await page.click("[data-cold-hint] button.btn");
      await until(async () => !(await has("[data-cold-hint]")) && (await compacted()), "Fresh with brief compacts the session and the hint leaves", 10_000);
    }
    return;
  }

  if (view === "model") {
    const openPicker = async () => {
      await page.click(width < 640 ? 'button[aria-label^="Agent:"]' : 'button[aria-label^="Model:"]');
      await page.sleep(400);
    };
    await open(SMALL);
    await openPicker();
    assert(!(await has("[data-model-hint]")), "a thread of 31k tokens shows no model hint");
    await page.press("Escape");
    await page.sleep(300);
    await open(WARM);
    await openPicker();
    await page.waitFor("[data-model-hint]", 4_000);
    const body = await text();
    if (width < 640) assert(body.includes("Thinking keeps the cache. Another model reads about 62.0k tokens again."), "the compact picker says what another model costs");
    else {
      assert(body.includes("Thinking · keeps the cache"), "the picker lists Thinking first");
      assert(body.includes("rereads 62.0k"), "the picker shows the reread next to other models");
      const first = await page.evaluate("document.querySelector('[role=\"dialog\"] .menu-label, .menu .menu-label')?.textContent ?? ''");
      assert(first.startsWith("Thinking"), `Thinking is the first section (found "${first}")`);
    }
  }
}
