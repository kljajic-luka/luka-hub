/* global setTimeout */
import assert from "node:assert/strict";

/**
 * Waiting and retrying in the checks (engineering audit slice 2).
 *
 * 1. Wait for something you can see (an element, an event, a new revision), with a time limit
 *    and the name of what was awaited. Never sleep and then assert that it happened.
 * 2. A fixed pause is only for showing that something does NOT happen. First make sure the thing
 *    could have been seen (the key arrived, frames are drawn, the watcher delivers).
 * 3. Test a timing policy on a clock the test moves; test the real browser or file system for its
 *    result. Read an animation's path from its own timeline, not at one moment of the wall clock.
 * 4. A failed assertion is never retried. Only starting something outside the app (Chrome) gets
 *    one more attempt, and the output says so.
 * 5. Never raise a limit to turn a check green. Compare repeated samples with the base instead.
 */

const POLL_MS = 50;

/** True once `expression` is truthy in the page, false when the time is up. Always looks at least once. */
export async function waitInPage(page, expression, ms) {
  const end = Date.now() + ms;
  for (;;) {
    if (await page.evaluate(expression)) return true;
    if (Date.now() >= end) return false;
    await page.sleep(POLL_MS);
  }
}

/** The same, as an assertion. */
export async function until(page, expression, ms, what) {
  assert.ok(await waitInPage(page, expression, ms), `timed out after ${ms} ms: ${what}`);
}

/** Rule 4: one more attempt for a start outside the app. `attempt` gets 1, then 2. */
export async function startWithRetry(what, attempt, { note = () => undefined, pauseMs = 500 } = {}) {
  try {
    return await attempt(1);
  } catch (err) {
    note(`infra: ${what} failed once (${err instanceof Error ? err.message.split("\n")[0] : String(err)}); trying once more`);
    await new Promise((r) => setTimeout(r, pauseMs));
    return attempt(2);
  }
}
