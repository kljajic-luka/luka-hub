/* global clearTimeout, fetch, setTimeout */
import { execFileSync, spawn } from "node:child_process";
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { seedAccounts, seedAutoRunLedger, seedContextFraction, seedDatabase, seedGuards, seedProjectRepo } from "./fixtures.mjs";

/**
 * The QA kit's throwaway hub (ADR 0028): rebuilds when sources are newer than the build,
 * then boots this checkout's server on a free port with its own temp state and sample data.
 * Shared by `shots.mjs` and the craft gate (`craft.mjs`, ADR 0048).
 */

export const ROOT = path.resolve(import.meta.dirname, "..", "..");

function newestMtime(dir, includeBuild = false) {
  let newest = 0;
  const walk = (d) => {
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name === "node_modules" || (!includeBuild && e.name === "dist") || e.name.startsWith(".")) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else newest = Math.max(newest, fs.statSync(full).mtimeMs);
    }
  };
  walk(dir);
  return newest;
}

function mtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

/** Rebuilds when a source is newer than its build; the log goes next to the shots. */
export function ensureBuild(out) {
  const pkg = (...p) => path.join(ROOT, ...p);
  const fresh =
    mtime(pkg("apps", "web", "dist", "index.html")) >= Math.max(newestMtime(pkg("apps", "web", "src")), mtime(pkg("apps", "web", "index.html"))) &&
    newestMtime(pkg("apps", "server", "dist"), true) >= newestMtime(pkg("apps", "server", "src")) &&
    newestMtime(pkg("packages", "core", "dist"), true) >= newestMtime(pkg("packages", "core", "src")) &&
    fs.existsSync(pkg("apps", "server", "dist", "index.js"));
  if (fresh) return "up to date";
  const started = Date.now();
  const log = path.join(out, "build.log");
  try {
    const output = execFileSync("npm", ["run", "build"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    fs.writeFileSync(log, output);
  } catch (err) {
    fs.writeFileSync(log, `${err.stdout ?? ""}\n${err.stderr ?? ""}`);
    throw new Error(`npm run build failed; see ${log}`);
  }
  return `built in ${((Date.now() - started) / 1000).toFixed(1)} s`;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitHealthy(base, child, ms = 40_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`The throwaway hub exited with code ${child.exitCode}.`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("The throwaway hub did not answer /api/health in 40 s.");
}

/** Give scratch browsers and native probes an authenticated URL. The daemon's
 * own HTTP listener still requires its per-fixture bearer credential. */
async function serveFixture(port, token, child, { freshConnections = false } = {}) {
  const proxy = http.createServer((req, res) => {
    const upstream = http.request({
      host: "127.0.0.1",
      port,
      // A paused hub (M08) closes its idle kept-alive sockets the moment it resumes, under a
      // request it never read. A phone's request arrives on its own connection.
      ...(freshConnections ? { agent: false } : {}),
      method: req.method,
      path: req.url,
      headers: { ...req.headers, authorization: `Bearer ${token}` }
    }, (response) => {
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(res);
      response.on("error", () => res.destroy());
    });
    upstream.on("error", () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    res.once("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    req.pipe(upstream);
  });
  await new Promise((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(0, "127.0.0.1", () => {
      proxy.off("error", reject);
      resolve();
    });
  });
  const close = () => {
    proxy.close();
    proxy.closeAllConnections();
  };
  child.once("exit", close);
  if (child.exitCode !== null || child.signalCode !== null) {
    close();
    throw new Error("The throwaway hub exited before its QA URL was ready.");
  }
  return `http://127.0.0.1:${proxy.address().port}`;
}

/**
 * Runs a long child (xcodebuild, a probe app) without blocking this process. The QA hub's
 * authenticating proxy lives in this process, so a `spawnSync` here would freeze it and the
 * child would never reach the hub. Resolves like `spawnSync`: `{ status, stdout, stderr, error }`.
 */
export function runAsync(cmd, args, { timeout, killSignal = "SIGTERM", ...opts } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    const err = [];
    let error;
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.on("error", (e) => (error = e));
    const timer = timeout ? setTimeout(() => {
      error = new Error(`${path.basename(cmd)} timed out after ${timeout} ms`);
      child.kill(killSignal);
    }, timeout) : undefined;
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status: error ? null : status, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), error });
    });
  });
}

/** Starts this checkout's server against a temp state folder. Inert agents: no real CLI runs. */
export async function bootHub(scratch, o) {
  const stateDir = path.join(scratch, ".hub");
  fs.mkdirSync(stateDir, { recursive: true });
  const repo = seedProjectRepo(path.join(scratch, "projects", "rhythm"));
  const dbPath = path.join(stateDir, "hub.sqlite");
  await seedDatabase(ROOT, dbPath, repo, o.calmFixture);
  // A Claude usage reading of the caller's own (ADR 0066 slice 04: 79 and 80%, out, stale).
  if (o.contextFraction) await seedContextFraction(ROOT, dbPath, o.contextFraction);
  if (o.claudeUsage) fs.writeFileSync(path.join(stateDir, "claude-usage.json"), JSON.stringify(o.claudeUsage));
  if (o.autoRuns) seedAccounts(stateDir);
  if (o.guards) await seedGuards(ROOT, dbPath, stateDir);
  fs.mkdirSync(path.join(scratch, "brain"), { recursive: true });
  const port = await freePort();
  const token = randomBytes(32).toString("hex");
  const inert = "/usr/bin/false";
  const logFile = path.join(scratch, "hub.log");
  const log = fs.openSync(logFile, "a");
  const env = {
    PATH: process.env.PATH,
    HOME: scratch,
    TMPDIR: os.tmpdir(),
    PORT: String(port),
    HOST: "127.0.0.1",
    HUB_DIR: scratch,
    HUB_TOKEN: token,
    HUB_DB_PATH: dbPath,
    WEB_DIST_DIR: o.webDist ?? path.join(ROOT, "apps", "web", "dist"),
    BRAIN_DIR: path.join(scratch, "brain"),
    PROJECTS_ROOT: path.join(scratch, "projects"),
    CLAUDE_BIN: inert,
    AGY_BIN: o.agyReplay ? path.join(ROOT, "ops", "qa", "agy-replay.mjs") : inert,
    ...(o.agyReplay ? { AGY_REPLAY_FILE: o.agyReplay, AGY_REPLAY_STATE: path.join(scratch, "agy-replay-state.json") } : {}),
    CLAUDE_CONFIG_DIR: path.join(scratch, ".claude"),
    WHISPER_SERVER_BIN: inert,
    // The real local transcriber (ADR 0079 dictation proof): the runner's own whisper.cpp and
    // models, found where the hub finds them, or where WHISPER_* point. Audio stays on this host.
    ...(o.whisper
      ? {
          HUB_VOICE: "true",
          WHISPER_SERVER_BIN: process.env.WHISPER_SERVER_BIN || path.join(os.homedir(), ".local", "bin", "whisper-server"),
          WHISPER_MODEL: process.env.WHISPER_MODEL || path.join(os.homedir(), ".local", "share", "whisper", "ggml-medium.en.bin"),
          WHISPER_VAD_MODEL: process.env.WHISPER_VAD_MODEL || path.join(os.homedir(), ".local", "share", "whisper", "ggml-silero-v6.2.0.bin")
        }
      : {}),
    HUB_RETRO: "off",
    // The watch loop builds the day's brief at once, with no GitHub token, repos or push (slice 10d).
    ...(o.morningBrief
      ? { HUB_MORNING_BRIEF: "true", HUB_MORNING_BRIEF_TIME: "00:00", HUB_WATCH_REPOS: "", HUB_GITHUB_READ_TOKEN: "" }
      : { HUB_MORNING_BRIEF: "false" }),
    // The test-only file attachments gate (ADR 0064), passed on for the attachment scripts.
    ...(process.env.HUB_ATTACHMENTS_TEST_ONLY ? { HUB_ATTACHMENTS_TEST_ONLY: process.env.HUB_ATTACHMENTS_TEST_ONLY } : {}),
    // Files that open while the run still works (ADR 0082), off until its last slice.
    ...(process.env.HUB_FILES_IN_REPLY ? { HUB_FILES_IN_REPLY: process.env.HUB_FILES_IN_REPLY } : {}),
    PERSONAL_GIT_NAME: "QA Kit",
    PERSONAL_GIT_EMAIL: "qa@example.invalid",
    ...(o.claudeFake || o.codexFake || o.agyFake
      ? {
          CLAUDE_BIN: path.join(ROOT, "ops", "qa", "claude-fake.mjs"),
          CLAUDE_FAKE_LOG: path.join(scratch, "claude-fake-calls.json"),
          CODEX_FAKE_LOG: path.join(scratch, "codex-fake-calls.json"),
          AGY_FAKE_LOG: path.join(scratch, "agy-fake-calls.json"),
          ...(o.codexFake ? { QA_CODEX_PROVEN: "on" } : {}),
          ...(o.agyFake ? { QA_AGY_PROVEN: "on" } : {}),
          ...(o.realImages || process.env.CLAUDE_QA_REAL_IMAGES === "on" ? { CLAUDE_QA_REAL_IMAGES: "on" } : {})
        }
      : {})
  };
  const fakePictures = Boolean(o.claudeFake || o.codexFake || o.agyFake);
  const claudeFakeLog = fakePictures ? path.join(scratch, "claude-fake-calls.json") : undefined;
  const codexFakeLog = fakePictures ? path.join(scratch, "codex-fake-calls.json") : undefined;
  const agyFakeLog = fakePictures ? path.join(scratch, "agy-fake-calls.json") : undefined;
  const entry = fakePictures
    ? path.join(ROOT, "ops", "qa", "claude-qa-hub.mjs")
    : path.join(ROOT, "apps", "server", "dist", "index.js");
  const start = async () => {
    const child = spawn(process.execPath, [entry], { cwd: scratch, env, stdio: ["ignore", log, log] });
    try {
      await waitHealthy(`http://127.0.0.1:${port}`, child);
      return { child, base: await serveFixture(port, token, child, { freshConnections: Boolean(o.freshConnections) }) };
    } catch (err) {
      child.kill("SIGKILL");
      const tail = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").slice(-1200) : "";
      throw new Error(`${err.message}\n${tail}`);
    }
  };
  const { child, base } = await start();
  let running = child;
  /**
   * Kills this hub at once (as a crash or a power cut would) and starts it again on the same state
   * folder, port and token: what a relaunch keeps is what the hub saved. A new child and QA URL come back.
   */
  const restart = async () => {
    if (running.exitCode === null && running.signalCode === null) {
      const exited = new Promise((resolve) => running.once("exit", resolve));
      running.kill("SIGKILL");
      await exited;
    }
    const next = await start();
    running = next.child;
    return next;
  };
  // After the hub is up: its crash recovery marks any "running" run whose owner is not a real
  // auto-run process as stopped, which would hide the working cards the sample is for.
  if (o.autoRuns) seedAutoRunLedger(stateDir, { receiptShotsDir: o.receiptShots });
  return {
    child,
    base,
    restart,
    logFile,
    ...(claudeFakeLog ? { claudeFakeLog } : {}),
    ...(codexFakeLog ? { codexFakeLog } : {}),
    ...(agyFakeLog ? { agyFakeLog } : {})
  };
}

