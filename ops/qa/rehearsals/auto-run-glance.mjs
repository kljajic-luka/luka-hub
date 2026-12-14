#!/usr/bin/env node
/* global console, fetch, process, setTimeout */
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
const [a, b] = args;
if (a === "api") console.log("kljajic-luka");
else if (a === "pr" && b === "list") console.log("[]");
`,
  { mode: 0o755 }
);
const ghCalls = () => (fs.existsSync(ghLog) ? fs.readFileSync(ghLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

// The stub agent's plan for the next turn.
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
assert.equal(s0.killSwitch, false);
assert.notEqual(s0.dryRunOnly, true, "the scratch hub runs for real against its own bare origin");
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
  if (old) await old.close();
};
const VIEWS = [
  { width: 1440, theme: "dark" },
  { width: 1440, theme: "light" },
  { width: 390, theme: "dark" },
  { width: 390, theme: "light" }
];
const openSheet = async (v) => {
  await fresh(v, `${base}/?autoRuns=1`);
  await page.waitFor('section[aria-label="Queue"]', 15_000);
  await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
  await sleep(500);
};
const shootAll = async (name) => {
  for (const v of VIEWS) {
    await openSheet(v);
    await page.screenshot(path.join(SHOTS, `${name}-${v.width}-${v.theme}.png`));
  }
};
const realClick = async (what, js) => {
  await until(`${what} to be there`, () =>
    page.evaluate(`(() => { const el = ${js}; if (!el) return null; el.scrollIntoView({ block: "center" }); return el.disabled !== true ? true : null; })()`)
  , 10_000);
  await sleep(400);
  const r = await until(`${what} to be steady`, () =>
    page.evaluate(`(() => { const el = ${js}; if (!el) return null; const r = el.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; const at = document.elementFromPoint(x, y); return { x, y, disabled: el.disabled === true, hit: Boolean(at && (el === at || el.contains(at))) }; })()`)
  , 5_000);
  assert.equal(r.disabled, false, `${what} is disabled`);
  assert.equal(r.hit, true, `${what} is covered by something else`);
  await page.mouseDown(r.x, r.y);
  await page.mouseUp(r.x, r.y);
  await sleep(300);
};
const button = (label) => `[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(label)} && b.getBoundingClientRect().width > 0)`;
const buttonText = (text) => `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)} && b.getBoundingClientRect().width > 0)`;
/** The run's row in the sheet, as Luka reads it. */
const row = (runId) => page.evaluate(`(() => { const li = document.querySelector('li[data-run="${runId}"]'); return li ? li.innerText.replace(/\\s+/g, " ").trim() : null; })()`);

// 1. A long note through the flag, with real key presses, held by Pause until lifted. --------
const pauseOn = await api("PUT", "/api/auto-runs/pause", { paused: true });
assert.equal(pauseOn.status, 200, pauseOn.text);
assert.equal(pauseOn.json.state?.waiting?.kind, "paused");
const LONG =
  "The input box stays tall after I clear it. " +
  Array.from({ length: 46 }, (_, i) => `Detail ${i + 1}: it happens on the phone and on the Mac, also after a reload.`).join(" ") +
  " The last sentence is the one that matters: it must shrink back to one line.";
assert.ok(LONG.length > 3000 && LONG.length <= 4000, `the note is long (${LONG.length} characters)`);
await fresh(VIEWS[0], `${base}/`);
await realClick("the flag", button("This got in my way"));
await page.type('textarea[aria-label="What got in your way"]', LONG);
await realClick("Add to the queue", buttonText("Add to the queue"));
const longJob = await until("the long note to be a job", async () => (await state()).findings.next.find((f) => f.title.startsWith("The input box stays tall")) ?? null, 10_000);
assert.ok(longJob.shortTitle.length > 0 && longJob.shortTitle.length <= 40, `the list title is short: "${longJob.shortTitle}"`);
assert.ok(evidence(longJob.id).includes("The last sentence is the one that matters: it must shrink back to one line."), "the whole note was kept, to its last sentence");
ok("a 3,500-character note is taken whole through the flag", `${LONG.length} characters; list title "${longJob.shortTitle}"`);

// Duplicate joining on an open job returns { joined: true, message: "Already working on it" }.
const dupA = await addJob("Sidebar drawer header clips username badges slightly");
const dupRes = await api("POST", "/api/findings/friction", { note: "Sidebar drawer header clips username badges", route: "/thread" });
assert.equal(dupRes.status, 200, dupRes.text);
assert.equal(dupRes.json.joined, true);
assert.equal(dupRes.json.message, "Already working on it");
assert.equal(dupRes.json.finding.id, dupA.id);
await api("POST", `/api/findings/${dupA.id}/decline`);
ok("duplicate queue notes join the open job with 'Already working on it'");

// 2. Lifting Pause self-starts the queued job: decision (nothing pushed, needs Luka). -----
const QUESTION = "Should the input shrink at once, or after a short pause?";
plan({ result: { outcome: "decision", question: QUESTION, body: "Both fit your note. At once feels faster; a pause avoids a jump while you still type.", notice: "It needs your call." } });
const pauseOff = await api("PUT", "/api/auto-runs/pause", { paused: false });
assert.equal(pauseOff.status, 200, pauseOff.text);
const decided = await until("decision: self-started run to end", async () => {
  const r = (await state()).runs.find((x) => x.finding?.id === longJob.id && x.status !== "running");
  return r ?? null;
}, 120_000, 500);
assert.deepEqual({ status: decided.status, kind: decided.end.kind, sentence: decided.end.sentence, group: decided.end.group, action: decided.end.action }, { status: "held", kind: "decision", sentence: QUESTION, group: "needs-you", action: "answer" });
assert.deepEqual(decided.agent, { engine: "antigravity", family: "Gemini", model: "Gemini 4 Hydrogen", effort: "high" });
assert.equal(decided.needsYou, true, "a run that pushed nothing still needs Luka");
assert.deepEqual({ status: job(longJob.id).status, end: job(longJob.id).end, attempts: job(longJob.id).attempts }, { status: "needs-luka", end: "decision", attempts: 1 });
// The prompt the agent got holds the whole note.
const promptFile = path.join(stateDir, "auto-run", "runs", decided.id, "prompt.md");
assert.ok(fs.readFileSync(promptFile, "utf8").includes("it must shrink back to one line."), "the whole note reached the agent's prompt");
await openSheet(VIEWS[0]);
const decidedRow = await row(decided.id);
assert.ok(decidedRow?.includes("Gemini 4 Hydrogen") && decidedRow.includes("Needs you") && decidedRow.includes(QUESTION), `the sheet's row says who ran it and the question: ${decidedRow}`);
assert.ok(!/No change|Held/.test(decidedRow), `no "No change" or "Held": ${decidedRow}`);
const header = await page.evaluate(`document.querySelector('[role="dialog"] h2')?.parentElement?.querySelector("p")?.textContent ?? ""`);
assert.match(header, /^\d+ of \d+ today/, `the header no longer names a model: "${header}"`);
ok("lifting Pause self-starts the decision job and renders the run's model", `row: ${decidedRow}`);

// 3. Self-starting retry: could not reproduce twice runs both tries automatically. --------
plan({ result: { outcome: "cant-reproduce", body: "Opened and left the hub twenty times at 1440 and 390 px; the sidebar never flickered.", notice: "Could not make it happen." } });
const vague = await addJob("Sometimes the sidebar flickers when I come back to the hub");
await until("cant-reproduce: two self-started tries to settle", async () => (job(vague.id)?.status === "needs-luka" ? true : null), 120_000, 500);
const vagueRuns = (await state()).runs
  .filter((r) => r.finding?.id === vague.id && r.status !== "running")
  .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
assert.equal(vagueRuns.length, 2, `expected 2 self-started tries, got ${vagueRuns.length}`);
const [first, second] = vagueRuns;
assert.deepEqual({ kind: first.end.kind, sentence: first.end.sentence, group: first.end.group }, { kind: "second-opinion", sentence: "Gemini could not make it happen. Another agent tries.", group: "again" });
assert.equal(first.needsYou, false);
assert.ok(fs.readFileSync(path.join(stateDir, "auto-run", "runs", second.id, "prompt.md"), "utf8").includes("Earlier tries on this finding"), "the second agent was told what the first one claimed");
assert.deepEqual({ kind: second.end.kind, sentence: second.end.sentence, action: second.end.action }, { kind: "cant-reproduce", sentence: "Gemini couldn't make it happen in two tries.", action: "add-detail" });
assert.deepEqual({ status: job(vague.id).status, end: job(vague.id).end, attempts: job(vague.id).attempts }, { status: "needs-luka", end: "cant-reproduce", attempts: 2 });
ok("a claim without proof self-starts a second try that knows about the first, then waits for more detail", `${first.end.sentence} | ${second.end.sentence}`);

// 4. Self-starting guarded job: the fix is in a protected place. -------------------------
plan({ result: { outcome: "protected", paths: ["apps/server/src/autoRun/runner.ts"], body: "The run is marked stopped only after the agent's process is gone. The fix is in the runner's stop().", notice: "The fix is in the runner." } });
const guarded = await addJob("A run that I stop still shows as running for a minute");
const blocked = await until("protected: self-started run to settle", async () => {
  const r = (await state()).runs.find((x) => x.finding?.id === guarded.id && x.status !== "running");
  return r ?? null;
}, 120_000, 500);
assert.deepEqual({ kind: blocked.end.kind, sentence: blocked.end.sentence, action: blocked.end.action }, { kind: "protected", sentence: "The fix is in the auto-runner itself, which a run may not change.", action: "fix" });
assert.ok(blocked.end.detail.startsWith("The run is marked stopped only after"), "the diagnosis is kept for the thread");
assert.equal(job(guarded.id).status, "needs-luka");
ok("adding a job self-starts it; a fix in a protected place ends with the diagnosis", blocked.end.sentence);

// Pause auto-dispatch while inspecting intermediate per-run states in steps 5-8.
await api("PUT", "/api/auto-runs/pause", { paused: true });

// 5. "Already fixed", with a real test on a real fix, and nobody to check the test. ----------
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

// 6. No result file: a try that broke. ------------------------------------------------------
const broken = await addJob("The retry link in the sync banner does nothing");
plan({});
const crashed = await runJob(broken.id, "no result file");
assert.deepEqual({ status: crashed.status, kind: crashed.end.kind, sentence: crashed.end.sentence }, { status: "failed", kind: "retry", sentence: "The agent left no usable result. Another try starts by itself." });
assert.deepEqual({ status: job(broken.id).status, attempts: job(broken.id).attempts }, { status: "queued", attempts: 1 });
ok("a try that left no result goes back to the queue as one counted try", crashed.end.sentence);

// 7. The hub is killed in the middle of a run. ----------------------------------------------
plan({ turnMs: 120_000 });
const live = await api("POST", "/api/auto-runs/start", { accounts: [1], findingId: broken.id });
assert.equal(live.status, 202, live.text.slice(0, 300));
const liveId = live.json.runs[0].id;
await until("the run to be building", async () => ((await state()).runs.find((r) => r.id === liveId)?.phase === "building" ? true : null), 60_000);
assert.equal(job(broken.id).attempts, 2);
hub.kill("SIGKILL");
await until("the hub to be gone", async () => hub.exitCode !== null || hub.signalCode !== null, 10_000);
plan({});
await startHub();
const cut = await until("the run to be settled after the restart", async () => {
  const r = (await state()).runs.find((x) => x.id === liveId);
  return r && r.status !== "running" ? r : null;
}, 60_000);
assert.deepEqual({ kind: cut.end.kind, sentence: cut.end.sentence, group: cut.end.group }, { kind: "interrupted", sentence: "The hub restarted. It runs again by itself.", group: "again" });
assert.deepEqual({ status: job(broken.id).status, attempts: job(broken.id).attempts, claimRunId: job(broken.id).claimRunId }, { status: "queued", attempts: 1, claimRunId: null }, "the job is back in the queue and the cut try does not count");
ok("a hub killed mid-run gives the job back without counting the try", cut.end.sentence);

// 8. Stop: the job never starts again by itself. --------------------------------------------
plan({ turnMs: 120_000 });
const going = await api("POST", "/api/auto-runs/start", { accounts: [1], findingId: broken.id });
assert.equal(going.status, 202, going.text.slice(0, 300));
const goingId = going.json.runs[0].id;
await until("the run to be building", async () => ((await state()).runs.find((r) => r.id === goingId)?.phase === "building" ? true : null), 60_000);
await openSheet(VIEWS[0]);
await page.screenshot(path.join(SHOTS, "01-running-1440-dark.png"));
await realClick("Stop", button("Stop A1"));
const stopped = await until("the run to stop", async () => {
  const r = (await state()).runs.find((x) => x.id === goingId);
  return r && r.status !== "running" ? r : null;
}, 60_000);
assert.deepEqual({ status: stopped.status, kind: stopped.end.kind, sentence: stopped.end.sentence, action: stopped.end.action }, { status: "stopped", kind: "stopped", sentence: "Stopped", action: "try-again" });
assert.deepEqual({ status: job(broken.id).status, end: job(broken.id).end }, { status: "needs-luka", end: "stopped" });
plan({});
const again = await api("POST", "/api/auto-runs/start", { accounts: [1], findingId: broken.id });
assert.equal(again.json?.runs?.length ?? 0, 0, `a stopped job does not start again: ${again.text.slice(0, 300)}`);
// Luka asks for another try: it is in the queue again, and the count starts over.
const asked = await api("POST", `/api/findings/${broken.id}/requeue`);
assert.equal(asked.status, 200, asked.text.slice(0, 300));
assert.deepEqual({ status: job(broken.id).status, attempts: job(broken.id).attempts, end: job(broken.id).end }, { status: "queued", attempts: 0, end: null });
ok("Stop parks the job until Luka asks for another try", `${stopped.end.sentence}; then requeued with a fresh count`);

// 9. The sheet with all of it, in the four views. --------------------------------------------
await shootAll("02-endings");
await openSheet(VIEWS[0]);
const rows = await page.evaluate(`[...document.querySelectorAll("li[data-run]")].map((li) => li.innerText.replace(/\\s+/g, " ").trim())`);
for (const text of rows) assert.ok(!/No change|Held\b/.test(text), `no old wording in a row: ${text}`);
assert.ok(rows.some((t) => t.includes("Second opinion")) && rows.some((t) => t.includes("Stopped")) && rows.some((t) => t.includes("Trying again")), `each ending has its own words: ${JSON.stringify(rows)}`);
assert.equal(ghCalls().some((c) => c.args[0] === "pr" && (c.args[1] === "create" || c.args[1] === "merge")), false, "no pull request was opened or merged");
ok("the sheet names every ending in its own words, at 1440 and 390 px, dark and light", `${rows.length} rows`);

const errors = { console: page.errors?.length ?? 0, http: page.httpErrors?.length ?? 0 };
log("page errors:", JSON.stringify(page.errors ?? []), JSON.stringify(page.httpErrors ?? []));
fs.writeFileSync(path.join(SHOTS, "rehearsal.json"), JSON.stringify({ at: new Date().toISOString(), results, errors, rows }, null, 2));
console.log("\n==== rehearsal ====");
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}${r.detail ? `: ${r.detail}` : ""}`);
const code = results.every((r) => r.ok) ? 0 : 1;
stop();
await sleep(1500);
if (keep) console.log(`scratch hub kept in ${SCR}`);
else fs.rmSync(SCR, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
process.exit(code);
