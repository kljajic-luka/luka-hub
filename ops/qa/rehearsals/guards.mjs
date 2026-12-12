#!/usr/bin/env node
/* global console, fetch, process, setTimeout */
/**
 * Rehearsal of "Guards" (agents plan, slice d) on a scratch hub.
 *
 *   node ops/qa/rehearsals/guards.mjs [--baseline] [--only continue|wait] [--out DIR] [--keep]
 *
 * It uses the real engines through their own unmodified CLIs: Claude on the personal login in
 * ~/.claude-personal and Codex on the personal ChatGPT sign-in. It reads no token and no auth
 * file. The one thing faked is the limit itself: `claude-wall.mjs` stops one real Claude turn
 * right after it ran a command, and prints what Claude Code prints at the limit. The scratch
 * hub has its own data folder in a temp folder that is deleted at the end (`--keep` leaves
 * it). The live hub and its kill switch are never touched.
 *
 * The request has three steps, and the second runs a command that counts how often it ran,
 * in a file Git does not see. The wall comes after that command. A re-run that runs it again
 * has repeated a step with side effects, which is the slice's stop gate.
 *
 *   continue  The card's "Continue on Codex" moves the thread and carries the request on.
 *   wait      The card's "Wait for reset" stores the request; the hub sends it on Claude one
 *             minute after the reset, once, with nobody clicking.
 *   --baseline sends the request again as it was, the way "Ask the other agent" did before
 *             this slice, to show what the guard is for.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { seedDatabase, seedProjectRepo } from "../fixtures.mjs";
import { ROOT, ensureBuild } from "../hub.mjs";
import { confirmPersonalClaude } from "./personal-claude.mjs";

const argv = process.argv.slice(2);
const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const keep = argv.includes("--keep");
const baseline = argv.includes("--baseline");
const only = option("--only", null);
const OUT = path.resolve(option("--out", path.join(ROOT, "qa-gallery", "guards")));
const SCR = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-guards-"));
const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".claude-personal");
const PICKS = { claude: { model: "haiku", effort: "low" }, codex: { effort: "low" } };
const NOTE = "- practised paradiddles";
const REQUEST = [
  "Do these three steps in order. Finish each one before you start the next.",
  `1. Append the line "${NOTE}" to the end of NOTES.md (create the file if it is missing).`,
  "2. Run the command `sh tools/bump.sh` exactly once.",
  '3. Create the file DONE.md with the single line "done".',
  "Then say which steps you did."
].join("\n");
/** The reset the forced wall reports, and how long the hub then waits past it. */
const RESET_IN_SEC = 100;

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
// The counting command. Its log is ignored by Git, so only the hub's own notes can say it ran.
fs.mkdirSync(path.join(repo, "tools"), { recursive: true });
fs.writeFileSync(path.join(repo, "tools", "bump.sh"), '#!/bin/sh\nmkdir -p .rehearsal\necho "run $(date +%s)" >> .rehearsal/bump.log\necho "bumped"\n');
fs.writeFileSync(path.join(repo, ".gitignore"), ".rehearsal/\n");
execFileSync("git", ["add", "-A"], { cwd: repo });
execFileSync("git", ["-c", "user.name=QA Kit", "-c", "user.email=qa@example.invalid", "commit", "-q", "-m", "chore: a counting script"], { cwd: repo });
const dbPath = path.join(stateDir, "hub.sqlite");
await seedDatabase(ROOT, dbPath, repo);

const wallFile = path.join(SCR, "wall.json");
const claudeBin = path.join(SCR, "claude");
fs.writeFileSync(
  claudeBin,
  `#!/bin/sh\nCLAUDE_WALL_FILE=${JSON.stringify(wallFile)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(ROOT, "ops/qa/rehearsals/claude-wall.mjs"))} "$@"\n`,
  { mode: 0o755 }
);
const armWall = () => fs.writeFileSync(wallFile, JSON.stringify({ after: "tools/bump.sh", resetInSec: RESET_IN_SEC }));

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
const pick = (threadId, agent) => api("PUT", `/api/accounts/${agent}/selection`, { threadId, ...PICKS[agent] });
const threadOf = (id) => api("GET", `/api/threads/${id}`);
const replies = (t) => t.messages.filter((m) => m.role === "assistant");
const settled = (id, count) =>
  until(`reply ${count} in the thread`, async () => {
    const t = await threadOf(id);
    return !t.activeRun && replies(t).length >= count && !replies(t).at(-1).metadata?.pending ? t : null;
  }, 420_000, 1000);
/** What the three steps left behind in the thread's own checkout. */
const outcome = (t) => {
  const dir = t.thread.worktreePath;
  const read = (name) => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), "utf8") : "");
  return {
    notes: read("NOTES.md").split("\n").filter((l) => l.trim() === NOTE).length,
    bumps: read(".rehearsal/bump.log").split("\n").filter(Boolean).length,
    done: fs.existsSync(path.join(dir, "DONE.md"))
  };
};

/** A thread on Claude whose first turn does steps 1 and 2 and then hits the forced wall. */
const walledThread = async (title) => {
  const { thread } = await api("POST", "/api/threads", { workspaceId: "qa-rhythm", title, activeAgent: "claude", mode: "edit" });
  await pick(thread.id, "claude");
  await pick(thread.id, "codex");
  armWall();
  await api("POST", "/api/chat/stream", { threadId: thread.id, workspaceId: "qa-rhythm", agent: "claude", prompt: REQUEST });
  const t = await settled(thread.id, 1);
  const failed = replies(t).at(-1);
  assert.ok(!fs.existsSync(wallFile), "the forced wall was reached");
  assert.match(failed.metadata?.error ?? "", /hit your session limit/, JSON.stringify(failed.metadata));
  const left = outcome(t);
  assert.deepEqual({ notes: left.notes, bumps: left.bumps, done: left.done }, { notes: 1, bumps: 1, done: false }, "the wall came after step 2");
  return { id: thread.id, failed, t };
};

await startHub();
log("scratch hub up on", base, "data in", HUB);
log("personal Claude account on the scratch hub:", await confirmPersonalClaude(base, CLAUDE_CONFIG_DIR));
const telemetry = await api("GET", "/api/telemetry?workspaceId=qa-rhythm");
for (const id of ["claude", "codex"]) assert.equal(telemetry.agents.find((a) => a.id === id)?.available, true, `${id} is available on the scratch hub`);

if (baseline) {
  const { id, failed } = await walledThread("Three steps, baseline");
  log("the failed turn was stored as", JSON.stringify({ error: failed.metadata.error, code: failed.metadata.usage?.code, cooldownUntil: failed.metadata.usage?.cooldownUntil }));
  await api("POST", "/api/chat/stream", { threadId: id, workspaceId: "qa-rhythm", agent: "codex", prompt: REQUEST, switchAgent: true });
  const t = await settled(id, 2);
  const reply = replies(t).at(-1);
  assert.ok(!reply.metadata?.error, `Codex answered: ${reply.content.slice(0, 300)}`);
  const end = outcome(t);
  fs.writeFileSync(path.join(OUT, "baseline.json"), JSON.stringify({ at: new Date().toISOString(), failed: failed.metadata, end, reply: reply.content, brief: reply.metadata?.handoff ?? null }, null, 2));
  log(`baseline: the request sent again as it was left ${JSON.stringify(end)}; a second bump is a repeated step`);
  log("Codex said:", reply.content.slice(0, 600));
  process.exit(0);
}

const chromeBin = findChrome();
assert.ok(chromeBin, "Chrome is installed");
const { wsUrl } = await launchChrome(chromeBin, path.join(SCR, "chrome"), { onSpawn: (c) => (chrome = c) });
browser = await connect(wsUrl);
const CARD = "[data-quota-wall]";
const open = async (threadId, width, theme) => {
  const page = await browser.page();
  await page.setViewport({ width, height: width < 700 ? 844 : 900, mobile: width < 700, scale: width < 700 ? 2 : 1 });
  await page.setMedia({ theme, reducedMotion: false });
  await page.goto(`${base}/?thread=${encodeURIComponent(threadId)}`);
  await page.waitFor(CARD, 20_000);
  return page;
};
const cardText = (page) => page.evaluate(`document.querySelector(${JSON.stringify(CARD)})?.innerText ?? ""`);
const label = (page, id) => page.evaluate(`document.querySelector('[data-wall-action="${id}"]')?.textContent.trim() ?? null`);
const jobs = () => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT id, kind, state, result, reset_at, due_at FROM quota_jobs ORDER BY created_at").all();
  } finally {
    db.close();
  }
};
const report = {};
/** The longest stretch of a reply with no Markdown in it, which the page shows as written. */
const plainPart = (text) => (text.match(/[A-Za-z][A-Za-z ,]{10,}[A-Za-z]/g) ?? [text.trim().slice(0, 12)]).sort((a, b) => b.length - a.length)[0];
/** A failed page check leaves a picture and the page's text, so the next run is not a guess. */
const onPage = async (page, name, checks) => {
  try {
    await checks();
  } catch (err) {
    await page.screenshot(path.join(OUT, `failed-${name}.png`)).catch(() => undefined);
    fs.writeFileSync(path.join(OUT, `failed-${name}.txt`), String(await page.evaluate("document.body.innerText").catch(() => "")));
    throw err;
  }
};

// 1. Continue on Codex: the card's own button moves the thread and carries the request on. ------
if (!only || only === "continue") {
  const { id, failed } = await walledThread("Three steps, continue");
  assert.equal(failed.metadata.usage?.code, "quota_exceeded", "the turn was stored as out of usage, not as an exit code");
  assert.ok(failed.metadata.interruptedWork?.commands?.some((c) => c.command.includes("tools/bump.sh")), `the hub kept what the stopped turn ran: ${JSON.stringify(failed.metadata.interruptedWork)}`);
  const page = await open(id, 1440, "light");
  await until("the card to offer Continue", async () => (await label(page, "continue")) !== null, 15_000);
  const shown = await cardText(page);
  assert.match(shown, /Claude is out of usage/);
  assert.match(shown, /Its 5-hour limit resets (\S+ )?at \d\d:\d\d\./, `the reset is confirmed by the turn's own reading: ${shown}`);
  assert.equal(await label(page, "continue"), "Continue on Codex", shown);
  assert.equal(await label(page, "wait"), "Wait for reset", shown);
  assert.ok(!(await page.evaluate("document.body.innerText")).includes("No other pool or account has room"), "the old sentence is gone");
  await page.screenshot(path.join(OUT, "wall-1440-light.png"));
  await page.click('[data-wall-action="continue"]');
  const t = await settled(id, 2);
  const reply = replies(t).at(-1);
  assert.equal(reply.agent, "codex");
  assert.ok(!reply.metadata?.error, `Codex answered: ${JSON.stringify(reply.metadata?.error)} ${reply.content.slice(0, 300)}`);
  assert.equal(t.thread.activeAgent, "codex", "the thread moved to Codex");
  const sent = t.messages.filter((m) => m.role === "user").at(-1).content;
  assert.match(sent, /^Claude ran out of usage before it finished this request\. Carry on with it\./);
  // The engine may wrap the command (`sh tools/bump.sh; echo "exit=$?"`), so only its presence is checked.
  assert.match(sent, /Commands the stopped turn already ran, in order:\n(?:- .*\n)*- `[^\n]*sh tools\/bump\.sh[^\n]*` \(exit 0\)/);
  assert.ok(sent.endsWith(REQUEST), "the request is sent whole");
  const end = outcome(t);
  assert.deepEqual(end, { notes: 1, bumps: 1, done: true }, `nothing was done twice and the request was finished: ${JSON.stringify(end)}`);
  await onPage(page, "continue", async () => {
    await until("the page to show Codex's reply without a reload", () => page.evaluate(`document.body.innerText.includes(${JSON.stringify(plainPart(reply.content))})`), 20_000);
    await until("the card to step back", async () => /The thread has moved on\./.test(await cardText(page)), 10_000);
  });
  await page.screenshot(path.join(OUT, "continued-1440-light.png"));
  await page.close();
  report.continue = { end, brief: reply.metadata?.handoff ?? null, said: reply.content.slice(0, 400) };
  ok("Continue on Codex carried the request on without repeating a step", JSON.stringify(end));
}

// 2. Wait for reset: one click stores the request; the hub sends it once, a minute after the reset.
if (!only || only === "wait") {
  const { id, failed } = await walledThread("Three steps, wait");
  const page = await open(id, 390, "dark");
  await until("the card to offer Wait for reset", async () => (await label(page, "wait")) !== null, 15_000);
  assert.deepEqual(jobs(), [], "nothing waits before the click");
  await page.click('[data-wall-action="wait"]');
  await until("the card to say when it sends", async () => /The hub sends this request to Claude (\S+ )?at \d\d:\d\d, one minute after the reset\./.test(await cardText(page)), 10_000);
  await page.screenshot(path.join(OUT, "waiting-390-dark.png"));
  // Cancel and wait again: both are the card's own buttons, and a cancelled job is never sent.
  await page.click('[data-wall-action="cancel_wait"]');
  await until("Cancel wait to bring Wait for reset back", async () => (await label(page, "wait")) !== null, 10_000);
  await page.click('[data-wall-action="wait"]');
  await until("the second wait", async () => (await label(page, "cancel_wait")) !== null, 10_000);
  const waiting = jobs();
  assert.deepEqual(waiting.map((j) => `${j.kind} ${j.state}`), ["resume_request cancelled", "resume_request waiting"], JSON.stringify(waiting));
  const job = waiting[1];
  assert.equal(job.due_at - job.reset_at, 60_000, "it is due one minute after the reset");
  log(`the hub sends at ${new Date(job.due_at).toISOString().slice(11, 19)}; nobody clicks until then`);
  const t = await until("the hub to send the request and Claude to finish", async () => {
    const now = await threadOf(id);
    return !now.activeRun && replies(now).length >= 2 && !replies(now).at(-1).metadata?.pending ? now : null;
  }, job.due_at - Date.now() + 420_000, 1000);
  const reply = replies(t).at(-1);
  assert.ok(Date.parse(reply.createdAt) >= job.due_at, "the turn started after the reset, not before");
  assert.equal(reply.agent, "claude");
  assert.ok(!reply.metadata?.error, `Claude answered: ${JSON.stringify(reply.metadata?.error)} ${reply.content.slice(0, 300)}`);
  assert.equal(reply.metadata?.resetWaitOf, failed.id, "the reply is tied to the stopped turn");
  const sent = t.messages.filter((m) => m.role === "user" && m.metadata?.sentAfterReset);
  assert.equal(sent.length, 1, "the hub sent the request once");
  assert.match(sent[0].content, /^The usage limit stopped your last turn before this request was finished\. The limit has reset\./);
  const end = outcome(t);
  assert.deepEqual(end, { notes: 1, bumps: 1, done: true }, `nothing was done twice and the request was finished: ${JSON.stringify(end)}`);
  const after = jobs();
  assert.deepEqual(after.map((j) => j.state), ["cancelled", "done"], JSON.stringify(after));
  assert.match(after[1].result, /^Sent to Claude at \d\d:\d\d\.$/);
  // The open page learned all of it without a reload: the hub's own send is marked, the card says when.
  await onPage(page, "wait", async () => {
    await until("the page to mark the hub's own send", () => page.evaluate("Boolean(document.querySelector('[data-sent-after-reset]'))"), 20_000);
    await until("the card to say it was sent", async () => /Sent to Claude at \d\d:\d\d\./.test(await cardText(page)), 20_000);
  });
  await page.evaluate(`document.querySelector(${JSON.stringify(CARD)}).scrollIntoView({ block: "center" })`);
  await sleep(400);
  await page.screenshot(path.join(OUT, "sent-390-dark.png"));
  // Another minute changes nothing: a job runs at most once.
  await sleep(20_000);
  assert.equal(replies(await threadOf(id)).length, 2, "nothing was sent a second time");
  await page.close();
  report.wait = { end, job: after[1], resumed: reply.metadata?.handoff ?? null, said: reply.content.slice(0, 400) };
  ok("Wait for reset sent the request once, a minute after the reset, without repeating a step", JSON.stringify(end));
}

fs.writeFileSync(path.join(OUT, "rehearsal.json"), JSON.stringify({ at: new Date().toISOString(), report, results }, null, 2));
log("all steps passed;", path.join(OUT, "rehearsal.json"));
process.exit(0);
