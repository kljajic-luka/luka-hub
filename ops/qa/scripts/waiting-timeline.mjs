/* global process, console */
import fs from "node:fs";

/**
 * The waiting timeline against real replays (ADR 0048 C4, report 5.5 and slice 13).
 *
 *   node ops/qa/shots.mjs --widths 1440 --themes dark --route / \
 *     --script ops/qa/scripts/waiting-timeline.mjs --agy-replay /tmp/waiting.jsonl
 *
 * For each fixture the Antigravity replay stays silent for N seconds, then answers in one
 * line. The page logs every change of the live status line (`[data-waiting-line]`) against
 * the Enter that sent the prompt. Controls, ±100 ms (report slice 13):
 *   0.5 s  no indicator at all
 *   2 s    "Starting Antigravity…" at 1.0 s, held until the answer
 *   15 s   the elapsed clock from 10.0 s
 *   70 s   "Still waiting on the model" at 60.0 s
 * and a line, once shown, stays at least 0.5 s. QA_WAITING=0.5,2 runs a subset. Takes
 * about 100 s; the shot is the 70 s case's last frame.
 */
const TOLERANCE = 100;

function fixture(silentMs) {
  const conv = `conv-wait-${silentMs}`;
  return [
    { replay: { everyTurn: true } },
    { replay: { sleep: silentMs } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "Done. The streak helper now counts days in the device's time zone." } },
    { event: "result", result: { conversation_id: conv, status: "SUCCESS", response: "Done.", duration_seconds: silentMs / 1000, num_turns: 1, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } }
  ].map((l) => JSON.stringify(l)).join("\n") + "\n";
}

export default async function ({ page, width, theme, assert, control, agyReplay }) {
  if (width < 900 || theme !== "dark") return;
  assert.ok(agyReplay, "needs --agy-replay FILE (the script rewrites it per fixture)");
  const wanted = (process.env.QA_WAITING ?? "0.5,2,15,70").split(",").map(Number);

  await page.waitFor('aside [data-craft="sidebar-row"]', 10_000);
  await page.evaluate(`(() => { document.querySelector('aside button[aria-label="Open Rhythm"]')?.click(); return true; })()`);
  await page.sleep(300);
  await page.evaluate(`(() => { [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes("Practice streaks on the home screen")).click(); return true; })()`);
  await page.waitFor('textarea[aria-label="Message"]', 10_000);
  await page.waitFor("article[data-message-id]", 10_000);

  const results = {};
  for (const seconds of wanted) {
    fs.writeFileSync(agyReplay, fixture(seconds * 1000));
    const idleBy = Date.now() + 20_000;
    while (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'))`)) {
      assert.ok(Date.now() < idleBy, "the previous run finished");
      await page.sleep(200);
    }
    await page.evaluate(`(() => {
      const log = (window.__qaWait = { t0: 0, changes: [], firstText: null });
      const ta = document.querySelector('textarea[aria-label="Message"]');
      ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !log.t0) log.t0 = performance.now(); }, { capture: true, once: true });
      const known = new Set([...document.querySelectorAll("article[data-message-id]")].map((el) => el.dataset.messageId));
      let last = null;
      const look = () => {
        if (!log.t0) return;
        const t = Math.round(performance.now() - log.t0);
        const el = document.querySelector("[data-waiting-line]");
        const text = el ? el.textContent : null;
        if (text !== last) { log.changes.push([t, text]); last = text; }
        if (log.firstText === null) {
          const turn = [...document.querySelectorAll("article[data-message-id]")].find((a) => !known.has(a.dataset.messageId));
          if (turn && /Done\\. The streak/.test(turn.innerText)) log.firstText = t;
        }
      };
      log.mo = new MutationObserver(look);
      log.mo.observe(document.body, { childList: true, subtree: true, characterData: true });
      return true;
    })()`);
    await page.type('textarea[aria-label="Message"]', `Fixture: silent for ${seconds} s`);
    await page.press("Enter");
    await page.sleep(seconds * 1000 + 2500);
    const log = await page.evaluate(`(() => { const l = window.__qaWait; l.mo.disconnect(); return { changes: l.changes, firstText: l.firstText }; })()`);
    results[seconds] = log;
    console.log(`  waiting ${seconds} s: first text at ${log.firstText} ms; ${log.changes.filter(([, t]) => t).map(([ms, t]) => `${ms} "${t}"`).slice(0, 4).join(", ")}${log.changes.length > 6 ? " …" : ""}`);
  }

  const shown = (log) => log.changes.filter(([, t]) => t);
  const near = (ms, want) => Math.abs(ms - want) <= TOLERANCE;
  if (results[0.5]) await control("0.5 s: no indicator at all", async () => {
    assert.deepEqual(shown(results[0.5]), [], JSON.stringify(results[0.5].changes));
  });
  if (results[2]) await control("2 s: the starting line at 1.0 s ±100 ms", async () => {
    const [first] = shown(results[2]);
    assert.ok(first && near(first[0], 1000) && /^Starting Antigravity…$/.test(first[1]), JSON.stringify(results[2].changes));
  });
  if (results[15]) await control("15 s: the elapsed clock from 10.0 s ±100 ms", async () => {
    const clock = shown(results[15]).find(([, t]) => / · 0:10$/.test(t));
    assert.ok(clock && near(clock[0], 10_000), JSON.stringify(shown(results[15]).slice(0, 4)));
  });
  if (results[70]) await control("70 s: \"Still waiting on the model\" at 60.0 s ±100 ms", async () => {
    const stall = shown(results[70]).find(([, t]) => t.startsWith("Still waiting on the model"));
    assert.ok(stall && near(stall[0], 60_000), JSON.stringify(shown(results[70]).filter(([ms]) => ms > 55_000).slice(0, 3)));
  });
  // The rule is about the line not flashing: from appearing to disappearing, whatever its
  // wording does in between (the clock ticks, a step replaces "Starting…").
  await control("a line, once shown, stays at least 0.5 s", async () => {
    for (const [seconds, log] of Object.entries(results)) {
      let since = null;
      for (const [ms, text] of log.changes) {
        if (text && since === null) since = ms;
        else if (!text && since !== null) {
          assert.ok(ms - since >= 500 - TOLERANCE, `${seconds} s: the line showed only ${ms - since} ms`);
          since = null;
        }
      }
    }
  });
}
