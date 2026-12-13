#!/usr/bin/env node
/* global console, fetch, process, setTimeout */
/**
 * Rehearsal of "Engine chain and failover" (agents plan, slice e; ADR 0057) on a scratch hub.
 *
 *   node ops/qa/rehearsals/auto-run-failover.mjs [--only failover|restart] [--out DIR] [--keep]
 *
 * The engines are real, through their own unmodified CLIs: Claude on the personal login in
 * ~/.claude-personal and Codex on the personal ChatGPT sign-in. It reads no token and no auth
 * file. Two things are faked:
 *
 * - The limit. `claude-wall.mjs` stops one real Claude turn and prints what Claude Code
 *   prints at the limit, with a reset a minute or two ahead.
 * - GitHub, the one outward service. `origin` is a bare repository in the temp folder (its
 *   path ends in github.com/kljajic-luka/luka-hub.git, which is all the runner's preflight
 *   reads), and `gh` is a stub that answers the calls a `--no-merge` run makes and writes
 *   each one to a file. Nothing is pushed to GitHub and no pull request is opened.
 *
 * The scratch hub is a clone of this checkout's HEAD plus one commit with two small seeded
 * defects, with its own data folder, in a temp folder that is deleted at the end (`--keep`
 * leaves it). Every Start is `--no-merge`. The live hub and its kill switch are never
 * touched; the kill switch this script turns on and off is the scratch hub's own file.
 *
 *   failover  Claude starts a run on the first defect and is stopped between its red test
 *             and its fix. The run moves to Codex (its switch turned on with a real click)
 *             in the same worktree, and still has to pass the guardrails, the four checks
 *             and the frozen proof before its branch is pushed.
 *   restart   Claude is the only seat. Four runs stop at the limit with no seat to move to:
 *             the first restart meets the kill switch and starts nothing; the second meets a
 *             used-up daily cap and starts nothing; the third is due while the hub is down
 *             and is missed, never replayed; the fourth starts the next run one minute after
 *             the reset, with nobody clicking.
 *
 * Screenshots (1440 and 390 px, dark and light) and `rehearsal.json` go to --out, by default
 * qa-gallery/auto-run-failover/native. With --only, the other part's screenshots and record
 * in --out are kept. Exits 1 when a step fails.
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
const only = option("--only", null);
const OUT = path.resolve(option("--out", path.join(ROOT, "qa-gallery", "auto-run-failover", "native")));
const SCR = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-failover-"));
const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".claude-personal");
const CLAUDE = 9;
const CODEX = 8;
/** The reset the forced wall reports. The hub restarts one minute after it. */
const RESET_IN_SEC = 75;
const WIP_SUBJECT = "wip: work in progress at a usage limit";
const FAKE_PR = "https://github.com/kljajic-luka/luka-hub/pull/9001";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = [];
const ok = (name, detail = "") => {
  results.push({ name, ok: true, detail });
  log("ok  ", name, detail);
};
const until = async (what, fn, ms = 60_000, every = 500) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await sleep(every);
  }
};

assert.ok(fs.existsSync(CLAUDE_CONFIG_DIR), "the personal Claude profile exists");
// A rerun of one part keeps what the other part left in --out.
const RECORD = path.join(OUT, "rehearsal.json");
const prior = only && fs.existsSync(RECORD) ? JSON.parse(fs.readFileSync(RECORD, "utf8")) : null;
if (!only) fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const writeRecord = () => {
  const byName = new Map([...(prior?.results ?? []), ...results].map((r) => [r.name, r]));
  fs.writeFileSync(RECORD, JSON.stringify({ at: new Date().toISOString(), results: [...byName.values()], report: { ...prior?.report, ...report } }, null, 2));
};
const built = ensureBuild(OUT);
if (built) log("build:", built);

// ---- The scratch repository: this checkout's HEAD plus two seeded defects -----------------

const ORIGIN = path.join(SCR, "github.com", "kljajic-luka", "luka-hub.git");
const HUB = path.join(SCR, "hub");
fs.mkdirSync(path.dirname(ORIGIN), { recursive: true });
sh("git", ["init", "-q", "--bare", "-b", "main", ORIGIN]);
sh("git", ["push", "-q", ORIGIN, "HEAD:refs/heads/main"], ROOT);
sh("git", ["clone", "-q", ORIGIN, HUB]);
assert.ok(!HUB.startsWith(ROOT), "the scratch hub is outside this checkout");
sh("git", ["config", "user.name", "QA Kit"], HUB);
sh("git", ["config", "user.email", "qa@example.invalid"], HUB);
const SEEDS = [
  {
    file: "apps/web/src/utils/runCount.ts",
    source: '/** How many auto runs a day had, as the day summary says it: "1 run", "3 runs". */\nexport function runCountLabel(count: number): string {\n  return `${count} runs`;\n}\n',
    note: 'The day summary says "1 runs" when one auto run ran. runCountLabel(1) in apps/web/src/utils/runCount.ts should return "1 run", and keep "0 runs" and "2 runs" as they are. Prove it with a vitest test in apps/web/test/runCount.test.ts.'
  },
  {
    file: "apps/web/src/utils/seatCount.ts",
    source: '/** How many seats can take a run, as the queue says it: "1 seat is free", "2 seats are free". */\nexport function seatCountLabel(count: number): string {\n  return `${count} seats are free`;\n}\n',
    note: 'The queue says "1 seats are free" when one seat is free. seatCountLabel(1) in apps/web/src/utils/seatCount.ts should return "1 seat is free", and keep "0 seats are free" and "2 seats are free". Prove it with a vitest test in apps/web/test/seatCount.test.ts.'
  },
  {
    file: "apps/web/src/utils/findingCount.ts",
    source: '/** How many findings wait, as the queue says it: "1 finding waits", "2 findings wait". */\nexport function findingCountLabel(count: number): string {\n  return `${count} findings wait`;\n}\n',
    note: 'The queue says "1 findings wait" when one finding waits. findingCountLabel(1) in apps/web/src/utils/findingCount.ts should return "1 finding waits", and keep "0 findings wait" and "2 findings wait". Prove it with a vitest test in apps/web/test/findingCount.test.ts.'
  }
];
for (const seed of SEEDS) fs.writeFileSync(path.join(HUB, seed.file), seed.source);
sh("git", ["add", "-A"], HUB);
sh("git", ["commit", "-q", "-m", "feat(web): count labels for the day summary and the queue"], HUB);
sh("git", ["push", "-q", "origin", "main"], HUB);
sh("cp", ["-c", "-R", path.join(ROOT, "node_modules"), path.join(HUB, "node_modules")]);
const MAIN = sh("git", ["rev-parse", "origin/main"], HUB);
log("scratch hub repo at", HUB, "main =", MAIN.slice(0, 7), "origin =", sh("git", ["remote", "get-url", "origin"], HUB));

const stateDir = path.join(HUB, ".hub");
fs.mkdirSync(path.join(stateDir, "auto-run"), { recursive: true });
fs.mkdirSync(path.join(SCR, "brain"), { recursive: true });
const project = seedProjectRepo(path.join(SCR, "projects", "rhythm"));
const dbPath = path.join(stateDir, "hub.sqlite");
await seedDatabase(ROOT, dbPath, project);
const STOP_FILE = path.join(stateDir, "auto-run", "STOP");
assert.equal(fs.existsSync(STOP_FILE), false, "the scratch hub starts with its kill switch off");

// GitHub, faked: a stub `gh` first on the scratch hub's PATH. It logs every call.
const binDir = path.join(SCR, "bin");
const ghLog = path.join(SCR, "gh-calls.jsonl");
fs.mkdirSync(binDir, { recursive: true });
fs.writeFileSync(
  path.join(binDir, "gh"),
  `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const call = { at: new Date().toISOString(), args };
const bodyAt = args.indexOf("--body-file");
if (bodyAt >= 0) { try { call.body = fs.readFileSync(args[bodyAt + 1], "utf8"); } catch { call.body = null; } }
fs.appendFileSync(${JSON.stringify(ghLog)}, JSON.stringify(call) + "\\n");
const [a, b] = args;
if (a === "api" && b === "user") console.log("kljajic-luka");
else if (a === "pr" && b === "list") console.log("[]");
else if (a === "pr" && b === "create") console.log(${JSON.stringify(FAKE_PR)});
else if (a === "pr" && b === "view") console.log(JSON.stringify({ number: 9001, state: "OPEN", isDraft: false, baseRefName: "main", mergeable: "MERGEABLE", labels: [], files: [], statusCheckRollup: [] }));
`,
  { mode: 0o755 }
);
const ghCalls = () => (fs.existsSync(ghLog) ? fs.readFileSync(ghLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

// The limit, forced: `claude` on the scratch hub is the wall wrapper around the real CLI.
const wallFile = path.join(SCR, "wall.json");
const claudeBin = path.join(SCR, "claude");
fs.writeFileSync(
  claudeBin,
  `#!/bin/sh\nCLAUDE_WALL_FILE=${JSON.stringify(wallFile)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(ROOT, "ops/qa/rehearsals/claude-wall.mjs"))} "$@"\n`,
  { mode: 0o755 }
);
const armWall = (wall) => fs.writeFileSync(wallFile, JSON.stringify({ resetInSec: RESET_IN_SEC, ...wall }));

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
      CLAUDE_BIN: claudeBin,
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
      HUB_COMPANY_RUNS: "off",
      HUB_COMPANY_SWEEPS: "off",
      HUB_WATCH_REPOS: "-",
      PERSONAL_GIT_NAME: "QA Kit",
      PERSONAL_GIT_EMAIL: "qa@example.invalid"
    }
  });
  await until("the scratch hub to come up", async () => {
    if (hub.exitCode !== null) throw new Error(`the scratch hub exited: ${fs.readFileSync(hubLog, "utf8").slice(-1500)}`);
    return fetch(`${base}/api/health`).then((r) => r.ok, () => false);
  }, 40_000, 200);
};
const stopHub = async () => {
  const old = hub;
  hub = null;
  if (!old || old.exitCode !== null) return;
  old.kill("SIGTERM");
  await until("the scratch hub to stop", () => old.exitCode !== null || old.signalCode !== null, 20_000, 200).catch(() => old.kill("SIGKILL"));
};
process.on("exit", () => {
  chrome?.kill("SIGKILL");
  hub?.kill("SIGKILL");
  if (keep) return;
  fs.rmSync(SCR, { recursive: true, force: true });
  // The Claude CLI keeps a session folder per working folder: drop the ones of this scratch hub.
  const projects = path.join(CLAUDE_CONFIG_DIR, "projects");
  for (const name of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    if (name.includes(path.basename(SCR))) fs.rmSync(path.join(projects, name), { recursive: true, force: true });
  }
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));

const api = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, { method, headers: { "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${url}: ${res.status} ${text.slice(0, 600)}`);
  return text.startsWith("{") ? JSON.parse(text) : text;
};
const state = () => api("GET", "/api/auto-runs");
const runOf = async (id) => (await state()).runs.find((r) => r.id === id);
const seat = (s, slot) => s.accounts.find((a) => a.slot === slot);
const ledger = () => JSON.parse(fs.readFileSync(path.join(stateDir, "auto-run", "ledger.json"), "utf8"));
const jobs = () => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT id, kind, state, result, reset_at, due_at FROM quota_jobs WHERE kind='restart_auto_run' ORDER BY created_at").all();
  } finally {
    db.close();
  }
};
const heads = () => sh("git", ["ls-remote", "--heads", ORIGIN]).split("\n").filter(Boolean).map((l) => l.split("\t")[1].replace("refs/heads/", ""));
const addFinding = async (note) => {
  const { finding, created } = await api("POST", "/api/findings/friction", { note, route: "/", view: "Auto runs", width: 1440, theme: "dark" });
  assert.equal(created, true, "the finding is new");
  assert.ok((await state()).findings.next.some((f) => f.id === finding.id), "the finding is queued");
  return finding;
};
/** The finding's claim, straight from the scratch hub's database. */
const claimOf = (id) => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT status, attempts, claim_run_id AS runId, last_run_id AS lastRunId, fence FROM findings WHERE id = ?").get(id);
  } finally {
    db.close();
  }
};
/** Starts one run, as the Start button does, with merging off. */
const startOne = async () => {
  const res = await api("POST", "/api/auto-runs/start", { max: 1, noMerge: true });
  assert.equal(res.runs?.length, 1, `one run started: ${JSON.stringify(res.reasons ?? res.error ?? res)}`);
  return res.runs[0];
};
const claudeFree = () =>
  until("Claude to be free again", async () => {
    const s = await state();
    return !seat(s, CLAUDE).pausedUntil && !seat(s, CLAUDE).liveRunId && s.nextSeat?.slot === CLAUDE ? s : null;
  }, 240_000, 2000);

// ---- The browser ---------------------------------------------------------------------------

const VIEWS = [
  { width: 1440, theme: "dark" },
  { width: 1440, theme: "light" },
  { width: 390, theme: "dark" },
  { width: 390, theme: "light" }
];
let page = null;
const openSheet = async (v) => {
  const old = page;
  page = await browser.page();
  const mobile = v.width < 700;
  await page.setViewport({ width: v.width, height: mobile ? 844 : 900, mobile, scale: mobile ? 2 : 1 });
  await page.setMedia({ theme: v.theme, reducedMotion: false });
  await page.goto(`${base}/?autoRuns=1`);
  if (old) await old.close();
  await page.waitFor('section[aria-label="Seats"]', 20_000);
  await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
  await sleep(500);
};
/** The same server state in all four views, scrolled to the element `js` evaluates to. */
const shootAll = async (name, js) => {
  for (const v of VIEWS) {
    await openSheet(v);
    if (js) {
      await until(`${name}: the element to show`, () => page.evaluate(`(() => { const el = ${js}; if (!el) return null; el.scrollIntoView({ block: "center" }); return true; })()`), 15_000);
      await sleep(350);
    }
    await page.screenshot(path.join(OUT, `${name}-${v.width}-${v.theme}.png`));
  }
};
/** A real mouse press and release on the centre of the element `js` evaluates to. */
const realClick = async (what, js) => {
  await until(`${what} to be there`, () => page.evaluate(`(() => { const el = ${js}; if (!el) return null; el.scrollIntoView({ block: "center" }); return true; })()`), 10_000);
  await sleep(350);
  const r = await page.evaluate(`(() => { const el = ${js}; const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const top = document.elementFromPoint(x, y); const after = getComputedStyle(el, "::after"); return { x, y, w: Math.round(Math.max(r.width, parseFloat(after.width) || 0)), h: Math.round(Math.max(r.height, parseFloat(after.height) || 0)), disabled: el.disabled === true, hit: top === el || el.contains(top) }; })()`);
  assert.equal(r.disabled, false, `${what} is disabled`);
  assert.equal(r.hit, true, `${what} is covered by something else`);
  await page.mouseDown(r.x, r.y);
  await page.mouseUp(r.x, r.y);
  return r;
};
const button = (label) => `[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(label)} && b.getBoundingClientRect().width > 0)`;
const text = (js) => page.evaluate(`(() => { const el = ${js}; return el ? el.innerText.replace(/\\s+/g, " ").trim() : null; })()`);
const SEATS = `document.querySelector('section[aria-label="Seats"]')`;
const rowOf = (id) => `document.querySelector(${JSON.stringify(`li[data-run="${id}"]`)})`;

// ---- Start ---------------------------------------------------------------------------------

await startHub();
log("scratch hub up on", base, "data in", stateDir);
log("personal Claude account on the scratch hub:", await confirmPersonalClaude(base, CLAUDE_CONFIG_DIR));
const chromeBin = findChrome();
assert.ok(chromeBin, "Chrome is installed");
const { wsUrl } = await launchChrome(chromeBin, path.join(SCR, "chrome"), { onSpawn: (c) => (chrome = c) });
browser = await connect(wsUrl);

const s0 = await state();
assert.equal(s0.killSwitch, false);
assert.notEqual(s0.dryRunOnly, true, "the scratch hub runs real turns");
assert.deepEqual(s0.accounts.map((a) => a.label), ["Claude", "A1", "A3"], "the seats are listed in the chain's order, without Codex");
assert.deepEqual(s0.codexSeat, { available: true, on: false }, "the Codex switch is there and off");
assert.equal(seat(s0, CLAUDE).signedIn, true, "Claude is signed in on the scratch hub");
assert.equal(seat(s0, 1).signedIn || seat(s0, 3).signedIn, false, "no Google account is signed in on the scratch hub");
ok("scratch hub: kill switch off, seats Claude, A1, A3 in order, the Codex switch off", `next seat ${JSON.stringify(s0.nextSeat)}`);
const report = { main: MAIN };

// 1. The seat list and the Codex switch. ----------------------------------------------------
await shootAll("01-seats-codex-off", SEATS);
await openSheet(VIEWS[0]);
const offText = await text(SEATS);
assert.match(offText, /A run takes the first seat in this order that is free and has usage left\./);
assert.match(offText, /Codex seat Off When on, Codex joins as the last seat, on your ChatGPT plan\./, offText);
const pressed = await realClick("Turn on the Codex seat", button("Turn on the Codex seat"));
const sOn = await until("the Codex seat to be on", async () => {
  const s = await state();
  return s.codexSeat.on ? s : null;
}, 15_000);
assert.deepEqual(sOn.accounts.map((a) => a.label), ["Claude", "A1", "A3", "Codex"], "Codex joined as the last seat");
assert.equal(seat(sOn, CODEX).signedIn, true, "Codex is signed in with the ChatGPT plan (a hub check of the account, no token read)");
await until("the list to show Codex", async () => /Codex on your ChatGPT plan/.test((await text(SEATS)) ?? ""), 10_000);
ok("the Codex switch turns on with a real click and Codex joins as the last seat", `button ${pressed.w}x${pressed.h}; ${(await text(SEATS)).slice(0, 220)}`);
await shootAll("02-seats-codex-on", SEATS);

// 2. Failover: Claude stops between its red test and its fix; Codex carries the run on. ------
if (!only || only === "failover") {
  const finding = await addFinding(SEEDS[0].note);
  armWall({ when: "wip" });
  const started = await startOne();
  assert.equal(started.slot, CLAUDE, "the first seat in the chain takes the run");
  const worktree = path.join(stateDir, "auto-run", "worktrees", started.id);
  log(`run ${started.id} started on Claude for F${finding.id}; waiting for the forced limit`);

  const moved = await until("the run to move seats", async () => {
    const r = await runOf(started.id);
    if (r.status !== "running") throw new Error(`the run ended before it moved: ${r.status} ${JSON.stringify(r.reasons)}`);
    return r.failover ? r : null;
  }, 20 * 60_000, 2000);
  assert.ok(!fs.existsSync(wallFile), "the forced wall was reached");
  assert.equal(moved.id, started.id);
  assert.deepEqual({ from: moved.failover.from, to: moved.failover.to, wip: moved.failover.wip }, { from: CLAUDE, to: CODEX, wip: "committed" });
  assert.equal(moved.slot, CODEX, "the run is on Codex now");
  assert.equal(moved.finding.id, finding.id);
  assert.equal(moved.finding.fence, started.finding.fence, "the run's fencing token did not change");
  const claim = claimOf(finding.id);
  assert.deepEqual({ runId: claim.runId, fence: claim.fence }, { runId: started.id, fence: started.finding.fence }, `the finding is still claimed by this run under the same fence: ${JSON.stringify(claim)}`);
  const commitsAtMove = sh("git", ["log", "--reverse", "--format=%H %s", `${MAIN}..HEAD`], worktree).split("\n");
  assert.ok(commitsAtMove.length >= 2, `the branch has Claude's commit and the work in progress: ${commitsAtMove.join(" | ")}`);
  const redCommit = commitsAtMove[0].split(" ")[0];
  assert.ok(commitsAtMove.some((c) => c.endsWith(WIP_SUBJECT)), `work in progress is its own commit: ${commitsAtMove.join(" | ")}`);
  assert.deepEqual(heads(), ["main"], "the work in progress was not pushed");
  const sMoved = await state();
  assert.equal(seat(sMoved, CLAUDE).pauseReason, "quota", "Claude is paused for its limit");
  const brief = fs.readFileSync(path.join(stateDir, "auto-run", "runs", started.id, "failover.md"), "utf8");
  assert.match(brief, /^You are taking over an autonomous run from Claude/);
  assert.ok(brief.includes("frozen red test"), "the brief names the frozen red test");
  assert.match(brief, /Commands the stopped turn already ran, in order:\n- `/, "the brief lists what the stopped turn ran");
  assert.ok(brief.includes("## The run's brief"), "the brief ends with the run's own prompt");
  ok("a forced limit moved the run from Claude to Codex in the same worktree", `${moved.failover.reason} commits at the move: ${commitsAtMove.map((c) => c.slice(0, 7) + c.slice(40)).join(" | ")}`);
  report.failover = { id: started.id, finding: finding.id, failover: moved.failover, commitsAtMove, brief };

  await openSheet(VIEWS[0]);
  const liveLine = await until("the failover line on the run", () => text(`document.querySelector("[data-failover]")`), 15_000);
  assert.match(liveLine, /^Moved from Claude to Codex at .+\. Claude's limit was reached\. Its work so far is one commit on the run's branch, not pushed\.$/);
  await shootAll("03-run-moved-to-codex", `document.querySelector("[data-failover]")`);

  const done = await until("the run to end", async () => {
    const r = await runOf(started.id);
    return r.status !== "running" ? r : null;
  }, 75 * 60_000, 5000);
  log("the run ended:", done.status, JSON.stringify(done.reasons), "| proof:", done.proof?.status, "| repairs:", done.repairs?.length ?? 0);
  report.failover.end = { status: done.status, reasons: done.reasons, proof: done.proof, usage: done.usage, repairs: done.repairs, branch: done.branch, prUrl: done.prUrl, model: done.model };
  writeRecord();
  assert.equal(done.status, "ready", `the run reached the end of the gate: ${JSON.stringify(done.reasons)}`);
  assert.deepEqual(done.reasons, ["Merging is off for this run (--no-merge)."]);
  assert.equal(done.slot, CODEX);
  assert.equal(done.failover.to, CODEX, "the run moved once");
  // The gate: the proof ran on the final head, and its red commit is still Claude's first commit.
  assert.equal(done.proof?.status, "proved", JSON.stringify(done.proof));
  assert.equal(done.proof.receipt.redCommit, redCommit, "the frozen red test is the commit Claude made before the limit");
  assert.ok(done.branch && heads().includes(done.branch), `the branch was pushed to the scratch origin only after the gate: ${heads().join(", ")}`);
  const pushed = sh("git", ["log", "--reverse", "--format=%H %s", `main..${done.branch}`], ORIGIN).split("\n");
  assert.equal(pushed[0].split(" ")[0], redCommit, "the pushed branch still starts with the red test");
  assert.equal(done.proof.receipt.head, sh("git", ["rev-parse", done.branch], ORIGIN), "the proof receipt is for the pushed head");
  assert.ok(done.branch.includes("claude"), `the branch keeps the seat the run started on: ${done.branch}`);
  const checksLog = fs.readFileSync(path.join(stateDir, "auto-run", "runs", started.id, "checks.log"), "utf8");
  for (const script of ["typecheck", "lint", "test", "build"]) assert.ok(checksLog.includes(`npm run ${script}`) || checksLog.includes(`> ${script}`) || new RegExp(`\\b${script}\\b`).test(checksLog), `the ${script} check ran`);
  const created = ghCalls().filter((c) => c.args[0] === "pr" && c.args[1] === "create");
  assert.equal(created.length, 1, "one pull request was asked for, from the stub");
  assert.equal(done.prUrl, FAKE_PR);
  assert.match(created[0].body ?? "", /It started on Claude and moved to Codex at a usage limit, so both engines wrote parts of it\./);
  assert.equal(ghCalls().some((c) => c.args[0] === "pr" && c.args[1] === "merge"), false, "nothing was merged");
  // A run that ends with an open pull request hands its finding to Luka, as before this slice.
  const held = claimOf(finding.id);
  assert.deepEqual({ status: held.status, lastRunId: held.lastRunId, fence: held.fence }, { status: "needs-luka", lastRunId: started.id, fence: started.finding.fence }, `the finding waits for Luka under the fence the run claimed with: ${JSON.stringify(held)}`);
  assert.equal(ledger().runs.filter((r) => r.failover).length, 1);
  ok("after the move the run still passed the guardrails, the four checks and the frozen proof, and only then was pushed", `status ${done.status}; proof ${done.proof.status} on ${done.proof.receipt.head.slice(0, 7)} with red commit ${redCommit.slice(0, 7)}; branch ${done.branch}; commits ${pushed.map((c) => c.slice(0, 7) + c.slice(40)).join(" | ")}; tokens ${JSON.stringify(done.usage?.tokens ?? done.usage ?? null)}`);
  await shootAll("04-run-ready-after-move", `document.querySelector("[data-failover]")`);
  writeRecord();
}

// 3. An all-out queue: the restart refused, missed, and done. --------------------------------
if (!only || only === "restart") {
  // Codex off again, with a real click on the phone layout: Claude is the only seat.
  await openSheet(VIEWS[3]);
  if ((await state()).codexSeat.on) {
    const off = await realClick("Turn off the Codex seat", button("Turn off the Codex seat"));
    assert.ok(off.w >= 44 && off.h >= 44, `the switch is a 44-point target at 390 px: ${off.w}x${off.h}`);
    await until("the Codex seat to be off", async () => !(await state()).codexSeat.on, 15_000);
    ok("the Codex switch turns off with a real click at 390 px", `button ${off.w}x${off.h}`);
  }
  // Two findings, so that work is queued every time a restart comes due: the queue's own rule
  // hands a finding to Luka after its third run without a verdict.
  const queued = [await addFinding(SEEDS[1].note), await addFinding(SEEDS[2].note)];
  report.restart = { findings: queued.map((f) => f.id), cycles: [] };
  // The rehearsal's own runs all start on Claude today: room for them under the scratch hub's cap.
  const CAP = 10;
  await api("PUT", "/api/auto-runs/cap", { cap: CAP });

  /**
   * One run that Claude starts and that stops at the limit with no seat to move to. Its finding
   * goes back to the queue; after its third run without a verdict the queue's own rule hands
   * it to Luka instead. Either way work is still queued when the restart comes due.
   */
  const strand = async (name) => {
    await claudeFree();
    const before = (await state()).runs.length;
    armWall({ when: "tool" });
    const started = await startOne();
    assert.equal(started.slot, CLAUDE);
    assert.ok(queued.some((f) => f.id === started.finding.id), "the run took one of the queued findings");
    const stuck = await until(`${name}: the run to stop at the limit`, async () => {
      const r = await runOf(started.id);
      return r.status !== "running" ? r : null;
    }, 15 * 60_000, 1500);
    assert.ok(!fs.existsSync(wallFile), "the forced wall was reached");
    assert.equal(stuck.status, "failed", JSON.stringify(stuck.reasons));
    assert.match(stuck.reasons[0], /^Claude's limit was reached\. Claude paused until /);
    assert.equal(stuck.reasons[1], "No other seat could take over: A1 is not signed in, A3 is not signed in.");
    assert.equal(stuck.failover, undefined);
    const waiting = await until(`${name}: the restart to wait`, async () => {
      const r = await runOf(started.id);
      return r.restart ? r : null;
    }, 15_000);
    assert.equal(waiting.restart.state, "waiting", JSON.stringify(waiting.restart));
    assert.equal(waiting.restart.slot, CLAUDE);
    const job = jobs().at(-1);
    assert.equal(job.state, "waiting");
    assert.equal(job.due_at - job.reset_at, 60_000, "the restart is due one minute after the reset");
    const s = await state();
    assert.equal(s.runs.length, before + 1);
    const after = claimOf(started.finding.id);
    const back = after.attempts < 3;
    assert.equal(after.status, back ? "queued" : "needs-luka", `after run ${after.attempts} without a verdict: ${JSON.stringify(after)}`);
    assert.equal(s.findings.next.some((n) => n.id === started.finding.id), back, back ? "the finding went back to the queue" : "the finding left the queue");
    assert.ok(s.findings.next.length >= 1, "work is queued while the restart waits");
    log(`${name}: ${started.id} stopped at the limit; ${waiting.restart.text}`);
    return { id: started.id, job, text: waiting.restart.text, runs: s.runs.length, finding: started.finding.id, back };
  };
  const jobState = (id) => jobs().find((j) => j.id === id);

  // 3a. The kill switch is on at the reset: nothing starts, and the run says why.
  {
    const a = await strand("kill switch");
    await shootAll("05-restart-waiting", rowOf(a.id));
    await api("PUT", "/api/auto-runs/kill-switch", { on: true });
    assert.equal(fs.existsSync(STOP_FILE), true, "the scratch hub's own kill switch is on");
    const refused = await until("the restart to be refused", () => (jobState(a.job.id).state !== "waiting" && jobState(a.job.id).state !== "running" ? jobState(a.job.id) : null), 4 * 60_000, 2000);
    assert.equal(refused.state, "failed", JSON.stringify(refused));
    assert.equal(refused.result, "The kill switch is on.");
    const view = (await runOf(a.id)).restart;
    assert.match(view.text, /^The restart at \d\d:\d\d did not start a run\. The kill switch is on\.$/);
    assert.equal((await state()).runs.length, a.runs, "no run started while the kill switch was on");
    await shootAll("06-restart-refused-kill-switch", rowOf(a.id));
    await api("PUT", "/api/auto-runs/kill-switch", { on: false });
    assert.equal(fs.existsSync(STOP_FILE), false);
    ok("with the kill switch on at the reset, the restart starts nothing and says why", view.text);
    report.restart.cycles.push({ kind: "kill switch", run: a.id, job: refused, text: view.text });
  }

  // 3b. Today's cap is used up at the reset: nothing starts, and the run says why.
  {
    const a = await strand("cap");
    await api("PUT", "/api/auto-runs/cap", { cap: 1 });
    const refused = await until("the restart to be refused by the cap", () => (jobState(a.job.id).state !== "waiting" && jobState(a.job.id).state !== "running" ? jobState(a.job.id) : null), 4 * 60_000, 2000);
    assert.equal(refused.state, "failed", JSON.stringify(refused));
    assert.match(refused.result, /^Claude: today's cap of 1 is used up\./);
    const view = (await runOf(a.id)).restart;
    assert.match(view.text, /^The restart at \d\d:\d\d did not start a run\. Claude: today's cap of 1 is used up\./);
    assert.equal((await state()).runs.length, a.runs, "no run started past the cap");
    await api("PUT", "/api/auto-runs/cap", { cap: CAP });
    ok("with today's cap used up at the reset, the restart starts nothing and says why", view.text);
    report.restart.cycles.push({ kind: "cap", run: a.id, job: refused, text: view.text });
  }

  // 3c. The hub is down at the reset: the restart is missed and never replayed.
  {
    const b = await strand("missed");
    await stopHub();
    const wait = b.job.due_at + 75_000 - Date.now();
    log(`the scratch hub is down for ${Math.round(wait / 1000)} s, past the restart's time`);
    await sleep(Math.max(0, wait));
    await startHub();
    await confirmPersonalClaude(base, CLAUDE_CONFIG_DIR);
    const missed = await until("the restart to be marked missed", () => (jobState(b.job.id).state !== "waiting" ? jobState(b.job.id) : null), 30_000, 1000);
    assert.equal(missed.state, "missed", JSON.stringify(missed));
    await sleep(20_000);
    assert.equal((await state()).runs.length, b.runs, "a missed restart is not replayed");
    assert.equal(jobState(b.job.id).state, "missed");
    const view = (await runOf(b.id)).restart;
    assert.match(view.text, /^The restart at \d\d:\d\d was missed: the hub was not running then\. It is not tried again; start a run yourself\.$/);
    await shootAll("07-restart-missed", rowOf(b.id));
    ok("a restart that was due while the hub was down is missed and not replayed", view.text);
    report.restart.cycles.push({ kind: "missed", run: b.id, job: missed, text: view.text });
  }

  // 3d. Nobody clicks: one minute after the reset the hub starts the next run.
  {
    const c = await strand("restart");
    assert.equal(c.back, true, "the stopped run's finding is back in the queue");
    const next = await until("the hub to start the next run", async () => {
      const s = await state();
      return s.runs.length > c.runs ? s.runs.find((r) => r.status === "running") ?? s.runs[0] : null;
    }, 5 * 60_000, 1000);
    const startedAt = Date.now();
    assert.equal(next.slot, CLAUDE);
    assert.equal(next.noMerge, true, "the restarted run keeps merging off");
    assert.equal(next.finding.id, c.finding, "it took the finding the stopped run gave back");
    assert.ok(startedAt >= c.job.due_at, "not before one minute after the reset");
    assert.ok(startedAt - c.job.due_at < 60_000, `within a minute of its time (${startedAt - c.job.due_at} ms late)`);
    const job = await until("the restart to be done", () => (jobState(c.job.id).state === "done" ? jobState(c.job.id) : null), 15_000);
    assert.match(job.result, /^Started F\d+ on Claude at \d\d:\d\d, after the limit reset\.$/);
    const view = (await runOf(c.id)).restart;
    assert.equal(view.text, job.result);
    await shootAll("08-restarted-after-reset", rowOf(c.id));
    // The next run is real work on Claude: stop it here, the restart is what this checks.
    await api("POST", `/api/auto-runs/${next.id}/stop`);
    const stopped = await until("the restarted run to stop", async () => {
      const r = await runOf(next.id);
      return r.status !== "running" ? r : null;
    }, 3 * 60_000, 1000);
    await sleep(20_000);
    assert.equal(jobs().filter((j) => j.state === "waiting" || j.state === "running").length, 0, "no restart is left waiting");
    assert.equal((await state()).runs.length, c.runs + 1, "one run started, once");
    ok("an all-out queue restarted one minute after the reset, with nobody clicking", `${job.result} (${Math.round((startedAt - c.job.due_at) / 1000)} s after its time); then stopped by the rehearsal: ${stopped.status}`);
    report.restart.cycles.push({ kind: "restart", run: c.id, job, next: { id: next.id, status: stopped.status, reasons: stopped.reasons } });
  }
  assert.deepEqual(heads().filter((h) => h !== "main" && h !== report.failover?.end?.branch), [], "the stopped runs pushed nothing");
}

await until("every run to end", async () => ((await state()).runs.some((r) => r.status === "running") ? null : true), 120_000, 1000).catch(() => undefined);
report.gh = ghCalls().map((c) => c.args.slice(0, 2).join(" "));
report.jobs = jobs();
writeRecord();
console.log("\n==== rehearsal ====");
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}${r.detail ? `: ${r.detail}` : ""}`);
await stopHub();
process.exit(results.every((r) => r.ok) ? 0 : 1);
