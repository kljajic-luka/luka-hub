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
 *   70 s   "No update for" at 60.0 s
 * and a line, once shown, stays at least 0.5 s. QA_WAITING=0.5,2 runs a subset and
 * QA_WAITING=none skips this part. Takes about 100 s.
 *
 * Then the same thread with Calm UI on (ADR 0066 decision 5, Board 1 Wait A), four responses.
 * Every frame from the Enter on is read: the step in the slot on the message bar's edge, the
 * ribbed line in the reserved reply space, Soot's pose and eyes, and where the lines that were
 * already on screen are. QA_CALM_WAITING=short,early picks some; "none" skips the part.
 *   short      the whole turn at once: if it ended inside 400 ms, nothing was shown for it
 *   early      words from the start, one every second: nothing for 400 ms, then
 *              "Writing reply", never a ribbed line, the clock from 10 s
 *   streaming  a file read at 1 s, words from 4.5 s: the read's own name, the ribbed line at
 *              3 s, the first words in its place, the clock from 10 s
 *   stalled    silent for 70 s: "Starting Antigravity…" at 400 ms, the ribbed line at 3 s (one
 *              burst of at most 5 s, then still), Soot's one look at 10 s, sitting and
 *              "No update for" at 60 s
 * and in all of them: no line that was on screen 350 ms after the send (the sent bubble takes
 * 300 ms to rise) moves before the turn ends. Takes about 130 s. The shots are of the stalled
 * wait at 0.3, 0.6, 3.5, 10.3 and 61 s; QA_CALM_RECORD=1 with --record films its first 12 s.
 */
const TOLERANCE = 100;
/** A timer and a frame late: the slot's own 400 ms may show a frame after it. */
const FRAME = 34;

const CONV = "conv-calm-wait";
const INIT = [
  { replay: { everyTurn: true } },
  { event: "init", conversation_id: CONV, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
  { event: "step_update", step_update: { conversation_id: CONV, step_index: 0, state: "DONE", step_type: "user_input" } }
];
const say = (index, text) => ({ event: "step_update", step_update: { conversation_id: CONV, step_index: index, state: "ACTIVE", step_type: "agent_response", text_delta: text } });
const sleep = (ms) => ({ replay: { sleep: ms } });
const done = (text, seconds) => ({ event: "result", result: { conversation_id: CONV, status: "SUCCESS", response: text, duration_seconds: seconds, num_turns: 1, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } });
/** One short line of prose, a word at a time: a reply that stays on its first line. */
const WORDS = "The streak now counts days in your own time zone.".split(" ");
const worded = (index, gapMs) => WORDS.flatMap((word, i) => [say(index, `${word}${i < WORDS.length - 1 ? " " : ""}`), sleep(gapMs)]);
const READ = { step_index: 1, step_type: "tool", tool_name: "read_file" };
const READ_INFO = { name: "read_file", parameters: { Path: "src/streaks.ts" } };

const CALM_FIXTURES = {
  short: { seconds: 3, lines: [...INIT, say(1, WORDS.join(" ")), done(WORDS.join(" "), 0.1)] },
  early: { seconds: 13, lines: [...INIT, ...worded(1, 1150), done(WORDS.join(" "), 12)] },
  streaming: {
    seconds: 13,
    lines: [
      ...INIT,
      sleep(1000),
      { event: "step_update", step_update: { conversation_id: CONV, ...READ, state: "ACTIVE", tool_info: READ_INFO } },
      sleep(3000),
      { event: "step_update", step_update: { conversation_id: CONV, ...READ, state: "DONE", tool_info: { ...READ_INFO, output: "40 lines" }, duration_seconds: 3 } },
      sleep(450),
      ...worded(2, 700),
      done(WORDS.join(" "), 12)
    ]
  },
  stalled: { seconds: 72, lines: [INIT[0], sleep(70_000), ...INIT.slice(1), say(1, WORDS.join(" ")), done(WORDS.join(" "), 70)] }
};

/**
 * Reads the calm wait once a frame, from the Enter that sends: [ms, value] for every change of
 * the slot's line, the ribbed line, Soot's pose and eyes, and of where the watched lines are.
 */
const CALM_LOG = `(() => {
  const log = (window.__qaCalm = { t0: 0, line: [], rib: [], ribX: [], rig: [], gaze: [], said: [], moved: [], base: null, firstText: null, ended: null, stop: false });
  const ta = document.querySelector('textarea[aria-label="Message"]');
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !log.t0) log.t0 = performance.now(); }, { capture: true, once: true });
  const known = new Set([...document.querySelectorAll("[data-message-id]")].map((el) => el.dataset.messageId));
  // Lines that are on screen before the send: the last of the earlier turns.
  const earlier = [...document.querySelectorAll("article[data-message-id] .md > *")].slice(-3);
  const last = {};
  const put = (key, t, value) => { if (last[key] !== value) { last[key] = value; log[key].push([t, value]); } };
  const visible = (el) => Boolean(el) && getComputedStyle(el).display !== "none" && el.getClientRects().length > 0;
  const look = () => {
    if (log.stop) return;
    requestAnimationFrame(look);
    if (!log.t0) return;
    const t = Math.round(performance.now() - log.t0);
    const working = document.querySelector('[data-calm-status="working"]');
    const own = working?.querySelector(".calm-step [data-waiting-line]:not([hidden])");
    const standIn = working?.querySelector(".calm-step-fallback");
    put("line", t, own ? own.textContent : visible(standIn) ? standIn.textContent : "");
    const rib = document.querySelector("[data-reply-space] .reply-rib");
    put("rib", t, rib ? rib.dataset.rib : document.querySelector("[data-reply-space]") ? "space" : "none");
    if (rib) put("ribX", t, Math.round(new DOMMatrixReadOnly(getComputedStyle(rib.firstElementChild).transform).m41));
    const lane = document.querySelector(".calm-lane");
    put("rig", t, lane?.dataset.rig ?? "");
    put("gaze", t, lane?.dataset.gaze ?? "");
    const live = [...document.querySelectorAll("footer [role='status']")].map((el) => el.textContent.trim()).filter(Boolean).join(" | ");
    put("said", t, live);
    const turn = [...document.querySelectorAll("article[data-message-id]")].find((a) => !known.has(a.dataset.messageId));
    if (log.firstText === null && turn?.querySelector(".md")?.textContent.trim()) log.firstText = t;
    const running = Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'));
    if (log.ended === null && t > 60 && turn && !running) log.ended = t;
    if (t < 350 || log.ended !== null) return;
    const prompt = [...document.querySelectorAll("[data-user-prompt]")].find((el) => !known.has(el.dataset.messageId));
    const place = turn?.querySelector("[data-reply-space], .md");
    const tops = [...earlier, prompt, place].map((el) => (el ? Math.round(el.getBoundingClientRect().top * 10) / 10 : null));
    if (!log.base) log.base = tops;
    tops.forEach((top, i) => { if (top !== log.base[i]) log.moved.push([t, i, log.base[i], top]); });
  };
  requestAnimationFrame(look);
  return true;
})()`;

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

export default async function ({ page, width, theme, assert, control, agyReplay, shot, record }) {
  if (width < 900 || theme !== "dark") return;
  assert.ok(agyReplay, "needs --agy-replay FILE (the script rewrites it per fixture)");
  const wanted = process.env.QA_WAITING === "none" ? [] : (process.env.QA_WAITING ?? "0.5,2,15,70").split(",").map(Number);
  const calmWanted = process.env.QA_CALM_WAITING === "none" ? [] : (process.env.QA_CALM_WAITING ?? "short,early,streaming,stalled").split(",");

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
        const text = el ? el.lastElementChild.textContent : null;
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
  if (results[70]) await control("70 s: \"No update for\" at 60.0 s ±100 ms", async () => {
    const stall = shown(results[70]).find(([, t]) => t.startsWith("No update for"));
    assert.ok(stall && near(stall[0], 60_000), JSON.stringify(shown(results[70]).filter(([ms]) => ms > 55_000).slice(0, 3)));
  });
  // The rule is about the line not flashing: from appearing to disappearing, whatever its
  // wording does in between (the clock ticks, a step replaces "Starting…").
  if (wanted.length) await control("a line, once shown, stays at least 0.5 s", async () => {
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

  // ---- Calm UI (ADR 0066 decision 5) ----
  if (!calmWanted.length) return;
  await page.evaluate(`(localStorage.setItem("calmUi", "1"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
  await page.waitFor('[data-calm-ui="true"] .calm-lane', 10_000);
  await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  const calm = {};
  for (const name of calmWanted) {
    const fixture = CALM_FIXTURES[name];
    assert.ok(fixture, `no calm fixture "${name}"`);
    fs.writeFileSync(agyReplay, `${fixture.lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
    const idleBy = Date.now() + 20_000;
    while (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'))`)) {
      assert.ok(Date.now() < idleBy, "the previous run finished");
      await page.sleep(200);
    }
    // The last run's "Done" has left the slot, and Soot is at rest again.
    await page.sleep(7000);
    await page.evaluate(CALM_LOG);
    await page.type('textarea[aria-label="Message"]', `Calm fixture: ${name}`);
    await page.press("Enter");
    const sent = Date.now();
    if (name === "stalled") {
      // The typing hold on decoration ends 1.5 s after the last key, long before the 3 s line.
      // QA_CALM_RECORD=1 (with --record DIR) films the first 12 s instead of the early shots.
      const recording = process.env.QA_CALM_RECORD ? record?.("calm-wait", { seconds: 12, fps: 10 }) : null;
      for (const [at, label] of [[300, "0.3s"], [600, "0.6s"], [3500, "3.5s"], [10_300, "10.3s"], [61_000, "61s"]]) {
        if (recording && at < 12_500) continue;
        await page.sleep(Math.max(0, sent + at - Date.now()));
        await shot?.(`calm-wait-${label}`);
      }
      await recording;
    }
    await page.sleep(Math.max(0, sent + fixture.seconds * 1000 - Date.now()));
    const log = await page.evaluate(`(() => { const l = window.__qaCalm; l.stop = true; return l; })()`);
    calm[name] = log;
    const brief = (list) => list.filter(([, v]) => v).map(([ms, v]) => `${ms} "${v}"`).slice(0, 5).join(", ");
    console.log(`  calm ${name}: ended ${log.ended} ms, first words ${log.firstText} ms; line ${brief(log.line) || "never"}; rib ${brief(log.rib.filter(([, v]) => v !== "space" && v !== "none")) || "never"}; rig ${brief(log.rig)}; moved ${log.moved.length}`);
  }
  await page.evaluate(`(localStorage.setItem("calmUi", "0"), window.dispatchEvent(new Event("luka:calmUi")), true)`);

  const first = (list, test) => list.find(([, v]) => test(v));
  const valueAt = (list, ms) => list.findLast(([t]) => t <= ms)?.[1] ?? "";
  const within = (ms, want, late = TOLERANCE) => ms >= want - FRAME && ms <= want + late;
  // Soot may be Off on this hub; then the line is a plain capsule and there is no pose to read.
  const hasSoot = (log) => log.rig.some(([, v]) => v);

  await control("Calm: nothing new before 400 ms, in every response", async () => {
    for (const [name, log] of Object.entries(calm)) {
      const early = log.line.find(([ms, text]) => text && ms < 400 - FRAME);
      assert.ok(!early, `${name}: the slot said "${early?.[1]}" at ${early?.[0]} ms`);
      const rib = log.rib.find(([ms, v]) => (v === "moving" || v === "still") && ms < 3000 - FRAME);
      assert.ok(!rib, `${name}: the ribbed line showed at ${rib?.[0]} ms`);
      const pose = log.rig.find(([ms, v], i) => i > 0 && ms < 400 - FRAME && v !== log.rig[0][1]);
      assert.ok(!pose, `${name}: Soot changed to "${pose?.[1]}" at ${pose?.[0]} ms`);
    }
  });
  if (calm.short) await control("Calm short: a turn that ends inside 400 ms shows no working line at all", async () => {
    const log = calm.short;
    assert.ok(log.ended !== null, "the short turn ended");
    // Slower than 400 ms on this machine: the line may show, and the rule above still held.
    if (log.ended >= 400 - FRAME) return console.log(`    (the short turn took ${log.ended} ms here, so a line was allowed: "${log.line.filter(([, v]) => v).map(([, v]) => v).join('", "')}")`);
    assert.deepEqual(log.line.filter(([, v]) => v), [], JSON.stringify(log.line));
    assert.deepEqual(log.rib.filter(([, v]) => v === "moving" || v === "still"), []);
  });
  for (const name of ["early", "streaming", "stalled"]) {
    if (calm[name]) await control(`Calm ${name}: a true step from 400 ms, never empty after it, the clock from 10 s`, async () => {
      const log = calm[name];
      const shown = first(log.line, Boolean);
      assert.ok(shown && within(shown[0], 400), `first line ${JSON.stringify(shown)}`);
      const end = Math.min(log.ended ?? Infinity, fixtureEnd(name));
      const gap = log.line.find(([ms, text]) => !text && ms > shown[0] && ms < end - 200);
      assert.ok(!gap, `the slot was empty at ${gap?.[0]} ms`);
      const real = name === "early" ? /^(Writing reply|Working)$/ : name === "streaming" ? /^(Starting Antigravity…|Reading|Read |Writing reply|Working)/ : /^(Starting Antigravity…|No update for)/;
      for (const [ms, text] of log.line) {
        if (!text || ms >= end) continue;
        assert.match(text.replace(/ · (\d+s|\d+:\d\d)$/, ""), real, `at ${ms} ms the slot said "${text}"`);
      }
      const clock = first(log.line, (v) => / · 10s$/.test(v));
      assert.ok(clock && within(clock[0], 10_000), `the clock: ${JSON.stringify(clock)}`);
      assert.ok(!log.line.some(([ms, v]) => ms < 10_000 - FRAME && / · \d/.test(v)), "a clock showed before 10 s");
    });
  }
  if (calm.early) await control("Calm early: words from the start, so never a ribbed line", async () => {
    assert.ok(calm.early.firstText !== null && calm.early.firstText < 3000, `first words at ${calm.early.firstText} ms`);
    assert.deepEqual(calm.early.rib.filter(([, v]) => v === "moving" || v === "still"), []);
    assert.ok(calm.early.line.some(([, v]) => v === "Writing reply"), "a text event names writing");
    assert.ok(calm.early.line.some(([, v]) => v === "Working"), "a gap clears writing");
  });
  if (calm.streaming) await control("Calm streaming: the read is named, the ribbed line shows at 3 s and the first words take its place", async () => {
    const log = calm.streaming;
    assert.match(valueAt(log.line, 2500), /streaks\.ts/, `at 2.5 s the slot said "${valueAt(log.line, 2500)}"`);
    const rib = first(log.rib, (v) => v === "moving" || v === "still");
    assert.ok(rib && within(rib[0], 3000), `the ribbed line: ${JSON.stringify(rib)}`);
    const gone = log.rib.find(([ms, v]) => ms > rib[0] && v !== "moving" && v !== "still");
    assert.ok(gone && log.firstText !== null && Math.abs(gone[0] - log.firstText) <= FRAME, `the line left at ${gone?.[0]} ms, the words came at ${log.firstText} ms`);
  });
  if (calm.stalled) {
    await control("Calm stalled: the ribbed line at 3 s, one burst of at most 5 s, then still", async () => {
      const log = calm.stalled;
      const rib = first(log.rib, (v) => v === "moving" || v === "still");
      assert.ok(rib && within(rib[0], 3000), `the ribbed line: ${JSON.stringify(rib)}`);
      assert.equal(rib[1], "moving", "the ribs did not move (is the window held as unfocused?)");
      const travelled = log.ribX.filter(([, x]) => x !== 0);
      assert.ok(travelled.length > 20, `the ribs moved on ${travelled.length} frames`);
      assert.ok(Math.min(...travelled.map(([, x]) => x)) >= -60, "the ribs ran further than their 60 px");
      const lastMove = travelled.at(-1)[0];
      assert.ok(lastMove <= rib[0] + 5000, `the ribs were still moving at ${lastMove} ms`);
      assert.ok(lastMove >= rib[0] + 4000, `the burst ended early, at ${lastMove} ms`);
      assert.equal(valueAt(log.rib, 20_000), "still");
      assert.equal(valueAt(log.ribX, 20_000), 0);
      assert.equal(valueAt(log.rib, 69_000), "still", "the still line stays until the first words");
    });
    await control("Calm stalled: Soot looks at Luka once at 10 s and sits at 60 s, not at 12", async () => {
      const log = calm.stalled;
      if (!hasSoot(log)) return console.log("    (Soot is off here: no pose to read)");
      assert.equal(valueAt(log.gaze, 5000), "up", "his eyes are on the thread while no word has come");
      const looks = log.gaze.filter(([, v]) => v === "centre");
      assert.equal(looks.length, 1, `looks at Luka: ${JSON.stringify(looks)}`);
      assert.ok(within(looks[0][0], 10_000), `the look came at ${looks[0][0]} ms`);
      const back = log.gaze.find(([ms, v]) => ms > looks[0][0] && v === "up");
      assert.ok(back && within(back[0] - looks[0][0], 875), `the look lasted ${back?.[0] - looks[0][0]} ms`);
      assert.notEqual(valueAt(log.rig, 30_000), "sitting", "he sat before 60 s");
      const sat = first(log.rig, (v) => v === "sitting");
      assert.ok(sat && within(sat[0], 60_000), `sitting: ${JSON.stringify(sat)}`);
    });
    await control("Calm stalled: \"No update for\" at 60 s, said once", async () => {
      const log = calm.stalled;
      const stall = first(log.line, (v) => v.startsWith("No update for"));
      assert.ok(stall && within(stall[0], 60_000), JSON.stringify(log.line.filter(([ms]) => ms > 55_000).slice(0, 3)));
      assert.ok(log.said.some(([, v]) => /No update/.test(v)), "the stall was not said");
      assert.ok(!log.said.some(([, v]) => /\d+s|\d:\d\d/.test(v)), `a clock was read out: ${JSON.stringify(log.said)}`);
    });
  }
  await control("Calm: no line that was on screen moves while the turn runs (0 px)", async () => {
    for (const [name, log] of Object.entries(calm)) {
      if (log.ended !== null && log.ended < 350) continue;
      assert.ok(log.base && log.base.every((top) => top !== null), `${name}: the watched lines were found (${JSON.stringify(log.base)})`);
      const names = ["an earlier line", "an earlier line", "the last earlier line", "the sent message", "the reply's first line"];
      const worst = log.moved[0];
      assert.equal(log.moved.length, 0, worst ? `${name}: ${names[worst[1]]} moved from ${worst[2]} to ${worst[3]} px at ${worst[0]} ms` : "");
    }
  });

  function fixtureEnd(name) {
    return name === "stalled" ? 70_000 : name === "early" ? 9 * 1150 : 4450 + 9 * 700;
  }
}
