/**
 * What ⌘N opens with Calm UI on (ADR 0067, Calm slice 10b), for the before/after gallery.
 *
 *   npm run craft:gallery -- --slice calm-10b-new-draft --route / --script ops/qa/scripts/new-draft-shot.mjs --widths 1440 --themes dark
 *
 * Before: ⌘N made an empty "New thread" on the hub. After: the project's own draft, nothing made
 * until the first send. The shot is taken with words typed, so the destination is visible.
 */
import { openSampleThread, setDraft } from "../openThread.mjs";

export default async function ({ page, width }) {
  await page.waitFor("#root > *", 15_000);
  await page.evaluate(`(localStorage.setItem("calmUi", "1"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
  await page.sleep(600);
  await openSampleThread(page, width);
  await page.press("Meta+n");
  await page.sleep(1200);
  await setDraft(page, "Run the Inbox checks.");
  await page.sleep(400);
}
