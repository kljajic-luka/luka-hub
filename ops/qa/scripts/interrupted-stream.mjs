/**
 * Interrupted-stream scenario using the sanitized `agy` NDJSON replay fixture
 * (`ops/qa/fixtures/agy-interrupted-stream.jsonl`) through the running QA hub.
 *
 * Run with:
 *   node ops/qa/shots.mjs --agy-replay ops/qa/fixtures/agy-interrupted-stream.jsonl \
 *     --script ops/qa/scripts/interrupted-stream.mjs --route / --widths 390 --themes dark
 *
 * The Antigravity sample thread is opened by its address, as Calm UI has no thread list on Home.
 * The replay's first turn stops mid-stream; the thread's recovery card offers Continue, and the
 * follow-up turn finishes cleanly. Only the first turn breaks off and every width and theme
 * shares one hub, so the scenario runs on the first one only.
 */
const COMPOSER = 'textarea[aria-label="Message"]';
/** Calm's card marks its actions; the legacy card (--legacy) names it "Continue session". */
const CONTINUE = `(document.querySelector('[data-recovery-action="continue_session"]') ?? [...document.querySelectorAll("button")].find((b) => /^Continue( session)?$/.test(b.innerText.trim())))`;
let ran = false;

export default async function ({ page, base, assert, control, shot }) {
  if (ran) return;
  ran = true;
  const until = async (expression, what, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("interrupted-failed");
        assert.fail(`${what}\n${await page.evaluate(`[...document.querySelectorAll('[role="status"], [role="alert"]')].map((n) => n.innerText.trim()).filter(Boolean).join(" | ")`)}\n${await page.evaluate(`(document.querySelector("main") ?? document.body).innerText.slice(-600)`)}`);
      }
      await page.sleep(100);
    }
  };
  const threads = await page.evaluate(`fetch("/api/threads").then((r) => r.json()).then((d) => d.threads.map((t) => ({ id: t.id, title: t.title })))`);
  const thread = threads.find((t) => t.title === "Practice streaks on the home screen");
  assert.ok(thread, "the Antigravity sample thread exists");
  await page.goto(`${base}/?thread=${thread.id}`);
  await page.waitFor(COMPOSER, 15_000);

  await control("thread composer stays ready before sending", async () => {
    const ok = await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(COMPOSER)}))`);
    assert.equal(ok, true, "thread composer should be visible");
  });

  await page.type(COMPOSER, "Check the streak helper");
  await page.click('button[aria-label="Send message"]');

  // The partial stream, then the recovery card with Continue after the mid-stream exit.
  await until(
    `Boolean(${CONTINUE}) && document.body.innerText.includes("Checking the streak helper before answering.")`,
    "interrupted-run recovery card should render with Continue and keep the partial reply"
  );
  await shot("interrupted-card");

  // Continue through the card and confirm the follow-up completes cleanly.
  // The card can draw a moment before the stopped run lets go of the thread; Continue waits for it.
  await until(`!${CONTINUE}?.disabled`, "Continue should become usable once the run has stopped");
  await page.evaluate(`(${CONTINUE}.click(), true)`);
  await until(`document.body.innerText.includes("Recovered cleanly on the follow-up turn.")`, "continuing an interrupted stream should complete cleanly", 20_000);
  await until(`!${CONTINUE}`, "the recovery card should go once the follow-up finishes");
}
