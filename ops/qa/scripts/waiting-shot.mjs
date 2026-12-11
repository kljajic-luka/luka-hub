/* global process */
import fs from "node:fs";

/**
 * Waiting timeline, gallery shot (ADR 0048 C4). The full ±100 ms check is
 * ops/qa/scripts/waiting-timeline.mjs; this one is for eyes.
 *
 *   npm run craft:gallery -- --slice c4-waiting --route / --script ops/qa/scripts/waiting-shot.mjs --agy-replay /tmp/waiting.jsonl --record
 *
 * The Antigravity replay stays silent for 14 s. The shot is taken at about 11.5 s:
 * "Starting Antigravity… · 0:11". With --record, the dark run records the first 12.5 s
 * after the send: a quiet second, the starting line, then the clock.
 */
const SILENT_MS = 14_000;

export function writeFixture(file) {
  const conv = "conv-wait-shot";
  fs.writeFileSync(file, [
    { replay: { everyTurn: true } },
    { replay: { sleep: SILENT_MS } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "Done." } },
    { event: "result", result: { conversation_id: conv, status: "SUCCESS", response: "Done.", duration_seconds: 14, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
}

if (import.meta.url === `file://${process.argv[1]}`) writeFixture(process.argv[2]);

export default async function ({ page, width, theme, assert, record, agyReplay }) {
  // The before build's QA kit doesn't hand the path over: write the same fixture into the
  // --agy-replay file before the gallery starts (`node ops/qa/scripts/waiting-shot.mjs FILE`).
  if (agyReplay) writeFixture(agyReplay);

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
  const idleBy = Date.now() + 25_000;
  while (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'))`)) {
    assert.ok(Date.now() < idleBy, "the previous shot's run finished");
    await page.sleep(200);
  }
  await page.type('textarea[aria-label="Message"]', "Count streak days in the device's time zone");
  const sentAt = Date.now();
  await page.press("Enter");
  if (theme === "dark") await record("waiting", { seconds: 11.5, fps: 8, selector: 'main[aria-label="Conversation"]' });
  const wait = sentAt + 11_500 - Date.now();
  if (wait > 0) await page.sleep(wait);
}
