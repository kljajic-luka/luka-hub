import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootHub } from "../hub.mjs";
import { openSampleThread } from "../openThread.mjs";
import { waitInPage } from "../wait.mjs";

// ADR 0066 slices 02, 03 and 07, the live half of `apps/web/test/flourish.test.ts`,
// `rigScheduler.test.ts` and `idleLife.test.ts`: real key presses and real runs against the
// flourish limits, and Soot drawing nothing while he is held or hidden, at work and at rest. Each
// held effect is paired with the same run where it plays, so "nothing moved" can't pass by
// accident, and the status is read every time.

const conv = "conv-flourishes";
const QUESTION = "Allow one rest day a week?";
const run = (text, ms = 2500) => [
  { replay: { everyTurn: true } },
  { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
  { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } },
  { replay: { sleep: ms } },
  { event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: text } },
  { event: "result", result: { conversation_id: conv, status: "SUCCESS", response: text, duration_seconds: 3, num_turns: 1, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } }
];
const ASK = ["One decision first.", "", "```hub-questions", JSON.stringify({ questions: [{ id: "q1", question: QUESTION, options: [{ label: "No", recommended: true }, { label: "Yes" }] }] }), "```"].join("\n");

const RUNNING = `Boolean(document.querySelector('button[aria-label^="Stop"]'))`;
const KIND = `(document.querySelector("[data-calm-status]")?.dataset.calmStatus ?? null)`;
const BOOK = `JSON.parse(localStorage.getItem("hub.flourishes") ?? "null")`;
/** Logs Soot's hops, what the status slot says, and lets a run seem longer than it was. */
const WATCH = `(() => {
  const log = (window.__flourish = { hops: 0, said: [], draws: 0 });
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (...args) { log.draws += 1; return clear.apply(this, args); };
  // Soot is a canvas: his lane names each clip as it starts (LivingBuddy.tsx).
  new MutationObserver((all) => { for (const r of all) if (r.target.dataset.finish === "hop") log.hops += 1; })
    .observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-finish"] });
  const now = Date.now.bind(Date);
  let skew = 0;
  Date.now = () => now() + skew;
  window.__skip = (ms) => { skew += ms; };
  let last = "";
  new MutationObserver(() => {
    const text = (document.querySelector('[data-calm-status] [role="status"]')?.textContent ?? "").trim();
    if (text !== last) { last = text; if (text) log.said.push(text); }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  return true;
})()`;

export async function flourishes(browser, scratch, { running, out } = {}) {
  fs.mkdirSync(scratch, { recursive: true });
  if (out) fs.mkdirSync(out, { recursive: true });
  const agyReplay = path.join(scratch, "replay.jsonl");
  const fixture = (text, ms) => fs.writeFileSync(agyReplay, run(text, ms).map((l) => JSON.stringify(l)).join("\n") + "\n");
  fixture("Done. 18 tests pass.");
  const hub = await bootHub(path.join(scratch, "hub"), { agyReplay });
  const page = await browser.page();
  const notes = [];
  try {
    await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
    await page.setMedia({ theme: "dark", reducedMotion: false });
    await page.addInitScript(`try { if (!localStorage.getItem("calmUi")) localStorage.setItem("calmUi", "1"); } catch {}`);
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.goto(hub.base);
    await page.waitFor("#root > *", 15_000);
    await openSampleThread(page, 1440);
    await page.evaluate(WATCH);

    const until = async (expression, ms, what) => {
      if (await waitInPage(page, expression, ms)) return;
      if (out) await page.screenshot(path.join(out, "flourishes-failure.png"));
      assert.fail(`timed out: ${what}; status ${await page.evaluate(KIND)}, remembered ${JSON.stringify(await page.evaluate(BOOK))}`);
    };
    /** An effect has played this often: waited for, never slept for (ops/qa/wait.mjs). */
    const played = (effect, times) => until(`(${BOOK})?.counts?.["${effect}"]?.fired === ${times}`, 3000, `${effect} played ${times} time(s)`);
    const count = async (effect) => (await page.evaluate(BOOK))?.counts?.[effect] ?? { fired: 0, annoying: 0, held: {} };
    const hops = () => page.evaluate("window.__flourish.hops");
    const shot = async (name) => { if (out) await page.screenshot(path.join(out, `flourishes-${name}.png`)); };
    /** Sends with ⏎, then types real keys or keeps still until the run has ended as `kind`. */
    const go = async ({ kind = "done", typing = false, longer = 0 }) => {
      await until(`!${RUNNING}`, 20_000, "the thread is idle");
      await page.evaluate(`(document.querySelector('textarea[aria-label="Message"]').focus(), true)`);
      for (const k of ["g", "o"]) await page.press(k);
      const sent = Date.now();
      await page.press("Enter");
      await until(RUNNING, 10_000, "the run started");
      const startMs = Date.now() - sent;
      if (longer) await page.evaluate(`(window.__skip(${longer}), true)`);
      const end = Date.now() + 15_000;
      while ((await page.evaluate(KIND)) !== kind) {
        assert.ok(Date.now() < end, `the status never became ${kind}`);
        if (typing) await page.press("x");
        await page.sleep(typing ? 150 : 40);
      }
      // Keeps typing past the finish, so a nod that came late would be seen too.
      if (typing) for (let i = 0; i < 4; i += 1) { await page.press("x"); await page.sleep(150); }
      return startMs;
    };
    const clearDraft = async () => {
      await page.evaluate(`(() => { const t = document.querySelector('textarea[aria-label="Message"]'); t.focus(); t.select(); return true; })()`);
      await page.press("Backspace");
      await page.sleep(1700);
    };

    // ---- slice 03: Soot at rest, at work, and held by each signal ----
    const draws = () => page.evaluate("window.__flourish.draws");
    const during = async (ms) => {
      const before = await draws();
      await page.sleep(ms);
      return (await draws()) - before;
    };
    // Slice 07: at rest he lives. Six seconds hold one breath (two draws) and at most two blinks
    // of four draws and a glance: 2.05 draws a second, the limit `idleLife.test.ts` holds a minute to.
    const atRest = await during(6000);
    assert.ok(atRest >= 2 && atRest <= 12, `at rest Soot drew ${atRest} times in 6 s: a breath is 2, the limit 12`);
    // His eyes follow the mouse inside 120 px and let go outside it. A blink passes in three ticks
    // and a breath lifts the eyes for six, so each reading is the one most of three seconds agree on.
    const EYES = `(() => {
      const c = document.querySelector(".buddy-lane canvas");
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let left = c.width, top = c.height;
      for (let y = 0; y < c.height; y += 1) for (let x = 0; x < c.width; x += 1) if (d[(y * c.width + x) * 4 + 2] > 200) { left = Math.min(left, x); top = Math.min(top, y); }
      const r = c.getBoundingClientRect();
      return { left, top, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`;
    const eyes = async () => {
      const seen = new Map();
      let last;
      for (let i = 0; i < 20; i += 1) {
        last = await page.evaluate(EYES);
        const key = `${last.left},${last.top}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
        await page.sleep(150);
      }
      const [left, top] = [...seen].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
      return { ...last, left, top };
    };
    const mouse = async (x, y) => {
      await page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
      await page.sleep(450);
    };
    const home = await eyes();
    await mouse(home.x + 118, home.y);
    assert.equal((await eyes()).left, home.left + 4, "a mouse 118 px to his right: his eyes did not go two art pixels right");
    await mouse(home.x - 60, home.y - 60);
    const upLeft = await eyes();
    assert.deepEqual([upLeft.left, upLeft.top], [home.left - 4, home.top - 2], "a mouse above left: his eyes did not follow");
    await mouse(home.x + 122, home.y);
    assert.equal((await eyes()).left, home.left, "a mouse 122 px away still holds his eyes");
    // Typing, reading and selecting stop him at rest too. A breath's edge is never more than
    // 5.25 s away, so a frame changes first and 5.5 s without a draw is the hold's doing.
    const field = `document.querySelector('textarea[aria-label="Message"]')`;
    for (const [why, hold, release] of [
      ["typing", async (ms) => { await page.evaluate(`(${field}.focus(), true)`); for (const end = Date.now() + ms; Date.now() < end; ) { await page.press("x"); await page.sleep(300); } }, () => page.sleep(1500)],
      ["reading", async (ms) => { for (const end = Date.now() + ms; Date.now() < end; ) { await page.wheel(700, 300, 30); await page.sleep(300); } }, () => page.sleep(3000)],
      ["selecting", async (ms) => { await page.evaluate(`(${field}.focus(), ${field}.select(), true)`); await page.sleep(ms); }, () => page.evaluate(`(${field}.setSelectionRange(0, 0), document.dispatchEvent(new Event("selectionchange")), true)`)]
    ]) {
      const moving = await draws();
      await until(`window.__flourish.draws > ${moving}`, 7000, `Soot moves at rest, before ${why}`);
      // The first key settles him once (a blink in progress ends open); nothing after that.
      await hold(400);
      const before = await draws();
      await hold(5500);
      assert.equal((await draws()) - before, 0, `${why} at rest: Soot drew ${(await draws()) - before} times while held`);
      await release();
    }
    await clearDraft();
    // Quiet and Off have no Soot to move; On brings him back.
    const mode = (m) => page.evaluate(`(localStorage.setItem("hub.companion.mode", "${m}"), window.dispatchEvent(new StorageEvent("storage", { key: "hub.companion.mode" })), true)`);
    for (const m of ["quiet", "off"]) {
      await mode(m);
      await until(`!document.querySelector(".buddy-lane canvas")`, 2000, `${m}: Soot is still in the message bar`);
      assert.equal(await during(800), 0, `${m}: something still draws a Soot`);
    }
    await mode("on");
    await until(`Boolean(document.querySelector(".buddy-lane canvas"))`, 2000, "On brings Soot back");
    fixture("Done. 18 tests pass.", 11_000);
    await page.evaluate(`(document.querySelector('textarea[aria-label="Message"]').focus(), true)`);
    for (const k of ["g", "o"]) await page.press(k);
    await page.press("Enter");
    await until(RUNNING, 10_000, "the run started");
    const look = (hidden, focused) => page.evaluate(`(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => ${hidden ? '"hidden"' : '"visible"'} });
      document.hasFocus = () => ${focused};
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event(${focused ? '"focus"' : '"blur"'}));
      return true;
    })()`);
    const power = (value) => page.evaluate(`(window.__lukaSetNativePower(${JSON.stringify(value)}), true)`);
    for (const [why, hold, release] of [
      ["unfocused", () => look(false, false), () => look(false, true)],
      ["hidden", () => look(true, true), () => look(false, true)],
      ["low power", () => power({ lowPower: true, thermal: "nominal" }), () => power({ lowPower: false, thermal: "nominal" })],
      ["heat", () => power({ lowPower: false, thermal: "serious" }), () => power({ lowPower: false, thermal: "nominal" })],
      ["typing", () => page.press("x"), () => page.sleep(1500)]
    ]) {
      const moving = await draws();
      await until(`window.__flourish.draws > ${moving}`, 4000, `Soot moves while the agent works, before ${why}`);
      await hold();
      await page.sleep(50);
      const still = await during(800);
      assert.equal(still, 0, `${why}: Soot drew ${still} times while held`);
      await release();
    }
    const after = await draws();
    await until(`window.__flourish.draws > ${after}`, 4000, "Soot moves again after the last hold");
    await until(`!${RUNNING}`, 20_000, "the long run ended");
    notes.push(`Soot at rest drew ${atRest} in 6 s, followed the mouse inside 120 px, and drew 0 while typing, reading or selecting at rest, and 0 at work while unfocused, hidden, on low power, hot or typing`);
    await clearDraft();
    await until(`${KIND} === "idle"`, 10_000, "that run's Done line has gone");
    // The finish above used the nod's cooldown: the steps below count from a clean book.
    await page.evaluate(`(localStorage.removeItem("hub.flourishes"), window.__flourish.said.splice(0), true)`);
    fixture("Done. 18 tests pass.");

    // ---- a run ends while Luka types: Done is said, Soot keeps still ----
    await go({ typing: true });
    let nod = await count("finish-nod");
    assert.deepEqual([nod.fired, nod.held.typing], [0, 1], `typing at the finish: ${JSON.stringify(nod)}`);
    assert.equal(await page.evaluate(KIND), "done", "the held nod took the Done status with it");
    assert.ok((await page.evaluate("window.__flourish.said")).some((s) => s.startsWith("Done")), "the held nod took the announcement with it");
    await shot("typing-done");
    await clearDraft();

    // ---- the same run with still hands: the nod plays ----
    await go({});
    await played("finish-nod", 1);
    await shot("still-done");

    // ---- ⌥⌘X marks it once; the key animates nothing ----
    await page.press("Alt+Meta+x");
    await page.sleep(40);
    const moving = running ? await page.evaluate(running) : [];
    assert.deepEqual(moving, [], "⌥⌘X started an animation");
    await until(`document.body.innerText.includes("Marked Soot's nod as annoying")`, 2000, "the mark names the effect");
    await shot("marked");
    await page.press("Alt+Meta+x");
    await until(`document.body.innerText.includes("Already marked Soot's nod")`, 2000, "the second mark is refused");
    assert.equal((await count("finish-nod")).annoying, 1, "one effect was marked twice");

    // ---- a run of 20 s or more hops (slice 09); the next long run says Done without one ----
    await page.evaluate("(window.__skip(60000), true)");
    await go({ longer: 21_000 });
    await played("finish-hop", 1);
    assert.equal(await hops(), 1, `a long run did not hop: ${JSON.stringify(await count("finish-hop"))}`);
    await page.evaluate("(window.__skip(60000), true)");
    await go({ longer: 21_000 });
    // The nod stands in for the second hop, so once it has played the choice is made.
    await played("finish-nod", 2);
    assert.equal(await hops(), 1, "a second hop within 30 minutes");
    assert.equal((await count("finish-hop")).held.cooldown, 1, "the second hop was not held by the shared gap");

    // ---- a question arrives while he types, with storage refusing: it still shows at once ----
    await page.evaluate(`(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === "hub.flourishes") throw new Error("full"); return set.call(this, k, v); }; return true; })()`);
    fixture(ASK);
    const startMs = await go({ kind: "needs-you", typing: true });
    assert.equal(await page.evaluate(`document.querySelector("[data-calm-status] .calm-status-line").textContent.trim()`), `Needs you · ${QUESTION}`, "the question is not in the status line while he types");
    assert.equal(await page.evaluate(`document.querySelector(".buddy-lane").dataset.rig`), "waiting", "the raised hand went with the held wave");
    assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-question-card="true"]'))`), true, "the question card is missing");
    await shot("needs-you-typing");

    const said = await page.evaluate("window.__flourish.said");
    // The skipped minute also brings the stall note ("No update"), which is true and not news here.
    const kinds = said.map((s) => /^(Working|Done|Needs|Failed)/.exec(s)?.[0] ?? s).filter((k, i, all) => k !== all[i - 1]);
    assert.deepEqual(kinds, ["Working", "Done", "Working", "Done", "Working", "Done", "Working", "Done", "Working", "Needs"], `announcements: ${JSON.stringify(said)}`);
    notes.push(`nod held while typing, played with still hands; 1 hop for 2 long runs; Done ×4 and Needs you each said once; with storage refusing a send still started in ${startMs} ms`);

    // ---- Calm UI off: the limits are gone and remember nothing ----
    await page.evaluate(`(localStorage.setItem("calmUi", "0"), localStorage.removeItem("hub.flourishes"), true)`);
    await page.goto(hub.base);
    await page.waitFor("#root > *", 15_000);
    await openSampleThread(page, 1440);
    await page.press("Alt+Meta+x");
    await page.sleep(300);
    assert.equal(await page.evaluate(BOOK), null, "Calm UI off still keeps a record");
    return notes;
  } finally {
    await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
    await page.close();
    hub.child.kill("SIGKILL");
  }
}
