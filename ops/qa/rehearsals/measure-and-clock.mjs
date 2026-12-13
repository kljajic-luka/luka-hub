#!/usr/bin/env node
/* global console, fetch, process, setTimeout */
/**
 * Rehearsal of "Measure and clock" (agents plan, slice c) on a scratch hub.
 *
 *   node ops/qa/rehearsals/measure-and-clock.mjs [--engines claude,codex,antigravity]
 *        [--agy-home DIR] [--out DIR] [--keep]
 *
 * It uses the real engines through their own unmodified CLIs: Claude on the personal login in
 * ~/.claude-personal, Codex on the personal ChatGPT sign-in, Antigravity on the Google account
 * signed in at --agy-home (one of the hub's account folders). It spends two small turns per
 * engine, one more on Claude after a model change, and one side question. It reads no token and
 * no auth file. The scratch hub has its own data folder in a temp folder that is deleted at the
 * end (`--keep` leaves it). The live hub and its kill switch are never touched.
 *
 * What it does:
 *   1. The first turn per engine shows its first request; the second one, sent while the page
 *      is open, updates the warm or cold text with no reload.
 *   2. A model change on Claude is judged by the same rule as the hub's detector.
 *   3. A side question shows in the meter with its tokens and the model that answered; the
 *      thread turns do not.
 *   4. The clock stored the reported windows, with hashed accounts, and the meter and the
 *      windows survive a restart of the hub.
 *
 * No job kind has a runner before slices d to f, so the one-shot job across a restart is
 * covered by the fake-clock test in apps/server/test/usage.test.ts, not here.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
const engines = option("--engines", "claude,codex,antigravity").split(",");
const agyHome = option("--agy-home", null);
const OUT = path.resolve(option("--out", path.join(ROOT, "qa-gallery", "measure-and-clock")));
const SCR = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-measure-"));
const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".claude-personal");
const PICKS = {
  claude: { model: "haiku", effort: "low" },
  codex: { effort: "low" },
  antigravity: { model: "gemini-4-hydrogen", effort: "low" }
};
const PROMPT = "Reply with the single word ok. Use no tools.";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = [];
const ok = (name, detail = "") => {
  results.push({ name, ok: true, detail });
  log("ok  ", name, detail);
};
const until = async (what, fn, ms = 60_000, every = 250) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await sleep(every);
  }
};

assert.ok(fs.existsSync(CLAUDE_CONFIG_DIR), "the personal Claude profile exists");
assert.ok(!engines.includes("antigravity") || (agyHome && fs.existsSync(agyHome)), "--agy-home names a signed-in account folder");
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
const dbPath = path.join(stateDir, "hub.sqlite");
await seedDatabase(ROOT, dbPath, repo);
{
  const db = new DatabaseSync(dbPath);
  db.exec("DELETE FROM usage_events"); // The sample rows: this meter counts real calls only.
  db.close();
}
// The scratch hub knows no account folder; the CLI itself gets the signed-in home.
const agyBin = path.join(SCR, "agy");
if (agyHome) {
  fs.writeFileSync(agyBin, `#!/bin/sh\nHOME=${JSON.stringify(path.resolve(agyHome))} AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 exec agy "$@"\n`, { mode: 0o755 });
}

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
      AGY_BIN: agyHome ? agyBin : "/usr/bin/false",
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
  await until("the scratch hub to come up", async () => {
    if (hub.exitCode !== null) throw new Error(`the scratch hub exited: ${fs.readFileSync(hubLog, "utf8").slice(-1500)}`);
    return fetch(`${base}/api/health`).then((r) => r.ok, () => false);
  }, 40_000, 200);
};
const stopHub = async () => {
  hub.kill("SIGTERM");
  await until("the scratch hub to stop", () => hub.exitCode !== null || hub.signalCode !== null, 20_000);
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
const pick = (threadId, agent, choice) => api("PUT", `/api/accounts/${agent}/selection`, { threadId, ...choice });
const cacheOf = async (threadId, agent) => (await api("GET", `/api/threads/${threadId}`)).thread.agentContextUsage?.[agent]?.cache ?? null;
const turn = async (threadId, agent) => {
  const stream = await api("POST", "/api/chat/stream", { threadId, workspaceId: "qa-rhythm", agent, prompt: PROMPT });
  assert.ok(!/^event: error$/m.test(stream), `${agent} failed: ${stream.slice(-800)}`);
  return cacheOf(threadId, agent);
};

await startHub();
log("scratch hub up on", base, "data in", HUB);
if (engines.includes("claude")) log("personal Claude account on the scratch hub:", await confirmPersonalClaude(base, CLAUDE_CONFIG_DIR));

const chromeBin = findChrome();
assert.ok(chromeBin, "Chrome is installed");
const { wsUrl } = await launchChrome(chromeBin, path.join(SCR, "chrome"), { onSpawn: (c) => (chrome = c) });
browser = await connect(wsUrl);
const RING = 'button[aria-label^="Session context"]';
const open = async (threadId, width, theme) => {
  const page = await browser.page();
  await page.setViewport({ width, height: width < 700 ? 844 : 900, mobile: width < 700, scale: width < 700 ? 2 : 1 });
  await page.setMedia({ theme, reducedMotion: false });
  await page.goto(`${base}/?thread=${encodeURIComponent(threadId)}`);
  await page.waitFor(RING, 20_000);
  await sleep(800);
  return page;
};
const measured = {};

// 1. Two turns per engine. ---------------------------------------------------------------------
const threads = {};
for (const agent of engines) {
  const { thread } = await api("POST", "/api/threads", { workspaceId: "qa-rhythm", title: `Cache on ${agent}`, activeAgent: agent, mode: "edit" });
  threads[agent] = thread.id;
  await pick(thread.id, agent, PICKS[agent]);
  const first = await turn(thread.id, agent);
  assert.ok(first?.first.promptTokens > 0, `${agent} showed its first request: ${JSON.stringify(first)}`);
  assert.equal(first.resumed, false);
  assert.equal(first.cacheBreak, null, "a fresh session is no cache break");

  const page = await open(thread.id, 1440, "light");
  await page.type('textarea[aria-label="Message"]', PROMPT);
  await page.press("Enter");
  const second = await until(`${agent}'s second turn`, async () => {
    const now = await cacheOf(thread.id, agent);
    return now && now.lastRequestAt !== first.lastRequestAt ? now : null;
  }, 180_000, 500);
  assert.equal(second.resumed, true, `${agent} resumed its session`);
  // The state must reach the open page without a reload, and say nothing for Antigravity.
  const known = agent !== "antigravity";
  await until(`the page to show ${agent}'s state without a reload`, () =>
    page.evaluate(`/cache warm$/.test(document.querySelector('${RING}')?.getAttribute("aria-label") ?? "") === ${known}`), 15_000);
  await page.click(RING);
  await page.waitFor('[role="dialog"]', 5_000);
  const share = `(${Math.round((second.first.cacheReadTokens / second.first.promptTokens) * 100)}%)`;
  const text = await until(`the popover to show turn 2's first request ${share}`, () =>
    page.evaluate(`(() => { const t = document.querySelector('[role="dialog"]')?.innerText ?? ""; return t.includes("first request:") && t.includes(${JSON.stringify(share)}) ? t : null; })()`), 15_000);
  assert.match(text, known ? /Cache: Warm until \d\d:\d\d\./ : /Cache: No known window\./, text);
  await page.screenshot(path.join(OUT, `${agent}-1440-light.png`));
  await page.close();
  measured[agent] = { first, second };
  ok(`${agent}: first request shown, text updated live`, `turn 1 ${JSON.stringify(first.first)}, turn 2 ${JSON.stringify(second.first)}, break ${JSON.stringify(second.cacheBreak)}`);
}

// 2. A model change on Claude. -----------------------------------------------------------------
if (engines.includes("claude")) {
  const before = measured.claude.second;
  await pick(threads.claude, "claude", { model: "sonnet", effort: "low" });
  const changed = await turn(threads.claude, "claude");
  const gone = changed.first.cacheReadTokens * 2 < Math.min(changed.first.promptTokens, before.first.promptTokens);
  assert.equal(changed.cacheBreak?.cause ?? null, gone ? "model" : null, JSON.stringify(changed));
  measured.claude.afterModelChange = changed;
  const page = await open(threads.claude, 390, "dark");
  await page.click(RING);
  await page.waitFor('[role="dialog"]', 5_000);
  await sleep(400);
  await page.screenshot(path.join(OUT, "claude-model-change-390-dark.png"));
  await page.close();
  ok("claude: a model change is judged by its first request", `${JSON.stringify(changed.first)}, break ${JSON.stringify(changed.cacheBreak)}`);
}

// 3. The meter. --------------------------------------------------------------------------------
assert.deepEqual((await api("GET", "/api/usage/background")).rows, [], "thread turns are not the hub's own calls");
const asked = engines[0];
await api("POST", "/api/btw", { threadId: threads[asked], answerAgent: asked, question: "Reply with the single word ok.", forceModel: true });
const meter = (await api("GET", "/api/usage/background")).rows;
assert.equal(meter.length, 1, JSON.stringify(meter));
assert.equal(meter[0].kind, "side_question");
assert.equal(meter[0].calls, 1);
{
  const page = await open(threads[asked], 1440, "dark");
  await page.click("[data-usage-pill]");
  await page.waitFor('section[aria-label="The hub\'s own calls today"] table', 10_000);
  await sleep(400);
  await page.screenshot(path.join(OUT, "meter-1440-dark.png"));
  await page.close();
}
ok("the meter shows the side question and nothing else", JSON.stringify(meter));

// 4. The clock's windows, and a restart. ---------------------------------------------------------
const windows = () => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT * FROM quota_windows ORDER BY provider, pool, window").all();
  } finally {
    db.close();
  }
};
const stored = windows();
for (const agent of engines.filter((a) => a !== "antigravity")) assert.ok(stored.some((w) => w.provider === agent), `the clock knows ${agent}'s windows: ${JSON.stringify(stored)}`);
assert.ok(!/@/.test(JSON.stringify(stored)), "no account is stored in plain text");
await stopHub();
await startHub();
const key = (w) => `${w.provider} ${w.pool} ${w.window}`;
assert.deepEqual(windows().map(key), stored.map(key), "the windows survive a restart");
assert.deepEqual((await api("GET", "/api/usage/background")).rows, meter, "the meter survives a restart");
ok("the windows and the meter survive a restart", stored.map(key).join(", "));
await stopHub();

fs.writeFileSync(path.join(OUT, "rehearsal.json"), JSON.stringify({ at: new Date().toISOString(), engines, measured, meter, windows: stored.map(key), results }, null, 2));
log("all steps passed;", path.join(OUT, "rehearsal.json"));
process.exit(0);
