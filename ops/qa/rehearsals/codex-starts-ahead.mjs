#!/usr/bin/env node
/* global console, fetch, process, setTimeout, performance, TextDecoder, Buffer */
/**
 * Rehearsal of "Codex starts ahead" (agents plan, slice b2; ADR 0057) on a scratch hub.
 *
 *   node ops/qa/rehearsals/codex-starts-ahead.mjs [--fake-codex] [--out DIR] [--keep]
 *
 * Without `--fake-codex` it uses the real engines: Codex on the personal ChatGPT sign-in and
 * Claude on the personal login in ~/.claude-personal, through their own unmodified CLIs. It
 * spends three small Codex turns and one small Claude turn, and reads no token or auth file.
 * With `--fake-codex`, a scripted `codex app-server` answers with today's measured delays and
 * logs every request, so the hub's own part can be checked for free; the Claude step is
 * skipped. The scratch hub has its own data folder in a temp folder that is deleted at the end
 * (`--keep` leaves it). The live hub and its kill switch are never touched.
 *
 * What it does, over the same requests the page sends:
 *   1. The first turn of a Codex thread has no waiting child (its worktree does not exist
 *      yet): it starts as it did before.
 *   2. After it, one child waits. The next turn takes it over and reaches its engine start
 *      within 300 ms of the request.
 *   3. Claude asks a question card, so its Send menu lists Codex: a child waits for that
 *      thread too. "Send and continue on Codex" reaches its engine start within 300 ms.
 *   4. The hub stops and no child is left behind.
 *
 * `rehearsal.json` goes to --out, by default qa-gallery/codex-starts-ahead. Exits 1 when a
 * step fails.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { seedDatabase, seedProjectRepo } from "../fixtures.mjs";
import { ROOT, ensureBuild } from "../hub.mjs";

const TARGET_MS = 300;
const argv = process.argv.slice(2);
const keep = argv.includes("--keep");
const fake = argv.includes("--fake-codex");
const outAt = argv.indexOf("--out");
const OUT = path.resolve(outAt >= 0 ? argv[outAt + 1] : path.join(ROOT, "qa-gallery", "codex-starts-ahead"));
const SCR = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-ahead-"));
const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".claude-personal");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = [];
const ok = (name, detail = "") => {
  results.push({ name, ok: true, detail });
  log("ok  ", name, detail);
};

// ---- The scripted Codex ----------------------------------------------------------------

const FAKE_LOG = path.join(SCR, "fake-codex.log");
const FAKE_BIN = path.join(SCR, "codex");
const FAKE_SCRIPT = `#!${process.execPath}
// A scripted \`codex app-server\` with the delays measured on Codex CLI 0.175.0 (2026-12-12).
const fs = require("node:fs");
if (process.argv[2] !== "app-server") process.exit(0);
const log = (m) => fs.appendFileSync(${JSON.stringify(FAKE_LOG)}, JSON.stringify({ pid: process.pid, at: Date.now(), m }) + "\\n");
let reads = 0;
let thread = 0;
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const DELAY = { initialize: 100, "thread/start": 100, "thread/resume": 100, "account/rateLimits/read": 300, "model/list": 5 };
const answer = (method, params) => {
  const model = "gpt-6.2-sol";
  switch (method) {
    case "account/read": return { account: { type: "chatgpt", planType: "plus", email: "fake@example.invalid" } };
    case "account/rateLimits/read": return { rateLimits: { limitId: "codex", primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: Math.round(Date.now() / 1000) + 3600 }, planType: "plus" } };
    case "model/list": return { data: [] };
    case "thread/start": return { thread: { id: "fake-thread-" + ++thread + "-" + process.pid, model }, model };
    case "thread/resume": return { thread: { id: params.threadId, model }, model };
    case "turn/start": return { turn: { id: "fake-turn", status: "inProgress" } };
    default: return {};
  }
};
let buffer = "";
process.stdin.on("data", (d) => {
  buffer += d;
  let cut;
  while ((cut = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, cut);
    buffer = buffer.slice(cut + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (!msg.method || msg.id === undefined) continue;
    log(msg.method);
    const delay = msg.method === "account/read" ? (reads++ === 0 ? 1100 : 2) : DELAY[msg.method] ?? 2;
    setTimeout(() => {
      send({ jsonrpc: "2.0", id: msg.id, result: answer(msg.method, msg.params ?? {}) });
      if (msg.method === "turn/start") {
        const p = { threadId: msg.params.threadId, turnId: "fake-turn" };
        setTimeout(() => {
          send({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: { ...p, itemId: "m1", delta: "ok" } });
          send({ jsonrpc: "2.0", method: "item/completed", params: { ...p, item: { id: "m1", type: "agentMessage", text: "ok", phase: "final_answer" } } });
          send({ jsonrpc: "2.0", method: "turn/completed", params: { ...p, turn: { id: "fake-turn", status: "completed" } } });
        }, 300);
      }
    }, delay);
  }
});
process.stdin.on("end", () => process.exit(0));
`;

// ---- The scratch hub -------------------------------------------------------------------

assert.ok(fs.existsSync(CLAUDE_CONFIG_DIR) || fake, "the personal Claude profile exists");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
if (fake) {
  fs.writeFileSync(FAKE_BIN, FAKE_SCRIPT, { mode: 0o755 });
  fs.writeFileSync(FAKE_LOG, "");
}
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
    ...(fake ? { CODEX_BIN: FAKE_BIN } : {}),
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
  hub.kill("SIGKILL");
  if (keep) return;
  fs.rmSync(SCR, { recursive: true, force: true });
  const token = path.basename(SCR);
  const projects = path.join(CLAUDE_CONFIG_DIR, "projects");
  for (const name of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    if (name.includes(token)) fs.rmSync(path.join(projects, name), { recursive: true, force: true });
  }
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
log("scratch hub up on", base, fake ? "(scripted Codex)" : "(real Codex)", "data in", HUB);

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
const until = async (what, fn, ms = 60_000, every = 250) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}\n${fs.readFileSync(hubLog, "utf8").slice(-1500)}`);
    await sleep(every);
  }
};

const telemetry = (await api("GET", "/api/telemetry?workspaceId=qa-rhythm")).json;
assert.equal(telemetry.agents.find((a) => a.id === "codex")?.available, true, "Codex is available on the scratch hub");
const accounts = (await api("GET", "/api/accounts")).json.accounts;
const codexAccount = accounts.find((a) => a.agent === "codex");
assert.ok(!/sign in|signed out|api key/i.test(`${codexAccount?.quota?.note ?? ""} ${codexAccount?.quota?.error ?? ""}`), `Codex is signed in with ChatGPT: ${JSON.stringify(codexAccount?.quota)}`);

/** The `codex app-server` children of the scratch hub, as the OS sees them. */
const children = () => {
  const out = execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" });
  return out
    .split("\n")
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m) => m && Number(m[2]) === hub.pid && /app-server/.test(m[3]))
    .map((m) => Number(m[1]));
};
/** A child that stays for 3 s: it has passed its sign-in check (about 1.2 s) and waits. */
const waitingChildren = async (count) => {
  await until(`${count} waiting Codex child(ren)`, async () => {
    const first = children();
    if (first.length !== count) return false;
    await sleep(3000);
    const later = children();
    return later.length === count && first.every((pid) => later.includes(pid));
  }, 60_000, 500);
  return children();
};

const newThread = async (title, activeAgent) => {
  const created = await api("POST", "/api/threads", { workspaceId: "qa-rhythm", title, activeAgent });
  assert.equal(created.status, 201, created.text);
  return created.json.thread.id;
};
const settled = (threadId, replies) =>
  until(`reply ${replies} in ${threadId}`, async () => {
    const t = (await api("GET", `/api/threads/${threadId}`)).json;
    const done = t.messages.filter((m) => m.role === "assistant");
    return !t.activeRun && done.length >= replies && !done.at(-1).metadata?.pending ? t : null;
  }, 420_000, 500);
const lastReply = (t) => t.messages.filter((m) => m.role === "assistant").at(-1);

/** One turn over the request the page sends, timed from the request. */
const turn = async (threadId, body) => {
  const t0 = performance.now();
  const res = await fetch(`${base}/api/chat/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId, workspaceId: "qa-rhythm", ...body }) });
  // Only read the body on a failure: reading it here would wait for the whole turn.
  if (res.status !== 200) assert.fail(`${res.status}: ${await res.text()}`);
  const marks = { route: null, seam: null, start: null, firstModel: null, done: null, startedAhead: false, error: null };
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let cut;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const frame = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const name = /^event: (.+)$/m.exec(frame)?.[1];
      const at = Math.round(performance.now() - t0);
      if (name === "route") marks.route ??= at;
      if (name === "handoff.seam.prepared") marks.seam ??= at;
      if (name === "start" && marks.start === null) {
        marks.start = at;
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        marks.startedAhead = Boolean(data && JSON.parse(data).raw?.startedAhead);
      }
      // A resumed thread first reports its token count in an empty delta: not the model yet.
      const empty = name === "delta" && !JSON.parse(/^data: (.+)$/m.exec(frame)?.[1] ?? "{}").text;
      if (name === "thinking" || name === "tool" || (name === "delta" && !empty)) marks.firstModel ??= at;
      if (name === "error") marks.error ??= frame;
      if (name === "done" || name === "error") marks.done ??= at;
    }
  }
  assert.equal(marks.error, null, `the turn failed: ${marks.error}`);
  return marks;
};
const line = (m) => `start ${m.start} ms${m.seam === null ? "" : `, brief ${m.seam} ms`}, first model event ${m.firstModel} ms, started ahead: ${m.startedAhead}`;

const PROMPT = "Reply with the single word ok. Use no tools.";
const timing = { targetMs: TARGET_MS, codex: fake ? "scripted" : execFileSync("codex", ["--version"], { encoding: "utf8" }).trim() };

// 1. No child waits before the first turn: its worktree does not exist yet. ------------------
const threadA = await newThread("Codex starts ahead", "codex");
await api("GET", `/api/threads/${threadA}`);
await until("no Codex child left from the usage read", () => children().length === 0, 30_000);
await sleep(1500);
assert.deepEqual(children(), [], "nothing waits for a thread whose worktree does not exist yet");
timing.cold = await turn(threadA, { agent: "codex", prompt: PROMPT });
assert.equal(timing.cold.startedAhead, false, "the first turn started its own child");
await settled(threadA, 1);
ok("without a waiting child the turn starts as it did", line(timing.cold));

// 2. One child waits after the turn; the next turn takes it over. -----------------------------
const [waiting] = await waitingChildren(1);
timing.afterCodexTurn = await turn(threadA, { agent: "codex", prompt: PROMPT });
assert.equal(timing.afterCodexTurn.startedAhead, true, "the turn took the waiting child over");
await settled(threadA, 2);
assert.ok(!children().includes(waiting), "the child served one turn and is gone");
ok("a Codex turn after a Codex turn", line(timing.afterCodexTurn));

// 3. A Claude card whose Send menu lists Codex, then "Send and continue on Codex". ------------
if (!fake) {
  const threadB = await newThread("Weekly summary card", "claude");
  await turn(threadB, {
    agent: "claude",
    prompt: "Use no tools and change no files. In one sentence, propose a weekly summary card for this app. Then ask me one question with a question card: which day the week starts on. Offer Monday (recommended) and Sunday."
  });
  const t = await settled(threadB, 1);
  const card = lastReply(t);
  assert.ok(Array.isArray(card.metadata?.questions) && card.metadata.questions.length > 0, `Claude asked with a card: ${card.content.slice(-300)}`);
  const q = card.metadata.questions[0];
  await waitingChildren(2);
  const pick = q.options.find((o) => /monday/i.test(o.label)) ?? q.options[0];
  timing.sendToCodex = await turn(threadB, {
    agent: "codex",
    switchAgent: true,
    prompt: `${q.question} ${pick.label}. ${PROMPT}`,
    questionReply: { messageId: card.id, answers: { [q.id]: pick.label } }
  });
  assert.equal(timing.sendToCodex.startedAhead, true, "the switch took the waiting child over");
  const after = await settled(threadB, 2);
  assert.equal(lastReply(after).agent, "codex");
  ok("Send and continue on Codex", line(timing.sendToCodex));
}

// 4. The hub stops and leaves no child. --------------------------------------------------------
await waitingChildren(fake ? 1 : 2);
const left = children();
hub.kill("SIGTERM");
await until("the scratch hub to stop", () => hub.exitCode !== null || hub.signalCode !== null, 20_000);
await sleep(500);
const alive = left.filter((pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
});
assert.deepEqual(alive, [], "no Codex child outlives the hub");
ok("the hub stops and no Codex child is left", `${left.length} waiting before the stop`);

if (fake) {
  // Every child that served a turn read the sign-in in that turn; a waiting one sent nothing else.
  const byChild = new Map();
  for (const l of fs.readFileSync(FAKE_LOG, "utf8").trim().split("\n")) {
    const { pid, m } = JSON.parse(l);
    byChild.set(pid, [...(byChild.get(pid) ?? []), m]);
  }
  const requests = [...byChild.values()];
  for (const ms of requests.filter((r) => r.includes("turn/start"))) {
    assert.equal(ms.slice(0, ms.indexOf("turn/start")).at(-1) === "thread/start" || ms.includes("thread/resume"), true);
    assert.ok(ms.indexOf("account/read") >= 0 && ms.indexOf("account/read") < ms.indexOf("turn/start"), `sign-in checked before the prompt: ${ms.join(", ")}`);
  }
  const ahead = requests.filter((r) => !r.includes("turn/start") && !r.includes("account/rateLimits/read"));
  for (const ms of ahead) assert.deepEqual(ms, ["initialize", "account/read"], "a waiting child runs the handshake and the sign-in check, and no prompt");
  ok("the sign-in check ran in every turn and no waiting child sent a prompt", requests.map((r) => r.join(" ")).join(" | "));
}

timing.pass = [timing.afterCodexTurn, timing.sendToCodex].filter(Boolean).every((m) => m.start <= TARGET_MS);
fs.writeFileSync(path.join(OUT, "rehearsal.json"), JSON.stringify({ at: new Date().toISOString(), timing, results }, null, 2));
log("timings:", JSON.stringify(timing));
assert.ok(timing.pass, `an engine start took more than ${TARGET_MS} ms: ${JSON.stringify(timing)}`);
log("all steps passed;", path.join(OUT, "rehearsal.json"));
process.exit(0);
