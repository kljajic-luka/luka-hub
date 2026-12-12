/* global process */
/**
 * Warm or cold and the meter (agents plan, slice c): opens a thread's context popover, or Usage.
 *
 *   node ops/qa/shots.mjs --widths 1440,390 --script ops/qa/scripts/cache-and-spend.mjs
 *   CACHE_VIEW=cold|unmeasured|meter node ops/qa/shots.mjs ...   (default: warm)
 */
const VIEWS = {
  warm: ["Metronome click sound", "Give the metronome a softer click", "Warm until"],
  cold: ["Onboarding copy for the first lesson", "Draft three onboarding lines", "Why it was cold"],
  unmeasured: ["Practice streaks on the home screen", "Show my practice streak", "Not measured"],
  meter: ["Metronome click sound", "Give the metronome a softer click", null]
};

export default async function ({ page, width, base, assert }) {
  const view = process.env.CACHE_VIEW ?? "warm";
  const [title, message, expected] = VIEWS[view];
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);
  const text = () => page.evaluate("document.body.innerText");
  for (let i = 0; ; i += 1) {
    if (width < 900) {
      await page.click('button[aria-label="Open projects and threads"]');
      await page.sleep(400);
    }
    await page.clickText(title);
    await page.sleep(800);
    if ((await text()).includes(message)) break;
    if (i === 3) throw new Error("the thread did not open");
  }
  if (view === "meter") {
    await page.click('[data-usage-pill]');
    await page.waitFor('section[aria-label="The hub\'s own calls today"] table', 5_000);
    await page.evaluate(`document.querySelector('section[aria-label="The hub\\'s own calls today"]').scrollIntoView({ block: "center" })`);
    await page.sleep(300);
    const body = await text();
    for (const word of ["Side question", "Thread names", "Narration", "not measured"]) assert(body.includes(word), `the meter shows ${word}`);
    return;
  }
  await page.click('button[aria-label^="Session context"]');
  await page.sleep(400);
  assert((await text()).includes(expected), `the popover says "${expected}"`);
}
