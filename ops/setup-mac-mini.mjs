#!/usr/bin/env node
/* global console, process, fetch, AbortSignal */
// Prints and checks the Mac mini 24/7 setup (ADR 0024 Phase 1).
//
//   npm run setup:mac-mini              print the setup steps, then check this Mac
//   npm run setup:mac-mini -- --check   only check, exit 1 if anything fails
//
// This script never runs sudo and never changes a setting. It only reads state
// (pmset, fdesetup, Tailscale, launchd, the local hub) and prints the commands
// Luka runs himself on the Mac mini. Run it on the Mac mini (or over SSH):
//   ssh <mac-mini> 'cd ~/projects/luka-ai-hub && npm run setup:mac-mini -- --check'
//
// Decisions it checks against (ADR 0024, Phase 1 answers of 2026-12-08):
//   - pmset sleep 0, autorestart 1, womp 1
//   - Remote Login (SSH) on, Tailscale connected
//   - FileVault OFF + automatic login + a UPS, so the hub comes back unattended
//     after a power cut (Claude Code's login lives in the Keychain, so the hub must
//     run as a LaunchAgent in a logged-in session)
//   - the hub under launchd, bound to 127.0.0.1, with HUB_MORNING_BRIEF=true

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LABEL = "com.luka.ai-hub";
const checkOnly = process.argv.includes("--check");

const results = [];
const ok = (msg) => results.push({ level: "ok", msg });
const warn = (msg, fix) => results.push({ level: "warn", msg, fix });
const fail = (msg, fix) => results.push({ level: "fail", msg, fix });

/** Runs a read-only command; never throws. */
function run(bin, args, timeout = 10000) {
  const res = spawnSync(bin, args, { encoding: "utf8", timeout });
  return { code: res.status ?? -1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

/** Parses `pmset -g` into { key: value } for the active power source. */
export function parsePmset(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^\s+([A-Za-z]+)\s+(-?\d+)\b/);
    if (m) out[m[1]] = Number(m[2]);
  }
  return out;
}

/** Reads KEY=value pairs from the repo's .env without printing any secret. */
function readDotEnv() {
  const file = path.join(repoRoot, ".env");
  const env = {};
  if (!fs.existsSync(file)) return env;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

/**
 * The env vars launchd hands the hub (`environment = { ... }` in `launchctl print`).
 * They win over .env, so the check reads them first.
 */
export function parseLaunchdEnv(text) {
  const env = {};
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^\s*environment = \{\s*$/.test(l));
  if (start < 0) return env;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*\}\s*$/.test(line)) break;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*) => (.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  return env;
}

function portOpen(port, host = "127.0.0.1", timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function getJson(url, timeoutMs = 5000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function findTailscale() {
  for (const c of [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/opt/homebrew/bin/tailscale",
    "/usr/local/bin/tailscale"
  ]) {
    if (fs.existsSync(c)) return c;
  }
  const which = run("/usr/bin/which", ["tailscale"]);
  return which.code === 0 ? which.stdout.trim() : null;
}

function machineModel() {
  const res = run("/usr/sbin/system_profiler", ["SPHardwareDataType"], 20000);
  const m = res.stdout.match(/Model Name:\s*(.+)/);
  return m ? m[1].trim() : null;
}

function printSetupSteps() {
  const user = os.userInfo().username;
  const steps = [
    ["Power: never sleep, restart after a power cut, wake on network", "sudo pmset -a sleep 0 autorestart 1 womp 1"],
    ["SSH (Remote Login)", "sudo systemsetup -setremotelogin on"],
    ["Tailscale: install from the Mac App Store, sign in, turn on MagicDNS, then", "npm run setup:phone"],
    ["FileVault off (decision: off + auto-login + UPS)", "sudo fdesetup disable    # then wait for decryption to finish: fdesetup status"],
    [`Automatic login as ${user}`, `System Settings > Users & Groups > Automatically log in as: ${user}`],
    ["UPS: plug it in over USB, then shut down cleanly at 20% battery", "sudo pmset -u haltlevel 20"],
    ["Hub under launchd (127.0.0.1, KeepAlive)", "npm run build && npm run setup:launchd -- --install"],
    ["", `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/${LABEL}.plist`],
    ["Claude quota for the brief: add the statusLine to ~/.claude-personal/settings.json", `"statusLine": { "type": "command", "command": "node ${path.join(repoRoot, "ops", "claude-statusline.mjs")}" }`],
    ["Phone push: build ntfy from source (no supported macOS server build), then run it under launchd", "npm run setup:launchd -- --ntfy --ntfy-bin <path to ntfy> --install    # docs/mac-mini.md, Phone push"],
    ["Read-only GitHub token + push, in the repo's .env (see .env.example)", "HUB_GITHUB_READ_TOKEN=…  HUB_PUSH_NTFY_URL=…  HUB_PUSH_NTFY_TOPIC=…  HUB_MORNING_BRIEF=true"],
    ["Unattended reboot test: pull the power (or restart), wait 3 minutes, then from the MacBook", "ssh <mac-mini> 'cd <repo> && npm run setup:mac-mini -- --check'"]
  ];
  console.log("Mac mini 24/7 setup. Run these yourself on the Mac mini; this script never runs sudo.\n");
  let n = 0;
  for (const [what, cmd] of steps) {
    if (what) console.log(`${++n}. ${what}`);
    console.log(`     ${cmd}`);
  }
  console.log("");
}

async function checkAll() {
  // 0. Which machine is this?
  const model = machineModel();
  if (model && /mac mini/i.test(model)) {
    ok(`This is a ${model}.`);
  } else {
    warn(
      `This is ${model ? `a ${model}` : "not a Mac mini"}, not the Mac mini. The results below describe this machine.`,
      "Run the check on the Mac mini, e.g. over SSH."
    );
  }

  // 1. Power
  const pm = parsePmset(run("/usr/bin/pmset", ["-g"]).stdout);
  for (const [key, want, why] of [
    ["sleep", 0, "never sleeps"],
    ["autorestart", 1, "restarts after a power cut"],
    ["womp", 1, "wakes on network access"]
  ]) {
    if (pm[key] === want) ok(`pmset ${key} ${want}: ${why}.`);
    else fail(`pmset ${key} is ${pm[key] ?? "unset"}, want ${want} (${why}).`, "sudo pmset -a sleep 0 autorestart 1 womp 1");
  }

  // 2. UPS (pmset lists it as a power source when it is connected over USB)
  const ps = run("/usr/bin/pmset", ["-g", "ps"]).stdout;
  if (/UPS/i.test(ps)) ok("A UPS is connected.");
  else warn("No UPS detected.", "With FileVault off the UPS is what rides out short power cuts; plug it in over USB.");

  // 3. SSH
  if (await portOpen(22)) ok("SSH (Remote Login) is on.");
  else fail("SSH (Remote Login) is off.", "sudo systemsetup -setremotelogin on");

  // 4. FileVault + automatic login
  const fv = run("/usr/bin/fdesetup", ["status"]).stdout.trim();
  if (/FileVault is Off/i.test(fv)) ok("FileVault is off (decision: off + auto-login + UPS).");
  else if (/Decryption in progress/i.test(fv)) warn("FileVault decryption is still running.", "Wait until `fdesetup status` says Off.");
  else fail(`FileVault: ${fv || "unknown"}. The decision is off, so the hub returns unattended after a reboot.`, "sudo fdesetup disable");
  const autoLogin = run("/usr/bin/defaults", ["read", "/Library/Preferences/com.apple.loginwindow", "autoLoginUser"]);
  const me = os.userInfo().username;
  if (autoLogin.code === 0 && autoLogin.stdout.trim() === me) ok(`Automatic login as ${me}.`);
  else fail("Automatic login is off.", `System Settings > Users & Groups > Automatically log in as: ${me}`);

  // 5. Tailscale
  const ts = findTailscale();
  if (!ts) {
    fail("Tailscale is not installed.", "Install it from the Mac App Store and sign in.");
  } else {
    const st = run(ts, ["status", "--json"], 15000);
    let status = null;
    try {
      status = JSON.parse(st.stdout);
    } catch {
      status = null;
    }
    if (status?.BackendState === "Running") {
      ok(`Tailscale is connected as ${(status.Self?.DNSName ?? "").replace(/\.$/, "") || "this Mac"}.`);
    } else {
      fail(`Tailscale is not connected (${status?.BackendState ?? "no answer"}).`, "Open Tailscale from the menu bar and sign in.");
    }
  }

  // 6. Hub under launchd. Its EnvironmentVariables win over .env and this shell.
  const lc = run("/bin/launchctl", ["print", `gui/${process.getuid?.() ?? ""}/${LABEL}`]);
  const env = { ...readDotEnv(), ...process.env, ...(lc.code === 0 ? parseLaunchdEnv(lc.stdout) : {}) };
  const HUB_PORT = Number.parseInt(env.PORT || "3001", 10) || 3001;
  if (lc.code === 0) {
    const state = lc.stdout.match(/^\s*state = (.+)$/m)?.[1] ?? "unknown";
    if (state === "running") ok(`launchd runs the hub (${LABEL}).`);
    else fail(`launchd has the hub loaded but it is ${state}.`, `launchctl kickstart -k gui/$(id -u)/${LABEL}`);
    const host = lc.stdout.match(/HOST => (\S+)/)?.[1];
    if (host && host !== "127.0.0.1") fail(`The hub binds ${host}, not 127.0.0.1.`, "npm run setup:launchd -- --install, then bootout and bootstrap again.");
  } else {
    fail("The hub is not under launchd.", "npm run setup:launchd -- --install");
  }
  const health = await getJson(`http://127.0.0.1:${HUB_PORT}/api/health`);
  if (health.status === 200) ok(`The hub answers on 127.0.0.1:${HUB_PORT}.`);
  else fail(`The hub does not answer on 127.0.0.1:${HUB_PORT} (${health.error ?? health.status}).`, `tail ~/Library/Logs/luka-ai-hub.stderr.log`);

  // 7. Morning brief inputs
  if (env.HUB_MORNING_BRIEF === "true") ok("HUB_MORNING_BRIEF=true: this hub runs the collectors and the 07:15 brief.");
  else warn("HUB_MORNING_BRIEF is not true, so this hub runs no collectors and no brief.", "Set HUB_MORNING_BRIEF=true in .env on the Mac mini only.");
  if (env.HUB_GITHUB_READ_TOKEN) ok("A read-only GitHub token is set (value not shown).");
  else warn("HUB_GITHUB_READ_TOKEN is not set; CI and PR collectors are skipped.", "Fine-grained PAT, read-only: Actions, Contents, Pull requests, Metadata on the watched repos.");
  if (env.HUB_PUSH_NTFY_URL && env.HUB_PUSH_NTFY_TOPIC) {
    const ntfy = await getJson(`${env.HUB_PUSH_NTFY_URL.replace(/\/+$/, "")}/v1/health`);
    if (ntfy.body?.healthy === true) ok(`ntfy answers at ${env.HUB_PUSH_NTFY_URL}.`);
    else fail(`ntfy does not answer at ${env.HUB_PUSH_NTFY_URL} (${ntfy.error ?? ntfy.status}).`, "launchctl kickstart -k gui/$(id -u)/com.luka.ntfy (setup: docs/mac-mini.md, Phone push).");
  } else {
    warn("No phone push configured (HUB_PUSH_NTFY_URL / HUB_PUSH_NTFY_TOPIC).", "See docs/mac-mini.md, section Phone push.");
  }

  // 8. Claude quota file from the statusLine
  const quotaFile = env.HUB_STATUSLINE_FILE
    ? path.resolve(repoRoot, env.HUB_STATUSLINE_FILE.replace(/^~(?=$|\/)/, os.homedir()))
    : path.join(repoRoot, ".hub", "claude-statusline.json");
  if (fs.existsSync(quotaFile)) {
    const ageH = (Date.now() - fs.statSync(quotaFile).mtimeMs) / 3_600_000;
    if (ageH < 24) ok(`Claude quota file is ${ageH < 1 ? "under an hour" : `${Math.round(ageH)} h`} old.`);
    else warn(`Claude quota file is ${Math.round(ageH)} h old.`, "It refreshes whenever an interactive Claude Code session draws its status line.");
  } else {
    warn("No Claude quota file yet.", "Add the statusLine (the step list from `npm run setup:mac-mini`), then open one Claude Code session.");
  }

  // 9. Last boot, for the reboot test
  const boot = run("/usr/sbin/sysctl", ["-n", "kern.boottime"]).stdout.match(/sec = (\d+)/);
  if (boot) ok(`Last boot: ${new Date(Number(boot[1]) * 1000).toLocaleString()}. After a reboot test, every line above should still be ✓.`);
}

async function main() {
  if (!checkOnly) printSetupSteps();
  console.log("Checking this Mac (read only)...\n");
  await checkAll();
  for (const r of results) {
    const mark = r.level === "ok" ? "✓" : r.level === "warn" ? "!" : "✗";
    console.log(`${mark} ${r.msg}`);
    if (r.fix) console.log(`    → ${r.fix}`);
  }
  const failed = results.filter((r) => r.level === "fail").length;
  console.log(failed ? `\n${failed} check(s) failed.` : "\nAll required checks passed.");
  if (checkOnly && failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
