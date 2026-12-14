#!/usr/bin/env node
/* global console, fetch, process, setTimeout */
/**
 * Rehearsal of the Auto-runs glance rebuild (ADR 0065) on a scratch hub. It grows with the
 * slices of `docs/ideas/2026-12-13-auto-runs-glance-plan.md`: slices 1 and 2 (honest endings,
 * a queue that starts by itself), slice 3 (the card under the pill) and slice 4 (the job page).
 *
 *   node ops/qa/rehearsals/auto-run-glance.mjs [--out DIR] [--keep]
 *
 * The scratch hub is a clone of this checkout's HEAD with a local bare origin and its own
 * `.hub`, in a temp folder that is deleted at the end (`--keep` leaves it). `agy` is a stub
 * that follows a plan the rehearsal writes, `claude` is absent and `gh` is a stub that only
 * logs, so no model, no GitHub and no network are used and the live hub is never touched.
 * Git and Vitest are real: the proof for "already fixed" runs a real test on the commit
 * before a real fix and on the scratch hub's main.
 *
 * What it plays, with real mouse presses and key presses on the card: the pill opens it,
 * Pause, the flag opens it on its input, a note of about 3,500 characters added with Return,
 * the agent pick, the same note twice, Resume, a job that runs and then needs an answer, a
 * job whose fix is in a protected place, "1 more need you", "Queue as Auto Run" on a message
 * and the bottom sheet on the phone. And on the job page: a tap on a job opens it, Details,
 * Answer (the same conversation goes on in a folder that was cleaned up), Add detail, Fix
 * (a normal thread with the diagnosis in its message box), Open the thread, Stop, Try again,
 * Undo, Merge, Close, Still happens, a follow-up typed on a finished job, and the back arrow
 * on the phone. Then the endings a run can write without pushing
 * ("already fixed" with nobody to check the test, no result file) and the hub killed in the
 * middle of a run. At rest the card is measured each time: at most 60 words and 8 things to
 * press, no scrolling, nothing banned, no colour but amber.
 *
 * Undo, Merge, Close and Still happens are played on runs the rehearsal marks in the scratch
 * hub's own ledger while that hub is down: a real pull request needs GitHub. Undo stops at
 * the stub `gh`; Merge and Close go through it, and the rehearsal reads what was asked.
 *
 * Screenshots (1440 and 390 px, dark and light) and `rehearsal.json` go to --out, by
 * default qa-gallery/auto-run-glance/rehearsal. Exits 1 when a step fails.
 */
/**
 * Rehearsal of the Auto-runs glance rebuild (ADR 0065) on a scratch hub. It grows with the
 * slices of `docs/ideas/2026-12-13-auto-runs-glance-plan.md`; slices 1 & 2, honest endings
 * and self-starting queue.
 *
 *   node ops/qa/rehearsals/auto-run-glance.mjs [--out DIR] [--keep]
 *
 * The scratch hub is a clone of this checkout's HEAD with a local bare origin and its own
 * `.hub`, in a temp folder that is deleted at the end (`--keep` leaves it). `agy` is a stub
 * that follows a plan the rehearsal writes before each run, `claude` is absent and `gh` is a
 * stub that only logs, so no model, no GitHub and no network are used and the live hub is
 * never touched. Git and Vitest are real: the proof for "already fixed" runs a real test on
 * the commit before a real fix and on the scratch hub's main.
 *
 * What it plays: a note of about 3,500 characters added through the flag with real key presses, then
 * one run per ending a run can write without pushing (a decision, a protected place, could
 * not reproduce twice, "already fixed" with nobody to check the test, no result file), the
 * hub killed in the middle of a run, and Stop. After each one it reads the ending, the job
 * and the sheet. Screenshots (1440 and 390 px, dark and light) and `rehearsal.json` go to
 * --out, by default qa-gallery/auto-run-glance/rehearsal. Exits 1 when a step fails.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { BANNED_ON_CARD, cardLimitsInPage } from "../autoRunCard.mjs";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { seedDatabase, seedProjectRepo } from "../fixtures.mjs";
import { ROOT, ensureBuild } from "../hub.mjs";

const argv = process.argv.slice(2);
const keep = argv.includes("--keep");
const outAt = argv.indexOf("--out");
const SHOTS = path.resolve(outAt >= 0 ? argv[outAt + 1] : path.join(ROOT, "qa-gallery", "auto-run-glance", "rehearsal"));
const SCR = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-glance-"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = [];
const ok = (name, detail = "") => {
  results.push({ name, ok: true, detail });
  log("ok  ", name, detail);
};

// ---- The scratch hub -------------------------------------------------------------------

fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });
const built = ensureBuild(SHOTS);
if (built) log(built);
// A local bare repo whose path ends the way the runner's preflight expects the origin to end.
const ORIGIN = path.join(SCR, "github.com", "kljajic-luka", "luka-hub.git");
fs.mkdirSync(path.dirname(ORIGIN), { recursive: true });
const HUB = path.join(SCR, "hub");
sh("git", ["init", "-q", "--bare", "-b", "main", ORIGIN]);
sh("git", ["push", "-q", ORIGIN, "HEAD:refs/heads/main"], ROOT);
sh("git", ["clone", "-q", ORIGIN, HUB]);
sh("git", ["config", "user.name", "QA Kit"], HUB);
sh("git", ["config", "user.email", "qa@example.invalid"], HUB);
// A real fix on the scratch main, for the "already fixed" proof: thread titles get one character shorter.
const TITLES = "apps/server/src/threadNaming.ts";
const before = fs.readFileSync(path.join(HUB, TITLES), "utf8");
assert.ok(before.includes("export const THREAD_TITLE_MAX = 48;"), "the rehearsal's fix still applies to threadNaming.ts");
fs.writeFileSync(path.join(HUB, TITLES), before.replace("export const THREAD_TITLE_MAX = 48;", "export const THREAD_TITLE_MAX = 47;"));
sh("git", ["commit", "-q", "-am", "fix(server): thread titles stop at 47 characters (#999)"], HUB);
sh("git", ["push", "-q", "origin", "main"], HUB);
const FIX = sh("git", ["rev-parse", "HEAD"], HUB);
const FIX_PARENT = sh("git", ["rev-parse", "HEAD^"], HUB);
sh("cp", ["-c", "-R", path.join(ROOT, "node_modules"), path.join(HUB, "node_modules")]);
log("scratch hub repo at", HUB, "main =", FIX.slice(0, 7), "(the fix), parent =", FIX_PARENT.slice(0, 7));

assert.ok(!HUB.startsWith(ROOT), "the scratch hub is outside this checkout");
const stateDir = path.join(HUB, ".hub");
fs.mkdirSync(path.join(stateDir, "auto-run"), { recursive: true });
fs.mkdirSync(path.join(SCR, "brain"), { recursive: true });
const repo = seedProjectRepo(path.join(SCR, "projects", "rhythm"));
const dbPath = path.join(stateDir, "hub.sqlite");
await seedDatabase(ROOT, dbPath, repo);
// One Google account is signed in. Claude is absent, so nobody can review or check a test.
fs.mkdirSync(path.join(stateDir, "agy-accounts", "1"), { recursive: true });
fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { 1: "luka.a1@example.com" } }, null, 2));

// GitHub, faked: a stub `gh` first on the scratch hub's PATH. It logs every call.
const binDir = path.join(SCR, "bin");
const ghLog = path.join(SCR, "gh-calls.jsonl");
fs.mkdirSync(binDir, { recursive: true });
fs.writeFileSync(
  path.join(binDir, "gh"),
  `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(ghLog)}, JSON.stringify({ at: new Date().toISOString(), args }) + "\\n");
const [a, b, url] = args;
const file = ${JSON.stringify(path.join(SCR, "prs.json"))};
const prs = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const pr = prs[url];
if (a === "api") console.log("kljajic-luka");
else if (a === "pr" && b === "list") console.log("[]");
else if (a === "pr" && pr && b === "view") {
  if (args.includes("--jq")) console.log(pr.state + "\\t" + (pr.state === "MERGED" ? "feedc0de12345" : ""));
  else console.log(JSON.stringify(pr));
} else if (a === "pr" && pr && (b === "merge" || b === "close")) {
  pr.state = b === "merge" ? "MERGED" : "CLOSED";
  fs.writeFileSync(file, JSON.stringify(prs));
} else if (a === "pr" && b === "view") process.exit(1);
`,
  { mode: 0o755 }
);
const ghCalls = () => (fs.existsSync(ghLog) ? fs.readFileSync(ghLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

/** A pull request the stub `gh` knows. */
const addPr = (number, check) => {
  const file = path.join(SCR, "prs.json");
  const prs = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const url = `https://github.com/kljajic-luka/luka-hub/pull/${number}`;
  prs[url] = { number, state: "OPEN", isDraft: false, baseRefName: "main", headRefOid: `${number}abc`, mergeable: "MERGEABLE", labels: [{ name: "auto-run" }], files: [{ path: "apps/web/src/App.tsx", additions: 10, deletions: 2 }], statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: check }] };
  fs.writeFileSync(file, JSON.stringify(prs));
  return url;
};

// The stub agent's plan for the next turn, and what its turns were given.
const agyLog = path.join(SCR, "agy-turns.jsonl");
const agyTurns = () => (fs.existsSync(agyLog) ? fs.readFileSync(agyLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const planFile = path.join(SCR, "agy-plan.json");
const plan = (p) => fs.writeFileSync(planFile, JSON.stringify({ turnMs: 1500, ...p }));
plan({});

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
let hub = null;
let chrome = null;
let browser = null;
const startHub = async () => {
  hub = spawn(process.execPath, [path.join(ROOT, "apps/server/dist/index.js")], {
    cwd: HUB,
    stdio: ["ignore", logFd, logFd],
    env: {
      PATH: `${binDir}:${process.env.PATH}`,
      HOME: SCR,
      TMPDIR: os.tmpdir(),
      PORT: String(port),
      HOST: "127.0.0.1",
      HUB_DIR: HUB,
      HUB_DB_PATH: dbPath,
      WEB_DIST_DIR: path.join(ROOT, "apps/web/dist"),
      BRAIN_DIR: path.join(SCR, "brain"),
      PROJECTS_ROOT: path.join(SCR, "projects"),
      CLAUDE_BIN: "/usr/bin/false",
      AGY_BIN: path.join(import.meta.dirname, "agy-stub.mjs"),
      AGY_STUB_PLAN: planFile,
      AGY_STUB_LOG: agyLog,
      AGY_STUB_USAGE_MS: "50",
      CLAUDE_CONFIG_DIR: path.join(SCR, ".claude-personal"),
      WHISPER_SERVER_BIN: "/usr/bin/false",
      HUB_RETRO: "off",
      HUB_MORNING_BRIEF: "false",
      HUB_SELF_UPDATE: "off",
      PERSONAL_GIT_NAME: "QA Kit",
      PERSONAL_GIT_EMAIL: "qa@example.invalid"
    }
  });
  const me = hub;
  for (let i = 0; ; i += 1) {
    if (me.exitCode !== null) throw new Error(`the scratch hub exited: ${fs.readFileSync(hubLog, "utf8").slice(-1500)}`);
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {
      // Not up yet.
    }
    if (i > 200) throw new Error("the scratch hub did not come up");
    await sleep(200);
  }
};
const stop = () => {
  try {
    browser?.close();
  } catch {
    // Already closed.
  }
  chrome?.kill("SIGKILL");
  hub?.kill("SIGTERM");
};
process.on("exit", () => {
  stop();
  if (!keep) fs.rmSync(SCR, { recursive: true, force: true });
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));

await startHub();
log("scratch hub up on", base);

const api = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, { method, headers: { "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON.
  }
  return { status: res.status, json, text };
};
const state = async () => (await api("GET", "/api/auto-runs")).json;
const until = async (what, fn, ms = 60_000, every = 250) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await sleep(every);
  }
};
/** The job as the database has it (the views leave the try count out). */
const job = (id) => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT id, status, attempts, job_end AS end, outcome, short_title AS shortTitle, title, claim_run_id AS claimRunId FROM findings WHERE id = ?").get(id);
  } finally {
    db.close();
  }
};
const evidence = (id) => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT evidence FROM finding_observations WHERE finding_id = ? ORDER BY id DESC LIMIT 1").get(id)?.evidence ?? "";
  } finally {
    db.close();
  }
};
const addJob = async (note) => {
  const res = await api("POST", "/api/findings/friction", { note, route: "/", view: "Home", width: 1440, theme: "dark" });
  assert.equal(res.status, 201, res.text);
  return res.json.finding;
};
/** One run on one job, from start to its ending. */
const runJob = async (id, what, ms = 120_000) => {
  const started = await api("POST", "/api/auto-runs/start", { accounts: [1], findingId: id });
  assert.equal(started.status, 202, `${what}: the run started: ${started.text.slice(0, 400)}`);
  const runId = started.json.runs[0].id;
  return until(`${what}: the run to end`, async () => {
    const r = (await state()).runs.find((x) => x.id === runId);
    return r && r.status !== "running" ? r : null;
  }, ms, 500);
};

const s0 = await state();
assert.equal(s0.enabled, true);
assert.equal(s0.paused, false);
assert.notEqual(s0.dryRunOnly, true, "the scratch hub runs for real against its own bare origin");
assert.deepEqual({ pill: s0.glance.pill.state, calm: s0.glance.calm?.title }, { pill: "idle", calm: "All quiet" });
await api("PUT", "/api/auto-runs/cap", { cap: 15 });
ok("scratch hub: one Google account, no Claude, GitHub faked", `seats ${s0.accounts.map((a) => `${a.label}${a.signedIn ? "" : " (signed out)"}`).join(", ")}`);

// ---- The browser -----------------------------------------------------------------------

const chromeBin = findChrome();
assert.ok(chromeBin, "Chrome is installed");
const { wsUrl } = await launchChrome(chromeBin, path.join(SCR, "chrome"), { onSpawn: (c) => (chrome = c) });
browser = await connect(wsUrl);
let page = null;
const fresh = async (v, url) => {
  const old = page;
  page = await browser.page();
  const mobile = v.width < 700;
  await page.setViewport({ width: v.width, height: mobile ? 844 : 900, mobile, scale: mobile ? 2 : 1 });
  await page.setMedia({ theme: v.theme, reducedMotion: false });
  await page.goto(url);
  await page.waitFor(".glance-pill", 15_000);
  if (old) await old.close();
};
const VIEWS = [
  { width: 1440, theme: "dark" },
  { width: 1440, theme: "light" },
  { width: 390, theme: "dark" },
  { width: 390, theme: "light" }
];
const CARD = `document.querySelector(".glance-card, .glance-sheet")`;
const INPUT = `document.querySelector('textarea[aria-label="What should be fixed?"]')`;
const PAGE = `document.querySelector("[data-job-page]")`;
const BOX = `document.querySelector('textarea[aria-label="Message"]')`;
const settle = async () => {
  await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
  await sleep(500);
};
/** `?autoRuns=1` opens the card: a popover on the Mac, a bottom sheet on the phone. */
const openCard = async (v) => {
  await fresh(v, `${base}/?autoRuns=1`);
  await page.waitFor(v.width < 700 ? ".glance-sheet" : ".glance-card", 15_000);
  await settle();
};
const text = (js) => page.evaluate(`(() => { const el = ${js}; return el ? el.innerText.replace(/\\s+/g, " ").trim() : null; })()`);
const cardText = () => text(CARD);
const pill = () => page.evaluate(`document.querySelector(".glance-pill")?.getAttribute("aria-label") ?? null`);
const measured = [];
/** The card at rest against its limits (ADR 0065). */
const limits = async (name) => {
  const m = await page.evaluate(`(${cardLimitsInPage.toString()})()`);
  assert.ok(m, `${name}: the card is open`);
  assert.ok(m.words <= 60, `${name}: ${m.words} words on the card (limit 60): ${m.text}`);
  assert.ok(m.pressables.length <= 8, `${name}: ${m.pressables.length} things to press (limit 8): ${m.pressables.join(" | ")}`);
  assert.equal(m.scrolls, false, `${name}: the card scrolls`);
  assert.equal(m.inside, true, `${name}: the card leaves the window`);
  assert.equal(m.pageScrolls, false, `${name}: the page scrolls`);
  for (const re of BANNED_ON_CARD) assert.ok(!re.test(m.text), `${name}: banned on the card (${re}): ${m.text}`);
  assert.deepEqual(m.coloured, [], `${name}: only "needs you" has colour`);
  measured.push({ name, words: m.words, pressables: m.pressables.length, width: m.width, height: m.height });
  return m;
};
/** The same server state in the four views, each measured at rest and shot. */
const shootAll = async (name) => {
  for (const v of VIEWS) {
    await openCard(v);
    await limits(`${name} ${v.width} ${v.theme}`);
    await page.screenshot(path.join(SHOTS, `${name}-${v.width}-${v.theme}.png`));
  }
};
/** A real mouse press and release on the centre of the element `js` evaluates to. Returns its touch size. */
const realClick = async (what, js) => {
  await until(`${what} to be there`, () =>
    page.evaluate(`(() => { const el = ${js}; if (!el) return null; el.scrollIntoView({ block: "nearest" }); return el.disabled !== true ? true : null; })()`)
  , 10_000);
  await sleep(400);
  const r = await until(`${what} to be steady`, () =>
    page.evaluate(`(() => { const el = ${js}; if (!el) return null; const r = el.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; const at = document.elementFromPoint(x, y); const after = getComputedStyle(el, "::after"); return { x, y, w: Math.round(Math.max(r.width, parseFloat(after.width) || 0)), h: Math.round(Math.max(r.height, parseFloat(after.height) || 0)), disabled: el.disabled === true, hit: Boolean(at && (el === at || el.contains(at))) }; })()`)
  , 5_000);
  assert.equal(r.disabled, false, `${what} is disabled`);
  assert.equal(r.hit, true, `${what} is covered by something else`);
  await page.mouseDown(r.x, r.y);
  await page.mouseUp(r.x, r.y);
  await sleep(300);
  return r;
};
const button = (label) => `[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(label)} && b.getBoundingClientRect().width > 0)`;
const buttonStarts = (label) => `[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "").startsWith(${JSON.stringify(label)}) && b.getBoundingClientRect().width > 0)`;
const pageAction = (id) => `${PAGE}?.querySelector('[data-job-action="${id}"]')`;
const pageText = () => text(PAGE);
/** The result block of the open job page: nothing banned, no colour but amber, nothing to scroll. */
const pageLimits = async (name, allowed = "") => {
  const m = await page.evaluate(`(${cardLimitsInPage.toString()})("[data-job-page]")`);
  assert.ok(m, `${name}: the job page is open`);
  const shown = allowed ? m.text.replaceAll(allowed, "") : m.text;
  for (const re of BANNED_ON_CARD) assert.ok(!re.test(shown), `${name}: banned in the result block (${re}): ${m.text}`);
  assert.deepEqual(m.coloured, [], `${name}: only "needs you" has colour on the page`);
  assert.equal(m.pageScrolls, false, `${name}: the page scrolls`);
  assert.equal(await page.evaluate(`document.querySelectorAll('[data-review-badge], button[aria-label^="Review and merge"]').length`), 0, `${name}: a job's page offers no git buttons of its own`);
  return m;
};
const boxFocused = () => page.evaluate(`document.activeElement === ${BOX} || null`);
const placeholder = () => page.evaluate(`${BOX}?.placeholder ?? null`);
const buttonText = (label) => `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)} && b.getBoundingClientRect().width > 0)`;
const within = (root, sel, has) => `[...(${root}?.querySelectorAll(${JSON.stringify(sel)}) ?? [])].find((b) => b.textContent.includes(${JSON.stringify(has)}) && b.getBoundingClientRect().width > 0)`;
/** Types into the field that has the focus, the way the keyboard does. */
const typeText = (value) => page.cdp("Input.insertText", { text: value });
const inputFocused = () => page.evaluate(`document.activeElement === ${INPUT} || null`);
const endedRunOf = (findingId, not = []) => async () => (await state()).runs.find((x) => x.finding?.id === findingId && x.status !== "running" && !not.includes(x.id)) ?? null;
const queuedJob = (start) => async () => (await state()).findings.next.find((f) => f.title.startsWith(start)) ?? null;

// 1. The pill opens the card under itself; Pause is one real press. --------------------------
await fresh(VIEWS[0], `${base}/`);
assert.equal(await page.evaluate(`Boolean(${CARD})`), false, "the card is closed until it is asked for");
assert.equal(await pill(), "Auto-runs");
await realClick("the pill", `document.querySelector(".glance-pill")`);
await page.waitFor(".glance-card", 5_000);
await settle();
const quietText = await cardText();
assert.ok(quietText.includes("All quiet") && quietText.includes("Add something and it starts by itself"), `nothing running reads as calm: ${quietText}`);
const quiet = await limits("all quiet");
assert.equal(quiet.width, 372, "the card is 372 px wide on the Mac");
const place = await page.evaluate(`(() => { const p = document.querySelector(".glance-pill").getBoundingClientRect(); const c = ${CARD}.getBoundingClientRect(); return { gap: Math.round(c.top - p.bottom), right: Math.round(c.right - p.right) }; })()`);
assert.ok(place.gap >= 4 && place.gap <= 12 && Math.abs(place.right) <= 1, `the card hangs under the pill, right edges in line: ${JSON.stringify(place)}`);
ok("the pill opens a 372 px card under itself", `${quiet.words} words, ${quiet.pressables.length} to press; "${quietText}"`);

await realClick("Pause", buttonStarts("Pause"));
await until("the hub to be paused", async () => ((await state()).paused === true ? true : null), 10_000);
await until("the card to say Paused", async () => ((await cardText())?.includes("Paused Nothing is waiting Resume") ? true : null), 10_000);
assert.equal(await pill(), "Auto-runs: Paused");
ok("Pause is one real press on the card", await cardText());

// 2. The flag opens the same card on its input; a long note, typed, goes in with Return. -----
const LONG =
  "The input box stays tall after I clear it. " +
  Array.from({ length: 46 }, (_, i) => `Detail ${i + 1}: it happens on the phone and on the Mac, also after a reload.`).join(" ") +
  " The last sentence is the one that matters: it must shrink back to one line.";
assert.ok(LONG.length > 3000 && LONG.length <= 4000, `the note is long (${LONG.length} characters)`);
await fresh(VIEWS[0], `${base}/`);
await realClick("the flag", button("This got in my way"));
await page.waitFor(".glance-card", 5_000);
await until("the input to have the focus", inputFocused, 5_000);
await typeText(LONG);
await page.press("Enter");
const longJob = await until("the long note to be a job", queuedJob("The input box stays tall"), 10_000);
assert.ok(longJob.shortTitle.length > 0 && longJob.shortTitle.length <= 40, `the list title is short: "${longJob.shortTitle}"`);
assert.ok(evidence(longJob.id).includes("The last sentence is the one that matters: it must shrink back to one line."), "the whole note was kept, to its last sentence");
await until("the job to be on the card", async () => ((await cardText())?.includes(`1 job is waiting Resume ${longJob.shortTitle} Next`) ? true : null), 10_000);
assert.equal(await page.evaluate(`${INPUT}.value`), "", "the input is empty again");
ok("the flag opens the card on its input, and a 3,500-character note is taken whole with Return", `${LONG.length} characters; on the card as "${longJob.shortTitle}"`);

// 3. The pick behind Auto, for one job. ------------------------------------------------------
const PICKED = "A run that I stop still shows as running for a minute";
await realClick("the input", INPUT);
await typeText(PICKED);
const chip = await realClick("the Auto chip", `document.querySelector(".glance-chip")`);
await page.waitFor('[role="menu"][aria-label="Agent for this job"]', 5_000);
const menuText = await text(`document.querySelector('[role="menu"]')`);
assert.match(menuText, /^Auto Best free agent Claude Sonnet 5\.5 · High Gemini 4 Hydrogen · High Codex Default · High$/, menuText);
await page.screenshot(path.join(SHOTS, "01-pick-1440-dark.png"));
await realClick("Gemini", within(`document.querySelector('[role="menu"]')`, "button", "Gemini"));
await until("the chip to say Gemini", async () => ((await text(`document.querySelector(".glance-chip")`))?.startsWith("Gemini") ? true : null), 5_000);
assert.equal(await page.evaluate(`${INPUT}.value`), PICKED, "the note is still in the input");
await realClick("the input", INPUT);
await page.press("Enter");
const pickedJob = await until("the picked note to be a job", queuedJob("A run that I stop"), 10_000);
const pickOf = (id) => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return JSON.parse(db.prepare("SELECT pick_json AS pick FROM findings WHERE id = ?").get(id)?.pick ?? "null");
  } finally {
    db.close();
  }
};
assert.equal(pickOf(pickedJob.id)?.agent, "antigravity", "the job keeps the picked agent");
assert.equal(pickOf(longJob.id), null, "the job before it stays on Auto");
await until("the chip to be back on Auto", async () => ((await text(`document.querySelector(".glance-chip")`))?.startsWith("Auto") ? true : null), 5_000);
ok("the chip picks Gemini for this one job, then goes back to Auto", `menu: ${menuText}; chip target ${chip.w}x${chip.h}`);

// 4. The same thing twice joins the open job. -------------------------------------------------
const queuedBefore = (await state()).findings.next.length;
await typeText(PICKED);
await page.press("Enter");
await until('the card to say "Already working on it"', async () => ((await cardText())?.includes("Already working on it") ? true : null), 5_000, 100);
await sleep(600);
assert.equal((await state()).findings.next.length, queuedBefore, "no second job was made");
const dupA = await addJob("Sidebar drawer header clips username badges slightly");
const dupRes = await api("POST", "/api/findings/friction", { note: "Sidebar drawer header clips username badges", route: "/thread" });
assert.deepEqual({ status: dupRes.status, joined: dupRes.json.joined, message: dupRes.json.message, id: dupRes.json.finding.id }, { status: 200, joined: true, message: "Already working on it", id: dupA.id });
await api("POST", `/api/findings/${dupA.id}/decline`);
ok('the same note twice joins the open job: "Already working on it"');

await shootAll("02-paused");
assert.ok((await cardText()).includes("Paused 2 jobs are waiting Resume"), await cardText());

// 5. Resume: both jobs start by themselves, each to its own ending. ---------------------------
const QUESTION = "Should the input shrink at once, or after a short pause?";
plan({
  when: [
    { has: "it must shrink back to one line", turnMs: 40_000, result: { outcome: "decision", question: QUESTION, body: "Both fit your note. At once feels faster; a pause avoids a jump while you still type.", notice: "It needs your call." } },
    { has: PICKED, turnMs: 1500, result: { outcome: "protected", paths: ["apps/server/src/autoRun/runner.ts"], body: "The run is marked stopped only after the agent's process is gone. The fix is in the runner's stop().", notice: "The fix is in the runner." } }
  ]
});
await openCard(VIEWS[0]);
const resume = await realClick("Resume", buttonText("Resume"));
await until("the hub to run again", async () => ((await state()).paused === false ? true : null), 10_000);
// The picked job ends first: its fix is in a protected place, so it waits for Luka.
const blocked = await until("the picked run to end", endedRunOf(pickedJob.id), 120_000, 500);
assert.deepEqual({ kind: blocked.end.kind, sentence: blocked.end.sentence, action: blocked.end.action }, { kind: "protected", sentence: "The fix is in the auto-runner itself, which a run may not change.", action: "fix" });
assert.equal(blocked.agent.family, "Gemini", "the picked agent ran it");
assert.equal(job(pickedJob.id).status, "needs-luka");
// The moment of the approved picture: one job running, one that needs Luka.
await until("the long job to be building", async () => {
  const g = (await state()).glance;
  return g.running[0]?.title === longJob.shortTitle && g.running[0].step === 0 && g.running[0].now !== "Getting ready" ? true : null;
}, 60_000);
await until("the running job to be the card's top", async () => {
  const t = await cardText();
  return t?.startsWith("Gemini 4 Hydrogen") && t.includes(`${longJob.shortTitle} `) && t.includes("Building Check Merge") && t.includes(`${pickedJob.shortTitle} The fix is in the auto-runner itself Fix`) ? true : null;
}, 10_000);
assert.equal(await pill(), "Auto-runs: Needs you", "the pill says the heaviest thing");
assert.equal((await limits("one job running, one needs Luka")).amber, 1, "one amber dot");
ok("Resume is one real press; the jobs start by themselves, and the card shows the running job over the one that needs Luka", `button ${resume.w}x${resume.h}; ${await cardText()}`);
await shootAll("03-running-and-needs-you");

const decided = await until("the decision run to end", endedRunOf(longJob.id), 120_000, 500);
assert.deepEqual({ status: decided.status, kind: decided.end.kind, sentence: decided.end.sentence, group: decided.end.group, action: decided.end.action }, { status: "held", kind: "decision", sentence: QUESTION, group: "needs-you", action: "answer" });
assert.deepEqual(decided.agent, { engine: "antigravity", family: "Gemini", model: "Gemini 4 Hydrogen", effort: "high" });
assert.deepEqual({ status: job(longJob.id).status, end: job(longJob.id).end, attempts: job(longJob.id).attempts }, { status: "needs-luka", end: "decision", attempts: 1 });
assert.ok(fs.readFileSync(path.join(stateDir, "auto-run", "runs", decided.id, "prompt.md"), "utf8").includes("it must shrink back to one line."), "the whole note reached the agent's prompt");
await openCard(VIEWS[0]);
await until("both to need Luka on the card", async () => {
  const t = await cardText();
  return t?.includes(`${pickedJob.shortTitle} The fix is in the auto-runner itself Fix`) && t.includes(`${longJob.shortTitle} ${QUESTION} Answer`) ? true : null;
}, 10_000);
assert.equal(await pill(), "Auto-runs: Needs you");
assert.equal((await limits("two need Luka")).amber, 2, "one amber dot per job that needs Luka");
ok("a decision and a fix in a protected place each end as one line with one button", await cardText());
await shootAll("04-needs-you");

// 6. A tap on a job opens its page. ------------------------------------------------------------
await openCard(VIEWS[0]);
await realClick("the job that needs an answer", within(CARD, ".glance-main", longJob.shortTitle));
await page.waitFor(`[data-job-page="${decided.id}"]`, 10_000);
assert.equal(await page.evaluate(`Boolean(${CARD})`), false, "the card closes when a job opens");
await settle();
const decisionPage = await pageLimits("a decision");
// Nobody named it yet: the card cuts Luka's words at 40 characters, the page has room for the whole sentence.
assert.equal(decisionPage.text, `The input box stays tall after I clear it Needs you ${QUESTION} Answer Details`);
assert.equal(decisionPage.amber, 1);
assert.equal(await placeholder(), "Your answer…");
assert.equal(await page.evaluate(`document.querySelectorAll("[data-message-id]").length`), 0, "the conversation is not on the page until Details");
await page.screenshot(path.join(SHOTS, "page-01-decision-1440-dark.png"));
await realClick("Details", `${PAGE}.querySelector(".job-details-toggle")`);
await until("Details to open", async () => ((await pageText())?.includes("Ran on A1, Gemini 4 Hydrogen, high") ? true : null), 5_000);
const details = await pageText();
assert.ok(details.includes(`Job F${longJob.id}`) && details.includes("You wrote The input box stays tall after I clear it."), details.slice(0, 600));
await until("the conversation to be under Details", () => page.evaluate(`document.querySelectorAll("main [data-message-id]").length > 1 || null`), 10_000);
assert.equal(await page.evaluate(`document.querySelector("main").scrollTop`), 0, "opening Details leaves the page where it was");
await page.screenshot(path.join(SHOTS, "page-02-details-1440-dark.png"));
await realClick("Details again", `${PAGE}.querySelector(".job-details-toggle")`);
assert.equal(await page.evaluate(`Boolean(document.querySelector("#job-details"))`), false);
ok("a tap on a job opens its page: the question, one button, and everything technical behind Details", decisionPage.text);

// Answer, from the card: the message box is ready, and the same conversation goes on. The run
// changed nothing, so its folder was cleaned up long ago: the hub brings it back.
const SECOND = "Should it also shrink while a file is attached?";
assert.equal(decided.hasWorktree, false, "the run's folder is gone before the answer");
const firstTurn = agyTurns().find((t) => t.cwd.includes(decided.id));
plan({ turnMs: 1500, result: { outcome: "decision", question: SECOND, body: "Files make the box taller on purpose.", notice: "One more question." } });
await openCard(VIEWS[0]);
await realClick("Answer", within(`${within(CARD, ".glance-row", longJob.shortTitle)}`, "button.glance-btn", "Answer"));
await page.waitFor(`[data-job-page="${decided.id}"]`, 10_000);
await until("the message box to have the focus", boxFocused, 5_000);
await typeText("At once, please.");
await page.press("Enter");
await until("the run to go on", async () => ((await state()).runs.find((r) => r.id === decided.id)?.status === "running" ? true : null), 10_000, 50);
await until("the page to show it running", async () => ((await pageText())?.includes("Stop Details") ? true : null), 10_000, 100);
const answered = await until("the answered run to end again", async () => {
  const r = (await state()).runs.find((x) => x.id === decided.id);
  return r && r.status !== "running" ? r : null;
}, 120_000, 500);
assert.deepEqual({ kind: answered.end.kind, sentence: answered.end.sentence }, { kind: "decision", sentence: SECOND });
const secondTurn = agyTurns().filter((t) => t.cwd.includes(decided.id)).at(-1);
assert.deepEqual({ cwd: secondTurn.cwd, conversation: secondTurn.conversation }, { cwd: firstTurn.cwd, conversation: "conv-rehearsal-1" }, "the same conversation in the same folder");
assert.ok(secondTurn.prompt.includes("At once, please."), "the agent got the answer");
await until("the page to show the new question", async () => ((await pageText())?.includes(SECOND) ? true : null), 10_000);
assert.equal(await page.evaluate(`${BOX}.value`), "", "the message box is empty again");
ok("Answer on the card opens the page with the message box ready, and the same conversation goes on in the folder it had", await pageText());

// 7. A third job needs Luka: the card shows two and counts the rest. --------------------------
plan({ result: { outcome: "cant-reproduce", body: "Opened and left the hub twenty times at 1440 and 390 px; the sidebar never flickered.", notice: "Could not make it happen." } });
const vague = await addJob("Sometimes the sidebar flickers when I come back to the hub");
await until("cant-reproduce: two self-started tries to settle", async () => (job(vague.id)?.status === "needs-luka" ? true : null), 120_000, 500);
const vagueRuns = (await state()).runs.filter((r) => r.finding?.id === vague.id && r.status !== "running").sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
assert.equal(vagueRuns.length, 2, `expected 2 self-started tries, got ${vagueRuns.length}`);
const [first, second] = vagueRuns;
assert.deepEqual({ kind: first.end.kind, sentence: first.end.sentence, group: first.end.group }, { kind: "second-opinion", sentence: "Gemini could not make it happen. Another agent tries.", group: "again" });
assert.ok(fs.readFileSync(path.join(stateDir, "auto-run", "runs", second.id, "prompt.md"), "utf8").includes("Earlier tries on this finding"), "the second try was told what the first one claimed");
assert.deepEqual({ kind: second.end.kind, sentence: second.end.sentence, action: second.end.action }, { kind: "cant-reproduce", sentence: "Gemini couldn't make it happen in two tries.", action: "add-detail" });
assert.deepEqual({ status: job(vague.id).status, end: job(vague.id).end, attempts: job(vague.id).attempts }, { status: "needs-luka", end: "cant-reproduce", attempts: 2 });
await openCard(VIEWS[0]);
const three = await limits("three need Luka");
assert.ok(three.text.includes("Gemini couldn't make it happen in two tries Add detail") && three.text.includes("1 more need you"), three.text);
assert.ok(!three.text.includes(pickedJob.shortTitle), "the one that has waited longest is folded away");
await page.screenshot(path.join(SHOTS, "05-more-need-you-1440-dark.png"));
await realClick("1 more need you", within(CARD, "button.glance-row", "1 more need you"));
await until("the third to unfold in place", async () => ((await cardText())?.includes(`${pickedJob.shortTitle} The fix is in the auto-runner itself Fix`) ? true : null), 5_000);
ok("a claim without proof gets a second try that knows about the first; three that need Luka show as two and a count", three.text);

// Fix, from the card: a normal thread with the diagnosis in its message box, nothing sent. ----
await realClick("Fix", within(`${within(CARD, ".glance-row", pickedJob.shortTitle)}`, "button.glance-btn", "Fix"));
await until("a thread with the diagnosis in its message box", async () => ((await page.evaluate(`${BOX}?.value ?? ""`)).includes("The fix is in the runner's stop().") ? true : null), 10_000);
const fixDraft = await page.evaluate(`${BOX}.value`);
assert.ok(fixDraft.includes(PICKED), `the draft has Luka's own words: ${fixDraft}`);
assert.equal(await page.evaluate(`Boolean(${PAGE})`), false, "it is a normal thread, not a job page");
await settle();
await page.screenshot(path.join(SHOTS, "page-03-fix-in-a-thread-1440-dark.png"));
const handed = await until("the job to leave Needs you", async () => {
  const s = await state();
  return s.glance.needsYou.concat(s.glance.otherNeeds ?? []).some((n) => n.jobId === pickedJob.id) ? null : s.runs.find((r) => r.id === blocked.id);
}, 10_000);
assert.equal(handed.end.kind, "handed-over");
const fixThread = (await api("GET", `/api/threads/${handed.handoff.threadId}`)).json;
assert.deepEqual({ messages: fixThread.messages.length, mode: fixThread.thread.mode, autoRunId: fixThread.thread.autoRunId ?? null }, { messages: 0, mode: "edit", autoRunId: null }, "nothing was sent; Luka does that");
await openCard(VIEWS[0]);
await realClick("the day", within(CARD, "button.glance-row", "Today"));
await realClick("the job in a thread", within(CARD, "button.glance-row", pickedJob.shortTitle));
await page.waitFor(`[data-job-page="${blocked.id}"]`, 10_000);
await settle();
const handedPage = await pageLimits("a job in a thread");
assert.ok(handedPage.text.includes("In a thread Gemini 4 Hydrogen") && handedPage.text.includes("Open the thread Details"), handedPage.text);
await realClick("Open the thread", pageAction("open-thread"));
await until("the same thread to open, with the draft still there", async () => ((await page.evaluate(`${BOX}?.value ?? ""`)) === fixDraft ? true : null), 10_000);
ok("Fix on the card starts a normal thread with the diagnosis ready to send; the job leaves Needs you and its page leads back there", handedPage.text);

// Add detail, from the card: the words go into the job, and it runs again by itself. ----------
plan({ result: { outcome: "decision", question: "Should the sidebar wait for the threads?", body: "It flickers when the threads arrive late.", notice: "It needs your call." } });
await openCard(VIEWS[0]);
await realClick("Add detail", within(`${within(CARD, ".glance-row", "Gemini couldn't make it happen")}`, "button.glance-btn", "Add detail"));
await page.waitFor(`[data-job-page="${second.id}"]`, 10_000);
await until("the message box to have the focus", boxFocused, 5_000);
assert.equal(await placeholder(), "Where did you see it?");
assert.match((await pageLimits("cannot reproduce")).text, /Needs you Gemini couldn't make it happen in two tries\. Say where you saw it and what you did just before\. Add detail Details$/);
await page.screenshot(path.join(SHOTS, "page-04-add-detail-1440-dark.png"));
await typeText("On the phone, when I come back after an hour.");
await page.press("Enter");
const detailed = await until("the job to run again by itself", endedRunOf(vague.id, [first.id, second.id]), 120_000, 500);
assert.equal(detailed.end.kind, "decision");
assert.ok(fs.readFileSync(path.join(stateDir, "auto-run", "runs", detailed.id, "prompt.md"), "utf8").includes("On the phone, when I come back after an hour."), "the next try read the detail");
await until("the old try's page to lead to the new one", async () => ((await pageText())?.includes("Tried again since") ? true : null), 10_000);
await realClick("Open the new try", pageAction("latest"));
await page.waitFor(`[data-job-page="${detailed.id}"]`, 10_000);
ok("Add detail puts Luka's words into the job, it runs again by itself, and the old page leads to the new try", await pageText());

// 8. Stop on the job's page, and Try again there. ---------------------------------------------
plan({ turnMs: 120_000 });
const broken = await addJob("The retry link in the sync banner does nothing");
const going = await until("the job to be building", async () => (await state()).runs.find((r) => r.finding?.id === broken.id && r.status === "running" && r.phase === "building") ?? null, 60_000);
await openCard(VIEWS[0]);
await until("the running job to be on the card", async () => ((await cardText())?.includes(broken.shortTitle ?? "The retry link") ? true : null), 10_000);
await limits("a job running while three need Luka");
await realClick("the running job", `document.querySelector(".glance-open")`);
await page.waitFor(`[data-job-page="${going.id}"]`, 10_000);
await settle();
const runningPage = await pageLimits("a running job");
assert.match(runningPage.text, /Gemini 4 Hydrogen · (now|\d+ min) .+ Building Check Merge Stop Details$/);
await page.screenshot(path.join(SHOTS, "page-05-running-1440-dark.png"));
await realClick("Stop", pageAction("stop"));
const stopped = await until("the run to stop", async () => {
  const r = (await state()).runs.find((x) => x.id === going.id);
  return r && r.status !== "running" ? r : null;
}, 60_000);
assert.deepEqual({ status: stopped.status, kind: stopped.end.kind, sentence: stopped.end.sentence, action: stopped.end.action }, { status: "stopped", kind: "stopped", sentence: "Stopped", action: "try-again" });
assert.deepEqual({ status: job(broken.id).status, end: job(broken.id).end }, { status: "needs-luka", end: "stopped" });
plan({ result: { outcome: "decision", question: "Should the link retry at once?", body: "It can retry at once or after the banner closes.", notice: "It needs your call." } });
await sleep(6000);
assert.equal((await state()).runs.filter((r) => r.finding?.id === broken.id).length, 1, "a stopped job does not start again by itself");
assert.ok(!(await state()).glance.needsYou.some((n) => n.jobId === broken.id), "a job Luka stopped himself is not in Needs you");
assert.match((await pageLimits("a stopped job")).text, /Stopped Gemini 4 Hydrogen · (under 1|\d+) min Try again Details$/);
await realClick("Try again", pageAction("try-again"));
const again = await until("the job to run again and end", endedRunOf(broken.id, [going.id]), 120_000, 500);
assert.equal(again.end.kind, "decision");
assert.equal(job(broken.id).attempts, 1, "the count started over");
ok("Stop on the job's page parks the job; Try again there starts it with a fresh count", `${stopped.end.sentence}; then: ${again.end.sentence}`);

// 9. "Queue as Auto Run" on a message opens the card with the input filled. -------------------
await api("PUT", "/api/auto-runs/pause", { paused: true });
await fresh(VIEWS[0], `${base}/`);
await page.clickText("Metronome click sound");
await page.waitFor('textarea[aria-label="Message"]', 10_000);
const hover = await page.evaluate(`(() => { const b = [...document.querySelectorAll('button[aria-label="More actions"]')].pop(); if (!b) return null; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
assert.ok(hover, "a message has a More menu");
await page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: hover.x, y: hover.y, button: "none", buttons: 0 });
await realClick("More actions", `[...document.querySelectorAll('button[aria-label="More actions"]')].pop()`);
await realClick("Queue as Auto Run", `[...document.querySelectorAll(".menu button")].find((b) => b.textContent.trim().toLowerCase() === "queue as auto run")`);
await page.waitFor(".glance-card", 5_000);
await until("the input to have the focus", inputFocused, 5_000);
const seeded = await page.evaluate(`${INPUT}.value`);
assert.ok(seeded.length > 10 && seeded.length <= 280, `the input holds the message's first lines: "${seeded}"`);
await page.press("Enter");
const fromThread = await until("the message to be a job", async () => (await state()).findings.next.find((f) => f.id > broken.id) ?? null, 10_000);
assert.match(evidence(fromThread.id), /From thread \S+, message \S+/, "the job names the thread and the message it came from");
await api("POST", `/api/findings/${fromThread.id}/decline`);
ok('"Queue as Auto Run" opens the card with the input filled from the message', `"${seeded.slice(0, 80)}"`);

// 10. "Already fixed", with a real test on a real fix, and nobody to check the test. ----------
const stale = await addJob("Thread titles run one character too long in the sidebar");
const TEST = "apps/server/test/rehearsalTitleLimit.test.ts";
plan({
  test: {
    path: TEST,
    message: "test(server): thread titles stop at 47 characters",
    content: [
      'import { describe, expect, it } from "vitest";',
      'import { THREAD_TITLE_MAX, fallbackThreadTitle } from "../src/threadNaming.js";',
      "",
      'describe("thread title limit", () => {',
      '  it("is 47 characters", () => {',
      '    expect(THREAD_TITLE_MAX, "title limit").toBe(47);',
      "  });",
      '  it("still names an empty thread", () => {',
      '    expect(fallbackThreadTitle("")).toBe("New thread");',
      "  });",
      "});",
      ""
    ].join("\n")
  },
  proof: {
    invariant: "A thread title stops at 47 characters.",
    files: [TEST],
    failing: [{ file: TEST, name: "thread title limit > is 47 characters", failureText: "expected 48 to be 47" }],
    controls: [{ file: TEST, name: "thread title limit > still names an empty thread" }]
  },
  result: { outcome: "already-fixed", fixedBy: FIX, body: "The limit is 47 since the last fix on main.", notice: "Already fixed on main." }
});
const claimed = await runJob(stale.id, "already fixed", 600_000);
// The runner's half of the proof held on real git and a real test run: red before the fix, green on main.
assert.equal(claimed.proof?.status, "proved", `the test failed before the fix and passes on main: ${JSON.stringify(claimed.proof)}`);
assert.equal(claimed.proof.base, FIX_PARENT, "the test ran on the commit before the named fix");
// Nobody could check the test against Luka's words, so it does not count as fixed.
assert.deepEqual({ kind: claimed.end.kind, sentence: claimed.end.sentence }, { kind: "second-opinion", sentence: "Gemini says it is already fixed but could not prove it. Another agent checks." });
assert.match(claimed.end.detail ?? "", /Not proven: the check of the test did not run/);
assert.deepEqual({ status: job(stale.id).status, end: job(stale.id).end }, { status: "queued", end: "second-opinion" });
assert.equal(sh("git", ["ls-remote", "--heads", ORIGIN]).split("\n").length, 1, "nothing was pushed to the scratch origin");
ok('"already fixed" ran its test on the commit before the fix and on main, and still did not count without a second reader', claimed.end.detail);

// 11. No result file: a try that broke. -------------------------------------------------------
const flaky = await addJob("The sync banner stays after the sync is done");
plan({});
const crashed = await runJob(flaky.id, "no result file");
assert.deepEqual({ status: crashed.status, kind: crashed.end.kind, sentence: crashed.end.sentence }, { status: "failed", kind: "retry", sentence: "The agent left no usable result. Another try starts by itself." });
assert.deepEqual({ status: job(flaky.id).status, attempts: job(flaky.id).attempts }, { status: "queued", attempts: 1 });
ok("a try that left no result goes back to the queue as one counted try", crashed.end.sentence);

// 12. The hub is killed in the middle of a run. -----------------------------------------------
plan({ turnMs: 120_000 });
const live = await api("POST", "/api/auto-runs/start", { accounts: [1], findingId: flaky.id });
assert.equal(live.status, 202, live.text.slice(0, 300));
const liveId = live.json.runs[0].id;
await until("the run to be building", async () => ((await state()).runs.find((r) => r.id === liveId)?.phase === "building" ? true : null), 60_000);
assert.equal(job(flaky.id).attempts, 2);
assert.equal(ghCalls().some((c) => c.args[0] === "pr" && (c.args[1] === "create" || c.args[1] === "merge")), false, "no pull request was opened or merged so far");
hub.kill("SIGKILL");
await until("the hub to be gone", async () => hub.exitCode !== null || hub.signalCode !== null, 10_000);
// While the scratch hub is down: its first run is marked as merged, so Undo has something to
// offer. A real merge needs GitHub; this is the scratch hub's own ledger and database.
{
  const file = path.join(stateDir, "auto-run", "ledger.json");
  const led = JSON.parse(fs.readFileSync(file, "utf8"));
  const rec = led.runs.find((r) => r.id === decided.id);
  assert.ok(rec, "the first run is in the scratch ledger");
  Object.assign(rec, { status: "merged", mergeCommit: FIX, prUrl: "https://github.com/kljajic-luka/luka-hub/pull/999", finishedAt: new Date().toISOString(), end: { kind: "merged", sentence: "Fixed and merged" }, line: "The input box shrinks back after clearing" });
  delete rec.reasons;
  delete rec.worktree;
  // Two runs left a pull request for Luka, and one proved its job was fixed already.
  for (const [id, number, line] of [[again.id, 998, "The retry link works"], [detailed.id, 997, "The sidebar waits for the threads"]]) {
    const r = led.runs.find((x) => x.id === id);
    Object.assign(r, { status: "ready", prUrl: addPr(number, "SUCCESS"), line, end: { kind: "pr-open", sentence: "The review could not run, so the change waits for your look." } });
  }
  Object.assign(led.runs.find((r) => r.id === claimed.id), { status: "held", end: { kind: "already-fixed", sentence: "Already fixed in #999", fixedBy: "#999" }, line: "Thread titles stop in time" });
  fs.writeFileSync(file, `${JSON.stringify(led, null, 2)}\n`);
  const db = new DatabaseSync(dbPath);
  try {
    const set = db.prepare("UPDATE findings SET status = ?, job_end = ?, outcome = ?, last_run_id = ?, updated_at = ? WHERE id = ?");
    const at = new Date().toISOString();
    set.run("resolved", "merged", null, decided.id, at, longJob.id);
    set.run("resolved", "already-fixed", null, claimed.id, at, stale.id);
    set.run("needs-luka", "pr-open", "The review could not run", again.id, at, broken.id);
    set.run("needs-luka", "pr-open", "The review could not run", detailed.id, at, vague.id);
  } finally {
    db.close();
  }
}
plan({});
await startHub();
const cut = await until("the run to be settled after the restart", async () => {
  const r = (await state()).runs.find((x) => x.id === liveId);
  return r && r.status !== "running" ? r : null;
}, 60_000);
assert.deepEqual({ kind: cut.end.kind, sentence: cut.end.sentence, group: cut.end.group }, { kind: "interrupted", sentence: "The hub restarted. It runs again by itself.", group: "again" });
assert.deepEqual({ status: job(flaky.id).status, attempts: job(flaky.id).attempts, claimRunId: job(flaky.id).claimRunId }, { status: "queued", attempts: 1, claimRunId: null }, "the job is back in the queue and the cut try does not count");
assert.equal((await state()).paused, true, "Pause holds over a restart");
ok("a hub killed mid-run gives the job back without counting the try, and stays paused", cut.end.sentence);

// 13. A finished job folds into its day; its page holds Undo, which asks once. ----------------
await openCard(VIEWS[0]);
const day = await limits("a day with two fixed jobs");
assert.ok(day.text.includes("2 fixed today"), day.text);
assert.equal(await pill(), "Auto-runs: Needs you");
await realClick("2 fixed today", within(CARD, "button.glance-row", "2 fixed today"));
await until("the day to unfold to one line per job", async () => ((await cardText())?.includes("The input box shrinks back after clearing") ? true : null), 5_000);
await page.screenshot(path.join(SHOTS, "06-day-unfolded-1440-dark.png"));
await realClick("the fixed job", within(CARD, "button.glance-row", "The input box shrinks back after clearing"));
await page.waitFor(`[data-job-page="${decided.id}"]`, 10_000);
await settle();
const mergedPage = await pageLimits("a merged job");
assert.match(mergedPage.text, /^The input box shrinks back after clearing Merged Gemini 4 Hydrogen · .+ Undo Details$/);
await realClick("Undo", pageAction("undo"));
await until("Undo to ask once", async () => ((await pageText())?.includes("Undo it?") ? true : null), 3_000);
assert.equal((await state()).runs.find((r) => r.id === decided.id).revert ?? null, null, "the first press undoes nothing");
await page.screenshot(path.join(SHOTS, "07-undo-asks-1440-dark.png"));
await realClick("Undo it?", pageAction("undo"));
const undo = await until("the hub to take the Undo", async () => (await state()).runs.find((r) => r.id === decided.id)?.revert ?? null, 30_000);
ok("Undo is on the job's page, asks once in the same button, and reaches the hub", `on a run marked merged in the scratch ledger; the hub took the Undo (revert ${undo.status}); a real revert needs GitHub`);

// What Luka types on a finished job becomes a new job that knows which one it follows.
assert.equal(await placeholder(), "Ask or change something…");
const beforeFollow = (await state()).findings.next.map((f) => f.id);
await realClick("the message box", BOX);
await typeText("Make it a little smoother.");
await page.press("Enter");
const follow = await until("the message to be a new job", async () => (await state()).findings.next.find((f) => !beforeFollow.includes(f.id)) ?? null, 10_000);
assert.match(evidence(follow.id), /Luka: Make it a little smoother\.\nFollow-up to a finished job: "The input box shrinks back after clearing"/);
assert.equal(await page.evaluate(`${BOX}.value`), "", "the message box is empty again");
await api("POST", `/api/findings/${follow.id}/decline`);
ok("a message on a finished job becomes a new job that knows the fix it follows", evidence(follow.id).split("\n")[1]);

// Still happens: the one page with a number on it. ---------------------------------------------
await openCard(VIEWS[0]);
await realClick("2 fixed today", within(CARD, "button.glance-row", "2 fixed today"));
await realClick("the job that was fixed already", within(CARD, "button.glance-row", "Thread titles stop in time"));
await page.waitFor(`[data-job-page="${claimed.id}"]`, 10_000);
await settle();
const alreadyPage = await pageLimits("already fixed", "#999");
assert.equal(alreadyPage.text, "Thread titles stop in time Already fixed in #999 The test for it failed before #999 and passes now, so nothing was changed. Still happens Details");
await page.screenshot(path.join(SHOTS, "page-06-already-fixed-1440-dark.png"));
await realClick("Still happens", pageAction("still-happens"));
await until("the job to be in line again", async () => (job(stale.id).status === "queued" ? true : null), 10_000);
assert.match(evidence(stale.id), /Luka: It still happens\.\nAn earlier run said this was already fixed in #999\./);
await until("the page to say so", async () => ((await pageText())?.includes("In line") ? true : null), 10_000);
await api("POST", `/api/findings/${stale.id}/decline`);
ok("Still happens puts the job back in line, and the next agent knows the claim was wrong", alreadyPage.text);

// Merge and Close on a pull request that waits. -------------------------------------------------
await openCard(VIEWS[0]);
await realClick("Look", within(`${within(CARD, ".glance-row", "The retry link")}`, "button.glance-btn", "Look"));
await page.waitFor(`[data-job-page="${again.id}"]`, 10_000);
await settle();
assert.match((await pageLimits("a pull request that waits")).text, /Needs you The retry link works\. The review could not run, so the change waits for your look\. .*Merge Close Details$/);
await page.screenshot(path.join(SHOTS, "page-07-waits-1440-dark.png"));
await realClick("Merge", pageAction("merge"));
await until("the page to say Merged", async () => ((await pageText())?.startsWith("The retry link works Merged") ? true : null), 20_000);
assert.deepEqual({ status: job(broken.id).status, end: job(broken.id).end }, { status: "resolved", end: "merged" });
const mergeCall = ghCalls().find((c) => c.args[1] === "merge");
assert.deepEqual(mergeCall.args.slice(3), ["--squash", "--delete-branch", "--match-head-commit", "998abc"], "only the head the gate looked at is merged");
await openCard(VIEWS[0]);
await realClick("Look", within(`${within(CARD, ".glance-row", "Sometimes the sidebar")}`, "button.glance-btn", "Look"));
await page.waitFor(`[data-job-page="${detailed.id}"]`, 10_000);
await realClick("Close", pageAction("close"));
await until("Close to ask once", async () => ((await pageText())?.includes("Close it?") ? true : null), 3_000);
assert.equal(ghCalls().some((c) => c.args[1] === "close"), false, "the first press closes nothing");
await realClick("Close it?", pageAction("close"));
await until("the page to say Closed", async () => ((await pageText())?.includes("Closed Gemini 4 Hydrogen") ? true : null), 20_000);
assert.deepEqual({ status: job(vague.id).status, end: job(vague.id).end }, { status: "needs-luka", end: "closed" });
ok("Look opens the waiting change; Merge merges exactly the head the gate checked, and Close asks once", mergeCall.args.join(" "));

// 14. The phone: the pill opens a bottom sheet with the same card. ----------------------------
await fresh(VIEWS[2], `${base}/`);
const phonePill = await realClick("the pill on the phone", `document.querySelector(".glance-pill")`);
await page.waitFor(".glance-sheet", 5_000);
await settle();
const sheet = await limits("the phone sheet");
const sheetBox = await page.evaluate(`(() => { const r = ${CARD}.getBoundingClientRect(); return { left: r.left, right: Math.round(r.right), bottom: Math.round(r.bottom), h: window.innerHeight }; })()`);
assert.deepEqual({ left: sheetBox.left, right: sheetBox.right, bottom: sheetBox.bottom }, { left: 0, right: 390, bottom: sheetBox.h }, "the sheet is the full width, at the bottom");
const phoneResume = await realClick("Resume on the phone", buttonText("Resume"));
assert.ok(phonePill.h >= 44 && phoneResume.h >= 44, `44-point targets on the phone: pill ${phonePill.w}x${phonePill.h}, Resume ${phoneResume.w}x${phoneResume.h}`);
await until("the hub to run again", async () => ((await state()).paused === false ? true : null), 10_000);
await api("PUT", "/api/auto-runs/pause", { paused: true });
await until("every run to end", async () => ((await state()).runs.some((r) => r.status === "running") ? null : true), 180_000, 1000);
ok("on the phone the pill opens a bottom sheet, and Resume is a 44-point press", `${sheet.words} words, ${sheet.pressables.length} to press, ${sheet.width}x${sheet.height}`);

// The job page on the phone: the back arrow leads Home, and every press is 44 points. -----------
await openCard(VIEWS[2]);
await realClick("the day on the phone", within(CARD, "button.glance-row", "fixed today"));
await realClick("a fixed job on the phone", within(CARD, "button.glance-row", "The retry link works"));
await page.waitFor(`[data-job-page="${again.id}"]`, 10_000);
await settle();
await pageLimits("a merged job on the phone");
await page.screenshot(path.join(SHOTS, "page-08-merged-390-dark.png"));
const phoneDetails = await realClick("Details on the phone", `${PAGE}.querySelector(".job-details-toggle")`);
const back = await realClick("Back", button("Back"));
await until("Home", () => page.evaluate(`!${PAGE} || null`), 5_000);
assert.ok(phoneDetails.h >= 44 && back.h >= 44 && back.w >= 44, `44-point targets: Details ${phoneDetails.w}x${phoneDetails.h}, Back ${back.w}x${back.h}`);
ok("on the phone a job's page has a back arrow that leads Home", `Details ${phoneDetails.w}x${phoneDetails.h}, Back ${back.w}x${back.h}`);

// 15. The card with all of it, in the four views. ---------------------------------------------
await shootAll("08-all");
const last = await state();
for (const r of last.runs) assert.ok(r.end || r.status === "running", `every run has an ending: ${r.id}`);
const prCalls = ghCalls().filter((c) => c.args[0] === "pr" && (c.args[1] === "create" || c.args[1] === "merge"));
assert.deepEqual(prCalls.filter((c) => c.args[1] === "merge").map((c) => c.args[2].split("/").at(-1)), ["998"], "the only merge is the one Luka pressed");
ok("the card holds its limits in every state, at 1440 and 390 px, dark and light", `${measured.length} measurements, at most ${Math.max(...measured.map((m) => m.words))} words and ${Math.max(...measured.map((m) => m.pressables))} things to press`);

const errors = { console: page.errors?.length ?? 0, http: page.httpErrors?.length ?? 0 };
log("page errors:", JSON.stringify(page.errors ?? []), JSON.stringify(page.httpErrors ?? []));
fs.writeFileSync(path.join(SHOTS, "rehearsal.json"), JSON.stringify({ at: new Date().toISOString(), results, errors, measured }, null, 2));
console.log("\n==== rehearsal ====");
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}${r.detail ? `: ${r.detail}` : ""}`);
const code = results.every((r) => r.ok) ? 0 : 1;
stop();
await sleep(1500);
if (keep) console.log(`scratch hub kept in ${SCR}`);
else fs.rmSync(SCR, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
process.exit(code);
