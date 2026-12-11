/**
 * Interrupted-stream scenario using the sanitized `agy` NDJSON replay fixture
 * (`ops/qa/fixtures/agy-interrupted-stream.jsonl`) through the running QA hub.
 *
 * Run with:
 *   node ops/qa/shots.mjs --agy-replay ops/qa/fixtures/agy-interrupted-stream.jsonl \
 *     --script ops/qa/scripts/interrupted-stream.mjs --route /thread --widths 390 --themes dark
 */
export default async function ({ page, base, assert, control }) {
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 10_000);
  await page.clickText("Metronome click sound");
  await page.waitFor('textarea[aria-label="Message"]', 10_000);

  await control("thread composer stays ready before sending", async () => {
    const ok = await page.evaluate('Boolean(document.querySelector(\'textarea[aria-label="Message"]\'))');
    assert.equal(ok, true, "thread composer should be visible");
  });

  await page.type('textarea[aria-label="Message"]', "Check the streak helper");
  await page.click('button[aria-label="Send message"]');

  // Wait for the partial stream + RunErrorCard after the mid-stream exit.
  const sawInterrupted = await page.evaluate(`(async () => {
    const end = Date.now() + 8000;
    while (Date.now() < end) {
      const txt = document.body.innerText || "";
      if (txt.includes("The run paused before finishing") && txt.includes("Continue")) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  })()`);
  assert.equal(sawInterrupted, true, "interrupted-run recovery card should render with Continue");

  // Continue through the UI recovery button and confirm the follow-up completes cleanly.
  await page.clickText("Continue");
  const recovered = await page.evaluate(`(async () => {
    const end = Date.now() + 8000;
    while (Date.now() < end) {
      const txt = document.body.innerText || "";
      if (txt.includes("Recovered cleanly on the follow-up turn.")) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  })()`);
  assert.equal(recovered, true, "retrying an interrupted stream should complete cleanly");
}
