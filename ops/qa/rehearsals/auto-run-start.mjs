#!/usr/bin/env node
/* global console, fetch, process, setTimeout */
/**
 * Rehearsal of the auto-run Start (agents plan, slice a; ADR 0057) on a scratch hub.
 *
 *   node ops/qa/rehearsals/auto-run-start.mjs [--out DIR] [--keep]
 *
 * The scratch hub is a clone of this checkout's HEAD with a local bare origin and its own
 * `.hub`, in a temp folder that is deleted at the end (`--keep` leaves it). Every Start is
 * a dry run (`AUTO_RUN_FORCE_DRY_RUN=on`), `agy` is a stub and `claude` is absent, so no
 * model, no GitHub and no network are used, and the live hub and its kill switch are never
 * touched. Headless Chrome presses every new control with real mouse events: Run next, Run
 * on one finding, Resume, Resume anyway, Open Usage, Add a finding, Queue as Auto Run.
 * "Raise the cap" is not pressed: a dry run never counts against the cap.
 *
 * Screenshots (1440 and 390 px, dark and light) and `rehearsal.json` go to --out, by
 * default qa-gallery/auto-run-start-truth/rehearsal. Exits 1 when a step fails.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { seedDatabase, seedProjectRepo } from "../fixtures.mjs";
import { ROOT, ensureBuild } from "../hub.mjs";

const argv = process.argv.slice(2);
const keep = argv.includes("--keep");
const outAt = argv.indexOf("--out");
const SHOTS = path.resolve(outAt >= 0 ? argv[outAt + 1] : path.join(ROOT, "qa-gallery", "auto-run-start-truth", "rehearsal"));
const SCR = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-rehearsal-"));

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
const ORIGIN = path.join(SCR, "origin.git");
const HUB = path.join(SCR, "hub");
sh("git", ["init", "-q", "--bare", "-b", "main", ORIGIN]);
sh("git", ["push", "-q", ORIGIN, "HEAD:refs/heads/main"], ROOT);
sh("git", ["clone", "-q", ORIGIN, HUB]);
sh("git", ["config", "user.name", "QA Kit"], HUB);
sh("git", ["config", "user.email", "qa@example.invalid"], HUB);
sh("cp", ["-c", "-R", path.join(ROOT, "node_modules"), path.join(HUB, "node_modules")]);
log("scratch hub repo at", HUB, "main =", sh("git", ["rev-parse", "--short", "origin/main"], HUB));

// The data folder is the scratch clone's own, never the live hub's.
assert.ok(!HUB.startsWith(ROOT), "the scratch hub is outside this checkout");
const stateDir = path.join(HUB, ".hub");
fs.mkdirSync(path.join(stateDir, "auto-run"), { recursive: true });
const repo = seedProjectRepo(path.join(SCR, "projects", "rhythm"));
const dbPath = path.join(stateDir, "hub.sqlite");
await seedDatabase(ROOT, dbPath, repo);
// A1 is signed in; A3 has an email on file and no account folder (not signed in).
fs.mkdirSync(path.join(stateDir, "agy-accounts", "1"), { recursive: true });
fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { 1: "luka.a1@example.com", 3: "luka.a3@example.com" } }, null, 2));
const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
// Claude: 12% left of its 5-hour window. A1: paused at a quota wall.
fs.writeFileSync(
  path.join(stateDir, "claude-usage.json"),
  JSON.stringify({ observedAt: new Date().toISOString(), windows: [{ window: "5h", usedFraction: 0.88, resetsAt: inHours(3), status: "allowed_warning" }, { window: "week", usedFraction: 0.4, resetsAt: inHours(90) }] })
);
fs.writeFileSync(path.join(stateDir, "auto-run", "ledger.json"), JSON.stringify({ runs: [], pausedUntil: { 1: inHours(3) }, pauseReasons: { 1: "quota" }, settings: {} }));
assert.equal(fs.existsSync(path.join(stateDir, "auto-run", "STOP")), false, "the scratch hub starts with its kill switch off");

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
const hub = spawn(process.execPath, [path.join(ROOT, "apps/server/dist/index.js")], {
  cwd: HUB,
  stdio: ["ignore", logFd, logFd],
  env: {
    PATH: process.env.PATH,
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
    CLAUDE_CONFIG_DIR: path.join(SCR, ".claude-personal"),
    WHISPER_SERVER_BIN: "/usr/bin/false",
    HUB_RETRO: "off",
    HUB_MORNING_BRIEF: "false",
    HUB_SELF_UPDATE: "off",
    PERSONAL_GIT_NAME: "QA Kit",
    PERSONAL_GIT_EMAIL: "qa@example.invalid",
    AUTO_RUN_FORCE_DRY_RUN: "on"
  }
});
fs.mkdirSync(path.join(SCR, "brain"), { recursive: true });
let chrome = null;
let browser = null;
const stop = () => {
  try {
    browser?.close();
  } catch {
    // Already closed.
  }
  chrome?.kill("SIGKILL");
  hub.kill("SIGTERM");
};
process.on("exit", () => {
  stop();
  if (!keep) fs.rmSync(SCR, { recursive: true, force: true });
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));

for (let i = 0; ; i += 1) {
  if (hub.exitCode !== null) throw new Error(`the scratch hub exited: ${fs.readFileSync(hubLog, "utf8").slice(-1500)}`);
  try {
    if ((await fetch(`${base}/api/health`)).ok) break;
  } catch {
    // Not up yet.
  }
  if (i > 200) throw new Error("the scratch hub did not come up");
  await sleep(200);
}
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

const s0 = await state();
assert.equal(s0.enabled, true);
assert.equal(s0.killSwitch, false);
assert.equal(s0.dryRunOnly, true, "the scratch hub forces dry runs");
ok("scratch hub: kill switch off, dry runs only", `seats ${s0.accounts.map((a) => `${a.label}${a.signedIn ? "" : " (signed out)"}`).join(", ")}`);

for (const note of ["The Resume button is hidden after coming back to a thread", "The usage pill overlaps the title at 390 px", "The retry link in the sync banner does nothing"]) {
  const res = await api("POST", "/api/findings/friction", { note, route: "/", view: "Home", width: 1440, theme: "dark" });
  assert.equal(res.status, 201, res.text);
}

// ---- The browser -----------------------------------------------------------------------

const chromeBin = findChrome();
assert.ok(chromeBin, "Chrome is installed");
const { wsUrl } = await launchChrome(chromeBin, path.join(SCR, "chrome"), { onSpawn: (c) => (chrome = c) });
browser = await connect(wsUrl);
let page = null;
// Times a click to the first check row, inside the page.
const TIMER = `(() => {
  const t = (window.__start = { click: null, first: null, firstOk: null });
  document.addEventListener("click", (e) => { if (e.isTrusted && e.target.closest && e.target.closest("button")) { t.click = performance.now(); t.first = null; t.firstOk = null; } }, true);
  const look = () => {
    if (t.click === null) return;
    if (t.first === null && document.querySelector("[data-step]")) t.first = performance.now();
    if (t.firstOk === null && document.querySelector('[data-step="kill_switch"][data-status="ok"]')) t.firstOk = performance.now();
  };
  const arm = () => new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true, attributes: true });
  if (document.documentElement) arm(); else document.addEventListener("DOMContentLoaded", arm);
})()`;
/** A fresh tab per load, as the QA kit does: a reused tab stalls on its open event stream. */
const fresh = async (v, url) => {
  const old = page;
  page = await browser.page();
  await page.addInitScript(TIMER);
  const mobile = v.width < 700;
  await page.setViewport({ width: v.width, height: mobile ? 844 : 900, mobile, scale: mobile ? 2 : 1 });
  await page.setMedia({ theme: v.theme, reducedMotion: false });
  await page.goto(url);
  if (old) await old.close();
};

const VIEWS = [
  { width: 1440, theme: "dark" },
  { width: 1440, theme: "light" },
  { width: 390, theme: "dark" },
  { width: 390, theme: "light" }
];
let current = VIEWS[0];
const view = async (v) => {
  current = v;
};
const openSheet = async () => {
  await fresh(current, `${base}/?autoRuns=1`);
  await page.waitFor('section[aria-label="Queue"]', 15_000);
  await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
  await sleep(500);
};
const shot = async (name, v) => {
  const file = path.join(SHOTS, `${name}-${v.width}-${v.theme}.png`);
  await page.screenshot(file);
  return file;
};
/** The same server state in all four views (each a fresh load of the sheet). */
const shootAll = async (name, before) => {
  for (const v of VIEWS) {
    await view(v);
    await openSheet();
    if (before) await before(v);
    await shot(name, v);
  }
  await view(VIEWS[0]);
  await openSheet();
};
/** A real mouse press and release on the centre of the element `js` evaluates to. */
const realClick = async (what, js) => {
  await until(`${what} to be there`, () => page.evaluate(`(() => { const el = ${js}; if (!el) return null; el.scrollIntoView({ block: "center" }); return true; })()`), 10_000);
  await sleep(350);
  const r = await until(`${what} to be there`, () =>
    page.evaluate(`(() => { const el = ${js}; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height), disabled: el.disabled === true, hit: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el || el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }; })()`)
  , 10_000);
  assert.equal(r.disabled, false, `${what} is disabled`);
  assert.equal(r.hit, true, `${what} is covered by something else`);
  await page.mouseDown(r.x, r.y);
  await page.mouseUp(r.x, r.y);
  return r;
};
const button = (label) => `[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(label)} && b.getBoundingClientRect().width > 0)`;
const buttonText = (scope, text) => `[...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((b) => b.textContent.trim() === ${JSON.stringify(text)} && b.getBoundingClientRect().width > 0)`;
const RUN_NEXT = button("Run next: start one run on the top finding");
const reasons = () => page.evaluate(`[...document.querySelectorAll("[data-reason]")].map((li) => ({ key: li.getAttribute("data-reason"), text: li.querySelector("p, span")?.textContent.trim() ?? li.textContent.trim(), action: li.querySelector("button")?.textContent.trim() ?? null }))`);
const timing = async () => {
  const t = await until("the first check to show", () => page.evaluate("window.__start.first !== null ? window.__start : null"), 5_000, 20).catch(async (err) => {
    await page.screenshot(path.join(SHOTS, "fail.png"));
    log("no first check:", JSON.stringify(await page.evaluate("window.__start")), "| state.start:", JSON.stringify((await state()).start));
    throw err;
  });
  return { firstCheckMs: Math.round(t.first - t.click) };
};
const settled = () => until("the start to end", async () => ((await state()).start?.status === "done" ? true : null), 60_000);

const timings = [];
const clickStart = async (what, js, name) => {
  await realClick(what, js);
  const t = await timing();
  timings.push({ click: name, ...t });
  assert.ok(t.firstCheckMs <= 300, `${name}: the first check showed after ${t.firstCheckMs} ms`);
  return t;
};

// 1. No seat is free: Claude is low, A1 hit its limit, A3 is signed out. ------------------
await view(VIEWS[0]);
await openSheet();
const seatLine = await page.evaluate(`document.querySelector('section[aria-label="Queue"] p + p')?.textContent`);
log("queue says:", await page.evaluate(`document.querySelector('section[aria-label="Queue"] p')?.textContent`), "|", seatLine);
assert.match(seatLine ?? "", /No seat is free/);
await shootAll("01-queue-no-seat-free");

let t = await clickStart("Run next", RUN_NEXT, "Run next (no seat free)");
await shot("02a-checking", VIEWS[0]);
await settled();
await sleep(400);
let lines = await reasons();
log("reasons:", JSON.stringify(lines));
const byKey = (k) => lines.find((l) => l.key === k);
assert.match(byKey("low_quota:9")?.text ?? "", /^Claude has 12% left of its 5-hour window and a run needs 40%\. It resets at /);
assert.equal(byKey("low_quota:9").action, null);
assert.match(byKey("paused_for_quota:1")?.text ?? "", /^A1 hit its limit\. It resets at /);
assert.equal(byKey("paused_for_quota:1").action, "Resume anyway");
assert.equal(byKey("not_signed_in:3")?.text, "A3 is not signed in.");
assert.equal(byKey("not_signed_in:3").action, "Open Usage");
assert.deepEqual((await state()).start.runIds, []);
ok("Run next with no seat free ends in three reasons", `first check after ${t.firstCheckMs} ms; ${lines.map((l) => `${l.text}${l.action ? ` [${l.action}]` : ""}`).join(" | ")}`);
await shootAll("02-reasons-low-quota-paused-signed-out");

// 2. Resume anyway (quota pause). ----------------------------------------------------------
await realClick("Resume anyway", buttonText('[data-reason="paused_for_quota:1"]', "Resume anyway"));
await until("A1 to resume", async () => ((await state()).accounts.find((a) => a.slot === 1).pausedUntil ? null : true));
await until("the A1 reason to leave", async () => ((await reasons()).some((l) => l.key === "paused_for_quota:1") ? null : true), 5_000);
ok("Resume anyway resumes A1 and its reason leaves", `next seat: ${JSON.stringify((await state()).nextSeat)}`);

// 3. Open Usage (A3 is signed out). --------------------------------------------------------
await realClick("Open Usage", buttonText('[data-reason="not_signed_in:3"]', "Open Usage"));
await sleep(700);
const usageOpen = await page.evaluate(`(() => { const sheetOpen = Boolean(document.querySelector('section[aria-label="Queue"]')); const pop = document.querySelector("[data-radix-popper-content-wrapper]"); return { sheetOpen, popover: pop ? pop.textContent.slice(0, 160) : null }; })()`);
log("after Open Usage:", JSON.stringify(usageOpen));
assert.equal(usageOpen.sheetOpen, false, "the sheet closed");
assert.ok(usageOpen.popover, "the Usage popover is open");
await shot("03-open-usage", VIEWS[0]);
ok("Open Usage closes the sheet and opens the Usage popover");

// 4. Pause A1 by hand, Run next, Resume. ---------------------------------------------------
await openSheet();
await realClick("Pause A1", button("Pause A1 for 24 hours"));
await until("A1 to pause", async () => ((await state()).accounts.find((a) => a.slot === 1).pauseReason === "luka" ? true : null));
t = await clickStart("Run next", RUN_NEXT, "Run next (A1 paused by Luka)");
await settled();
await sleep(400);
lines = await reasons();
log("reasons:", JSON.stringify(lines));
assert.match(byKey("paused_by_luka:1")?.text ?? "", /^A1 is paused until /);
assert.equal(byKey("paused_by_luka:1").action, "Resume");
ok("A seat Luka paused has its own line and Resume", `first check after ${t.firstCheckMs} ms; ${byKey("paused_by_luka:1").text}`);
await shootAll("04-reasons-paused-by-luka");
await realClick("Resume", buttonText('[data-reason="paused_by_luka:1"]', "Resume"));
await until("A1 to resume", async () => ((await state()).accounts.find((a) => a.slot === 1).pausedUntil ? null : true));
await until("the pause reason to leave", async () => ((await reasons()).some((l) => l.key === "paused_by_luka:1") ? null : true), 5_000);
ok("Resume in the start panel resumes A1 and its reason leaves");

// 5. Run on a chosen finding: F2. ----------------------------------------------------------
const before = await state();
log("queue:", before.findings.next.map((f) => `${f.label} ${f.title}`).join(" | "), "| next seat", JSON.stringify(before.nextSeat));
assert.equal(before.nextSeat.slot, 1, "A1 takes the next run");
t = await clickStart("Run F2", button("Run F2"), "Run F2");
await sleep(350);
await shot("05-checking-run-f2", VIEWS[0]);
const checking = await page.evaluate(`[...document.querySelectorAll("[data-step]")].map((li) => li.getAttribute("data-step") + ":" + li.getAttribute("data-status")).join(" ")`);
log("checklist 350 ms in:", checking);
await settled();
const started = await state();
log("start:", JSON.stringify(started.start));
assert.equal(started.start.runIds.length, 1, "one run started");
assert.equal(started.start.findingId, 2);
const run = started.runs.find((r) => r.id === started.start.runIds[0]);
assert.equal(run.finding.id, 2, "the run holds F2");
assert.equal(run.slot, 1);
assert.equal(run.dryRun, true);
assert.deepEqual(started.start.steps.map((s) => `${s.id}:${s.status}`), ["kill_switch:ok", "identity:ok", "seats:ok", "quota:ok", "main:ok", "claim:ok"]);
ok("Run on F2 starts F2, as a dry run on A1", `first check after ${t.firstCheckMs} ms; run ${run.id}; steps ${started.start.steps.map((s) => s.detail).join(" / ")}`);
await sleep(1500);
await shootAll("06-live-run-f2");

// 5b. A second Start while A1 works: "already working". -----------------------------------
t = await clickStart("Run next", RUN_NEXT, "Run next (A1 working)");
await settled();
await sleep(400);
lines = await reasons();
log("reasons:", JSON.stringify(lines));
assert.equal(byKey("working:1")?.text, "A1 is already working.");
assert.equal(byKey("working:1").action, null);
await shot("07-reasons-working", VIEWS[0]);
ok("A working seat has its own line and no action", `first check after ${t.firstCheckMs} ms`);

const done = await until("the dry run to end", async () => {
  const s = await state();
  const r = s.runs.find((x) => x.id === run.id);
  return r && r.status !== "running" ? r : null;
}, 240_000, 1000);
log("dry run ended:", done.status, JSON.stringify(done.reasons));
ok("The dry run ended without a push", `${done.status}: ${(done.reasons ?? []).join(" ")}`);
assert.equal(sh("git", ["ls-remote", "--heads", ORIGIN]).split("\n").length, 1, "nothing was pushed to the scratch origin");

// 6. Empty queue: its own line, Add a finding. --------------------------------------------
for (const f of (await state()).findings.next) assert.equal((await api("POST", `/api/findings/${f.id}/decline`, { reason: "rehearsal" })).status, 200);
for (const f of (await state()).findings.needsYou) await api("POST", `/api/findings/${f.id}/decline`, { reason: "rehearsal" });
await openSheet();
assert.equal(await page.evaluate(`document.querySelector('section[aria-label="Queue"] p')?.textContent`), "Nothing is queued.");
const clickedAt = Date.now();
t = await clickStart("Run next", RUN_NEXT, "Run next (empty queue)");
await settled();
const startMs = Date.now() - clickedAt;
await sleep(500);
lines = await reasons();
log("reasons:", JSON.stringify(lines), "| sweep:", JSON.stringify((await state()).sweep));
assert.match(byKey("empty_queue")?.text ?? "", /^The queue is empty\./);
assert.equal(byKey("empty_queue").action, "Add a finding");
const sweepNow = (await state()).sweep;
ok("An empty queue has its own line and Add a finding; Start did not wait for the sweep", `first check after ${t.firstCheckMs} ms; the Start ended in ${startMs} ms; sweep is ${sweepNow?.status ?? "not started"}; "${byKey("empty_queue").text}"`);
await shootAll("08-reasons-empty-queue");

await realClick("Add a finding", buttonText('[data-reason="empty_queue"]', "Add a finding"));
await page.waitFor('textarea[aria-label="What got in your way"]', 5_000);
await sleep(400);
await page.type('textarea[aria-label="What got in your way"]', "The cap stepper has no label on the phone");
await shot("09-add-a-finding", VIEWS[0]);
await realClick("Add to the queue", `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === "Add to the queue")`);
await until("the new finding", async () => ((await state()).findings.queued === 1 ? true : null), 10_000);
await sleep(1200);
await page.press("Escape");
await sleep(500);
lines = await reasons();
assert.equal(lines.some((l) => l.key === "empty_queue"), false, "the empty-queue reason left once a finding was queued");
ok("Add a finding opens the flag dialog, queues the finding, and the reason leaves", `queue: ${await page.evaluate(`document.querySelector('section[aria-label="Queue"] p')?.textContent`)}`);
await shootAll("10-queue-one-finding");

// 7. Queue as Auto Run from a thread message. ---------------------------------------------
await view(VIEWS[0]);
await fresh(current, `${base}/`);
await page.waitFor("#root > *", 15_000);
await page.clickText("Metronome click sound");
await page.waitFor('button[aria-label="More actions"]', 10_000);
await sleep(600);
const more = `[...document.querySelectorAll('button[aria-label="More actions"]')].at(-1)`;
await realClick("More actions", more);
await sleep(500);
await shot("11-message-menu", VIEWS[0]);
await realClick("Queue as auto run", `[...document.querySelectorAll(".menu-item")].find((b) => b.textContent.trim() === "Queue as auto run")`);
await page.waitFor('textarea[aria-label="What the auto run should fix"]', 5_000);
await sleep(400);
const prefill = await page.evaluate(`document.querySelector('textarea[aria-label="What the auto run should fix"]').value`);
const title = await page.evaluate(`document.querySelector('[role="dialog"] h2')?.textContent`);
log("dialog:", title, "| prefilled:", JSON.stringify(prefill));
assert.equal(title, "Queue as Auto Run");
assert.ok(prefill.length > 0 && prefill.length <= 280);
await shot("12-queue-as-auto-run", VIEWS[0]);
await realClick("Add to the queue", `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === "Add to the queue")`);
const queued = await until("the thread finding", async () => {
  const s = await state();
  return s.findings.queued === 2 ? s : null;
}, 10_000);
const newest = queued.findings.next.map((f) => f.id).sort((a, b) => b - a)[0];
const detail = (await api("GET", `/api/findings/${newest}`)).json;
const evidence = JSON.stringify(detail.observations ?? detail);
assert.match(evidence, /From thread [\w.:-]+, message [\w.:-]+/);
ok("Queue as Auto Run queues the message with its thread and message in the evidence", `F${newest}: ${evidence.match(/From thread [\w.:-]+, message [\w.:-]+/)[0]}`);
await sleep(800);
await page.press("Escape");

// The same menu and dialog on the phone layout.
await view(VIEWS[3]);
await fresh(current, `${base}/`);
await page.waitFor("#root > *", 15_000);
try {
  await page.waitFor('button[aria-label="More actions"]', 8_000);
  await sleep(600);
  await realClick("More actions (390)", more);
  await sleep(500);
  await realClick("Queue as auto run (390)", `[...document.querySelectorAll(".menu-item")].find((b) => b.textContent.trim() === "Queue as auto run")`);
  await page.waitFor('textarea[aria-label="What the auto run should fix"]', 5_000);
  await sleep(500);
  await shot("12-queue-as-auto-run", VIEWS[3]);
  await page.press("Escape");
  ok("Queue as Auto Run opens at 390 px too");
} catch (err) {
  await page.screenshot(path.join(SHOTS, "fail-390-menu.png"));
  results.push({ name: "Queue as Auto Run at 390 px", ok: false, detail: String(err.message ?? err) });
  log("FAIL Queue as Auto Run at 390 px:", err.message);
}

// 8. Touch targets of the new controls at 390 px. -----------------------------------------
await view(VIEWS[3]);
await openSheet();
const targets = await page.evaluate(`[...document.querySelectorAll('section[aria-label="Queue"] button, section[aria-label="Seats"] button, section[aria-label="Start"] button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => { const r = b.getBoundingClientRect(); const a = getComputedStyle(b, "::after"); const ah = parseFloat(a.height) || 0; const aw = parseFloat(a.width) || 0; return { label: (b.getAttribute("aria-label") || b.textContent.trim()).slice(0, 40), w: Math.round(Math.max(r.width, aw)), h: Math.round(Math.max(r.height, ah)) }; })`);
log("touch targets at 390:", JSON.stringify(targets));
const small = targets.filter((x) => x.h < 44 || x.w < 44);
results.push({ name: "44-point touch targets at 390 px", ok: small.length === 0, detail: small.length ? `under 44: ${JSON.stringify(small)}` : `${targets.length} controls` });
t = await clickStart("Run next (390)", RUN_NEXT, "Run next at 390 px");
await settled();
ok("Run next works with a real click at 390 px", `first check after ${t.firstCheckMs} ms`);
const after390 = await until("the phone run", async () => {
  const s = await state();
  return s.start.runIds.length ? s : null;
}, 10_000);
await sleep(1500);
await shot("13-live-run-phone", VIEWS[3]);
await shot("13-live-run-phone", VIEWS[2]).catch(() => undefined);
await api("POST", `/api/auto-runs/${after390.start.runIds[0]}/stop`);

// 9. The sweep that the empty queue started. ----------------------------------------------
const sweep = await until("the sweep to end", async () => {
  const s = await state();
  return s.sweep && s.sweep.status !== "running" ? s.sweep : null;
}, 600_000, 3000).catch((err) => ({ status: "still running", reason: err.message }));
log("sweep:", JSON.stringify(sweep));
results.push({ name: "The sweep ran off the click", ok: sweep.status !== "still running", detail: JSON.stringify(sweep) });

await until("every run to end", async () => ((await state()).runs.some((r) => r.status === "running") ? null : true), 120_000, 1000).catch(() => undefined);
const errors = { console: page.errors?.length ?? 0, http: page.httpErrors?.length ?? 0 };
log("page errors:", JSON.stringify(page.errors ?? []), JSON.stringify(page.httpErrors ?? []));
fs.writeFileSync(path.join(SHOTS, "rehearsal.json"), JSON.stringify({ at: new Date().toISOString(), results, timings, errors, sweep }, null, 2));
console.log("\n==== rehearsal ====");
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}${r.detail ? `: ${r.detail}` : ""}`);
console.log("timings:", JSON.stringify(timings));
const code = results.every((r) => r.ok) ? 0 : 1;
stop();
await sleep(1500);
if (keep) console.log(`scratch hub kept in ${SCR}`);
else fs.rmSync(SCR, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
process.exit(code);
