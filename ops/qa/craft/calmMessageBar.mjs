import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { accessibilityIssues, settleSurface, visibleControls } from "./calm.mjs";
import { bootHub } from "../hub.mjs";
import { openSampleThread, setDraft } from "../openThread.mjs";

// ADR 0066 slice 05: the calm Mac message bar and its one status slot. Five controls at rest
// that never move; Context from 70% and Tidy up from 40 characters; one status on the bar's
// edge (Soot and one step, or a plain capsule in Quiet and Off) that says each change once.

const conv = "conv-calm-bar";
const head = [
  { replay: { everyTurn: true } },
  { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
  { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } }
];
const tool = (i, name, parameters, ms) => [
  { replay: { sleep: 250 } },
  { event: "step_update", step_update: { conversation_id: conv, step_index: i, state: "ACTIVE", step_type: "tool", tool_name: name, tool_info: { name, parameters } } },
  { replay: { sleep: ms } },
  { event: "step_update", step_update: { conversation_id: conv, step_index: i, state: "DONE", step_type: "tool", tool_name: name, tool_info: { name, parameters, output: "ok" }, duration_seconds: ms / 1000 } }
];
const reply = (text, i) => [
  { replay: { sleep: 300 } },
  { event: "step_update", step_update: { conversation_id: conv, step_index: i, state: "ACTIVE", step_type: "agent_response", text_delta: text } },
  { event: "result", result: { conversation_id: conv, status: "SUCCESS", response: text, duration_seconds: 5, num_turns: 1, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } }
];
const QUESTION = "Allow one rest day a week?";
const FIXTURES = {
  work: [...head, ...tool(1, "read_file", { Path: "src/streaks.ts" }, 900), ...tool(2, "run_command", { CommandLine: "npm test" }, 3200), ...reply("Done. 18 tests pass.", 3)],
  // No result line: the replay exits 1 and the hub records a failed run.
  failed: [...head, ...tool(1, "run_command", { CommandLine: "npm run build" }, 900)],
  question: [...head, ...tool(1, "read_file", { Path: "src/streaks.ts" }, 600), ...reply(["One decision first.", "", "```hub-questions",
    JSON.stringify({ questions: [{ id: "q1", question: QUESTION, options: [{ label: "No", recommended: true }, { label: "Yes" }] }] }), "```"].join("\n"), 2)]
};

const RUNNING = `Boolean(document.querySelector('button[aria-label^="Stop"]'))`;
const KIND = `(document.querySelector("[data-calm-status]")?.dataset.calmStatus ?? null)`;
const LINE = `(document.querySelector("[data-calm-status] .calm-status-line")?.textContent ?? "").trim()`;
/** Left edges of the bar's buttons, by what they are. Send and Stop share a place. */
const PLACES = `(() => {
  const at = (sel) => { const el = document.querySelector('[data-craft="composer"] ' + sel); return el ? Math.round(el.getBoundingClientRect().left * 2) / 2 : null; };
  return { plus: at("[data-attachment-plus-trigger]"), engine: at("[data-calm-engine]"), dictate: at('button[aria-label="Dictate"]'),
    send: at('button[aria-label="Send message"], button[aria-label^="Stop"], button[aria-label="Sending message"]') };
})()`;
/** Everything in the thread view that speaks to a screen reader about the run, logged as it changes. */
const LISTEN = `(() => {
  const log = (window.__calmSaid = []);
  let last = "";
  const read = () => {
    const text = [...document.querySelectorAll('footer [role="status"], footer [aria-live], main [data-waiting-line] [role="status"]')]
      // A closed panel (the hand-off preview) is not exposed, so it is not said.
      .filter((el) => !el.closest('[hidden], [aria-hidden="true"], [data-attachment-missing-bytes]')).map((el) => el.textContent.trim()).filter(Boolean).join(" | ");
    if (text !== last) { last = text; if (text) log.push(text); }
  };
  new MutationObserver(read).observe(document.body, { childList: true, subtree: true, characterData: true });
  read();
  return true;
})()`;

async function until(page, expression, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(expression)) return;
    await page.sleep(50);
  }
  assert.fail(`timed out: ${what}`);
}

async function openCalm(browser, base, { theme = "dark", mode = "on" } = {}) {
  const page = await browser.page();
  await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
  await page.setMedia({ theme, reducedMotion: false });
  await page.addInitScript(`try { localStorage.setItem("calmUi", "1"); localStorage.setItem("hub.companion.mode", ${JSON.stringify(mode)}); } catch {}`);
  await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.goto(base);
  await page.waitFor("#root > *", 15_000);
  await openSampleThread(page, 1440);
  await until(page, `!${RUNNING}`, 15_000, "the sample thread is idle");
  await page.waitFor("[data-calm-status]", 10_000);
  await settleSurface(page);
  return page;
}

const send = async (page, text) => {
  await setDraft(page, text);
  await page.press("Enter");
  await until(page, RUNNING, 10_000, `the run for "${text}" started`);
};

export async function messageBar(browser, scratch, out) {
  fs.mkdirSync(scratch, { recursive: true });
  if (out) fs.mkdirSync(out, { recursive: true });
  const shot = async (page, name) => { if (out) await page.screenshot(path.join(out, `message-bar-${name}.png`)); };
  const notes = [];
  const agyReplay = path.join(scratch, "replay.jsonl");
  const fixture = (name) => fs.writeFileSync(agyReplay, FIXTURES[name].map((l) => JSON.stringify(l)).join("\n") + "\n");
  fixture("work");

  let rest;
  for (const mode of ["on", "quiet", "off"]) {
    // A hub per mode: each pass starts from the same quiet thread.
    const hub = await bootHub(path.join(scratch, mode), { agyReplay });
    try {
      for (const theme of mode === "on" ? ["light", "dark"] : ["dark"]) {
        const page = await openCalm(browser, hub.base, { theme, mode });
        try {
          const tag = `${mode}-${theme}`;
          // ---- at rest: five controls, Soot a picture, nothing said ----
          const list = await page.evaluate(`(${visibleControls})()`);
          const bar = list.filter((c) => c.region === "composer").map((c) => c.label);
          assert.equal(bar.length, 5, `${tag}: the message bar has ${bar.length} controls at rest: ${bar.join(" | ")}`);
          assert.deepEqual(list.filter((c) => c.region === "footer").map((c) => c.label), [], `${tag}: a control sits on the bar's edge at rest`);
          assert.equal(await page.evaluate(KIND), "idle", `${tag}: the status is not idle at rest`);
          assert.equal(await page.evaluate(LINE), "", `${tag}: a status line shows at rest`);
          const soot = await page.evaluate(`({ lane: Boolean(document.querySelector(".calm-lane")), plain: Boolean(document.querySelector(".calm-lane.is-plain")), sprite: Boolean(document.querySelector(".calm-lane canvas, .calm-lane svg")) })`);
          assert.ok(soot.lane, `${tag}: no status lane`);
          assert.equal(soot.plain, mode !== "on", `${tag}: plain capsule mode is ${soot.plain}`);
          assert.equal(soot.sprite, mode === "on", `${tag}: Soot shown is ${soot.sprite}`);
          const axeRest = await accessibilityIssues(page);
          assert.deepEqual(axeRest, [], `${tag}: axe at rest`);
          await shot(page, `${tag}-rest`);
          const places = await page.evaluate(PLACES);
          rest ??= places;
          assert.deepEqual(places, rest, `${tag}: the controls sit somewhere else in this mode`);
          if (theme === "light") continue;

          // ---- Tidy up: from 40 characters or a second line, and nothing else moves ----
          const tidy = `Boolean(document.querySelector('[data-craft="composer"] [data-tidy-button]'))`;
          await setDraft(page, "x".repeat(39));
          assert.equal(await page.evaluate(tidy), false, "Tidy up shows at 39 characters");
          await setDraft(page, "x".repeat(40));
          assert.equal(await page.evaluate(tidy), true, "Tidy up is missing at 40 characters");
          assert.deepEqual(await page.evaluate(PLACES), rest, "a control moved when Tidy up appeared");
          await setDraft(page, "");
          await page.evaluate(`(() => { const t = document.querySelector('textarea[aria-label="Message"]'); t.focus(); document.execCommand("insertText", false, "one\\ntwo"); return true; })()`);
          assert.equal(await page.evaluate(tidy), true, "Tidy up is missing on a second line");
          assert.deepEqual(await page.evaluate(PLACES), rest, "a control moved when the draft grew a line");
          await setDraft(page, "");

          if (mode === "on") {
            // ---- the + menu holds what left the bar; Session context opens from it ----
            await page.click("[data-attachment-plus-trigger]");
            await page.waitFor("[data-attachment-plus-menu]");
            const rows = await page.evaluate(`[...document.querySelectorAll("[data-attachment-plus-menu] [data-plus-row]")].map((r) => r.dataset.plusRow)`);
            assert.deepEqual(rows, ["tidy", "copy-draft", "context"], "the + menu rows");
            assert.deepEqual(await accessibilityIssues(page), [], "axe with the + menu open");
            await shot(page, "plus-menu");
            await page.click('[data-plus-row="context"]');
            await page.waitFor('[aria-label="Session context"][role="dialog"]');
            assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-craft="composer"] button[aria-label^="Session context"]'))`), false, "Context sits in the bar below 70%");
            await page.press("Escape");
            await until(page, `!document.querySelector('[aria-label="Session context"][role="dialog"]')`, 2000, "the context popover closed");
            assert.equal(await page.evaluate(`document.activeElement?.hasAttribute("data-attachment-plus-trigger")`), true, "focus did not return to + after Session context");

            // ---- the engine pill: every pick is in its menu, and the model only changes by a pick ----
            const pill = `document.querySelector("[data-calm-engine]").textContent.trim()`;
            // A Claude thread has several models; the sample thread's engine has one.
            await page.clickText("Release checklist");
            await page.waitFor("[data-calm-engine]", 10_000);
            await page.sleep(400);
            const before = await page.evaluate(pill);
            await page.click("[data-calm-engine]");
            await page.waitFor("[data-engine-picks]");
            assert.deepEqual(await accessibilityIssues(page), [], "axe with the engine menu open");
            await shot(page, "engine-menu");
            const picked = await page.evaluate(`(() => {
              const picks = [...document.querySelectorAll("[data-engine-picks] button")];
              const models = picks.filter((b) => b.className.includes("min-h-[34px]"));
              const next = models.find((b) => !b.className.includes("bg-fg "));
              next?.click();
              return { models: models.length, efforts: picks.length - models.length, next: next?.textContent.trim() ?? null, agents: [...document.querySelectorAll('[role="dialog"] button')].filter((b) => /Claude|Antigravity/.test(b.textContent)).length };
            })()`);
            assert.ok(picked.models >= 2 && picked.next, `the engine menu lists ${picked.models} model(s)`);
            assert.ok(picked.agents >= 2, "the engine menu does not list the agents");
            await until(page, `${pill} !== ${JSON.stringify(before)} && ${pill}.includes(${JSON.stringify(picked.next.replace(/^Claude\s+/i, ""))})`, 3000, `the pill shows the pick (${picked.next})`);
            await page.press("Escape");
            notes.push(`engine pill "${before}" → picked ${picked.next}: "${await page.evaluate(pill)}"`);
            await openSampleThread(page, 1440);
            await page.waitFor("[data-calm-status]", 10_000);
            await page.sleep(400);
          }
          const pillLabel = await page.evaluate(`document.querySelector("[data-calm-engine]").textContent.trim()`);

          // ---- working → done → failed → needs you, each said once ----
          await page.evaluate(LISTEN);
          fixture("work");
          await send(page, "Run the tests.");
          await until(page, `${KIND} === "working" && Boolean(document.querySelector(".calm-step .calm-status-line"))`, 5000, `${tag}: the running step shows in the slot`);
          const step = await page.evaluate(`document.querySelector(".calm-step .calm-status-line").textContent.trim()`);
          assert.ok(step.length > 3, `${tag}: the step is "${step}"`);
          const doubles = await page.evaluate(`({ pill: document.querySelectorAll(".buddy-pill").length, timer: document.querySelectorAll(".buddy-timer").length, line: document.querySelectorAll("main [data-waiting-line]").length })`);
          assert.deepEqual(doubles, { pill: 0, timer: 0, line: 0 }, `${tag}: a second running indicator is on screen`);
          await setDraft(page, "And the README");
          assert.deepEqual(await page.evaluate(PLACES), rest, `${tag}: a control moved while the run works`);
          await setDraft(page, "");
          // The step is the switch for the turn's activity, as the waiting line was.
          await page.click(".calm-step button.calm-status-line");
          await until(page, `document.querySelector(".calm-step button.calm-status-line")?.getAttribute("aria-expanded") === "true"`, 2000, `${tag}: the step opens the turn's activity`);
          await shot(page, `${tag}-working`);
          await until(page, `!${RUNNING}`, 20_000, "the run ended");
          await until(page, `${KIND} === "done"`, 3000, `${tag}: done shows`);
          assert.match(await page.evaluate(LINE), /^Done/, `${tag}: the done line`);
          await shot(page, `${tag}-done`);
          assert.equal(await page.evaluate(`document.querySelector("[data-calm-engine]").textContent.trim()`), pillLabel, `${tag}: the engine or model changed without a pick`);

          fixture("failed");
          await send(page, "Build it.");
          await until(page, `!${RUNNING}`, 20_000, "the failing run ended");
          await until(page, `${KIND} === "failed"`, 5000, `${tag}: failed shows`);
          const failedLine = await page.evaluate(LINE);
          assert.match(failedLine, /^Failed · /, `${tag}: the failed line`);
          await setDraft(page, "Why did it stop?");
          await page.sleep(7000);
          assert.equal(await page.evaluate(KIND), "failed", `${tag}: the failure left the slot while unresolved`);
          await shot(page, `${tag}-failed`);
          assert.deepEqual(await accessibilityIssues(page), [], `${tag}: axe with a failure showing`);
          await setDraft(page, "");

          fixture("question");
          await send(page, "Should a rest day break the streak?");
          await until(page, `!${RUNNING}`, 20_000, "the asking run ended");
          await until(page, `${KIND} === "needs-you"`, 8000, `${tag}: needs you shows`);
          assert.equal(await page.evaluate(LINE), `Needs you · ${QUESTION}`, `${tag}: the needs-you line`);
          // Stop condition: a typed correction must not hide the approval.
          await setDraft(page, "Actually, count in UTC instead of the device's zone");
          await page.sleep(7000);
          assert.equal(await page.evaluate(KIND), "needs-you", `${tag}: typing hid the waiting question`);
          assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-question-card="true"]'))`), true, `${tag}: the question card is gone`);
          assert.deepEqual(await page.evaluate(PLACES), rest, `${tag}: a control moved with a question waiting and a draft`);
          await shot(page, `${tag}-needs-you-draft`);
          assert.deepEqual(await accessibilityIssues(page), [], `${tag}: axe with a question waiting`);
          await page.click("[data-calm-status] button.calm-status-line");
          await until(page, `document.activeElement?.getAttribute("data-question-card") === "true"`, 3000, `${tag}: the status takes focus to the question`);
          assert.equal(await page.evaluate(`document.querySelector('textarea[aria-label="Message"]').value`), "Actually, count in UTC instead of the device's zone", `${tag}: the draft was lost`);

          const said = await page.evaluate("window.__calmSaid");
          const kinds = said.map((s) => (s.startsWith("Working") ? "working" : s.startsWith("Done") ? "done" : s.startsWith("Failed") ? "failed" : s.startsWith("Needs you") ? "needs-you" : s));
          assert.deepEqual(kinds, ["working", "done", "working", "failed", "working", "needs-you"], `${tag}: announcements were ${JSON.stringify(said)}`);
          assert.ok(!said.some((s) => /\d:\d\d/.test(s)), `${tag}: a clock was announced: ${JSON.stringify(said)}`);
          notes.push(`${mode}: said ${JSON.stringify(said)}; step "${step}"; "${failedLine}"`);
        } catch (err) {
          await shot(page, `failure-${mode}-${theme}`);
          throw err;
        } finally {
          await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
          await page.close();
        }
      }
    } finally {
      hub.child.kill("SIGKILL");
    }
  }

  // ---- Context: in the bar from 70%, and the five do not move for it ----
  for (const [fraction, shown] of [[0.69, false], [0.7, true]]) {
    const hub = await bootHub(path.join(scratch, `context-${fraction}`), { agyReplay, contextFraction: fraction });
    const page = await openCalm(browser, hub.base);
    try {
      const ring = await page.evaluate(`document.querySelector('[data-craft="composer"] button[aria-label^="Session context"]')?.getAttribute("aria-label") ?? null`);
      assert.equal(Boolean(ring), shown, `Context at ${fraction * 100}%: ${ring}`);
      assert.deepEqual(await page.evaluate(PLACES), rest, `a control moved at ${fraction * 100}% context`);
      if (shown) {
        assert.deepEqual(await accessibilityIssues(page), [], "axe with Context in the bar");
        await shot(page, "context-70");
      }
    } catch (err) {
      await shot(page, `failure-context-${fraction}`);
      throw err;
    } finally {
      await page.close();
      hub.child.kill("SIGKILL");
    }
  }

  // ---- background work: a run in another thread stays out of this thread's slot ----
  fixture("work");
  const hub = await bootHub(path.join(scratch, "background"), { agyReplay });
  const page = await openCalm(browser, hub.base);
  try {
    await send(page, "Run the tests.");
    await page.clickText("Release checklist");
    await page.waitFor("[data-calm-status]", 10_000);
    await page.sleep(500);
    assert.equal(await page.evaluate(KIND), "idle", "another thread's run shows in this thread's slot");
    assert.equal(await page.evaluate(`[...document.querySelectorAll('aside [data-craft="sidebar-row"][data-state="working"]')].some((r) => r.textContent.includes("Practice streaks"))`), true, "the sidebar does not show the background run");
    await shot(page, "background");
    await openSampleThread(page, 1440);
    await until(page, `${KIND} === "working" || ${KIND} === "done"`, 5000, "back in the running thread, its status shows");
    // Calm UI off: the original lane, pill and waiting line come back at once.
    await page.evaluate(`(localStorage.setItem("calmUi", "0"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
    await until(page, `!document.querySelector("[data-calm-status]") && !document.querySelector("[data-calm-engine]")`, 3000, "Calm UI off restores the original bar");
  } catch (err) {
    await shot(page, "failure-background");
    throw err;
  } finally {
    await page.close();
    hub.child.kill("SIGKILL");
  }
  return notes;
}
