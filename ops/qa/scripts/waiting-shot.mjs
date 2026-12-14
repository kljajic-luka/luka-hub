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
 *
 * QA_CALM=1 turns Calm UI on first (ADR 0066 decision 5, Board 1 Wait A) and adds shots at
 * 0.3 s (nothing new yet) and 3.5 s (the step in the slot, the ribbed line in the reply's
 * place); the recording is then of the whole window, where the slot is. With
 * `--reduced-motion` it also checks that the ribbed line is still and Soot does not glance.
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

export default async function ({ page, width, theme, assert, record, agyReplay, shot }) {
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
  const calm = Boolean(process.env.QA_CALM);
  if (calm) {
    await page.evaluate(`(localStorage.setItem("calmUi", "1"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
    await page.cdp?.("Emulation.setFocusEmulationEnabled", { enabled: true });
    // The last shot's "Done" leaves the slot, and the typing hold on decoration ends.
    await page.sleep(7000);
  }
  await page.type('textarea[aria-label="Message"]', "Count streak days in the device's time zone");
  const sentAt = Date.now();
  await page.press("Enter");
  if (calm && shot) {
    for (const [at, label] of [[300, "0.3s"], [3500, "3.5s"]]) {
      await page.sleep(Math.max(0, sentAt + at - Date.now()));
      await shot(`calm-wait-${label}`);
    }
  }
  if (calm && desktop) {
    // Reduce Motion (`--reduced-motion`): the ribbed line shows and never moves, and Soot does not glance.
    const reduced = await page.evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
    await page.sleep(Math.max(0, sentAt + 3600 - Date.now()));
    const rib = await page.evaluate(`(() => { const r = document.querySelector("[data-reply-space] .reply-rib"); return r ? { state: r.dataset.rib, running: r.firstElementChild.getAnimations().length } : null; })()`);
    assert.ok(rib, "the ribbed line shows by 3.6 s");
    assert.equal(rib.state, reduced ? "still" : "moving", `the ribbed line at 3.6 s with Reduce Motion ${reduced ? "on" : "off"}`);
    if (reduced) {
      assert.equal(rib.running, 0, "no animation runs on the ribbed line under Reduce Motion");
      await page.sleep(Math.max(0, sentAt + 10_400 - Date.now()));
      assert.notEqual(await page.evaluate(`document.querySelector(".calm-lane")?.dataset.gaze ?? ""`), "centre", "Soot does not glance under Reduce Motion");
    }
  }
  if (theme === "dark") await record(calm ? "calm-wait" : "waiting", { seconds: calm ? 7.5 : 11.5, fps: 8, selector: calm ? undefined : 'main[aria-label="Conversation"]' });
  const wait = sentAt + 11_500 - Date.now();
  if (wait > 0) await page.sleep(wait);
}
