#!/usr/bin/env node
/* global console, process, setTimeout, clearTimeout */
/**
 * Smoke tests for a keep-warm ping on the installed CLIs (agents plan, slice f, section 9).
 *
 *   node ops/qa/rehearsals/keep-warm-smoke.mjs [--engines claude,codex] [--claude-model haiku]
 *        [--codex-model gpt-6.2-sol] [--windows | --windows-only] [--codex-pause 40] [--out FILE]
 *
 * It needs no hub and builds nothing. It talks to the unmodified CLIs on the personal sign-ins
 * (ADR 0057), in a temp folder, with a conversation it makes up, and deletes its own sessions
 * at the end. It reads no token and no auth file, and refuses an API-key sign-in.
 *
 * For each way to ping it asks three things:
 *   1. Does the ping itself read over 90% of its prompt from cache?
 *   2. Is the parent conversation untouched?
 *   3. Is the next real turn still warm?
 *
 * `--windows` also asks the question that decides whether a ping is worth anything: does it
 * extend the cache? Two conversations wait the same time, one is pinged half-way, and both get
 * a real turn at the end. Claude runs with a 5-minute lifetime for this (about 9 minutes in
 * all), Codex with a 40-minute pause. `--windows-only` skips the three quick questions.
 *
 * A run that is killed leaves its temp folder, its Claude project folder and its Codex threads
 * behind; all of them carry "luka-keep-warm" in the path or the working folder.
 *
 * Antigravity is never pinged, here or anywhere else.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const engines = option("--engines", "claude,codex").split(",");
assert.ok(engines.every((e) => e === "claude" || e === "codex"), "only Claude and Codex are ever pinged");
const windowsOnly = argv.includes("--windows-only");
const windows = windowsOnly || argv.includes("--windows");
const claudeModel = option("--claude-model", "haiku");
const codexModel = option("--codex-model", "gpt-6.2-sol");
const codexPause = Number(option("--codex-pause", "40"));
const outFile = option("--out", null);

const WARM_SHARE = 0.9;
const WORK = /hireai|nebcore|nebguard/i;
const SCR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "luka-keep-warm-")));
const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".claude-personal");
const PING = "Reply with the single word ok. Use no tools.";
const TURN = (n) => `Question ${n}: reply with the single word yes. Use no tools.`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const minutes = (n) => n * 60_000;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const pct = (n) => `${(n * 100).toFixed(1)}%`;
const record = { startedAt: new Date().toISOString(), engines: {} };

/** A child env with nothing of this session in it: no API key, no base URL, no session variables. */
const childEnv = (extra = {}) => ({
  PATH: process.env.PATH,
  HOME: os.homedir(),
  USER: os.userInfo().username,
  LOGNAME: os.userInfo().username,
  TMPDIR: os.tmpdir(),
  LANG: process.env.LANG ?? "en_US.UTF-8",
  ...extra
});

/** About 30,000 tokens that no cache has seen: the nonce comes first. */
function filler() {
  const nonce = randomUUID();
  const words = ["amber", "basin", "cedar", "delta", "ember", "fjord", "grove", "harbor", "inlet", "jetty", "knoll", "lagoon"];
  const lines = [`Archive ${nonce}. Keep these records in mind; no answer about them is needed.`];
  for (let i = 0; i < 1500; i++) {
    lines.push(`Record ${i}: ${[1, 5, 7, 11].map((k) => words[(i * k + k) % words.length]).join(" ")} ${(i * 7919) % 10007}`);
  }
  return `${lines.join("\n")}\n\n${TURN(1)}`;
}

/** The cached part of a request. Every turn here adds one line, so a warm one reads nearly all of it. */
const share = (usage) => usage.cacheRead / usage.prompt;
const show = (u) => `prompt ${u.prompt}, from cache ${u.cacheRead}`;

// ---------------------------------------------------------------- Claude

function claudeTurn({ prompt, resume, fork = false, env = {}, cwd }) {
  const args = [
    "-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "dontAsk", "--strict-mcp-config",
    "--model", claudeModel, "--effort", "low"
  ];
  if (resume) args.push("--resume", resume);
  if (fork) args.push("--fork-session", "--no-session-persistence");
  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { cwd, env: childEnv({ CLAUDE_CONFIG_DIR, ...env }), stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), 180_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      const events = out.split("\n").flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
      const result = events.find((e) => e.type === "result");
      const first = events.find((e) => e.type === "assistant" && e.message?.usage);
      if (code !== 0 || !result || result.is_error || !first) {
        reject(new Error(`claude exited ${code}: ${(result?.result ?? err ?? out).slice(-400)}`));
        return;
      }
      const u = first.message.usage;
      const cacheRead = u.cache_read_input_tokens ?? 0;
      const cacheWrite = u.cache_creation_input_tokens ?? 0;
      resolve({
        session: result.session_id,
        model: first.message.model,
        prompt: u.input_tokens + cacheRead + cacheWrite,
        cacheRead,
        cacheWrite,
        write1h: u.cache_creation?.ephemeral_1h_input_tokens ?? null,
        write5m: u.cache_creation?.ephemeral_5m_input_tokens ?? null
      });
    });
    child.stdin.end(prompt);
  });
}

async function claudeSmoke() {
  const status = JSON.parse(
    execFileSync("claude", ["auth", "status", "--json"], { encoding: "utf8", env: childEnv({ CLAUDE_CONFIG_DIR }) })
  );
  assert.equal(status.loggedIn, true, "the personal Claude profile is signed in");
  assert.ok(!WORK.test(`${status.email} ${status.orgName ?? ""}`), "the signed-in Claude account is not a work account");
  const version = execFileSync("claude", ["--version"], { encoding: "utf8", env: childEnv({ CLAUDE_CONFIG_DIR }) }).trim();
  const cwd = path.join(SCR, "claude");
  fs.mkdirSync(cwd);
  // The CLI names its project folder after the working folder; only this run's own is ever removed.
  const sessions = path.join(CLAUDE_CONFIG_DIR, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  const transcript = (id) => createHash("sha256").update(fs.readFileSync(path.join(sessions, `${id}.jsonl`))).digest("hex");
  const files = () => fs.readdirSync(sessions).sort().join(",");
  const result = { version, model: claudeModel };
  try {
    if (!windowsOnly) {
      const t1 = await claudeTurn({ prompt: filler(), cwd });
      const t2 = await claudeTurn({ prompt: TURN(2), resume: t1.session, cwd });
      log("claude turn 2:", show(t2), `(written for an hour: ${t1.write1h}, for five minutes: ${t1.write5m})`);
      const before = [transcript(t1.session), files()];
      const ping = await claudeTurn({ prompt: PING, resume: t1.session, fork: true, cwd });
      const after = [transcript(t1.session), files()];
      const t3 = await claudeTurn({ prompt: TURN(3), resume: t1.session, cwd });
      Object.assign(result, {
        turns: { t1, t2, ping, t3 },
        pingShare: share(ping),
        parentUntouched: before[0] === after[0] && before[1] === after[1],
        nextShare: share(t3)
      });
      result.passed = result.pingShare > WARM_SHARE && result.parentUntouched && result.nextShare > WARM_SHARE;
      log(`claude ping: ${show(ping)} (${pct(result.pingShare)}); parent untouched: ${result.parentUntouched}; next turn ${pct(result.nextShare)}`);
    }

    if (windows) {
      const env = { CLAUDE_CODE_PROMPT_CACHE_TTL: "5m" };
      const [pinged, control] = await Promise.all([claudeTurn({ prompt: filler(), env, cwd }), claudeTurn({ prompt: filler(), env, cwd })]);
      log(`claude window: 5-minute writes ${pinged.write5m}, 1-hour writes ${pinged.write1h}; waiting 4 + 4 minutes`);
      await sleep(minutes(4));
      const mid = await claudeTurn({ prompt: PING, resume: pinged.session, fork: true, env, cwd });
      await sleep(minutes(4));
      const [p, c] = await Promise.all([
        claudeTurn({ prompt: TURN(2), resume: pinged.session, env, cwd }),
        claudeTurn({ prompt: TURN(2), resume: control.session, env, cwd })
      ]);
      result.window = { ttl: "5m", pauseMinutes: 8, first: { pinged, control }, ping: mid, pinged: p, control: c, pingedShare: share(p), controlShare: share(c) };
      log(`claude after 8 minutes: pinged ${pct(result.window.pingedShare)}, not pinged ${pct(result.window.controlShare)}`);
    }
    // With `--windows-only` there is no quick answer to fail; the window's numbers are the result.
    if (windowsOnly) result.passed = true;
    return result;
  } finally {
    fs.rmSync(sessions, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- Codex

/** The smallest JSON-RPC client `codex app-server` needs; one child per turn, like the hub. */
async function withCodex(cwd, fn) {
  const env = childEnv();
  const child = spawn("codex", ["app-server"], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  const pending = new Map();
  const listeners = new Set();
  let nextId = 1;
  let buffer = "";
  let err = "";
  const fail = (e) => {
    for (const p of pending.values()) p.reject(e);
    pending.clear();
    for (const l of listeners) l(null, e);
  };
  child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  child.on("error", fail);
  child.on("close", (code) => fail(new Error(`codex app-server exited ${code}: ${err.slice(-400)}`)));
  const write = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  child.stdout.on("data", (d) => {
    buffer += d;
    for (let i = buffer.indexOf("\n"); i >= 0; i = buffer.indexOf("\n")) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.method && msg.id !== undefined) write({ id: msg.id, result: { decision: "decline" } });
      else if (msg.method) for (const l of listeners) l(msg);
      else if (pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
        else p.resolve(msg.result);
      }
    }
  });
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { method, resolve, reject });
      write({ id, method, params });
    });
  try {
    await request("initialize", { clientInfo: { name: "luka_hub", title: "Luka Hub", version: "0.0.0" }, capabilities: { experimentalApi: true } });
    write({ method: "initialized" });
    const { account } = await request("account/read", {});
    assert.equal(account?.type, "chatgpt", "Codex runs on the personal ChatGPT sign-in, never on an API key");
    const runTurn = (threadId, text, effort) =>
      new Promise((resolve, reject) => {
        const counts = [];
        const seen = [];
        const timer = setTimeout(
          () => done(new Error(`codex turn timed out; last events: ${seen.slice(-6).join(", ") || "none"}; stderr: ${err.slice(-400) || "empty"}`)),
          180_000
        );
        const done = (e, value) => {
          clearTimeout(timer);
          listeners.delete(listen);
          if (e) reject(e);
          else resolve(value);
        };
        const listen = (msg, e) => {
          if (e) return done(e);
          seen.push(msg.method === "error" ? `error ${JSON.stringify(msg.params).slice(0, 300)}` : msg.method);
          if (msg.params?.threadId !== threadId) return;
          if (msg.method === "thread/tokenUsage/updated") counts.push(msg.params);
          if (msg.method !== "turn/completed") return;
          const { turn } = msg.params;
          // The turn's first request says warm or cold. A resumed thread first sends the last
          // turn's count again, so only counts under this turn's own id are read.
          const usage = counts.find((c) => c.turnId === turn.id)?.tokenUsage.last;
          if (turn.status !== "completed" || !usage) return done(new Error(`codex turn ${turn.status}: ${turn.error?.message ?? "no token count"}`));
          done(null, { turnId: turn.id, prompt: usage.inputTokens, cacheRead: usage.cachedInputTokens, output: usage.outputTokens });
        };
        listeners.add(listen);
        request("turn/start", {
          threadId, input: [{ type: "text", text, text_elements: [] }], cwd, model: codexModel, effort, summary: "auto",
          approvalPolicy: "never", sandboxPolicy: { type: "readOnly", networkAccess: false }
        }).catch(done);
      });
    return await fn({ request, runTurn });
  } finally {
    child.removeAllListeners("close");
    child.kill("SIGTERM");
  }
}

/**
 * What the start of every Codex prompt is built from, as one hash (the contents are never shown).
 * Opening the Codex app rewrites its config and skills, which empties the cache for a reason no
 * ping can help with: a run that saw that happen says so and proves nothing about time.
 */
function codexSetup() {
  const home = path.join(os.homedir(), ".codex");
  const hash = createHash("sha256");
  for (const file of ["config.toml", "AGENTS.md", "skills/.system/.codex-system-skills.marker"]) {
    hash.update(fs.existsSync(path.join(home, file)) ? fs.readFileSync(path.join(home, file)) : "none");
  }
  return hash.digest("hex").slice(0, 12);
}

const threadParams = (cwd) => ({ cwd, model: codexModel, sandbox: "read-only", approvalPolicy: "never", serviceName: "luka_hub" });

async function codexSmoke() {
  const version = execFileSync("codex", ["--version"], { encoding: "utf8", env: childEnv() }).trim();
  const cwd = path.join(SCR, "codex");
  fs.mkdirSync(cwd);
  const started = [];
  const start = () =>
    withCodex(cwd, async ({ request, runTurn }) => {
      const { thread } = await request("thread/start", { ...threadParams(cwd), ephemeral: false });
      started.push(thread.id);
      return { id: thread.id, ...(await runTurn(thread.id, filler(), "medium")) };
    });
  const resume = (id, fn) =>
    withCodex(cwd, async (c) => {
      await c.request("thread/resume", { threadId: id, ...threadParams(cwd), excludeTurns: true });
      return fn(c);
    });
  const turn = (id, n) => resume(id, (c) => c.runTurn(id, TURN(n), "medium"));
  const turnIds = (id) =>
    withCodex(cwd, async ({ request }) => {
      const { thread } = await request("thread/read", { threadId: id, includeTurns: true });
      return thread.turns.map((t) => t.id).join(",");
    });

  const result = { version, model: codexModel, pings: {} };
  try {
    const lowest = await withCodex(cwd, async ({ request }) => {
      const { data } = await request("model/list", {});
      const model = data.find((m) => m.model === codexModel || m.id === codexModel);
      assert.ok(model, `${codexModel} is in the model list`);
      const efforts = model.supportedReasoningEfforts.map((e) => e.reasoningEffort ?? e);
      result.efforts = efforts;
      return ["none", "minimal", "low"].find((e) => efforts.includes(e)) ?? efforts[0];
    });
    result.pingEffort = lowest;
    log("codex efforts:", result.efforts.join(", "), "→ ping at", lowest);

    if (!windowsOnly) {
      const main = await start();
      const id = main.id;
      let last = await turn(id, 2);
      log("codex turn 2:", show(last), `(${pct(share(last))})`);

      // The plan's way was a turn on the same thread, then `thread/rollback`.
      result.rollback = await resume(id, (c) => c.request("thread/rollback", { threadId: id, numTurns: 1 }).then(() => "exists", (e) => e.message.split(", expected")[0]));
      log("codex thread/rollback:", result.rollback);
      if (result.rollback === "exists") last = await turn(id, 2);

      const ways = {
        fork: () =>
          withCodex(cwd, async ({ request, runTurn }) => {
            const { thread } = await request("thread/fork", { threadId: id, ...threadParams(cwd), ephemeral: true, excludeTurns: true });
            return runTurn(thread.id, PING, lowest);
          }),
        prediction_fork: () =>
          resume(id, async ({ request, runTurn }) => {
            const { thread } = await request("thread/fork", { threadId: id, ephemeral: true, experimentalPredictionMode: true, excludeTurns: true });
            return runTurn(thread.id, PING, lowest);
          }),
        turn_then_revert: () =>
          resume(id, async ({ request, runTurn }) => {
            const done = await runTurn(id, PING, lowest);
            await request("thread/revert", { threadId: id, beforeTurnId: done.turnId });
            return done;
          })
      };
      let n = 3;
      for (const [name, ping] of Object.entries(ways)) {
        const before = await turnIds(id);
        const entry = (result.pings[name] = {});
        try {
          entry.ping = await ping();
          entry.pingShare = share(entry.ping);
        } catch (e) {
          entry.error = e.message;
        }
        entry.parentUntouched = (await turnIds(id)) === before;
        const next = await turn(id, n++);
        entry.next = next;
        entry.nextShare = share(next);
        last = next;
        entry.passed = !entry.error && entry.pingShare > WARM_SHARE && entry.parentUntouched && entry.nextShare > WARM_SHARE;
        log(`codex ${name}: ${entry.error ?? `${show(entry.ping)} (${pct(entry.pingShare)})`}; parent untouched: ${entry.parentUntouched}; next turn ${pct(entry.nextShare)}; ${entry.passed ? "pass" : "FAIL"}`);
      }
      result.passed = Object.values(result.pings).some((p) => p.passed);
    }

    if (windows) {
      const setup = [codexSetup()];
      const [pinged, control] = [await start(), await start()];
      const half = codexPause / 2;
      log(`codex window: waiting ${half} + ${half} minutes`);
      await sleep(minutes(half));
      const sendPing = () =>
        withCodex(cwd, async ({ request, runTurn }) => {
          const { thread } = await request("thread/fork", { threadId: pinged.id, ...threadParams(cwd), ephemeral: true, excludeTurns: true });
          return runTurn(thread.id, PING, lowest);
        });
      // A ping that gets no answer is a finding of its own: keep it, and try once more.
      const pingErrors = [];
      const tried = async (e) => {
        pingErrors.push(e.message);
        log("codex ping failed:", e.message);
      };
      const mid = (await sendPing().catch(tried)) ?? (await sendPing().catch(tried)) ?? null;
      setup.push(codexSetup());
      log("codex mid-pause ping:", mid ? show(mid) : "no answer twice");
      await sleep(minutes(half));
      const p = await turn(pinged.id, 2);
      const c = await turn(control.id, 2);
      setup.push(codexSetup());
      const undisturbed = new Set(setup).size === 1;
      result.window = {
        pauseMinutes: codexPause, first: { pinged, control }, ping: mid, pingErrors, pinged: p, control: c, undisturbed,
        pingedShare: share(p), controlShare: share(c)
      };
      log(
        `codex after ${codexPause} minutes: pinged ${pct(result.window.pingedShare)}, not pinged ${pct(result.window.controlShare)}` +
          (undisturbed ? "" : "; the Codex setup changed meanwhile, so this proves nothing")
      );
    }
    // With `--windows-only` there is no quick answer to fail; the window's numbers are the result.
    if (windowsOnly) result.passed = true;
    return result;
  } finally {
    for (const threadId of started) {
      await withCodex(cwd, ({ request }) => request("thread/delete", { threadId })).catch((e) => log(`codex thread ${threadId} was not deleted: ${e.message}`));
    }
  }
}

// ----------------------------------------------------------------

const run = { claude: claudeSmoke, codex: codexSmoke };
const settled = await Promise.allSettled(engines.map((e) => run[e]()));
settled.forEach((s, i) => {
  record.engines[engines[i]] = s.status === "fulfilled" ? s.value : { passed: false, error: s.reason.message };
  if (s.status === "rejected") log(`${engines[i]} FAILED:`, s.reason.message);
});
record.endedAt = new Date().toISOString();
fs.rmSync(SCR, { recursive: true, force: true });
if (outFile) {
  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`);
}
const failed = engines.filter((e) => !record.engines[e].passed);
log(failed.length ? `smoke test failed for: ${failed.join(", ")}` : "smoke tests passed");
process.exit(failed.length ? 1 : 0);
