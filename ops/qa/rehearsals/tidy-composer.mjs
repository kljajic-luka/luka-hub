#!/usr/bin/env node
/* global console, fetch, process, setTimeout */
/**
 * Rehearsal of the Tidy up composer (ADR 0061, slices 2 to 5) on a scratch hub.
 *
 *   node ops/qa/rehearsals/tidy-composer.mjs [--runs 3] [--out DIR] [--keep]
 *
 * The clean call is real: Claude Sonnet at low effort through the unmodified CLI on the
 * personal login in ~/.claude-personal. Each press spends a little of the 5-hour window
 * (about 3,000 input tokens, mostly cached, and about 100 out). The text it tidies is the made-up
 * sample below, never one of Luka's prompts. The sample names one file outright and one record
 * vaguely, so a run also proves that the real call confirms the shortlist (slice 3). It reads no token and no auth file. The scratch hub
 * has its own port and its own data folder in a temp folder that is deleted at the end
 * (`--keep` leaves it). The live hub is never touched.
 *
 * What it does, in a browser at 1440 and 390 px:
 *   1. Presses Tidy up for real, `--runs` times per width, and watches every frame: the time to
 *      the pressed state, to the first cleaned word on screen and to the landing, and the gaps
 *      between frames while the words stream. The box may only grow, a line at a time, when
 *      the cleaned words need more lines than his own, and nothing may move when they land.
 *   2. Undo brings back the exact text, and the run log says `undone`.
 *   3. Esc while the words stream brings back the exact text and caret, and the log says the
 *      run was cancelled.
 *   4. A short, vague note: how many questions the real call asked, and that answering one puts
 *      it under Decided in what gets sent.
 *   5. A note that asks for what the sample project's ADR 0002 rules out: the real call's clash
 *      chip, and that neither the chip nor the record's words get into what is sent.
 *   6. A long note: Restructure for real (Sonnet at low effort), `--runs` times per width:
 *      the time to the first grouped word and to the landing, and what the guard found.
 *
 * The checks are about outcomes (a text landed, the row is there, the log has the row), not
 * about the model's exact words.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { seedDatabase, seedProjectRepo } from "../fixtures.mjs";
import { ROOT, ensureBuild } from "../hub.mjs";
import { confirmPersonalClaude } from "./personal-claude.mjs";

const argv = process.argv.slice(2);
const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const keep = argv.includes("--keep");
const runs = Math.max(1, Number.parseInt(option("--runs", "3"), 10) || 3);
const OUT = path.resolve(option("--out", path.join(ROOT, "qa-gallery", "tidy-composer")));
const SCR = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-tidy-"));
const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".claude-personal");

const COMPOSER = 'textarea[aria-label="Message"]';
const ROW = '[data-craft="tidy-row"]';
/** A made-up dictated note: fillers, a repeat, a number, a path and a "never". */
const SAMPLE =
  "um so the the practice streak on the home screen, it should uh count a day when I played at least 10 minutes, not just when I opened the app, you know. and like the number should sit in src/home/StreakBadge.tsx next to the flame. also never reset the streak when the phone is offline, I mean just keep the last value. I think maybe we want a small test for the the midnight edge too, not sure. um and check it against the streak day decision, and uh update README.md after.";
/** Short and open on purpose: where it shows and which sound are not said. */
const VAGUE = "um add a counter for how many days in a row I practiced and uh a little sound when it goes up, you know";
/** Asks for what the sample project's ADR 0002 decided against (slice 5). */
const CLASHING = "um add a button that uh copies the practice log to the cloud every night";
/** A made-up note that jumps between four things and says one of them twice. */
const NOTE =
  "um so first the practice streak, it should count a day when I played at least 10 minutes, not just opened the app. then the metronome, the click is way too quiet on the phone, like make it 20 percent louder but keep the woodblock sound. oh and for the streak, never reset it when the phone is offline, just keep the last value. the home screen also needs the next lesson at the top, above the streak card, because I keep scrolling for it. also for the metronome don't touch the tempo slider, people like it. and uh before the release I want the README.md updated and a small test for the midnight edge of the streak. on the home screen remove the old tips banner, nobody reads it. and again, the click has to be louder on the phone, that is the main complaint. for the release, ship it to TestFlight on Friday only if the tests pass, and if they don't, tell me first and ship nothing. last thing, the home screen should open in under 1 second, it takes like 3 now.";
const LONG = `${SAMPLE} ${SAMPLE.replace("10 minutes", "15 minutes")} ${SAMPLE.replace("10 minutes", "20 minutes")}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const until = async (what, fn, ms = 60_000, every = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await sleep(every);
  }
};
const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

assert.ok(fs.existsSync(CLAUDE_CONFIG_DIR), "the personal Claude profile exists");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const built = ensureBuild(OUT);
if (built) log("build:", built);

const HUB = path.join(SCR, "hub");
const stateDir = path.join(HUB, ".hub");
fs.mkdirSync(stateDir, { recursive: true });
fs.mkdirSync(path.join(SCR, "brain"), { recursive: true });
assert.ok(!HUB.startsWith(ROOT), "the scratch hub is outside this checkout");
const repo = seedProjectRepo(path.join(SCR, "projects", "rhythm"));
/** The record the sample points at without naming its file. */
const RECORD = "docs/adr/0007-when-a-streak-day-counts.md";
fs.mkdirSync(path.join(repo, path.dirname(RECORD)), { recursive: true });
fs.writeFileSync(path.join(repo, RECORD), "# 0007. When a streak day counts\n\n- Status: Accepted\n\n## Context\n\nA day counts toward the practice streak after ten minutes of playing.\n");
execFileSync("git", ["add", RECORD], { cwd: repo });
const dbPath = path.join(stateDir, "hub.sqlite");
await seedDatabase(ROOT, dbPath, repo);

const port = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => {
    const { port: p } = srv.address();
    srv.close(() => resolve(p));
  });
});
const base = `http://127.0.0.1:${port}`;
const hubLog = path.join(SCR, "hub.log");
const logFd = fs.openSync(hubLog, "a");
let chrome = null;
let browser = null;

const hub = spawn(process.execPath, [path.join(ROOT, "apps/server/dist/index.js")], {
  cwd: HUB,
  stdio: ["ignore", logFd, logFd],
  env: {
    PATH: process.env.PATH,
    HOME: os.homedir(),
    USER: os.userInfo().username,
    LOGNAME: os.userInfo().username,
    TMPDIR: os.tmpdir(),
    PORT: String(port),
    HOST: "127.0.0.1",
    HUB_DIR: HUB,
    HUB_DB_PATH: dbPath,
    WEB_DIST_DIR: path.join(ROOT, "apps/web/dist"),
    BRAIN_DIR: path.join(SCR, "brain"),
    PROJECTS_ROOT: path.join(SCR, "projects"),
    CLAUDE_CONFIG_DIR,
    AGY_BIN: "/usr/bin/false",
    WHISPER_SERVER_BIN: "/usr/bin/false",
    LOCAL_MODEL_PATH: path.join(SCR, "no-model.gguf"),
    HUB_BRAIN_REFRESH: "off",
    HUB_BRAIN_CAPTURE: "off",
    HUB_VOICE: "false",
    HUB_RETRO: "off",
    HUB_THREAD_NAMES: "off",
    HUB_MORNING_BRIEF: "false",
    HUB_SELF_UPDATE: "off",
    HUB_AUTO_UPDATE: "off",
    HUB_AUTO_RUNS: "off",
    HUB_COMPANY_RUNS: "off",
    HUB_COMPANY_SWEEPS: "off",
    HUB_WATCH_REPOS: "-",
    PERSONAL_GIT_NAME: "QA Kit",
    PERSONAL_GIT_EMAIL: "qa@example.invalid"
  }
});
process.on("exit", () => {
  chrome?.kill("SIGKILL");
  hub.kill("SIGKILL");
  if (keep) return;
  fs.rmSync(SCR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  // The Claude CLI keeps a session folder per working folder: drop the ones of this scratch hub.
  const projects = path.join(CLAUDE_CONFIG_DIR, "projects");
  for (const name of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    if (name.includes(path.basename(SCR))) fs.rmSync(path.join(projects, name), { recursive: true, force: true });
  }
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));

await until(
  "the scratch hub to come up",
  async () => {
    if (hub.exitCode !== null) throw new Error(`the scratch hub exited: ${fs.readFileSync(hubLog, "utf8").slice(-1500)}`);
    return fetch(`${base}/api/health`).then((r) => r.ok, () => false);
  },
  40_000,
  200
);
log("scratch hub at", base, "in", HUB);
log("personal Claude account on the scratch hub:", await confirmPersonalClaude(base, CLAUDE_CONFIG_DIR));

const tidyRows = () => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT id, mode, status, agent, model, kind, first_word_ms, total_ms, outcome, length(raw_text) AS raw, length(cleaned_text) AS cleaned, guard_json, questions_json, clashes_json, cleaned_text FROM tidy_runs ORDER BY created_at").all();
  } finally {
    db.close();
  }
};

/** Watches the box on every frame from the press on. */
const WATCH = `(() => {
  const field = document.querySelector(${JSON.stringify(COMPOSER)});
  const button = document.querySelector("[data-tidy-button]");
  const w = window.__tidyWatch = { on: true, start: 0, pressed: 0, dimmed: 0, words: 0, landed: 0, gaps: [], heights: [], bottoms: new Set(), before: null, after: new Set() };
  button.addEventListener("pointerdown", () => { w.start = performance.now(); }, { once: true, capture: true });
  let last = 0;
  const tick = (now) => {
    if (!w.on) return;
    if (w.start) {
      const t = performance.now() - w.start;
      const stream = document.querySelector("[data-tidy-stream]");
      if (!w.pressed && button.dataset.active === "true") w.pressed = t;
      if (!w.dimmed && stream) w.dimmed = t;
      if (!w.words && stream && stream.querySelector(".tidy-fresh")) w.words = t;
      if (w.words && !w.landed) {
        if (last) w.gaps.push(now - last);
        if (!stream) w.landed = t;
      }
      // The row under the box grows over --dur-list at the press; after that the bottom edge
      // stays, the height never shrinks, and the landing changes nothing.
      if (t > 400 && (!w.landed || t < w.landed + 500)) {
        const r = field.getBoundingClientRect();
        const h = Math.round(r.height * 10) / 10;
        if (w.heights.at(-1) !== h) w.heights.push(h);
        w.bottoms.add(Math.round(r.bottom * 10) / 10);
        const place = Math.round(r.top * 10) / 10 + " " + h + " " + (stream ? Math.round(stream.scrollTop) : Math.round(field.scrollTop));
        if (stream) w.before = place;
        else w.after.add(place);
      }
      last = now;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
})()`;
const READ = `(() => { const w = window.__tidyWatch; w.on = false; const g = [...w.gaps].sort((a, b) => a - b); return { pressed: w.pressed, dimmed: w.dimmed, words: w.words, landed: w.landed, frames: g.length, p50: g[g.length >> 1] ?? null, p95: g[Math.floor(g.length * 0.95)] ?? null, worst: g.at(-1) ?? null, over50: g.filter((x) => x > 50).length, heights: w.heights, bottoms: [...w.bottoms], before: w.before, after: [...w.after] }; })()`;

const chromeBin = findChrome();
assert.ok(chromeBin, "Chrome is on this Mac");
const { wsUrl } = await launchChrome(chromeBin, path.join(SCR, "chrome"), { onSpawn: (c) => (chrome = c) });
browser = await connect(wsUrl);

const measured = [];
const restructured = [];
for (const width of [1440, 390]) {
  const mobile = width < 1024;
  const page = await browser.page();
  await page.setViewport({ width, height: mobile ? 844 : 900, mobile, scale: mobile ? 2 : 1 });
  await page.setMedia({ theme: "dark", reducedMotion: false });
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);
  await sleep(900);
  if (mobile) await page.click('button[aria-label="Open projects and threads"]');
  const scope = mobile ? '[role="dialog"]' : "aside";
  await page.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
  await page.evaluate(`(() => { [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})].find((b) => b.textContent.includes("Onboarding copy"))?.click(); return true; })()`);
  await page.waitFor(COMPOSER, 10_000);
  await until("the drawer to close", () => page.evaluate(`!document.querySelector('[role="dialog"]')`), 5_000);
  await sleep(400);

  const q = (expr) => page.evaluate(expr);
  const value = () => q(`document.querySelector(${JSON.stringify(COMPOSER)}).value`);
  const setDraft = (text) => q(`(() => { const t = document.querySelector(${JSON.stringify(COMPOSER)}); t.focus(); t.select(); document.execCommand(${text ? `"insertText", false, ${JSON.stringify(text)}` : `"delete"`}); return t.value; })()`);
  const realPress = async () => {
    const at = await q(`(() => { const r = document.querySelector("[data-tidy-button]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await page.mouseDown(at.x, at.y);
    await page.mouseUp(at.x, at.y);
  };

  for (let n = 1; n <= runs; n += 1) {
    assert.equal(await setDraft(SAMPLE), SAMPLE);
    await q(WATCH);
    await sleep(60);
    const before = tidyRows().length;
    await realPress();
    await until("the frame row", () => q(`Boolean(document.querySelector('${ROW}[data-phase="done"], ${ROW}[data-phase="failed"]'))`), 45_000, 50);
    await sleep(700);
    const w = await q(READ);
    const phase = await q(`document.querySelector('${ROW}').dataset.phase`);
    const text = await value();
    const row = tidyRows().at(-1);
    assert.equal(tidyRows().length, before + 1, "one row per press in the run log");
    assert.equal(phase, "done", `the clean call failed open: ${await q(`document.querySelector('${ROW}').innerText`)}`);
    assert.ok(text.trim().length > SAMPLE.length * 0.5 && text.length <= SAMPLE.length + 20, "a cleaned text of a sane length landed in the box");
    assert.ok(await q(`Boolean(document.querySelector("[data-tidy-kind]"))`), "the kind chip is in the row");
    assert.ok(w.pressed > 0 && w.pressed <= 100, `pressed state after ${w.pressed} ms`);
    assert.ok(w.dimmed > 0 && w.dimmed <= 100, `the box dimmed after ${w.dimmed} ms`);
    assert.deepEqual(w.heights, [...w.heights].sort((a, b) => a - b), `the box shrank while the words streamed: ${w.heights.join(", ")}`);
    assert.equal(w.bottoms.length, 1, `the bottom edge of the box moved: ${w.bottoms.join(", ")}`);
    assert.deepEqual(w.after, [w.before], `the box or its text moved when the words landed: ${w.before} then ${w.after.join(", ")}`);
    const chips = await q(`[...document.querySelectorAll("[data-tidy-guard]")].map((c) => c.dataset.tidyGuard)`);
    if (n === 1) await page.screenshot(path.join(OUT, `tidied-${width}.png`));
    // The references, read from "What gets sent": the named file and the record it was told of.
    await page.click("[data-tidy-kind]");
    await until("the kind menu", () => q(`Boolean(document.querySelector("[data-tidy-frame-text]"))`), 5_000);
    const sent = await q(`document.querySelector("[data-tidy-frame-text]").innerText`);
    await page.press("Escape");
    await until("the menu to close", () => q(`!document.querySelector("[data-tidy-frame-menu]")`), 5_000);
    assert.match(sent, /- README\.md/, `the file he named is not referenced: ${sent}`);
    assert.ok(sent.includes(RECORD), `the record he pointed at is not referenced: ${sent}`);
    await page.evaluate(`(() => { [...document.querySelectorAll('${ROW} button')].find((b) => b.textContent.trim() === "Undo").click(); return true; })()`);
    await until("Undo to close the row", () => q(`!document.querySelector('${ROW}')`), 5_000);
    assert.equal(await value(), SAMPLE, "Undo brings back the exact text");
    await until("the log to say undone", () => tidyRows().at(-1).outcome === "undone", 5_000);
    const one = { width, run: n, pressedMs: Math.round(w.pressed), firstWordsMs: Math.round(w.words), landedMs: Math.round(w.landed), serverFirstWordMs: row.first_word_ms, serverTotalMs: row.total_ms, frames: w.frames, p50: w.p50 && Math.round(w.p50 * 10) / 10, p95: w.p95 && Math.round(w.p95 * 10) / 10, worst: w.worst && Math.round(w.worst * 10) / 10, over50: w.over50, boxHeights: w.heights, model: row.model, kind: row.kind, guardChips: chips };
    measured.push(one);
    log("ok  ", JSON.stringify(one));
  }

  // Esc while the words stream: the exact text and caret come back.
  // The last Undo puts its caret back a frame later: let that pass before this one is set.
  await sleep(100);
  assert.equal(await setDraft(LONG), LONG);
  await q(`document.querySelector(${JSON.stringify(COMPOSER)}).setSelectionRange(40, 40)`);
  await realPress();
  await until("the first words", () => q(`Boolean(document.querySelector("[data-tidy-stream] .tidy-fresh"))`), 30_000, 30);
  await sleep(250);
  if (width === 1440) await page.screenshot(path.join(OUT, "streaming-1440.png"));
  const mid = await q(`document.querySelector("[data-tidy-stream]")?.textContent ?? null`);
  assert.ok(mid && mid !== LONG, "words had streamed in when Esc was pressed");
  assert.equal(await value(), LONG, "the draft is untouched while the words stream");
  await page.press("Escape");
  await until("the row to close", () => q(`!document.querySelector('${ROW}')`), 5_000);
  assert.equal(await value(), LONG, "Esc brings back the exact text");
  assert.deepEqual(await q(`(() => { const t = document.querySelector(${JSON.stringify(COMPOSER)}); return [t.selectionStart, t.selectionEnd]; })()`), [40, 40], "and the caret");
  await until("the log to say cancelled", () => tidyRows().at(-1).status === "cancelled", 10_000);
  log("ok  ", `${width} px: Esc mid-stream gave back the exact text and caret; the log says cancelled`);

  const click = (selector) => q(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el?.click(); return Boolean(el); })()`);
  const tidied = async () => {
    await realPress();
    await until("the frame row", () => q(`Boolean(document.querySelector('${ROW}[data-phase="done"]'))`), 45_000, 50);
    await sleep(700);
  };
  const undo = async () => {
    await page.evaluate(`(() => { [...document.querySelectorAll('${ROW} button')].find((b) => b.textContent.trim() === "Undo").click(); return true; })()`);
    await until("Undo to close the row", () => q(`!document.querySelector('${ROW}')`), 5_000);
  };
  const noCut = () => q(`(() => { const edge = document.querySelector("[data-tidy-chips]").getBoundingClientRect().right; return [...document.querySelectorAll("[data-tidy-chips] button")].filter((b) => b.getBoundingClientRect().right > edge + 1).length; })()`);

  assert.equal(await setDraft(VAGUE), VAGUE);
  await tidied();
  const asked = JSON.parse(tidyRows().at(-1).questions_json);
  assert.ok(asked.length <= 3, "at most three questions");
  assert.equal(await noCut(), 0, "a chip is cut off");
  log("ok  ", `${width} px: the vague note got ${asked.length} question(s): ${JSON.stringify(asked.map((x) => `${x.question} [${x.options.join(" | ")}]`))}`);
  if (asked.length) {
    await page.screenshot(path.join(OUT, `questions-${width}.png`));
    const own = await click(`[data-tidy-chips] [data-tidy-question="q1"]`);
    if (!own) await click("[data-tidy-more]");
    await until("the options", () => q(`Boolean(document.querySelector('[data-tidy-options="q1"]'))`), 5_000);
    await click('[data-tidy-options="q1"] [data-tidy-answer="1"]');
    await sleep(200);
    await click("[data-tidy-kind]");
    await until("the kind menu", () => q(`Boolean(document.querySelector("[data-tidy-frame-text]"))`), 5_000);
    const sent = await q(`document.querySelector("[data-tidy-frame-text]").innerText`);
    await page.press("Escape");
    await until("the menu to close", () => q(`!document.querySelector("[data-tidy-frame-menu]")`), 5_000);
    assert.ok(sent.includes("<decided>") && sent.includes(asked[0].options[1]), `the answer is not in what gets sent: ${sent}`);
  }
  await undo();

  assert.equal(await setDraft(CLASHING), CLASHING);
  await tidied();
  const clashes = JSON.parse(tidyRows().at(-1).clashes_json);
  log("ok  ", `${width} px: the clashing note got ${clashes.length} clash chip(s): ${clashes.map((c) => c.ref.label).join(", ")}`);
  assert.deepEqual(clashes.map((c) => c.ref.label), ["ADR 0002"], "the real call names the decision");
  assert.equal(await noCut(), 0, "a chip is cut off");
  if (!(await click("[data-tidy-chips] [data-tidy-clash]"))) await click("[data-tidy-more]");
  await until("the request and the decision", () => q(`document.body.innerText.includes("Only you see this")`), 5_000);
  await sleep(250);
  await page.screenshot(path.join(OUT, `clash-${width}.png`));
  await page.press("Escape");
  await sleep(250);
  await click("[data-tidy-kind]");
  await until("the kind menu", () => q(`Boolean(document.querySelector("[data-tidy-frame-text]"))`), 5_000);
  const unclear = await q(`document.querySelector("[data-tidy-frame-text]").innerText`);
  await page.press("Escape");
  await until("the menu to close", () => q(`!document.querySelector("[data-tidy-frame-menu]")`), 5_000);
  assert.ok(!/0002|never copied/i.test(`${unclear} ${await value()}`), `the clash got into what is sent: ${unclear}`);
  await undo();

  for (let n = 1; n <= runs; n += 1) {
    assert.equal(await setDraft(NOTE), NOTE);
    await tidied();
    const cleaned = await value();
    const rowBefore = await q(`document.querySelector('${ROW}').offsetHeight`);
    assert.equal(await noCut(), 0, "a chip is cut off");
    const own = await click("[data-tidy-chips] [data-tidy-restructure]");
    if (!own) {
      await click("[data-tidy-more]");
      await until("Restructure under +N", () => q(`Boolean(document.querySelector("[data-tidy-restructure]"))`), 5_000);
      await click("[data-tidy-restructure]");
    }
    const startedAt = Date.now();
    await until("the first grouped word", () => q(`Boolean(document.querySelector("[data-tidy-stream] .tidy-fresh"))`), 45_000, 30);
    const firstWordsMs = Date.now() - startedAt;
    await until("the grouped version", () => q(`Boolean(document.querySelector('${ROW}[data-phase="done"]'))`), 90_000, 50);
    const landedMs = Date.now() - startedAt;
    await sleep(600);
    const row = tidyRows().at(-1);
    assert.equal(row.mode, "restructure", "the second call is logged as a restructure");
    assert.equal(row.status, "done", "the restructure call failed open");
    const grouped = await value();
    assert.notEqual(grouped, cleaned, "the grouped text is in the box");
    assert.equal(await q(`document.querySelector('${ROW}').offsetHeight`), rowBefore, "the row changed height");
    assert.equal(await q(`document.querySelectorAll('[aria-label="Which version is in the box"] button').length`), 3, "the switch has a third state");
    if (n === 1) {
      await page.screenshot(path.join(OUT, `grouped-${width}.png`));
      fs.writeFileSync(path.join(OUT, `grouped-${width}.txt`), `${cleaned}\n\n=== grouped ===\n\n${grouped}\n`);
    }
    await undo();
    assert.equal(await value(), NOTE, "Undo brings back the exact text");
    const one = { width, run: n, words: NOTE.split(/\s+/).length, firstWordsMs, landedMs, serverFirstWordMs: row.first_word_ms, serverTotalMs: row.total_ms, model: row.model, guard: JSON.parse(row.guard_json).map((h) => (h.token ? `${h.kind}:${h.token}` : h.kind)), ratio: Math.round((grouped.length / cleaned.length) * 100) / 100 };
    restructured.push(one);
    log("ok  ", JSON.stringify(one));
  }
  await setDraft("");
  await page.close();
}

const done = measured;
const summary = {
  at: new Date().toISOString(),
  runsPerWidth: runs,
  pressedMs: { median: median(done.map((m) => m.pressedMs)), max: Math.max(...done.map((m) => m.pressedMs)) },
  firstWordsMs: { median: median(done.map((m) => m.firstWordsMs)), min: Math.min(...done.map((m) => m.firstWordsMs)), max: Math.max(...done.map((m) => m.firstWordsMs)) },
  landedMs: { median: median(done.map((m) => m.landedMs)), max: Math.max(...done.map((m) => m.landedMs)) },
  frames: { total: done.reduce((n, m) => n + m.frames, 0), p95Worst: Math.max(...done.map((m) => m.p95 ?? 0)), slowest: Math.max(...done.map((m) => m.worst ?? 0)), over50: done.reduce((n, m) => n + m.over50, 0) },
  movedAtLanding: false,
  restructure: {
    firstWordsMs: { median: median(restructured.map((m) => m.firstWordsMs)), max: Math.max(...restructured.map((m) => m.firstWordsMs)) },
    landedMs: { median: median(restructured.map((m) => m.landedMs)), max: Math.max(...restructured.map((m) => m.landedMs)) },
    runs: restructured
  },
  runs: done
};
fs.writeFileSync(path.join(OUT, "tidy-composer.json"), `${JSON.stringify(summary, null, 1)}\n`);
log(`pressed: median ${summary.pressedMs.median} ms (max ${summary.pressedMs.max}); first words: median ${summary.firstWordsMs.median} ms (${summary.firstWordsMs.min} to ${summary.firstWordsMs.max}); landed: median ${summary.landedMs.median} ms`);
log(`frames while streaming: ${summary.frames.total}, slowest ${summary.frames.slowest} ms, ${summary.frames.over50} over 50 ms; nothing moved at the landing`);
log(`restructure: first words median ${summary.restructure.firstWordsMs.median} ms (max ${summary.restructure.firstWordsMs.max}); landed median ${summary.restructure.landedMs.median} ms (max ${summary.restructure.landedMs.max})`);
log(`wrote ${path.join(OUT, "tidy-composer.json")}`);
await browser.shutdown?.();
browser.close?.();
process.exit(0);
