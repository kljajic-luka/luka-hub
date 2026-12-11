/* global console */
import fs from "node:fs";

/**
 * The companion's behaviour against a real replayed run (ADR 0048 decision 7, ADR 0049,
 * report 5.5 and slice 24).
 *
 *   node ops/qa/shots.mjs --widths 1440 --themes dark --route / \
 *     --script ops/qa/scripts/companion-behaviour.mjs --agy-replay /tmp/companion.jsonl
 *
 * Run 1 (On): 44 s of steps, a new kind of step every 2 s, with typing in the composer from
 * 28 to 33 s. Controls: "On it" at the start; no pill within 1.5 s of a keystroke; quiet
 * pills at least 30 s apart; the companion sits from 12 s; "Done" at the end and the only
 * announcement. Run 2 (Quiet, set from the right-click menu): only "Done". Then Off from
 * Settings' own store hides the companion. Last: main-thread CPU over 15 s with the window
 * in the background. Takes about 100 s.
 */
function fixture(seconds, tag) {
  const conv = `conv-companion-${tag}`;
  const lines = [
    { replay: { everyTurn: true } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } }
  ];
  const tools = [
    ["read_file", { Path: "src/streak.ts" }],
    ["write_to_file", { TargetFile: "src/streak.ts" }],
    ["run_command", { CommandLine: "npm test" }]
  ];
  let step = 1;
  for (let t = 2; t < seconds; t += 2) {
    const [tool, parameters] = tools[(t / 2) % tools.length];
    lines.push({ replay: { sleep: 1900 } });
    lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: step, state: "ACTIVE", step_type: "tool", tool_name: tool, tool_info: { name: tool, parameters } } });
    lines.push({ replay: { sleep: 100 } });
    lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: step, state: "DONE", step_type: "tool", tool_name: tool, tool_info: { name: tool, parameters, output: "ok" }, duration_seconds: 0.1 } });
    step += 1;
  }
  lines.push({ replay: { sleep: 1500 } });
  lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: step, state: "ACTIVE", step_type: "agent_response", text_delta: "Done. The streak helper now counts days in the device's time zone." } });
  lines.push({ event: "result", result: { conversation_id: conv, status: "SUCCESS", response: "Done.", duration_seconds: seconds, num_turns: 1, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } });
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

const WATCH = `(() => {
  const log = (window.__qaBuddy = { t0: performance.now(), pills: [], rig: [], said: [], keys: [] });
  let pill = null, rig = null, said = "";
  const look = () => {
    const t = Math.round(performance.now() - log.t0);
    const p = document.querySelector(".buddy-pill:not(.is-leaving)")?.textContent ?? null;
    if (p !== pill) { if (p) log.pills.push([t, p]); pill = p; }
    const r = document.querySelector(".buddy-lane")?.dataset.rig ?? null;
    if (r !== rig) { log.rig.push([t, r]); rig = r; }
    const s = document.querySelector(".buddy-lane [aria-live]")?.textContent ?? "";
    if (s !== said) { if (s) log.said.push([t, s]); said = s; }
  };
  document.querySelector('textarea[aria-label="Message"]').addEventListener("input", () => log.keys.push(Math.round(performance.now() - log.t0)));
  log.mo = new MutationObserver(look);
  log.mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-rig", "class"] });
  look();
  return true;
})()`;
const READ = `(() => { const l = window.__qaBuddy; l.mo.disconnect(); return { pills: l.pills, rig: l.rig, said: l.said, keys: l.keys }; })()`;

export default async function ({ page, width, theme, assert, control, agyReplay }) {
  if (width < 900 || theme !== "dark") return;
  assert.ok(agyReplay, "needs --agy-replay FILE");
  // Headless Chrome has no key window: act as the focused app until the background check.
  await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.evaluate(`(() => { window.dispatchEvent(new Event("focus")); return true; })()`);

  await page.waitFor('aside [data-craft="sidebar-row"]', 10_000);
  await page.evaluate(`(() => { document.querySelector('aside button[aria-label="Open Rhythm"]')?.click(); return true; })()`);
  await page.sleep(300);
  await page.evaluate(`(() => { [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes("Practice streaks on the home screen")).click(); return true; })()`);
  await page.waitFor('textarea[aria-label="Message"]', 10_000);
  await page.waitFor(".buddy-lane", 10_000);

  const idle = async () => {
    const by = Date.now() + 30_000;
    while (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'))`)) {
      assert.ok(Date.now() < by, "the previous run finished");
      await page.sleep(200);
    }
  };
  const run = async (seconds, tag, during) => {
    fs.writeFileSync(agyReplay, fixture(seconds, tag));
    await idle();
    // Let the last run's pill fade, so the log starts clean.
    const clearBy = Date.now() + 15_000;
    while (Date.now() < clearBy && (await page.evaluate(`Boolean(document.querySelector(".buddy-pill"))`))) await page.sleep(200);
    await page.type('textarea[aria-label="Message"]', `Companion fixture ${tag}`);
    await page.evaluate(WATCH);
    await page.press("Enter");
    const end = Date.now() + seconds * 1000 + 7000;
    if (during) await during();
    await page.sleep(Math.max(0, end - Date.now()));
    return page.evaluate(READ);
  };

  // ---- Run 1: On ---------------------------------------------------------------------
  const on = await run(44, "on", async () => {
    await page.sleep(28_000);
    for (let i = 0; i < 10; i += 1) {
      await page.type('textarea[aria-label="Message"]', "x");
      await page.sleep(500);
    }
    await page.evaluate(`(() => { const ta = document.querySelector('textarea[aria-label="Message"]'); ta.focus(); ta.select(); return true; })()`);
    await page.press("Backspace");
  });
  console.log(`  On: pills ${on.pills.map(([t, p]) => `${(t / 1000).toFixed(1)}s "${p}"`).join(", ")}`);
  console.log(`  On: rig ${on.rig.map(([t, r]) => `${(t / 1000).toFixed(1)}s ${r}`).join(", ")}; announced ${JSON.stringify(on.said.map(([, s]) => s))}`);

  await control("On: the first pill is \"On it\"", async () => {
    assert.equal(on.pills[0]?.[1], "On it", JSON.stringify(on.pills));
  });
  await control("On: steps are named in plain words from the run", async () => {
    const steps = on.pills.filter(([, p]) => /^(Reading|Editing|Running) /.test(p));
    assert.ok(steps.length >= 1, JSON.stringify(on.pills));
    assert.ok(on.pills.every(([, p]) => !/[!…]/.test(p)), JSON.stringify(on.pills));
  });
  await control("On: quiet pills are at least 30 s apart, 3 pills at most in 44 s", async () => {
    const quiet = on.pills.filter(([, p]) => !/^Done/.test(p));
    for (let i = 1; i < quiet.length; i += 1) assert.ok(quiet[i][0] - quiet[i - 1][0] >= 29_900, JSON.stringify(quiet));
    assert.ok(on.pills.length <= 3, JSON.stringify(on.pills));
  });
  await control("On: no pill appears within 1.5 s of a keystroke", async () => {
    assert.ok(on.keys.length >= 10, `typed ${on.keys.length} keys`);
    for (const [t, p] of on.pills) {
      const key = on.keys.filter((k) => k <= t).pop();
      assert.ok(key === undefined || t - key >= 1400, `"${p}" at ${t} ms, ${t - key} ms after a keystroke`);
    }
  });
  await control("On: the companion sits from 12 s (±1 s) until the run ends", async () => {
    const sat = on.rig.find(([, r]) => r === "sitting");
    assert.ok(sat && Math.abs(sat[0] - 12_000) <= 1000, JSON.stringify(on.rig));
    const after = on.rig.slice(on.rig.indexOf(sat) + 1);
    assert.ok(after.length >= 1 && after[0][0] >= 43_000, JSON.stringify(on.rig));
  });
  await control("On: \"Done\" is the last pill and the only thing VoiceOver hears", async () => {
    assert.match(on.pills.at(-1)?.[1] ?? "", /^Done/, JSON.stringify(on.pills));
    assert.deepEqual(on.said.map(([, s]) => s.replace(/ · Save.*/, "")).filter((s, i, a) => a.indexOf(s) === i), [on.pills.at(-1)[1].replace(/ · Save.*/, "")], JSON.stringify(on.said));
  });

  // ---- Run 2: Quiet, from the right-click menu -----------------------------------------
  await idle();
  await page.evaluate(`(() => { document.querySelector('.buddy-button').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); return true; })()`);
  await page.waitFor('.buddy-menu [role="menuitemradio"]', 3000);
  const menu = await page.evaluate(`[...document.querySelectorAll('.buddy-menu button')].map((b) => b.textContent.trim() + (b.getAttribute("aria-checked") === "true" ? "*" : ""))`);
  await control("right-click offers On / Quiet / Off and Hide for this session", async () => {
    assert.deepEqual(menu, ["On*", "Quiet", "Off", "Hide for this session"]);
  });
  await page.evaluate(`(() => { [...document.querySelectorAll('.buddy-menu button')].find((b) => b.textContent.trim() === "Quiet").click(); return true; })()`);
  await page.sleep(200);
  const quiet = await run(10, "quiet");
  console.log(`  Quiet: pills ${JSON.stringify(quiet.pills)}`);
  await control("Quiet: only \"Done\" is said", async () => {
    assert.equal(await page.evaluate(`localStorage.getItem("hub.companion.mode")`), "quiet");
    assert.equal(quiet.pills.length, 1, JSON.stringify(quiet.pills));
    assert.match(quiet.pills[0][1], /^Done/);
  });

  // ---- Hide for this session, then Off --------------------------------------------------
  await idle();
  await page.evaluate(`(() => { document.querySelector('.buddy-button').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); return true; })()`);
  await page.waitFor(".buddy-menu", 3000);
  await page.evaluate(`(() => { [...document.querySelectorAll('.buddy-menu button')].find((b) => b.textContent.trim() === "Hide for this session").click(); return true; })()`);
  await page.sleep(200);
  await control("Hide for this session removes the companion and keeps the mode", async () => {
    assert.equal(await page.evaluate(`Boolean(document.querySelector(".buddy-lane"))`), false);
    assert.equal(await page.evaluate(`localStorage.getItem("hub.companion.mode")`), "quiet");
  });

  // ---- Background CPU -------------------------------------------------------------------
  // Back to On and visible for the measurement (a reload also ends "this session").
  await page.evaluate(`(() => { localStorage.setItem("hub.companion.mode", "on"); location.reload(); return true; })()`);
  await page.waitFor('aside [data-craft="sidebar-row"]', 15_000);
  await page.sleep(3000);
  await page.cdp("Performance.enable");
  const busy = async (ms) => {
    const read = async () => Object.fromEntries((await page.cdp("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
    const a = await read();
    await page.sleep(ms);
    const b = await read();
    return ((b.TaskDuration - a.TaskDuration) / (b.Timestamp - a.Timestamp)) * 100;
  };
  const front = await busy(15_000);
  await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: false });
  await page.evaluate(`(() => { window.dispatchEvent(new Event("blur")); return true; })()`);
  await page.sleep(500);
  const back = await busy(15_000);
  console.log(`  CPU (main thread, idle app, 15 s each): window in front ${front.toFixed(2)}%, in the background ${back.toFixed(2)}%`);
  await control("main-thread CPU with the window in the background is at most 1%", async () => {
    assert.ok(back <= 1, `${back.toFixed(2)}%`);
  });
}
