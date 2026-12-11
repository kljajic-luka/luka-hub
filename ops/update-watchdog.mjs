#!/usr/bin/env node
/* global AbortSignal, console, fetch, process, setTimeout */
/**
 * The self-check after a hub update (ADR 0046). The updater copies this file to
 * `.hub/update/` before it changes the checkout and starts it detached, so a build is
 * always judged by the script of the build that already worked. Node built-ins only.
 *
 * usage: node watchdog.mjs <.hub/update/pending.json>
 *
 * The restarted hub must answer `/api/health` (which opens its database) several times in a
 * row from one boot. If it does not, the checkout goes back to the previous commit, is
 * rebuilt and restarted, and the receipt says why. Only a failed rollback pushes an alert:
 * the rest is in the morning brief.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const pendingFile = process.argv[2];
const p = JSON.parse(fs.readFileSync(pendingFile, "utf8"));
const dir = path.dirname(pendingFile);
const timing = { everyMs: 5_000, upMs: 3 * 60_000, steady: 4, ...p.timing };
const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (sha) => sha.slice(0, 7);

async function health() {
  try {
    const res = await fetch(`http://127.0.0.1:${p.port}/api/health`, { signal: AbortSignal.timeout(4_000) });
    const body = await res.json();
    if (res.ok && body.ok === true) return body;
    return { ok: false, why: body.db === false ? "its database does not open" : `/api/health answered ${res.status}` };
  } catch {
    return { ok: false, why: "it does not answer" };
  }
}

/** Waits for a hub on `commit` that stays up: one new boot answering `steady` times in a row. */
async function waitForHub(commit, oldBoot) {
  const end = Date.now() + timing.upMs;
  let boot = null;
  let steady = 0;
  let why = "it did not restart";
  while (Date.now() < end) {
    await sleep(timing.everyMs);
    const h = await health();
    if (!h.ok || h.boot === oldBoot || (h.commit && !commit.startsWith(h.commit))) {
      steady = 0;
      if (!h.ok) why = h.why;
      else why = h.boot === oldBoot ? "it did not restart" : `it runs ${h.commit}, not ${short(commit)}`;
      continue;
    }
    if (h.boot !== boot) {
      if (boot) why = "it keeps restarting";
      boot = h.boot;
      steady = 1;
    } else steady += 1;
    if (steady >= timing.steady) return { up: true };
  }
  return { up: false, why };
}

const git = (...args) => execFileSync("git", args, { cwd: p.repoDir, encoding: "utf8" }).trim();
const run = (cmd, args) => spawnSync(cmd, args, { cwd: p.repoDir, stdio: "inherit", timeout: 15 * 60_000 }).status === 0;

function writeJson(file, value) {
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

function finish(status, reason) {
  const at = new Date().toISOString();
  writeJson(path.join(dir, "receipt.json"), {
    kind: p.kind,
    status,
    auto: p.auto,
    from: p.from,
    to: p.to,
    at,
    changes: p.changes,
    native: p.native,
    ...(reason ? { reason } : {})
  });
  // A build that failed its check is not taken again by itself; the next commit on main is.
  if (status !== "ok" && p.kind === "update") writeJson(path.join(dir, "skip.json"), { sha: p.to, at, reason });
  fs.rmSync(pendingFile, { force: true });
  log(`Done: ${status}${reason ? ` (${reason})` : ""}`);
}

async function alert(title, message) {
  const url = process.env.HUB_PUSH_NTFY_URL;
  const topic = process.env.HUB_PUSH_NTFY_TOPIC;
  if (!url || !topic) return;
  const token = process.env.HUB_PUSH_NTFY_TOKEN;
  await fetch(`${url.replace(/\/+$/, "")}/`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ topic, title, message, priority: 4, tags: ["rotating_light"] }),
    signal: AbortSignal.timeout(10_000)
  }).catch((err) => log(`push failed: ${err.message}`));
}

/** Resets to the previous commit and rebuilds. Leaves a checkout that moved since alone. */
function goBack() {
  if (git("rev-parse", "HEAD") !== p.to || git("rev-parse", "--abbrev-ref", "HEAD") !== "main" || git("status", "--porcelain", "--untracked-files=no")) {
    throw new Error("the checkout changed since the update, so it was left alone");
  }
  git("reset", "--hard", "--quiet", p.from);
  if (p.lockChanged && !run("npm", ["ci", "--no-audit", "--no-fund"])) throw new Error("npm ci failed");
  if (!run("npm", ["run", "build"])) throw new Error("npm run build failed");
}

async function main() {
  log(`Checking ${short(p.to)} on port ${p.port}.`);
  const check = await waitForHub(p.to, p.oldBoot);
  if (check.up) return finish("ok");

  log(`The self-check failed: ${check.why}. Going back to ${short(p.from)}.`);
  const failed = `${short(p.to)} failed its self-check: ${check.why}.`;
  try {
    goBack();
    if (p.supervisor !== "launchd") return finish("rolled-back", `${failed} Reopen Luka Hub to start the restored build.`);
    if (!run("launchctl", ["kickstart", "-k", `gui/${process.getuid()}/${p.label}`])) throw new Error(`launchctl could not restart ${p.label}`);
    const back = await waitForHub(p.from, p.oldBoot);
    if (!back.up) throw new Error(`${short(p.from)} did not come back: ${back.why}`);
    finish("rolled-back", failed);
  } catch (err) {
    const reason = `${failed} Going back failed too: ${err.message}.`;
    finish("rollback-failed", reason);
    await alert("Luka Hub update broke the hub", `${reason} See .hub/update/watchdog.log on the Mac.`);
  }
}

await main();
