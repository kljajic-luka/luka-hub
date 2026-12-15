/* global console, process */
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
 *
 * Then Calm UI (ADR 0066 slice 05), a 14 s run in On, Quiet and Off, typing from 5 to 8 s:
 * no speech pill, no walking; the running step shows in the one slot on the bar's edge from
 * 400 ms to the end (Soot beside it in On, a plain capsule in Quiet and Off); "Working" and
 * "Done" are each said once and no clock is ever said. Adds about 90 s.
 * QA_COMPANION=calm runs this part alone.
 *
 * Then finish and return (ADR 0066 slice 09): a run under and one over 20 s in view, then runs in
 * other threads that end while the window is away: three successes at once, a mix with a failure
 * and a question, with the thread's own question on screen, after two hours, with Reduce Motion
 * and in Quiet. Adds about 100 s. QA_COMPANION=finish runs this part alone.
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
const CALM_WATCH = `(() => {
  const log = (window.__qaCalm = { t0: performance.now(), pills: 0, kinds: [], said: [], xs: new Set(), gaps: 0, early: 0, sent: null, steps: new Set() });
  let kind = null, said = "";
  window.addEventListener("keydown", (e) => { if (e.key === "Enter" && log.sent === null) log.sent = Math.round(performance.now() - log.t0); }, { capture: true, once: true });
  const look = () => {
    const t = Math.round(performance.now() - log.t0);
    if (document.querySelector(".buddy-pill")) log.pills += 1;
    const k = document.querySelector("[data-calm-status]")?.dataset.calmStatus ?? null;
    if (k !== kind) { log.kinds.push([t, k]); kind = k; }
    const s = (document.querySelector('[data-calm-status] [role="status"]')?.textContent ?? "").trim();
    if (s !== said) { if (s) log.said.push([t, s]); said = s; }
    if (k === "working") {
      const standIn = document.querySelector(".calm-step-fallback");
      const shown = standIn && getComputedStyle(standIn).display !== "none" ? standIn.textContent : "";
      const step = (document.querySelector(".calm-step .calm-status-line")?.firstChild?.textContent ?? shown ?? "").trim();
      // Slice 08: nothing new shows in the 400 ms after the Enter, so those looks are meant to be empty.
      const since = t - (log.sent ?? 0);
      if (since < 400) { if (step) log.early += 1; }
      else if (step) log.steps.add(step);
      else if (since > 500) log.gaps += 1;
    }
    const walker = document.querySelector(".calm-lane .buddy-walker");
    if (walker) log.xs.add(Math.round(walker.getBoundingClientRect().left));
  };
  log.mo = new MutationObserver(look);
  log.mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-calm-status", "class", "style"] });
  log.timer = setInterval(look, 100);
  look();
  return true;
})()`;
const CALM_READ = `(() => { const l = window.__qaCalm; l.mo.disconnect(); clearInterval(l.timer); return { pills: l.pills, kinds: l.kinds, said: l.said, xs: [...l.xs], gaps: l.gaps, early: l.early, steps: [...l.steps] }; })()`;
/** A short run for a thread of its own that ends as `done`, `failed` or `asks`. */
function ending(outcome, seconds) {
  const conv = `conv-ending-${outcome}`;
  const step = (fields) => ({ event: "step_update", step_update: { conversation_id: conv, ...fields } });
  const question = ["One decision first.", "", "```hub-questions", JSON.stringify({ questions: [{ id: "q1", question: "Which port?", options: [{ label: "4317", recommended: true }, { label: "8080" }] }] }), "```"].join("\n");
  const text = outcome === "asks" ? question : "Done. 18 tests pass.";
  return [
    { replay: { everyTurn: true } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    step({ step_index: 0, state: "DONE", step_type: "user_input" }),
    { replay: { sleep: seconds * 1000 } },
    // Without a result the replay exits 1, and the hub records a failed run.
    ...(outcome === "failed" ? [] : [step({ step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: text }), { event: "result", result: { conversation_id: conv, status: "SUCCESS", response: text, duration_seconds: seconds, num_turns: 1, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } }])
  ].map((l) => JSON.stringify(l)).join("\n") + "\n";
}
/** Logs each clip Soot starts, the poses and the words of the slot, and what VoiceOver hears. */
const FINISH_WATCH = `(() => {
  const log = (window.__qaFinish = { t0: performance.now(), clips: [], rig: [], lines: [], own: [], back: [], draws: 0 });
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  if (!window.__qaDraws) { window.__qaDraws = true; CanvasRenderingContext2D.prototype.clearRect = function (...a) { if (this.canvas.closest?.(".buddy-lane")) window.__qaFinish.draws += 1; return clear.apply(this, a); }; }
  const last = {};
  const push = (key, value) => { if (last[key] !== value) { last[key] = value; if (value) window.__qaFinish[key].push(value); } };
  const look = () => {
    const slot = document.querySelector("[data-calm-status]");
    push("rig", document.querySelector(".buddy-lane")?.dataset.rig ?? "");
    push("lines", slot ? slot.dataset.calmStatus + ": " + [...slot.querySelectorAll(".calm-status-line")].map((x) => x.textContent.trim()).join(" | ") : "");
    push("own", (slot?.querySelector('[role="status"]:not([data-calm-return])')?.textContent ?? "").trim());
    push("back", (slot?.querySelector("[data-calm-return]")?.textContent ?? "").trim());
  };
  window.__qaFinishMo?.disconnect();
  const mo = (window.__qaFinishMo = new MutationObserver((records) => {
    for (const r of records) if (r.attributeName === "data-finish") window.__qaFinish.clips.push(r.target.dataset.finish);
    look();
  }));
  mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-finish", "data-rig", "data-calm-status"] });
  look();
  return true;
})()`;
const FINISH_READ = `(() => { const { t0, ...log } = window.__qaFinish; return log; })()`;
const READ = `(() => { const l = window.__qaBuddy; l.mo.disconnect(); return { pills: l.pills, rig: l.rig, said: l.said, keys: l.keys }; })()`;

export default async function ({ page, width, theme, assert, control, record, shot, agyReplay }) {
  const only = process.env.QA_COMPANION;
  if (width < 900 || (theme !== "dark" && only !== "finish")) return;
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

  if (!only) await original();
  if (only !== "finish") await calmPass();
  if (only !== "calm") await finishPass();

  async function finishPass() {
    // ---- Calm UI: a finish in view, and one result for a time away ------------------------
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    const OPEN = "Practice streaks on the home screen";
    const open = async (title = OPEN) => {
      await page.waitFor('aside [data-craft="sidebar-row"]', 15_000);
      await page.sleep(600);
      await page.evaluate(`(() => { window.dispatchEvent(new Event("focus")); [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes(${JSON.stringify(title)})).click(); return true; })()`);
      await page.waitFor("[data-calm-status]", 10_000);
    };
    /** A page that remembers no effect and no time away. */
    const fresh = async (mode = "on") => {
      await page.evaluate(`(() => { localStorage.setItem("calmUi", "1"); localStorage.setItem("hub.companion.mode", ${JSON.stringify(mode)}); for (const k of ["hub.flourishes"]) localStorage.removeItem(k); location.reload(); return true; })()`);
      await open();
      await page.waitFor(mode === "on" ? ".buddy-lane canvas" : ".calm-lane.is-plain", 10_000);
      await idle();
    };
    const kind = () => page.evaluate(`document.querySelector("[data-calm-status]")?.dataset.calmStatus ?? null`);
    const until = async (what, test, ms = 20_000) => {
      const by = Date.now() + ms;
      while (!(await test())) {
        assert.ok(Date.now() < by, `timed out: ${what}; ${JSON.stringify(await page.evaluate(FINISH_READ).catch(() => null))}`);
        await page.sleep(50);
      }
    };
    const look = (here) => page.evaluate(`(() => { document.hasFocus = () => ${here}; window.dispatchEvent(new Event(${here ? '"focus"' : '"blur"'})); return true; })()`);
    const read = () => page.evaluate(FINISH_READ);
    const threads = await page.evaluate(`(async () => {
      const at = (await (await fetch("/api/threads")).json()).threads.find((t) => t.title.includes(${JSON.stringify(OPEN)}));
      const out = [];
      for (const title of ["Fix the login form", "Write the release notes", "Trim the build"]) {
        const res = await fetch("/api/threads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspaceId: at.workspaceId, title, activeAgent: "antigravity" }) });
        out.push((await res.json()).thread);
      }
      return out.map((t) => ({ id: t.id, title: t.title, workspaceId: t.workspaceId }));
    })()`);
    const statusOf = (id) => page.evaluate(`fetch("/api/runs/active").then((r) => r.json()).then((r) => r.threadStatuses.find((s) => s.threadId === ${JSON.stringify(id)})?.status ?? null)`);
    /** Starts a run in another thread, without opening it. */
    const start = async (thread, outcome, seconds) => {
      fs.writeFileSync(agyReplay, ending(outcome, seconds));
      await page.evaluate(`(() => { void fetch("/api/chat/stream", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agent: "antigravity", explicitTarget: true, prompt: "Go", threadId: ${JSON.stringify(thread.id)}, workspaceId: ${JSON.stringify(thread.workspaceId)} }) }).then((r) => r.text()); return true; })()`);
      await until(`${thread.title} works`, async () => (await statusOf(thread.id)) === "working");
      await page.sleep(400); // the replay file is read when its process starts
    };
    /** Away while these end, then back. Returns the log two seconds after the line is up. */
    const awayFor = async (outcomes, { before, back, settle = 3500 } = {}) => {
      for (const [i, outcome] of outcomes.entries()) await start(threads[i], outcome, 3);
      await page.evaluate(FINISH_WATCH);
      await look(false);
      const ends = { done: "done-unreviewed", failed: "error", asks: "needs-you" };
      for (const [i, outcome] of outcomes.entries()) await until(`${threads[i].title} ended`, async () => (await statusOf(threads[i].id)) === ends[outcome]);
      if (before) await before();
      const still = (await read()).draws;
      await page.sleep(500);
      const drawnAway = (await read()).draws - still;
      const shown = back ? back() : null;
      await look(true);
      await page.sleep(settle);
      await shown;
      return { ...(await read()), drawnAway };
    };
    const clear = async () => {
      for (const t of threads) await page.evaluate(`fetch("/api/threads/${t.id}/status", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: "dismissed" }) }).then(() => true)`);
      await page.sleep(7000);
    };
    const say = (what, log) => console.log(`  Finish ${what}: clips ${JSON.stringify(log.clips)}; pose ${log.rig.join(" > ")}; line ${JSON.stringify(log.lines)}; said ${JSON.stringify(log.own)} and ${JSON.stringify(log.back)}`);

    // ---- in view, under and over 20 s ----
    for (const [seconds, clip] of [[17, "nod"], [20, "hop"]]) {
      await fresh();
      fs.writeFileSync(agyReplay, ending("done", seconds));
      await page.type('textarea[aria-label="Message"]', `A ${seconds} s run`);
      await page.evaluate(FINISH_WATCH);
      const sent = Date.now();
      await page.press("Enter");
      await until("the run is done", async () => (await kind()) === "done", 40_000);
      const took = (Date.now() - sent) / 1000;
      await shot?.(`finish-${clip}`);
      await page.sleep(2500);
      const log = await read();
      say(`after ${took.toFixed(1)} s`, log);
      await control(`A run ${seconds < 20 ? "under" : "over"} 20 s in view: ${clip}, once, and no card`, async () => {
        assert.ok(seconds < 20 ? took < 19.9 : took >= 20, `it took ${took} s`);
        assert.deepEqual(log.clips, [clip]);
        assert.ok(log.own.at(-1).startsWith("Done"), JSON.stringify(log.own));
        assert.deepEqual(log.back, []);
      });
    }

    // ---- three successes while away: one line, one card, once ----
    await fresh();
    await page.sleep(7000);
    const three = await awayFor(["done", "done", "done"], {
      back: () => Promise.all([
        record?.("return", { seconds: 4, fps: 16, selector: 'footer:has([data-craft="composer"])' }),
        page.sleep(2400).then(() => shot?.("return-card"))
      ])
    });
    say("back to three successes", three);
    await control("Back to three successes: one wake, hop and card, one line, said once", async () => {
      assert.equal(three.drawnAway, 0, "Soot moved while nobody looked");
      assert.deepEqual(three.clips, ["return"]);
      assert.ok(three.lines.includes("done: 3 done while you were away"), JSON.stringify(three.lines));
      assert.deepEqual(three.back, ["3 done"]);
      assert.equal(three.rig.at(-1), "celebrating");
    });
    await page.sleep(5000);
    for (let i = 0; i < 2; i += 1) {
      await look(false);
      await page.sleep(400);
      await look(true);
      await page.sleep(1200);
    }
    const again = await read();
    await page.evaluate(`(() => { location.reload(); return true; })()`);
    await open();
    await page.evaluate(FINISH_WATCH);
    await page.sleep(2500);
    const reloaded = await read();
    await control("Leaving and coming back again, or a reload, replays nothing", async () => {
      assert.deepEqual([again.clips, again.back], [["return"], ["3 done"]]);
      assert.equal(await kind(), "idle");
      assert.deepEqual([reloaded.clips, reloaded.back], [[], []]);
    });

    // ---- mixed: a question, a failure and a success ----
    await clear();
    await fresh();
    const mixed = await awayFor(["done", "failed", "asks"]);
    say("back to a mix", mixed);
    await shot?.("return-mixed");
    await control("Back to a mix: the question leads, the failure is named, and nothing celebrates", async () => {
      assert.deepEqual(mixed.clips, []);
      assert.ok(mixed.lines.includes("needs-you: 1 needs you · 1 failed · 1 done"), JSON.stringify(mixed.lines));
      assert.ok(!mixed.rig.includes("celebrating"), mixed.rig.join(" > "));
      assert.equal(mixed.rig.at(-1), "waiting");
      assert.deepEqual(mixed.back, ["1 needs you, 1 failed, 1 done"]);
    });
    await page.sleep(5000);
    await control("The success leaves the line, the question and the failure stay, and a click opens the question", async () => {
      assert.equal((await read()).lines.at(-1), "needs-you: 1 needs you · 1 failed");
      assert.deepEqual((await read()).back, mixed.back, "a shorter line was read out again");
      await page.click("[data-calm-status] button.calm-status-line");
      await until("the question's thread is open", () => page.evaluate(`Boolean(document.querySelector('[data-question-card="true"]'))`));
      assert.match(await page.evaluate(`document.querySelector("[data-calm-status] .calm-status-line").textContent`), /^Needs you · Which port\?/);
    });

    // ---- the thread in view asks, another one finishes: its own words stay ----
    const own = await awayFor(["done"]);
    say("back to a question in view", own);
    await shot?.("return-own-question");
    await control("The question in view keeps its words; a success elsewhere stands behind it", async () => {
      assert.equal(own.lines.at(-1), "needs-you: Needs you · Which port? · 1 failed · 1 done");
      assert.equal(own.back.at(-1), "Done. Fix the login form", "the old failure was read out again");
      assert.deepEqual(own.clips, []);
      assert.equal(own.rig.at(-1), "waiting");
    });

    // ---- a failure alone ----
    await clear();
    await fresh();
    const failed = await awayFor(["failed"]);
    say("back to a failure", failed);
    await shot?.("return-failed");
    await control("Back to a failure: Failed and its thread, no clip", async () => {
      assert.ok(failed.lines.includes("failed: Failed · Fix the login form"), JSON.stringify(failed.lines));
      assert.deepEqual([failed.clips, failed.rig.at(-1)], [[], "dizzy"]);
    });

    // ---- after two hours, with Reduce Motion, in Quiet: the line alone ----
    await clear();
    await fresh();
    const late = await awayFor(["done"], { before: () => page.evaluate(`(() => { const r = JSON.parse(localStorage.getItem("hub.return")); r.leftAt -= 2 * 3600_000 + 1000; localStorage.setItem("hub.return", JSON.stringify(r)); return true; })()`) });
    say("back after two hours", late);
    await control("Back after two hours: the line says it and Soot plays nothing", async () => {
      assert.ok(late.lines.includes("done: Done · Fix the login form"), JSON.stringify(late.lines));
      assert.deepEqual([late.clips, late.back], [[], ["Done. Fix the login form"]]);
    });
    await clear();
    await page.setMedia({ theme, reducedMotion: true });
    await fresh();
    const calmer = await awayFor(["done", "done"]);
    say("with Reduce Motion", calmer);
    await shot?.("return-reduce-motion");
    await control("Reduce Motion: the same line, one still pose, no clip", async () => {
      assert.ok(calmer.lines.includes("done: 2 done while you were away"), JSON.stringify(calmer.lines));
      assert.deepEqual([calmer.clips, calmer.rig.at(-1)], [[], "celebrating"]);
      assert.ok(calmer.draws <= 2, `Soot drew ${calmer.draws} times`);
    });
    await page.setMedia({ theme, reducedMotion: false });
    await clear();
    await fresh("quiet");
    const quiet = await awayFor(["done", "asks"]);
    say("in Quiet", quiet);
    await shot?.("return-quiet");
    await control("Quiet: the plain capsule says the same, without Soot", async () => {
      assert.ok(quiet.lines.includes("needs-you: 1 needs you · 1 done"), JSON.stringify(quiet.lines));
      assert.deepEqual([quiet.clips, quiet.draws], [[], 0]);
    });
    await page.evaluate(`(() => { localStorage.removeItem("calmUi"); localStorage.setItem("hub.companion.mode", "on"); return true; })()`);
  }

  async function original() {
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

  async function calmPass() {
  // ---- Calm UI: one slot, one announcement per change, in every mode ---------------------
  await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const mode of ["on", "quiet", "off"]) {
    await page.evaluate(`(() => { localStorage.setItem("calmUi", "1"); localStorage.setItem("hub.companion.mode", ${JSON.stringify(mode)}); location.reload(); return true; })()`);
    await page.waitFor('aside [data-craft="sidebar-row"]', 15_000);
    await page.sleep(600);
    await page.evaluate(`(() => { window.dispatchEvent(new Event("focus")); [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes("Practice streaks on the home screen")).click(); return true; })()`);
    await page.waitFor("[data-calm-status]", 10_000);
    await idle();
    await page.sleep(7000); // the last run's "Done" leaves the slot
    fs.writeFileSync(agyReplay, fixture(14, `calm-${mode}`));
    await page.type('textarea[aria-label="Message"]', `Calm fixture ${mode}`);
    await page.evaluate(CALM_WATCH);
    await page.press("Enter");
    await page.sleep(5000);
    for (let i = 0; i < 6; i += 1) {
      await page.type('textarea[aria-label="Message"]', "x");
      await page.sleep(500);
    }
    await page.evaluate(`(() => { const ta = document.querySelector('textarea[aria-label="Message"]'); ta.focus(); ta.select(); return true; })()`);
    await page.press("Backspace");
    await page.sleep(9000);
    const plain = await page.evaluate(`Boolean(document.querySelector(".calm-lane.is-plain"))`);
    const calm = await page.evaluate(CALM_READ);
    console.log(`  Calm ${mode}: status ${calm.kinds.map(([t, k]) => `${(t / 1000).toFixed(1)}s ${k}`).join(", ")}; said ${JSON.stringify(calm.said.map(([, x]) => x))}; steps ${JSON.stringify(calm.steps)}`);
    await control(`Calm ${mode}: ${mode === "on" ? "Soot stays in the slot and never walks" : "a plain capsule stands in for Soot"}; no speech pill`, async () => {
      assert.equal(plain, mode !== "on");
      assert.equal(calm.pills, 0, "a speech pill showed");
      assert.ok(calm.xs.length <= 1, `Soot moved: x at ${calm.xs.join(", ")}`);
    });
    await control(`Calm ${mode}: the running step shows from 400 ms to the end, typing included`, async () => {
      assert.deepEqual(calm.kinds.map(([, k]) => k), ["idle", "working", "done"], JSON.stringify(calm.kinds));
      assert.ok(calm.steps.some((x) => /^(Reading|Editing|Running) /.test(x)), JSON.stringify(calm.steps));
      assert.equal(calm.steps[0], "Starting Antigravity…", `the first words in the slot were "${calm.steps[0]}"`);
      assert.equal(calm.early, 0, `${calm.early} looks found a step in the first 400 ms`);
      assert.ok(calm.gaps <= 2, `${calm.gaps} looks found the slot empty while working`);
    });
    await control(`Calm ${mode}: "Working" and "Done" are each said once, and never a clock`, async () => {
      const said = calm.said.map(([, x]) => x);
      assert.equal(said.length, 2, JSON.stringify(said));
      assert.equal(said[0], "Working");
      assert.match(said[1], /^Done/);
      assert.ok(!said.some((x) => /\d:\d\d|\d+ ?s\b/.test(x)), JSON.stringify(said));
    });
  }
  // The mode menu stays on Soot (right-click), as before.
  await page.evaluate(`(() => { localStorage.setItem("hub.companion.mode", "on"); location.reload(); return true; })()`);
  await page.waitFor('aside [data-craft="sidebar-row"]', 15_000);
  await page.sleep(600);
  await page.evaluate(`(() => { [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes("Practice streaks on the home screen")).click(); return true; })()`);
  await page.waitFor(".calm-lane .calm-passive", 10_000);
  await page.evaluate(`(() => { document.querySelector(".calm-lane .calm-passive").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); return true; })()`);
  await page.waitFor('.buddy-menu [role="menuitemradio"]', 3000);
  const calmMenu = await page.evaluate(`[...document.querySelectorAll('.buddy-menu button')].map((b) => b.textContent.trim() + (b.getAttribute("aria-checked") === "true" ? "*" : ""))`);
  await control("Calm: right-click on Soot still offers On / Quiet / Off and Hide for this session", async () => {
    assert.deepEqual(calmMenu, ["On*", "Quiet", "Off", "Hide for this session"]);
  });
  await page.press("Escape");
  await page.evaluate(`(() => { localStorage.removeItem("calmUi"); return true; })()`);
  }
}
