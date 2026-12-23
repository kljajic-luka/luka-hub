#!/usr/bin/env node
/* global console, setTimeout */
/**
 * Renews Sotto on the iPhone (ADR 0086 decision 11). Free signing lasts seven days, so the Mac
 * builds the app from main and installs it over Wi-Fi, at night and with nobody there.
 *
 *   node ops/sotto-iphone-install.mjs                       build and install now
 *   node ops/sotto-iphone-install.mjs --force               also when the installed one is still fresh
 *   node ops/sotto-iphone-install.mjs --dry-run             say what a run would do; the phone is only looked up
 *   node ops/sotto-iphone-install.mjs --dry-run --ask-phone also ask the phone whether Sotto is in use (reads only)
 *   node ops/sotto-iphone-install.mjs --launchd             print the nightly job
 *   node ops/sotto-iphone-install.mjs --launchd --write     write it to ~/Library/LaunchAgents
 *
 * It never loads the job. The command that does is printed after --write, for Luka.
 *
 * The signing team comes from SOTTO_TEAM, or "team" in .hub/sotto-iphone.json. The phone is the
 * one paired iPhone, or SOTTO_PHONE, or "phone" in the same file. Neither is ever printed or
 * logged. The log has one line a run: when, what came of it, and how long it took.
 *
 * Options: --at HH:MM (default 03:30), --wait MINUTES (for a phone that is away or in use),
 *   --work-dir, --hub-dir, --log, --profiles-dir, --agents-dir, --remote, --node, --repo
 *   --nightly is what the job passes: it waits, keeps to the night and counts missed nights.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const LABEL = "com.luka.sotto-iphone";
export const APP_ID = "dev.lukakljajic.sotto.phone";
export const BUNDLE_IDS = [APP_ID, `${APP_ID}.keyboard`];
const APP_GROUP = "group.dev.lukakljajic.sotto";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A signature with fewer days than this is renewed, so one missed night never matters. */
export const FRESH_DAYS = 6;
/** The app holds the microphone for at most 60 minutes after a take. Ten more, to be sure. */
export const HOLD_MINUTES = 70;
const POLL = 5 * MINUTE;
/** Long enough for a hold that began just before the job to end. */
const NIGHT_WAIT_MINUTES = 90;
/** After this the night is over: he may be holding the phone. */
const NIGHT_MINUTES = 150;
/** With less than this left, a Mac that woke late installs anyway: the app would stop opening. */
const URGENT_DAYS = 2;
const LOG_LINES = 200;

// ---------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------

/** Name, date and app of a signing profile. The plist sits in plain text inside the signed file. */
export function readProfile(bytes) {
  const text = bytes.toString("latin1");
  const id = /<key>application-identifier<\/key>\s*<string>[^.<]+\.([^<]+)<\/string>/.exec(text)?.[1];
  const expires = Date.parse(/<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/.exec(text)?.[1] ?? "");
  return id && Number.isFinite(expires) ? { id, expires } : null;
}

export const isFresh = (expires, now) => Number.isFinite(expires) && expires - now >= FRESH_DAYS * DAY;

/** The paired iPhone in `devicectl list devices`, never a simulator and never a guess between two. */
export function pickPhone(list, wanted) {
  const phones = (list?.result?.devices ?? []).filter((d) => {
    const hw = d.hardwareProperties ?? {};
    const link = d.connectionProperties ?? {};
    return (hw.productFamily ?? hw.deviceType) === "iPhone" && hw.reality !== "simulated" && link.transportType !== "sameMachine" && link.pairingState === "paired";
  });
  const named = wanted ? phones.filter((d) => d.identifier === wanted || d.hardwareProperties?.udid === wanted) : phones;
  if (named.length > 1) return { state: "several" };
  if (named.length === 0 || (named[0].connectionProperties.tunnelState ?? "unavailable") === "unavailable") return { state: "away" };
  return { state: "there", id: named[0].identifier };
}

/** Is a process of Sotto's app or keyboard on the phone? null: the list does not say. */
export function sottoRuns(list) {
  const paths = (list?.result?.runningProcesses ?? []).map((p) => p.executable).filter((p) => typeof p === "string" && p);
  return paths.length === 0 ? null : paths.some((p) => p.includes("/Sotto.app/"));
}

/** The latest change in a file listing. Only dates are read, whatever the fields around them are called. */
export function newestChange(listing) {
  let newest = null;
  const walk = (value, key = "") => {
    if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, Array.isArray(value) ? key : k);
    else if (/mod.*(date|time)|mtime/i.test(key)) {
      // A bare number is seconds, since 2001 as Apple counts or since 1970.
      const at = typeof value === "number" ? (value < 1_200_000_000 ? value + 978_307_200 : value) * 1000 : Date.parse(value);
      if (Number.isFinite(at) && (newest === null || at > newest)) newest = at;
    }
  };
  walk(listing?.result);
  return newest;
}

/**
 * May the phone hold a take? iOS keeps an app it has put to sleep in the list of processes for
 * days, so "it runs" alone would refuse every night. Every take changes a file, and the
 * microphone closes at most 60 minutes after the last one: later than that, nothing is held.
 * Whatever the phone does not answer counts as "may be".
 */
export function takeState({ runs, changed, now }) {
  if (runs === false) return "free";
  if (runs === null || changed === null) return "unknown";
  return now - changed > HOLD_MINUTES * MINUTE ? "free" : "in use";
}

/**
 * What may be kept of Xcode's output: the lines about what went wrong, not the commands it ran.
 * The whole output names the Apple account and the certificate that signs, and an error can name
 * the phone. Those words go.
 */
export function buildErrors(text, { team, phone } = {}) {
  const lines = text.split("\n").filter((line) => /error|failed|errSec/i.test(line) && !/^\s*(\/\S+ -|builtin-|export |cd )/.test(line));
  let kept = [...new Set(lines.map((line) => line.trim()))].slice(-100).join("\n");
  for (const [secret, word] of [[team, "<team>"], [phone, "<iphone>"]]) if (secret) kept = kept.split(secret).join(word);
  return kept
    .replace(/(Apple Develop(?:ment|er)|iPhone (?:Developer|Distribution)|Apple Distribution): [^"'\n]*/g, "$1: <signer>")
    .replace(/[^\s"'<>()]+@[^\s"'<>()]+/g, "<address>")
    .replace(/\b(device|iPhone) ["\u201c][^"\u201d\n]*["\u201d]/gi, "$1 <name>")
    // Profiles and phones: 8-4-4-4-12, 8-16, or 40 without a dash, which is also a certificate.
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b[0-9a-f]{8}-[0-9a-f]{16}\b|\b[0-9a-f]{40}\b/gi, "<id>")
    // A team or a certificate: ten capitals and digits, in brackets or with a digit among them.
    .replace(/(?<=\()[A-Z0-9]{10}(?=\))|\b(?=[A-Z]*[0-9])[A-Z0-9]{10}\b/g, "<id>");
}

/** "HH:MM" to its parts, or null. */
export function parseAt(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value));
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? { hour: Number(m[1]), minute: Number(m[2]) } : null;
}

/** When tonight's window closes. null: this is not the night, the Mac was asleep at the hour. */
export function nightEnd(at, now) {
  for (const daysBack of [0, 1]) {
    const start = new Date(now);
    start.setDate(start.getDate() - daysBack);
    start.setHours(at.hour, at.minute, 0, 0);
    const end = start.getTime() + NIGHT_MINUTES * MINUTE;
    // A minute early is allowed: launchd is not exact.
    if (now >= start.getTime() - MINUTE && now < end) return end;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The nightly job
// ---------------------------------------------------------------------------------------------

const xml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The LaunchAgent. It holds no team and no phone: anyone may read a file in that folder. */
export function renderAgent({ nodeBin, script, home, at, extra = [] }) {
  const pathVar = [...new Set([path.dirname(nodeBin), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"])].join(":");
  const atText = `${String(at.hour).padStart(2, "0")}:${String(at.minute).padStart(2, "0")}`;
  const args = [nodeBin, script, "--nightly", "--at", atText, ...extra];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by ops/sotto-iphone-install.mjs (ADR 0086). Write it again instead of editing. -->
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${LABEL}</string>

    <key>ProgramArguments</key>
    <array>
${args.map((a) => `      <string>${xml(a)}</string>`).join("\n")}
    </array>

    <key>EnvironmentVariables</key>
    <dict>
      <key>HOME</key>
      <string>${xml(home)}</string>
      <key>PATH</key>
      <string>${xml(pathVar)}</string>
    </dict>

    <!-- Only in a signed-in session: signing needs the login keychain. -->
    <key>LimitLoadToSessionType</key>
    <string>Aqua</string>

    <!-- A Mac asleep at the hour runs this when it wakes. The script then decides if it is still night. -->
    <key>StartCalendarInterval</key>
    <dict>
      <key>Hour</key>
      <integer>${at.hour}</integer>
      <key>Minute</key>
      <integer>${at.minute}</integer>
    </dict>

    <key>StandardErrorPath</key>
    <string>${xml(`${home}/Library/Logs/sotto-iphone-install.stderr.log`)}</string>
  </dict>
</plist>
`;
}

/** The node on PATH when it is this one. Homebrew's real path holds a version and goes with it. */
function stableNode(env) {
  const real = fs.realpathSync(process.execPath);
  for (const dir of (env.PATH ?? "").split(":").filter((d) => path.isAbsolute(d))) {
    const bin = path.join(dir, "node");
    if (fs.existsSync(bin) && fs.realpathSync(bin) === real) return bin;
  }
  return process.execPath;
}

function agent(o, { env, out }) {
  const at = parseAt(o.at);
  // Paths given by hand go into the job, or it would use others than the ones just tried.
  const extra = ["work-dir", "hub-dir", "log", "profiles-dir", "remote"].flatMap((name) => (o.given.has(name) ? [`--${name}`, o[name]] : []));
  const plist = renderAgent({ nodeBin: o.node ?? stableNode(env), script: path.join(o.repo, "ops", "sotto-iphone-install.mjs"), home: o.home, at, extra });
  if (!o.write) {
    out(plist);
    return 0;
  }
  // A linked worktree has a file here. It is removed after the merge, and the job with it.
  if (fs.statSync(path.join(o.repo, ".git"), { throwIfNoEntry: false })?.isFile()) {
    out("Not written: this checkout is a worktree and will be removed. Run it from the main checkout.");
    return 1;
  }
  const saved = readJson(path.join(o["hub-dir"], "sotto-iphone.json"));
  const known = settings(o, env);
  if (!known.team) {
    out("Not written: no signing team. Set SOTTO_TEAM for this one command, and it is kept in .hub/.");
    return 1;
  }
  if (saved.team !== known.team || saved.phone !== known.phone) {
    // launchd does not pass on what the shell knew.
    writePrivate(path.join(o["hub-dir"], "sotto-iphone.json"), JSON.stringify({ ...saved, ...known }, null, 2));
    out("Kept the signing team in .hub/.");
  }
  const file = path.join(o["agents-dir"], `${LABEL}.plist`);
  fs.mkdirSync(o["agents-dir"], { recursive: true });
  fs.writeFileSync(file, plist, { mode: 0o644 });
  out(`Wrote ${file}. It is not loaded. To start it:`);
  out(`  launchctl bootout gui/$(id -u)/${LABEL} 2>/dev/null; launchctl bootstrap gui/$(id -u) "${file}"`);
  out("To stop it:");
  out(`  launchctl bootout gui/$(id -u)/${LABEL}; rm "${file}"`);
  return 0;
}

// ---------------------------------------------------------------------------------------------
// Files and commands
// ---------------------------------------------------------------------------------------------

function readJson(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = `${file}.part`;
  fs.rmSync(part, { force: true });
  fs.writeFileSync(part, text, { mode: 0o600 });
  fs.renameSync(part, file);
}

/** The team and the phone. A value of the wrong shape counts as missing, so it cannot be an option. */
function settings(o, env) {
  const saved = readJson(path.join(o["hub-dir"], "sotto-iphone.json"));
  const team = env.SOTTO_TEAM || saved.team;
  const phone = env.SOTTO_PHONE || saved.phone;
  return {
    team: /^[A-Z0-9]{10}$/.test(team ?? "") ? team : undefined,
    phone: /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/.test(phone ?? "") ? phone : undefined
  };
}

const PASSED_ON = ["HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG", "DEVELOPER_DIR"];

/** Runs a program with a small environment and a time limit. Its output is returned, never shown. */
function call(ctx, cmd, args, { minutes = 1, cwd, team } = {}) {
  const env = Object.fromEntries(PASSED_ON.filter((k) => ctx.env[k]).map((k) => [k, ctx.env[k]]));
  if (cmd === "git") env.GIT_TERMINAL_PROMPT = "0";
  if (team) env.SOTTO_TEAM = team;
  const res = spawnSync(cmd, args, { cwd, env, encoding: "utf8", timeout: minutes * MINUTE, killSignal: "SIGKILL", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  return { ok: res.status === 0, missing: res.error?.code === "ENOENT", stdout: res.stdout ?? "", text: `${res.stdout ?? ""}\n${res.stderr ?? ""}` };
}

/** devicectl's answer. Its JSON file is the only output Apple keeps stable, and it goes at once. */
function devicectl(ctx, args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sotto-iphone-"));
  try {
    const file = path.join(dir, "answer.json");
    const res = call(ctx, "xcrun", ["devicectl", ...args, "--json-output", file], { minutes: 2 });
    return res.ok ? readJson(file) : null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** A run that ends here, with the words for the log. `fine`: nothing was needed, so no missed night. */
class Ended extends Error {
  constructor(outcome, { fine = false } = {}) {
    super(outcome);
    this.fine = fine;
  }
}

// ---------------------------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------------------------

function remoteUrl(ctx, o) {
  return o.remote ?? call(ctx, "git", ["-C", o.repo, "remote", "get-url", "origin"]).stdout.trim();
}

/**
 * Main as it is on GitHub, in a folder of its own. Returns the commit and the id of Sotto's folder
 * in it: a change elsewhere in the repository is no reason to end the app and install it again.
 */
function freshCheckout(ctx, o) {
  const dir = path.join(o["work-dir"], "checkout");
  const gitDir = path.join(dir, ".git");
  // Both paths are named, so git never climbs to a repository around this folder and cleans that one.
  const git = (args, opts) => call(ctx, "git", ["-c", "core.hooksPath=/dev/null", `--git-dir=${gitDir}`, `--work-tree=${dir}`, ...args], opts);
  const url = remoteUrl(ctx, o);
  for (const retry of [false, true]) {
    if (retry || !fs.existsSync(gitDir) || !git(["rev-parse", "--git-dir"]).ok) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      git(["init", "--quiet"]);
    }
    if (!url || !git(["fetch", "--quiet", "--depth", "1", "--no-tags", url, "refs/heads/main"], { minutes: 10 }).ok) throw new Ended("failed: could not get main from GitHub");
    const commit = git(["rev-parse", "FETCH_HEAD"]).stdout.trim();
    const clean = git(["checkout", "--quiet", "--force", "--detach", "FETCH_HEAD"], { minutes: 5 }).ok && git(["clean", "-ffdxq"]).ok;
    if (clean && /^[0-9a-f]{40,}$/.test(commit) && git(["status", "--porcelain"]).stdout === "") {
      return { commit, code: git(["rev-parse", "--verify", "--quiet", "FETCH_HEAD:apps/sotto"]).stdout.trim() };
    }
  }
  throw new Ended("failed: could not check out main");
}

function profilesIn(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => /\.(mobileprovision|provisionprofile)$/.test(name))
    .flatMap((name) => {
      const profile = readProfile(fs.readFileSync(path.join(dir, name)));
      return profile && BUNDLE_IDS.includes(profile.id) ? [{ name, file: path.join(dir, name), ...profile }] : [];
    });
}

function move(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (err.code !== "EXDEV") throw err;
    fs.copyFileSync(from, to);
    fs.rmSync(from);
  }
}

const setAsideDir = (o) => path.join(o["work-dir"], "set-aside");

/** Xcode keeps a profile while it is valid. Out of its sight, the build gets a new one. */
function setAside(o, now) {
  const old = profilesIn(o["profiles-dir"]).filter((p) => !isFresh(p.expires, now));
  for (const p of old) move(p.file, path.join(setAsideDir(o), p.name));
}

/** Every set-aside profile goes back, unless a newer one for the same app has taken its place. */
function settleProfiles(o) {
  const current = profilesIn(o["profiles-dir"]);
  for (const p of profilesIn(setAsideDir(o))) {
    if (current.some((c) => c.id === p.id && c.expires > p.expires)) fs.rmSync(p.file);
    else move(p.file, path.join(o["profiles-dir"], p.name));
  }
}

const iosDir = (o) => path.join(o["work-dir"], "checkout", "apps", "sotto", "ios");
const derivedDir = (o) => path.join(o["work-dir"], "derived");
const productPath = (o) => path.join(derivedDir(o), "Build", "Products", "Release-iphoneos", "Sotto.app");
const buildArgs = (o) => [
  "-project", "SottoPhone.xcodeproj", "-scheme", "SottoPhone", "-configuration", "Release",
  "-destination", "generic/platform=iOS", "-derivedDataPath", derivedDir(o), "-allowProvisioningUpdates", "build"
];

/** Until when the built app opens: the earliest date of the app and its keyboard. */
function signedUntil(app) {
  const plugins = path.join(app, "PlugIns");
  const bundles = [app, ...(fs.existsSync(plugins) ? fs.readdirSync(plugins).map((n) => path.join(plugins, n)) : [])];
  const profiles = bundles.flatMap((b) => {
    const file = path.join(b, "embedded.mobileprovision");
    return fs.existsSync(file) ? [readProfile(fs.readFileSync(file))] : [];
  });
  const ids = profiles.map((p) => p?.id);
  return BUNDLE_IDS.every((id) => ids.includes(id)) ? Math.min(...profiles.map((p) => p?.expires ?? NaN)) : NaN;
}

function build(ctx, o, team, phone) {
  const app = productPath(o);
  // Yesterday's app must never be the one that is installed after a failed build.
  fs.rmSync(app, { recursive: true, force: true });
  const project = call(ctx, "xcodegen", ["generate", "--quiet"], { cwd: iosDir(o), team, minutes: 2 });
  if (project.missing) throw new Ended("failed: XcodeGen is not installed");
  const built = project.ok ? call(ctx, "xcodebuild", buildArgs(o), { cwd: iosDir(o), team, minutes: 45 }) : project;
  if (!built.ok) {
    // For whoever looks into it on this Mac. The next run removes it, and a good build writes none.
    writePrivate(path.join(o["work-dir"], "last-build.log"), `${buildErrors(built.text, { team, phone }) || "Xcode named no error."}\n`);
    if (/errSecInternalComponent|User interaction is not allowed/.test(built.text)) throw new Ended("failed: the login keychain did not let Xcode sign");
    if (/No Accounts|No profiles for|requires a provisioning profile|No signing certificate/i.test(built.text)) throw new Ended("failed: Apple gave no signature");
    throw new Ended("failed: the build did not pass");
  }
  const until = signedUntil(app);
  if (!isFresh(until, ctx.now())) throw new Ended("failed: the build has no fresh signature");
  if (!call(ctx, "codesign", ["--verify", "--deep", "--strict", app], { minutes: 2 }).ok) throw new Ended("failed: the signature does not verify");
  return { app, until };
}

/** Asks the phone, and only reads: which processes run, and when Sotto's files last changed. */
function askPhone(ctx, id) {
  const runs = sottoRuns(devicectl(ctx, ["device", "info", "processes", "--device", id]));
  if (runs === false) return "free";
  const dates = [["appGroupDataContainer", APP_GROUP], ["appDataContainer", APP_ID]].map(([type, name]) =>
    newestChange(devicectl(ctx, ["device", "info", "files", "--device", id, "--domain-type", type, "--domain-identifier", name]))
  );
  return takeState({ runs, changed: dates.includes(null) ? null : Math.max(...dates), now: ctx.now() });
}

const NOT_NOW = {
  away: "skipped: the iPhone was not there",
  several: "failed: more than one iPhone is paired, name one in SOTTO_PHONE",
  "in use": "skipped: Sotto was in use on the iPhone",
  unknown: "skipped: the iPhone did not say whether Sotto was in use"
};

/** The phone's identifier once it is there and holds no take. Waits until the deadline. */
async function quietPhone(ctx, wanted, deadline) {
  for (;;) {
    const phone = pickPhone(devicectl(ctx, ["list", "devices"]), wanted);
    const state = phone.state === "there" ? askPhone(ctx, phone.id) : phone.state;
    if (state === "free") return phone.id;
    if (state === "several" || ctx.now() + POLL > deadline) throw new Ended(NOT_NOW[state]);
    await ctx.sleep(POLL);
  }
}

// ---------------------------------------------------------------------------------------------
// A run
// ---------------------------------------------------------------------------------------------

const statePath = (o) => path.join(o["work-dir"], "state.json");
const signedDate = (state) => Date.parse(state.signedUntil ?? "");

async function install(o, ctx) {
  const state = readJson(statePath(o));
  const started = ctx.now();
  let deadline = started + o.wait * MINUTE;
  if (o.nightly) {
    const end = nightEnd(parseAt(o.at), started);
    const urgent = signedDate(state) - started < URGENT_DAYS * DAY;
    if (end === null && !urgent) throw new Ended("skipped: the Mac was asleep at the hour, the next night will do", { fine: isFresh(signedDate(state), started) });
    if (end !== null) deadline = Math.min(deadline, end);
  }
  const { team, phone } = settings(o, ctx.env);
  if (!team) throw new Ended("failed: no signing team is set");
  const { commit, code } = freshCheckout(ctx, o);
  if (!o.force && code && state.code === code && isFresh(signedDate(state), ctx.now())) throw new Ended("skipped: the installed app is still fresh", { fine: true });
  if (!fs.existsSync(path.join(iosDir(o), "project.yml"))) throw new Ended("failed: the iPhone app is not on main");
  await quietPhone(ctx, phone, deadline);
  // Locked, it would ask for a password that nobody types, after the profiles were moved.
  if (!call(ctx, "security", ["show-keychain-info"], { minutes: 0.25 }).ok) throw new Ended("failed: the login keychain is locked");

  const buildStart = ctx.now();
  let built;
  setAside(o, buildStart);
  try {
    built = build(ctx, o, team, phone);
  } finally {
    settleProfiles(o);
  }
  const buildSeconds = Math.round((ctx.now() - buildStart) / 1000);

  // The build took minutes, and installing ends a running app: ask again right before.
  const id = await quietPhone(ctx, phone, deadline);
  const installStart = ctx.now();
  if (!call(ctx, "xcrun", ["devicectl", "device", "install", "app", "--device", id, built.app], { minutes: 10 }).ok) throw new Ended("failed: the iPhone did not take the app");
  writePrivate(statePath(o), JSON.stringify({ ...state, commit, code, signedUntil: new Date(built.until).toISOString() }));
  return `installed (build ${buildSeconds} s, install ${Math.round((ctx.now() - installStart) / 1000)} s)`;
}

/** Two runs would move each other's profiles. A lock left behind by a crash does not count. */
function takeLock(o, now) {
  const file = path.join(o["work-dir"], "lock");
  fs.mkdirSync(o["work-dir"], { recursive: true, mode: 0o700 });
  const held = readJson(file);
  if (held.pid && now - held.at < 6 * 60 * MINUTE) {
    try {
      process.kill(held.pid, 0);
      return null;
    } catch {
      // Its process is gone.
    }
  }
  fs.rmSync(file, { force: true });
  try {
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: now }), { flag: "wx" });
  } catch {
    return null;
  }
  return () => fs.rmSync(file, { force: true });
}

const two = (n) => String(n).padStart(2, "0");
const stamp = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

function writeLog(file, line) {
  const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  writePrivate(file, `${[...lines, line].slice(-LOG_LINES).join("\n")}\n`);
}

/** Counts nights without a renewal. The second in a row is the one Luka hears about, once. */
function countNight(o, ctx, missed) {
  const state = readJson(statePath(o));
  const nights = missed ? (state.missedNights ?? 0) + 1 : 0;
  writePrivate(statePath(o), JSON.stringify({ ...state, missedNights: nights }));
  if (nights !== 2) return;
  call(ctx, "osascript", ["-e", 'display notification "The iPhone app was not renewed two nights in a row." with title "Sotto"']);
}

async function live(o, ctx) {
  const release = takeLock(o, ctx.now());
  if (!release) {
    // The run that holds the lock writes tonight's line.
    ctx.out("Another install is running.");
    return 1;
  }
  let outcome;
  let fine = true;
  try {
    fs.rmSync(path.join(o["work-dir"], "last-build.log"), { force: true });
    // Left behind when the Mac went down in the middle of a build.
    settleProfiles(o);
    outcome = await install(o, ctx);
  } catch (err) {
    fine = err instanceof Ended && err.fine;
    // An unexpected error can name a path or a phone, so the log only says that there was one.
    outcome = err instanceof Ended ? err.message : `failed: something unexpected (${/^[A-Z]+$/.test(err?.code ?? "") ? err.code : (err?.name ?? "error")})`;
  } finally {
    release();
  }
  writeLog(o.log, `${stamp(ctx.now())}  ${outcome}`);
  ctx.out(outcome);
  if (!o.nightly && !fine && fs.existsSync(path.join(o["work-dir"], "last-build.log"))) ctx.out(`What Xcode said: ${path.join(o["work-dir"], "last-build.log")}`);
  if (o.nightly) countNight(o, ctx, !fine);
  return fine ? 0 : 1;
}

/** Says what a run would do. Changes nothing, and names neither the phone nor the team. */
function dryRun(o, ctx) {
  const { team, phone } = settings(o, ctx.env);
  const state = readJson(statePath(o));
  const now = ctx.now();
  const main = call(ctx, "git", ["ls-remote", remoteUrl(ctx, o), "refs/heads/main"]).stdout.split(/\s/)[0];
  const fresh = isFresh(signedDate(state), now);
  const old = profilesIn(o["profiles-dir"]).filter((p) => !isFresh(p.expires, now)).length;
  const found = pickPhone(devicectl(ctx, ["list", "devices"]), phone);
  const short = (p) => p.replace(o.home, "~");
  const say = ctx.out;
  say("Dry run: nothing is built, moved or installed.");
  say(`Signing team: ${team ? "set" : "missing, a run would stop here"}`);
  say(`iPhone: ${{ there: "there", away: "not there", several: "more than one is paired, name one in SOTTO_PHONE" }[found.state]}`);
  if (found.state === "there") say(`Sotto on it: ${o["ask-phone"] ? { free: "holds no take", "in use": "in use, a run would wait", unknown: "the iPhone did not say, a run would wait" }[askPhone(ctx, found.id)] : "a run asks the iPhone whether it holds a take"}`);
  say(`Installed by this script: ${state.commit ? `${((signedDate(state) - now) / DAY).toFixed(1)} days of signature left, ${state.commit === main ? "the same commit as main" : "main has moved, a run looks whether Sotto changed"}` : "nothing yet"}`);
  say(`Main: ${main ? "reachable" : "not reachable, a run would stop here"}`);
  if (!o.force && main && state.commit === main && fresh) {
    say("A run would stop here: the installed app is still fresh.");
    return 0;
  }
  say(`Signing profiles to set aside: ${old}`);
  say(`Would check out main into ${short(path.join(o["work-dir"], "checkout"))}`);
  say("Would run: xcodegen generate --quiet");
  say(`Would run: xcodebuild ${buildArgs(o).map(short).join(" ")}`);
  say(`Would run: xcrun devicectl device install app --device <iphone> ${short(productPath(o))}`);
  return 0;
}

function options(argv, env) {
  const home = env.HOME || os.homedir();
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const o = { home, repo, given: new Set(), at: "03:30" };
  const flags = ["nightly", "force", "dry-run", "ask-phone", "launchd", "write", "help"];
  const paths = ["work-dir", "hub-dir", "log", "profiles-dir", "agents-dir", "repo", "node"];
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i].replace(/^--/, "");
    if (flags.includes(name)) o[name] = true;
    else if ([...paths, "remote", "at", "wait"].includes(name) && argv[i + 1] !== undefined) {
      i += 1;
      o[name] = paths.includes(name) ? path.resolve(argv[i]) : argv[i];
      o.given.add(name);
    } else throw new Error(`Unknown option, or one without a value: ${argv[i]}`);
  }
  if (!parseAt(o.at)) throw new Error("--at needs a time such as 03:30");
  o.wait = Number(o.wait ?? (o.nightly ? NIGHT_WAIT_MINUTES : 0));
  if (!(o.wait >= 0 && o.wait <= 600)) throw new Error("--wait needs minutes, 0 to 600");
  // Not in Application Support: a space in the path has broken build scripts before.
  o["work-dir"] ??= path.join(home, "Library", "Developer", "sotto-iphone-install");
  o["hub-dir"] ??= path.join(o.repo, ".hub");
  o.log ??= path.join(home, "Library", "Logs", "sotto-iphone-install.log");
  o["profiles-dir"] ??= path.join(home, "Library", "Developer", "Xcode", "UserData", "Provisioning Profiles");
  o["agents-dir"] ??= path.join(home, "Library", "LaunchAgents");
  // This folder is wiped and rebuilt, so it is never inside a checkout somebody works in.
  if (!path.relative(o.repo, o["work-dir"]).startsWith("..")) throw new Error("--work-dir must be outside this checkout");
  return o;
}

/** The whole script. Tests pass their own environment, clock and stand-ins on PATH. */
export async function main(argv, { env = process.env, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), out = console.log } = {}) {
  let o;
  try {
    o = options(argv, env);
  } catch (err) {
    out(err.message);
    return 2;
  }
  const ctx = { env, now, sleep, out };
  if (o.help) {
    out(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[1].replace(/^[\s\S]*?\/\*\*/, "").replace(/^ \* ?/gm, "").trim());
    return 0;
  }
  if (o.launchd) return agent(o, ctx);
  if (o["dry-run"]) return dryRun(o, ctx);
  // The Mac stays awake while this process lives, no longer.
  spawn("caffeinate", ["-i", "-w", String(process.pid)], { env: { PATH: env.PATH }, stdio: "ignore", detached: true })
    .on("error", () => undefined)
    .unref();
  return live(o, ctx);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
