/* global process, console */
import fs from "node:fs";
import { openSampleThread } from "../openThread.mjs";

/**
 * Waiting, handoff and finish on the Calm path (iPhone audit session 12: ADR 0073 F02, F03, F05,
 * F07; ADR 0075 F22, F37, F38; S08, S09, S25).
 *
 *   node ops/qa/shots.mjs --widths 390,1440 --themes light,dark --route / \
 *     --script ops/qa/scripts/waiting-finish.mjs --agy-replay /tmp/finish.jsonl --out /tmp/finish
 *
 * One replayed Antigravity turn: a read at 1 s, an edit at 2 s, the tests at 3 s, words from 4 s,
 * the end near 6 s. Every frame from the Enter on is read. QA_FINISH picks parts
 * (finish,queue,rest, and warning; handoff with --claude-fake); QA_FINISH_MEASURE=1 prints the numbers and asserts nothing, for a before.
 *
 *   finish  the edit's chip takes no line from the reply; the footer comes into the line the live
 *           action held, so no line of the reply moves at the end; Stop gives way to Send in the
 *           same frame the footer shows; the Done label stays inside the screen on both edges,
 *           on one side for its whole life; no toast; plain tool names and the model's own casing
 *   queue   a follow-up during the run: one compact row with Edit, Remove and Stop & send, each
 *           44 pt, no toast over the message; Stop & send ends the run without "Run stopped"
 *   rest    a tap on Soot at rest opens no sheet and is answered once; Quiet and Off keep the
 *           lane's height and answer nothing; Reduce Motion (`--reduced-motion`): no motion
 *
 * The 400 ms, 3 s, 10 s and 60 s steps run on a fake clock in apps/web/test/waitingTimeline.test.ts
 * and against real replays in ops/qa/scripts/waiting-timeline.mjs.
 */
const CONV = "conv-finish";
const WORDS = "Done. The streak helper now counts days in the device's own time zone, and the tests pass after the change.".split(" ");

function tool(step, name, parameters, failed = false) {
  const base = { conversation_id: CONV, step_index: step, step_type: "tool", tool_name: name };
  const end = failed ? { state: "ERROR", tool_info: { name, parameters, output: "1 test failed", exit_code: 1 } } : { state: "DONE", tool_info: { name, parameters, output: "ok" } };
  return [
    { event: "step_update", step_update: { ...base, state: "ACTIVE", tool_info: { name, parameters } } },
    { replay: { sleep: 400 } },
    { event: "step_update", step_update: { ...base, ...end, duration_seconds: 0.4 } }
  ];
}

/** `pace` stretches the gaps (the iPhone tests type by hand); `slow` holds the words back 8 s; `fail` fails the edit and the tests. */
export function writeFixture(file, { slow = false, pace = 1, fail = false } = {}) {
  const lines = [
    { replay: { everyTurn: true } },
    { event: "init", conversation_id: CONV, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: CONV, step_index: 0, state: "DONE", step_type: "user_input" } },
    { replay: { sleep: 1000 * pace } },
    ...tool(1, "read_file", { Path: "src/streak.ts" }),
    { replay: { sleep: 600 * pace } },
    ...tool(2, "write_to_file", { TargetFile: "src/streak.ts" }, fail),
    { replay: { sleep: 600 * pace } },
    ...tool(3, "run_command", { CommandLine: "npm test" }, fail),
    { replay: { sleep: slow ? 8000 : 600 * pace } },
    ...WORDS.flatMap((word, i) => [
      { event: "step_update", step_update: { conversation_id: CONV, step_index: 4, state: "ACTIVE", step_type: "agent_response", text_delta: `${i ? " " : ""}${word}` } },
      { replay: { sleep: 90 } }
    ]),
    { event: "result", result: { conversation_id: CONV, status: "SUCCESS", response: WORDS.join(" "), duration_seconds: 6, num_turns: 1, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } }
  ];
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

if (import.meta.url === `file://${process.argv[1]}`) writeFixture(process.argv[2]);

/** Reads the running turn every frame. Tops are from the top of the turn, so a pinned scroll does not count. */
const WATCH = `(() => {
  const log = (window.__qaFinish = { t0: performance.now(), frames: [], toasts: [], spoken: [] });
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width || r.height ? r : null; };
  let last = "";
  const look = () => {
    const turn = [...document.querySelectorAll("article[data-message-id]")].at(-1);
    const at = rect(turn);
    const rel = (el) => { const r = rect(el); return r && at ? Math.round((r.top - at.top) * 10) / 10 : null; };
    const prose = turn?.querySelector(".md");
    const firstLine = prose?.querySelector("p, li, h1, h2, h3") ?? prose;
    const label = rect([...document.querySelectorAll(".calm-status-line, .calm-step-fallback")].find((el) => rect(el)));
    const frame = {
      prose: rel(firstLine),
      proseH: rect(prose) ? Math.round(rect(prose).height) : null,
      live: rel(turn?.querySelector("[data-live-action]")),
      scene: turn?.querySelector("[data-live-action]")?.dataset.liveScene ?? null,
      footer: rel(turn?.querySelector("[data-run-footer]")),
      chips: rel(turn?.querySelector('[data-turn-row="edits"]')),
      height: at ? Math.round(at.height) : null,
      stop: Boolean(document.querySelector('button[aria-label^="Stop"]')),
      status: document.querySelector("[data-calm-status]")?.dataset.calmStatus ?? null,
      label: label ? [Math.round(label.left), Math.round(label.right), Math.round(label.top)] : null,
      labelText: [...document.querySelectorAll(".calm-status-line, .calm-step-fallback")].find((el) => rect(el))?.textContent ?? null,
      lane: document.querySelector(".buddy-lane")?.className ?? null,
      placeholder: document.querySelector('textarea[aria-label="Message"]')?.placeholder ?? null
    };
    const key = JSON.stringify(frame);
    if (key !== last) { last = key; log.frames.push({ t: Math.round(performance.now() - log.t0), ...frame }); }
    const toast = document.querySelector(".anim-toast")?.textContent;
    if (toast && log.toasts.at(-1) !== toast) log.toasts.push(toast);
    const spoken = document.querySelector("[data-spoken-notice]")?.textContent;
    if (spoken && log.spoken.at(-1) !== spoken) log.spoken.push(spoken);
    log.raf = requestAnimationFrame(look);
  };
  look();
  return true;
})()`;
const READ = `(() => { const l = window.__qaFinish; cancelAnimationFrame(l.raf); return { frames: l.frames, toasts: l.toasts, spoken: l.spoken, width: innerWidth }; })()`;
const RUNNING = `Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'))`;

async function idle(page, assert, ms = 40_000) {
  const by = Date.now() + ms;
  while (await page.evaluate(RUNNING)) {
    assert.ok(Date.now() < by, "the run finished");
    await page.sleep(150);
  }
}

async function send(page, text) {
  await page.type('textarea[aria-label="Message"]', text);
  await page.press("Enter");
}

export default async function ({ page, width, theme, assert, agyReplay, shot }) {
  assert.ok(agyReplay, "pass --agy-replay FILE: the script writes its own fixture there");
  const parts = (process.env.QA_FINISH ?? "finish,queue,warning,rest").split(",");
  const measure = Boolean(process.env.QA_FINISH_MEASURE);
  const tag = `${width} ${theme}`;
  const check = (ok, message) => (measure ? (ok ? null : console.log(`  [would fail] ${tag}: ${message}`)) : assert.ok(ok, `${tag}: ${message}`));
  writeFixture(agyReplay);
  await openSampleThread(page, width);
  await idle(page, assert);
  await page.cdp?.("Emulation.setFocusEmulationEnabled", { enabled: true });

  if (parts.includes("finish")) {
    // An earlier shot's Done leaves the slot first.
    await page.sleep(7000);
    await page.evaluate(WATCH);
    await send(page, "Count streak days in the device's time zone");
    await page.sleep(2700);
    await shot?.("finish-1-edit");
    await page.sleep(2600);
    await shot?.("finish-2-words");
    await idle(page, assert);
    await page.sleep(900);
    await shot?.("finish-3-done");
    const { frames: all, toasts, width: vw } = await page.evaluate(READ);
    // From the frame the run shows on: the turn before it has a footer of its own.
    const frames = all.slice(Math.max(0, all.findIndex((f) => f.stop)));
    if (measure) console.log(`\n${tag}\n` + frames.map((f) => JSON.stringify(f)).join("\n") + `\ntoasts ${JSON.stringify(toasts)}`);

    const end = frames.findIndex((f) => f.footer !== null);
    check(end > 0, "the footer came");
    const lastLive = frames[end - 1];
    const first = frames[end];
    // F05: the footer takes the place the live action held; the prose above does not move.
    const proseAt = frames.filter((f) => f.prose !== null);
    const moved = proseAt.filter((f, i) => i > 0 && Math.abs(f.prose - proseAt[i - 1].prose) > 0.5);
    check(moved.length === 0, `no line of the reply moves from its first word to the end (moved at ${moved.map((f) => `${f.t} ms to ${f.prose}`).join(", ")})`);
    check(lastLive?.live !== null && Math.abs(first.footer - lastLive.live) <= 1 && Math.abs(first.height - lastLive.height) <= 1,
      `the footer comes into the live action's own line (action at ${lastLive?.live}, footer at ${first?.footer}; turn ${lastLive?.height} then ${first?.height} px)`);
    check(!first.stop && first.live === null, "Stop gives way and the live action goes in the frame the footer shows");
    // F03: the edit's chip never takes a line from the reply while it runs.
    const chipIn = frames.findIndex((f) => f.chips !== null);
    if (chipIn > 0) {
      const before = frames[chipIn - 1];
      const after = frames[chipIn];
      check(before.live === null || after.live === null || Math.abs(after.live - before.live) <= 1, `the edit's chip does not push the live action (${before.live} to ${after.live})`);
    }
    // F07: the label is whole, inside the screen, on one side for as long as it shows.
    const done = frames.filter((f) => f.status === "done" && f.label);
    check(done.length > 0, "Done shows in the slot");
    check(done.every((f) => f.label[0] >= 8 && f.label[1] <= vw - 8), `Done stays inside both edges (${JSON.stringify(done.map((f) => f.label.slice(0, 2)))} of ${vw})`);
    check(new Set(done.map((f) => f.label[0])).size === 1, "Done keeps its side and its place");
    check(toasts.length === 0, `no toast during the run (${toasts.join(" | ")})`);

    // S08 and S25: the Activity list and the footer.
    await page.evaluate(`([...document.querySelectorAll("article[data-message-id]")].at(-1).querySelector("[data-run-footer] button[aria-expanded]")?.click(), true)`);
    await page.sleep(500);
    const names = await page.evaluate(`[...[...document.querySelectorAll("article[data-message-id]")].at(-1).querySelectorAll("[data-tool-name]")].map((el) => el.textContent)`);
    const footer = await page.evaluate(`[...document.querySelectorAll("article[data-message-id]")].at(-1).querySelector("[data-finished-stamp]")?.textContent ?? ""`);
    if (measure) console.log(`tools ${JSON.stringify(names)} footer ${JSON.stringify(footer)}`);
    check(names.length >= 2 && names.every((n) => /^[A-Z][a-z]+( [a-z]+)*$/.test(n)), `tool names are plain words (${names.join(", ")})`);
    check(/^Gemini 4 Hydrogen\b/.test(footer), `the footer names the model in its own casing (${footer})`);
    await shot?.("finish-4-activity");
    await page.evaluate(`([...document.querySelectorAll("article[data-message-id]")].at(-1).querySelector("[data-run-footer] button[aria-expanded]")?.click(), true)`);
  }

  if (parts.includes("queue")) {
    writeFixture(agyReplay, { slow: true });
    await page.sleep(400);
    await page.evaluate(WATCH);
    await send(page, "Add a retry to the sync");
    await page.sleep(1500);
    await send(page, "Also log each retry with its attempt number and the delay before it");
    await page.waitFor("[data-queued-chip]", 5000);
    await page.sleep(500);
    await shot?.("queue-1-row");
    const row = await page.evaluate(`(() => {
      const chip = document.querySelector("[data-queued-chip]");
      const box = (el) => { const r = el.getBoundingClientRect(); const a = getComputedStyle(el, "::after"); return { w: Math.round(Math.max(r.width, parseFloat(a.width) || 0)), h: Math.round(Math.max(r.height, parseFloat(a.height) || 0)), left: Math.round(r.left), right: Math.round(r.right), text: (el.innerText || el.getAttribute("aria-label")).trim() }; };
      const text = chip.querySelector("[title]");
      return { height: Math.round(chip.getBoundingClientRect().height), text: Math.round(text.getBoundingClientRect().width), buttons: [...chip.querySelectorAll("button")].map(box), labels: [...chip.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.innerText.trim()), send: chip.querySelector("[data-queued-send]")?.dataset.queuedSend ?? null, coarse: matchMedia("(pointer: coarse)").matches };
    })()`);
    if (measure) console.log(`${tag} queue ${JSON.stringify(row)}`);
    check(row.labels.join("|") === "Edit queued message|Remove queued message|Stop & send", `the row has Edit, Remove and Stop & send (${row.labels.join("|")})`);
    check(row.send === "stop", "the action that ends the run carries Stop, not Send");
    check(row.height <= 60, `the row stays compact (${row.height} px)`);
    if (width < 640) {
      check(row.text >= 240, `the words have the row's first line (${row.text} px)`);
      check(row.buttons.every((b) => /^(Edit|Remove|Stop & send)$/.test(b.text)), `each action is named (${row.buttons.map((b) => b.text).join(", ")})`);
      check(row.buttons[2].left - row.buttons[1].right >= 44, `Stop & send stands apart from Edit and Remove (${row.buttons[2].left - row.buttons[1].right} px)`);
      if (row.coarse) check(row.buttons.every((b) => b.w >= 44 && b.h >= 44), `44 pt targets (${JSON.stringify(row.buttons)})`);
    }
    await page.evaluate(`(document.querySelector("[data-queued-send]").click(), true)`);
    await page.sleep(1500);
    await idle(page, assert);
    const { toasts, spoken } = await page.evaluate(READ);
    if (measure) console.log(`${tag} queue toasts ${JSON.stringify(toasts)} spoken ${JSON.stringify(spoken)}`);
    check(toasts.length === 0, `queueing and stopping cover nothing (${toasts.join(" | ")})`);
    check(spoken.includes("Follow-up queued") && spoken.includes("Run stopped"), `a screen reader still hears both (${spoken.join(" | ")})`);
    await page.sleep(600);
    await shot?.("queue-2-stopped");
  }

  // A warning during the finish: the failed edit shows while the reply runs and stays through the
  // footer's arrival; the failed check joins it. Neither is covered and neither is a toast.
  if (parts.includes("warning")) {
    await idle(page, assert);
    writeFixture(agyReplay, { fail: true });
    await page.sleep(400);
    const rows = `[...[...document.querySelectorAll("article[data-message-id]")].at(-1).querySelectorAll('[data-turn-row="failed"]')].map((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + 24, r.top + r.height / 2); return { text: el.textContent.trim(), seen: Boolean(hit && el.contains(hit)) }; })`;
    await send(page, "Try the change again");
    const seen = [];
    const by = Date.now() + 30_000;
    let ran = false;
    while (Date.now() < by) {
      const at = await page.evaluate(`({ running: ${RUNNING}, rows: ${rows}, footer: Boolean([...document.querySelectorAll("article[data-message-id]")].at(-1).querySelector("[data-run-footer]")), toast: document.querySelector(".anim-toast")?.textContent ?? null })`);
      seen.push(at);
      ran ||= at.running;
      if (ran && !at.running && at.footer) break;
      await page.sleep(40);
    }
    await page.sleep(700);
    await shot?.("warning-1-finished");
    const live = seen.filter((f) => f.running && f.rows.length);
    const end = await page.evaluate(rows);
    if (measure) console.log(`${tag} warning ${JSON.stringify({ live: live[0]?.rows, liveFrames: live.length, end, toasts: seen.map((f) => f.toast).filter(Boolean) })}`);
    check(live.length > 0 && live.every((f) => f.rows.every((r) => r.seen)), "the failed edit shows while the reply runs");
    check(end.length >= Math.max(1, live.at(-1)?.rows.length ?? 0) && end.every((r) => r.seen), `every warning is still in view under the finished reply (${JSON.stringify(end)})`);
    const first = seen.findIndex((f) => f.footer);
    check(first > 0 && seen[first].rows.length >= seen[first - 1].rows.length, "the footer's frame hides no warning");
    check(seen.every((f) => !f.toast), "no toast repeats a warning");
    writeFixture(agyReplay);
  }

  // F37: with --claude-fake. The strip offers the brief until the send; then the thread's one
  // line names both engines, and the strip does not stay beside it while the run goes on.
  if (parts.includes("handoff")) {
    await idle(page, assert);
    const strip = `document.querySelectorAll('section[aria-label="Agent handoff"]').length`;
    const lines = `[...document.querySelectorAll("[data-handoff-line] button")].map((b) => b.textContent.trim())`;
    const before = await page.evaluate(lines);
    await page.click("[data-calm-engine]");
    await page.waitFor(".pair-providers button", 5_000);
    // Every width shares one hub: the engine the thread is on is not in the list, so take the other.
    const to = await page.evaluate(`(() => { const b = [...document.querySelectorAll(".pair-providers button")].find((b) => /^(Claude|Antigravity)/.test(b.textContent)); b.click(); return b.textContent.startsWith("Claude") ? "Claude" : "Antigravity"; })()`);
    await page.sleep(300);
    await page.press("Escape");
    await page.sleep(300);
    const offered = await page.evaluate(strip);
    await shot?.("handoff-1-offered");
    await send(page, "Carry on from here");
    let during = [];
    const by = Date.now() + 10_000;
    while (Date.now() < by) {
      const at = await page.evaluate(`({ running: ${RUNNING}, strip: ${strip}, lines: ${lines} })`);
      if (at.running) during.push(at);
      else if (during.length) break;
      await page.sleep(30);
    }
    await shot?.("handoff-2-sent");
    await idle(page, assert);
    const after = await page.evaluate(lines);
    const toasts = await page.evaluate(`document.querySelectorAll(".anim-toast").length`);
    if (measure) console.log(`${tag} handoff ${JSON.stringify({ offered, during: during.length, stripDuring: Math.max(0, ...during.map((d) => d.strip)), before, after, toasts })}`);
    check(offered === 1, `the brief is offered before the send (${offered})`);
    check(during.length > 0, "the run was seen");
    check(during.every((d) => d.strip === 0), "the strip leaves once the brief is out");
    check(after.length === before.length + 1 && after.at(-1).startsWith(to === "Claude" ? "Antigravity to Claude" : "Claude to Antigravity"), `one entry names both engines (${after.join(" | ")})`);
    check(toasts === 0, "no toast repeats the entry");
  }

  if (parts.includes("rest")) {
    await idle(page, assert);
    // Done leaves the slot, and the typing hold on decoration ends.
    await page.sleep(8000);
    const reduced = await page.evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
    const tap = async () => {
      await page.evaluate(`(document.querySelector("[data-rest-boops]").click(), true)`);
      await page.sleep(250);
      return page.evaluate(`({ boops: Number(document.querySelector("[data-rest-boops]")?.dataset.restBoops ?? -1), sheet: Boolean(document.querySelector('[role="dialog"]')), status: document.querySelector("[data-calm-status]")?.dataset.calmStatus })`);
    };
    const at = await page.evaluate(`document.querySelector("[data-calm-status]")?.dataset.calmStatus`);
    check(at === "idle", `the thread is at rest (${at})`);
    const offers = await page.evaluate(`[...document.querySelectorAll('[aria-label="What\\'s happening"]')].length`);
    if (width < 900) check(offers === 0, `at rest nothing offers What's happening (${offers})`);
    const one = await tap();
    const two = await tap();
    if (measure) console.log(`${tag} rest ${JSON.stringify({ reduced, one, two })}`);
    check(!one.sheet && !two.sheet, "a tap on Soot at rest opens no sheet");
    check(one.boops === (reduced ? 0 : 1), `Soot answers the tap ${reduced ? "with no motion under Reduce Motion" : "once"} (${one.boops})`);
    check(two.boops === one.boops, "a second tap at once is not a second squash");
    await shot?.("rest-1-on");
    const laneHeight = await page.evaluate(`Math.round(document.querySelector(".buddy-lane").getBoundingClientRect().height)`);
    for (const mode of ["quiet", "off"]) {
      await page.evaluate(`(localStorage.setItem("hub.companion.mode", ${JSON.stringify(mode)}), window.dispatchEvent(new StorageEvent("storage", { key: "hub.companion.mode", newValue: ${JSON.stringify(mode)} })), window.dispatchEvent(new Event("luka:companion")), true)`);
      await page.sleep(400);
      // The Mac's lane turns into the plain capsule; the phone's Quiet keeps Soot, standing still.
      const lane = await page.evaluate(`(() => { const l = document.querySelector(".buddy-lane"); if (!l) return null; const soot = l.querySelector("[data-rest-boops]"); const before = Number(soot?.dataset.restBoops ?? 0); soot?.click(); return { mode: l.dataset.companion, soot: Boolean(soot), answered: Number(l.querySelector("[data-rest-boops]")?.dataset.restBoops ?? 0) - before, h: Math.round(l.getBoundingClientRect().height), sheet: Boolean(document.querySelector('[role="dialog"]')) }; })()`);
      if (measure) console.log(`${tag} ${mode} ${JSON.stringify(lane)}`);
      check(lane && lane.mode === mode && lane.h === laneHeight, `${mode}: the lane keeps its height (${JSON.stringify(lane)} against ${laneHeight})`);
      check(lane && !lane.sheet && lane.answered === 0 && (mode === "quiet" || !lane.soot), `${mode}: nothing moves and nothing opens on a tap (${JSON.stringify(lane)})`);
      await shot?.(`rest-2-${mode}`);
    }
    await page.evaluate(`(localStorage.setItem("hub.companion.mode", "on"), window.dispatchEvent(new StorageEvent("storage", { key: "hub.companion.mode", newValue: "on" })), window.dispatchEvent(new Event("luka:companion")), true)`);
  }
}
