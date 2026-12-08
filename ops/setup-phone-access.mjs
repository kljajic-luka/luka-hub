#!/usr/bin/env node
/* global console, process, fetch, AbortSignal */
// Sets up and checks phone access to Luka Hub over Tailscale (ADR 0020).
//
//   npm run setup:phone           set up (idempotent), then check everything
//   npm run setup:phone -- --check  only check, change nothing
//
// What it does, in order:
//   1. Finds the Tailscale CLI and checks this Mac is signed in.
//   2. Writes TAILSCALE_ALLOWED_USER=<your Tailscale login> into .hub/mac-app.env
//      (other lines in that file are kept).
//   3. Runs `tailscale serve --bg http://127.0.0.1:3001` (HTTPS on your tailnet only).
//   4. Checks power, keep-awake, the local hub and the phone URL end to end.
// It never sets HUB_TOKEN, never exposes the hub to the internet (no Funnel),
// and never restarts Luka Hub: if a restart is needed it tells you.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(repoRoot, ".hub", "mac-app.env");
const rootEnvFile = path.join(repoRoot, ".env");
const HUB_PORT = 3001;
const checkOnly = process.argv.includes("--check");

const results = [];
const ok = (msg) => results.push({ level: "ok", msg });
const warn = (msg, fix) => results.push({ level: "warn", msg, fix });
const fail = (msg, fix) => results.push({ level: "fail", msg, fix });

function findTailscale() {
  const candidates = [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/opt/homebrew/bin/tailscale",
    "/usr/local/bin/tailscale"
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  const which = spawnSync("/usr/bin/which", ["tailscale"], { encoding: "utf8" });
  return which.status === 0 ? which.stdout.trim() : null;
}

function tailscaleJson(bin, args) {
  const out = execFileSync(bin, [...args, "--json"], { encoding: "utf8", timeout: 15000 });
  return JSON.parse(out);
}

/** Minimal HTTP GET with a hard timeout; returns { status, body } or { error }. */
async function get(url, timeoutMs = 8000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, body: await res.text() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function readEnvLines(file = envFile) {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n") : [];
}

function currentEnvValue(key, file = envFile) {
  for (const line of readEnvLines(file)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, "");
  }
  return undefined;
}

function writeEnvValue(key, value, file = envFile, header = "# Luka Hub.app environment overrides (KEY=value). Not committed.") {
  const lines = readEnvLines(file);
  let replaced = false;
  const next = lines.map((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (m && m[1] === key) {
      replaced = true;
      return `${key}=${value}`;
    }
    return line;
  });
  if (!replaced) {
    while (next.length && next[next.length - 1] === "") next.pop();
    if (next.length === 0) next.push(header);
    next.push(`${key}=${value}`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, next.join("\n") + "\n", { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

function serveIsConfigured(serveStatus) {
  const text = JSON.stringify(serveStatus ?? {});
  return text.includes(`127.0.0.1:${HUB_PORT}`);
}

async function main() {
  console.log(checkOnly ? "Checking phone access (no changes)...\n" : "Setting up phone access...\n");

  // 1. Tailscale on this Mac
  const ts = findTailscale();
  if (!ts) {
    fail("Tailscale is not installed on this Mac.", "Install Tailscale from the Mac App Store, open it and sign in, then run this again.");
    return;
  }
  let status;
  try {
    status = tailscaleJson(ts, ["status"]);
  } catch (error) {
    fail(`Could not talk to Tailscale (${error.message.split("\n")[0]}).`, "Open the Tailscale app from the menu bar and make sure it says Connected.");
    return;
  }
  if (status.BackendState !== "Running") {
    fail(`Tailscale is not connected (state: ${status.BackendState}).`, "Click the Tailscale menu bar icon, sign in, and turn it on.");
    return;
  }
  const self = status.Self ?? {};
  const login = status.User?.[String(self.UserID)]?.LoginName;
  const dnsName = (self.DNSName ?? "").replace(/\.$/, "");
  if (!login || !dnsName.endsWith(".ts.net")) {
    fail("Tailscale is connected but this Mac has no MagicDNS name or login.", "In the Tailscale admin console → DNS, turn on MagicDNS, then run this again.");
    return;
  }
  ok(`Tailscale connected as ${login}; this Mac is ${dnsName}.`);
  const phoneUrl = `https://${dnsName}`;

  // 2. Allowed user for the hub (.hub/mac-app.env + .env for launchd)
  const existingUser = currentEnvValue("TAILSCALE_ALLOWED_USER", envFile);
  const existingRootUser = fs.existsSync(rootEnvFile) ? currentEnvValue("TAILSCALE_ALLOWED_USER", rootEnvFile) : undefined;
  const rootNeedsSync = !fs.existsSync(rootEnvFile) || existingRootUser !== login;
  if (existingUser === login && !rootNeedsSync) {
    ok("Hub only accepts your Tailscale login (TAILSCALE_ALLOWED_USER is set in .hub/mac-app.env & .env).");
  } else if (checkOnly) {
    fail("Hub is not set to accept your Tailscale login across .hub/mac-app.env and .env yet.", "Run `npm run setup:phone` (without --check).");
  } else {
    writeEnvValue("TAILSCALE_ALLOWED_USER", login, envFile);
    writeEnvValue("TAILSCALE_ALLOWED_USER", login, rootEnvFile, "# Luka AI Hub local environment overrides. Not committed.");
    ok(`Wrote TAILSCALE_ALLOWED_USER=${login} to .hub/mac-app.env and .env${existingUser ? ` (was ${existingUser})` : ""}.`);
  }
  if (currentEnvValue("HUB_TOKEN")) {
    warn("HUB_TOKEN is set in .hub/mac-app.env: the Mac app window will ask for it.", "Remove the HUB_TOKEN line unless you chose token login.");
  }

  // 3. tailscale serve (tailnet-only HTTPS → 127.0.0.1:3001)
  let serveStatus = {};
  try {
    serveStatus = tailscaleJson(ts, ["serve", "status"]);
  } catch {
    serveStatus = {};
  }
  if (serveIsConfigured(serveStatus)) {
    ok(`Tailscale Serve already forwards ${phoneUrl} → 127.0.0.1:${HUB_PORT}.`);
  } else if (checkOnly) {
    fail("Tailscale Serve is not set up yet.", "Run `npm run setup:phone` (without --check).");
  } else {
    console.log(`Turning on Tailscale Serve for ${phoneUrl} (only your devices can reach it).`);
    console.log("If Tailscale prints a link to enable HTTPS, open it, click Enable, and this continues.\n");
    const serve = spawnSync(ts, ["serve", "--bg", `http://127.0.0.1:${HUB_PORT}`], { stdio: "inherit", timeout: 300000 });
    if (serve.status === 0) ok(`Tailscale Serve forwards ${phoneUrl} → 127.0.0.1:${HUB_PORT}.`);
    else fail("`tailscale serve` did not finish.", "Enable HTTPS Certificates in the Tailscale admin console → DNS, then run this again.");
  }
  if (Object.values(serveStatus?.AllowFunnel ?? {}).some(Boolean)) {
    warn("Tailscale Funnel is on: something is public on the internet.", "Run `tailscale funnel reset` unless you meant that.");
  }

  // 4a. Power and keep-awake
  const batt = spawnSync("/usr/bin/pmset", ["-g", "batt"], { encoding: "utf8" }).stdout ?? "";
  if (batt.includes("AC Power")) ok("MacBook is on the charger.");
  else warn("MacBook is on battery.", "Plug in the charger: on battery it will run down and then sleep.");
  const assertions = spawnSync("/usr/bin/pmset", ["-g", "assertions"], { encoding: "utf8" }).stdout ?? "";
  if (assertions.includes("Luka Hub is open")) ok("Luka Hub.app is keeping the Mac awake.");
  else warn("Luka Hub.app is not keeping the Mac awake yet.", "Quit Luka Hub (⌘Q) and open it again so the new version starts.");

  // 4b. Local hub
  const health = await get(`http://127.0.0.1:${HUB_PORT}/api/health`);
  if (health.status !== 200) {
    fail("Luka Hub is not running on this Mac.", "Open Luka Hub from /Applications.");
    return;
  }
  const localMe = await get(`http://127.0.0.1:${HUB_PORT}/api/me`);
  if (localMe.status === 200) ok("The Mac app window can use the hub without a login.");
  else fail(`The Mac app window is refused by the hub (HTTP ${localMe.status ?? localMe.error}).`, "Quit Luka Hub (⌘Q) and open it again; if it persists, check .hub/mac-app.env for HUB_TOKEN.");

  // 4c. End to end through Tailscale, the same path the phone takes
  // The first HTTPS request after `tailscale serve` waits for a certificate to be issued
  // (often 10-60 s), so allow a long first try and one retry.
  let remoteMe = await get(`${phoneUrl}/api/me`, 60000);
  if (remoteMe.error) remoteMe = await get(`${phoneUrl}/api/me`, 30000);
  if (remoteMe.status === 200 && remoteMe.body.includes('"tailscale"')) {
    ok(`End to end: ${phoneUrl} answers and signs you in by your Tailscale login.`);
  } else if (remoteMe.status === 401) {
    warn("The phone URL works, but the running hub has not picked up your Tailscale login yet.", "Quit Luka Hub (⌘Q) when no agent is running, open it again, then run `npm run setup:phone -- --check`.");
  } else {
    fail(`Could not reach ${phoneUrl} (${remoteMe.status ?? remoteMe.error}).`, "Check the Tailscale menu bar icon says Connected, then run this again.");
  }

  // Unsafe-exposure guard: the hub must stay on loopback (tailscale serve does the rest)
  const lsof = spawnSync("/usr/sbin/lsof", ["-nP", `-iTCP:${HUB_PORT}`, "-sTCP:LISTEN"], { encoding: "utf8" }).stdout ?? "";
  if (/\*:3001|0\.0\.0\.0:3001/.test(lsof)) warn("The hub listens on all network interfaces, not just this Mac.", "Remove HOST=0.0.0.0 from .hub/mac-app.env.");
  else ok("The hub listens on 127.0.0.1 only; nothing else on your Wi-Fi can reach it.");

  spawnSync("/usr/bin/pbcopy", { input: phoneUrl });
  console.log(`\nPhone address: ${phoneUrl}  (copied to the clipboard)`);
}

await main();
console.log("");
for (const r of results) {
  const icon = r.level === "ok" ? "✓" : r.level === "warn" ? "!" : "✗";
  console.log(`${icon} ${r.msg}`);
  if (r.fix) console.log(`    → ${r.fix}`);
}
const failed = results.some((r) => r.level === "fail");
const warned = results.some((r) => r.level === "warn");
console.log(failed ? "\nNot ready yet: fix the ✗ lines above." : warned ? "\nAlmost: see the ! lines above." : "\nAll set. Open the phone address on your iPhone.");
process.exitCode = failed ? 1 : 0;
