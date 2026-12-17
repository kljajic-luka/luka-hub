#!/usr/bin/env node
/* global console, process */
// Carries the hub's personal state from one Mac to another (docs/ideas/2026-12-09-mac-mini-migration.md).
//
//   npm run carry -- export [--hub DIR] [--out DIR] [--rehearsal]   on the old Mac, hub stopped
//   npm run carry -- import FILE.dmg|DIR [--hub DIR] [--projects DIR] [--dry-run] [--force]
//                                                          on the new Mac, after cloning the repos
//
// What travels (nothing here is a login or a token; those live in the Keychain and are signed in again):
//   .hub/hub.sqlite (a consistent snapshot), turns.jsonl, agent-models.json, agy-accounts.json,
//   the auto-run ledger, .env, the Claude auto-memory of each repo, and ~/.claude-personal/settings.json.
// What stays behind on purpose: run logs, worktrees, Antigravity browser profiles, the Whisper model.
//
// The export is one password-encrypted disk image (AES-256) that mounts with a double-click.
// The import rewrites the absolute paths for the new Mac: the repo registry in the database, the
// auto-run ledger, .env and the statusLine path, and re-keys the Claude memory folders, whose names
// are derived from the repo path.
//
// This script never runs sudo and never deletes anything on the source Mac.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const FORMAT = 1;
const VOLUME = "LukaCarry";

// ---------- pure helpers (tested in apps/server/test/carry.test.ts) ----------

/** Claude Code names a project's memory folder after its path: every non-alphanumeric becomes "-". */
export function claudeProjectKey(absPath) {
  return absPath.replace(/[^a-zA-Z0-9]/g, "-");
}

/**
 * Old-to-new absolute path prefixes, most specific first. The hub and MaliRitam move under
 * `projects` (the hub's PROJECTS_ROOT, and not ~/Desktop, which iCloud may sync); the brain stays
 * at ~/luka-brain (the hub's BRAIN_DIR default); anything else only swaps the home directory.
 */
export function buildPathPairs({ oldHome, newHome, projects, repos }) {
  const pairs = [];
  for (const repo of repos) {
    const name = path.basename(repo.path);
    const target = name === "luka-brain" ? path.join(newHome, "luka-brain") : path.join(projects, name);
    pairs.push([repo.path, target]);
  }
  pairs.push([oldHome, newHome]);
  return pairs;
}

/** Maps one absolute path with the first pair whose prefix matches on a path boundary. */
export function mapPath(p, pairs) {
  for (const [from, to] of pairs) {
    if (p === from) return to;
    if (p.startsWith(`${from}/`)) return to + p.slice(from.length);
  }
  return p;
}

/** Rewrites every occurrence of an old prefix in free text (.env, JSON), on a path boundary. */
export function rewriteText(text, pairs) {
  let out = text;
  for (const [from, to] of pairs) {
    if (from === to) continue;
    const re = new RegExp(`${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_.-])`, "g");
    out = out.replace(re, () => to);
  }
  return out;
}

// ---------- small utilities ----------

class CarryError extends Error {}
const log = (msg = "") => console.log(msg);
/** Throws, so the `finally` blocks that detach the image and delete the staging folder always run. */
const fail = (msg) => {
  throw new CarryError(msg);
};

function run(bin, args, opts = {}) {
  const res = spawnSync(bin, args, { encoding: "utf8", ...opts });
  return { code: res.status ?? -1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function walk(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full));
  }
  return out.sort();
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (["out", "hub", "projects", "claude-dir"].includes(key) && next && !next.startsWith("--")) {
        args[key] = next;
        i += 1;
      } else args[key] = true;
    } else args._.push(a);
  }
  return args;
}

function readPassword(prompt, { confirm = false } = {}) {
  if (process.env.CARRY_PASSWORD) return process.env.CARRY_PASSWORD;
  if (!process.stdin.isTTY) fail("No terminal to ask for the password. Run this in a normal Terminal window.");
  const ask = (p) =>
    spawnSync("bash", ["-c", 'IFS= read -rs -p "$1" pw </dev/tty; echo >&2; printf %s "$pw"', "_", p], {
      encoding: "utf8",
      stdio: ["inherit", "pipe", "inherit"]
    }).stdout;
  const first = ask(prompt);
  if (!first) fail("Empty password.");
  if (confirm && ask("Repeat the password: ") !== first) fail("The two passwords differ.");
  return first;
}

function openDb(file, readOnly) {
  return new DatabaseSync(file, { readOnly });
}

function realTables(db) {
  return db
    .prepare("select name, sql from sqlite_master where type = 'table' and name not like 'sqlite_%'")
    .all()
    .filter((t) => !/VIRTUAL TABLE/i.test(t.sql ?? ""))
    .map((t) => t.name);
}

function rowCounts(db) {
  const counts = {};
  for (const name of realTables(db)) counts[name] = db.prepare(`select count(*) as n from "${name}"`).get().n;
  return counts;
}

function git(repo, ...args) {
  const res = run("git", ["-C", repo, ...args]);
  return res.code === 0 ? res.stdout.trim() : null;
}

function claudeDirOf(args) {
  return args["claude-dir"] ?? path.join(os.homedir(), ".claude-personal");
}

// ---------- export ----------

function hubIsRunning() {
  const res = run("pgrep", ["-fl", "apps/server/dist/index.js|Luka Hub.app"]);
  return res.code === 0 ? res.stdout.trim() : "";
}

function exportCarry(args) {
  const rehearsal = Boolean(args.rehearsal);
  const running = hubIsRunning();
  if (running && !rehearsal) {
    fail(
      `The hub is still running, so its database would keep changing after this snapshot:\n${running}\n` +
        "Quit Luka Hub (menu bar icon > Quit), make sure no auto-run is active, then run this again.\n" +
        "(--rehearsal takes a snapshot anyway, for testing the import. Never carry a rehearsal.)"
    );
  }
  const hubRoot = path.resolve(args.hub ?? repoRoot);
  const hubDb = path.join(hubRoot, ".hub", "hub.sqlite");
  if (!fs.existsSync(hubDb)) fail(`No database at ${hubDb}. Pass the hub checkout with --hub DIR.`);

  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "luka-carry-"));
  fs.chmodSync(stage, 0o700);
  try {
    packAndEncrypt(args, { rehearsal, hubRoot, hubDb, stage });
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

/** A single-file SQLite snapshot including committed WAL pages; no packaging, credentials or home lookup. */
export function snapshotDatabase(source, snapshot) {
  const src = openDb(source, true);
  try {
    src.prepare("VACUUM INTO ?").run(snapshot);
  } finally {
    src.close();
  }
  const db = openDb(snapshot, true);
  try {
    const integrity = db.prepare("pragma integrity_check").get().integrity_check;
    if (integrity !== "ok") fail(`Snapshot failed its integrity check: ${integrity}`);
    const rows = rowCounts(db);
    const workspaces = db.prepare("select path from workspaces").all().map((r) => r.path);
    return { integrity, rows, workspaces };
  } finally {
    db.close();
  }
}

function packAndEncrypt(args, { rehearsal, hubRoot, hubDb, stage }) {
  const files = [];
  const put = (rel, from) => {
    copyFile(from, path.join(stage, rel));
    files.push(rel);
  };

  // 1. The database, as one consistent file (VACUUM INTO folds the WAL in).
  const snapshot = path.join(stage, "hub", "hub.sqlite");
  fs.mkdirSync(path.dirname(snapshot), { recursive: true });
  const { integrity, rows, workspaces } = snapshotDatabase(hubDb, snapshot);
  files.push("hub/hub.sqlite");

  // 2. Small hub state files and the auto-run ledger.
  for (const name of ["turns.jsonl", "agent-models.json", "agy-accounts.json"]) {
    const f = path.join(hubRoot, ".hub", name);
    if (fs.existsSync(f)) put(path.join("hub", name), f);
  }
  const autoRun = path.join(hubRoot, ".hub", "auto-run");
  for (const sub of ["ledger.json", "runs", "claims"]) {
    const p = path.join(autoRun, sub);
    if (!fs.existsSync(p)) continue;
    if (fs.statSync(p).isDirectory()) for (const rel of walk(p)) put(path.join("hub", "auto-run", sub, rel), path.join(p, rel));
    else put(path.join("hub", "auto-run", sub), p);
  }
  const envFile = path.join(hubRoot, ".env");
  if (fs.existsSync(envFile)) put("hub/dot-env", envFile);

  // 3. Claude auto-memory per repo, and the personal settings.
  const claudeDir = claudeDirOf(args);
  const repoPaths = [...new Set([hubRoot, ...workspaces])];
  const repos = repoPaths.map((p) => ({
    path: p,
    name: path.basename(p),
    branch: git(p, "rev-parse", "--abbrev-ref", "HEAD"),
    head: git(p, "rev-parse", "HEAD"),
    remote: git(p, "remote", "get-url", "origin")
  }));
  for (const repo of repos) {
    const memDir = path.join(claudeDir, "projects", claudeProjectKey(repo.path), "memory");
    if (!fs.existsSync(memDir)) continue;
    for (const rel of walk(memDir)) put(path.join("claude", "memory", repo.name, rel), path.join(memDir, rel));
  }
  const settings = path.join(claudeDir, "settings.json");
  if (fs.existsSync(settings)) put("claude/settings.json", settings);

  // 4. This script travels along, so the new Mac needs nothing from the repo to import.
  put("carry.mjs", fileURLToPath(import.meta.url));
  // The runbook and the kickoff prompt for Claude on the new Mac, readable once the image is mounted.
  for (const [name, rel] of [
    ["RUNBOOK.md", "docs/ideas/2026-12-09-mac-mini-migration.md"],
    ["KICKOFF.md", "docs/ideas/2026-12-09-mac-mini-migration-kickoff.md"]
  ]) {
    const f = path.join(repoRoot, rel);
    if (fs.existsSync(f)) put(name, f);
  }

  const manifest = {
    format: FORMAT,
    rehearsal,
    createdAt: new Date().toISOString(),
    source: { home: os.homedir(), host: os.hostname(), node: process.version },
    repos,
    db: { integrity, rows },
    files: Object.fromEntries(
      files.map((rel) => {
        const full = path.join(stage, rel);
        return [rel, { bytes: fs.statSync(full).size, sha256: sha256(full) }];
      })
    )
  };
  fs.writeFileSync(path.join(stage, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  // 5. Encrypt.
  const outDir = args.out ? path.resolve(args.out) : path.join(os.homedir(), "luka-carry");
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13).replace("T", "-");
  const dmg = path.join(outDir, `luka-carry-${rehearsal ? "REHEARSAL-" : ""}${stamp}.dmg`);
  const password = readPassword("Password for the carry file (you type it again on the Mac mini): ", {
    confirm: !process.env.CARRY_PASSWORD
  });
  const made = run(
    "hdiutil",
    ["create", "-quiet", "-ov", "-encryption", "AES-256", "-stdinpass", "-volname", VOLUME, "-format", "UDZO", "-srcfolder", stage, dmg],
    { input: password }
  );
  if (made.code !== 0) fail(`hdiutil failed: ${made.stderr.trim()}`);

  log(`✓ ${rehearsal ? "REHEARSAL " : ""}carry file: ${dmg}`);
  log(`  ${(fs.statSync(dmg).size / 1e6).toFixed(1)} MB, sha256 ${sha256(dmg).slice(0, 16)}…`);
  log(`  ${files.length} files, database integrity ${integrity}, ${Object.keys(rows).length} tables, repos: ${repos.map((r) => r.name).join(", ")}`);
  if (!rehearsal) log("\nNext: AirDrop that file to the Mac mini (or copy it by USB). Keep the password out of any chat or note you sync.");
}

// ---------- import ----------

function attach(dmg, password) {
  const mountpoint = fs.mkdtempSync(path.join(os.tmpdir(), "luka-carry-mount-"));
  const res = run("hdiutil", ["attach", "-quiet", "-nobrowse", "-readonly", "-stdinpass", "-mountpoint", mountpoint, dmg], {
    input: password
  });
  if (res.code !== 0) {
    fs.rmSync(mountpoint, { recursive: true, force: true });
    fail(`Could not open the carry file (wrong password?): ${res.stderr.trim()}`);
  }
  return mountpoint;
}

function importCarry(args) {
  const source = args._[1];
  if (!source) fail("Usage: carry import FILE.dmg|DIR [--hub DIR] [--projects DIR] [--dry-run] [--force]");
  const dryRun = Boolean(args["dry-run"]);
  const force = Boolean(args.force);
  const newHome = os.homedir();
  const projects = path.resolve(args.projects ?? path.join(newHome, "projects"));
  const hubTarget = path.resolve(args.hub ?? path.join(projects, "luka-ai-hub"));

  let dir = path.resolve(source);
  let mounted = null;
  if (dir.endsWith(".dmg")) {
    mounted = attach(dir, readPassword("Carry file password: "));
    dir = mounted;
  }
  const cleanup = () => {
    if (mounted) {
      run("hdiutil", ["detach", "-quiet", mounted]);
      fs.rmSync(mounted, { recursive: true, force: true });
    }
  };
  try {
    restore(dir, { args, dryRun, force, newHome, projects, hubTarget });
  } finally {
    cleanup();
  }
}

function prepareRestore(staged, pairs, expected) {
  const db = openDb(staged, false);
  try {
    // The file installed below must stand alone, including our rewritten paths.
    db.exec("pragma journal_mode=DELETE");
    let moved = 0;
    let cleared = 0;
    for (const w of db.prepare("select id, path from workspaces").all()) {
      const next = mapPath(w.path, pairs);
      if (next !== w.path) {
        db.prepare("update workspaces set path = ? where id = ?").run(next, w.id);
        moved += 1;
      }
    }
    for (const t of db.prepare("select id, worktree_path from threads where worktree_path is not null").all()) {
      if (!fs.existsSync(mapPath(t.worktree_path, pairs))) {
        db.prepare("update threads set worktree_path = null where id = ?").run(t.id);
        cleared += 1;
      }
    }
    const integrity = db.prepare("pragma integrity_check").get().integrity_check;
    if (integrity !== "ok") fail(`Imported database failed its integrity check: ${integrity}`);
    if (db.prepare("pragma foreign_key_check").get()) fail("Imported database failed its foreign key check.");
    const rows = rowCounts(db);
    if (!expected || !["workspaces", "threads", "messages"].every((key) => Object.hasOwn(expected, key)) ||
      Object.keys(expected).length !== Object.keys(rows).length) fail("Incomplete database row count manifest.");
    for (const [table, n] of Object.entries(expected)) {
      if (rows[table] !== n) fail(`Row count differs in ${table}: ${rows[table]} vs ${n} in the carry file.`);
    }
    return { moved, cleared };
  } finally {
    db.close();
  }
}

export function restore(dir, { args, dryRun, force, newHome, projects, hubTarget }) {
  const manifestFile = path.join(dir, "manifest.json");
  if (!fs.existsSync(manifestFile)) fail(`${dir} has no manifest.json. Is it a carry file?`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  if (manifest.format !== FORMAT) fail(`Unknown carry format ${manifest.format}.`);
  if (manifest.rehearsal && !args["allow-rehearsal"]) fail("This is a REHEARSAL file (taken while the hub was running). Export a real one.");

  log(`${dryRun ? "[dry run] " : ""}Carry file from ${manifest.source.host}, made ${manifest.createdAt}`);

  // Integrity of what was packed.
  if (!manifest.files?.["hub/hub.sqlite"]?.sha256) fail("Missing database checksum in the carry manifest.");
  for (const [rel, meta] of Object.entries(manifest.files)) {
    const f = path.join(dir, rel);
    if (!fs.existsSync(f) || sha256(f) !== meta.sha256) fail(`Checksum mismatch or missing file: ${rel}`);
  }
  log(`✓ ${Object.keys(manifest.files).length} files match their checksums`);

  const pairs = buildPathPairs({ oldHome: manifest.source.home, newHome, projects, repos: manifest.repos.map((r) => ({ path: r.path })) });
  // The hub itself may live somewhere other than `projects/luka-ai-hub`.
  const hubOld = manifest.repos.find((r) => path.basename(r.path) === "luka-ai-hub")?.path;
  if (hubOld && hubTarget !== path.join(projects, "luka-ai-hub")) pairs.unshift([hubOld, hubTarget]);
  log("Path map:");
  for (const [from, to] of pairs) if (from !== to) log(`  ${from}  ->  ${to}`);

  if (!fs.existsSync(hubTarget)) fail(`Clone the hub first: ${hubTarget} does not exist (gh repo clone kljajic-luka/luka-hub ${hubTarget}).`);
  for (const repo of manifest.repos) {
    const target = mapPath(repo.path, pairs);
    if (!fs.existsSync(target)) log(`! ${target} is not cloned yet (${repo.remote ?? repo.name}); the hub will not find that workspace until it is.`);
  }

  const act = (what, fn) => {
    log(`${dryRun ? "would " : "• "}${what}`);
    if (!dryRun) fn();
  };
  const hubDir = path.join(hubTarget, ".hub");

  // 1. Database.
  const destDb = path.join(hubDir, "hub.sqlite");
  if (fs.existsSync(destDb) && !force) fail(`${destDb} already exists. Re-run with --force to move it aside and import.`);
  act(`restore hub.sqlite -> ${destDb}`, () => {
    fs.mkdirSync(hubDir, { recursive: true });
    // A bad bundle must not displace a good DB, even with --force. Prepare and verify a
    // private copy on the same volume before touching the destination or its sidecars.
    const stage = fs.mkdtempSync(path.join(hubDir, ".carry-db-"));
    const staged = path.join(stage, "hub.sqlite");
    try {
      copyFile(path.join(dir, "hub", "hub.sqlite"), staged);
      const { moved, cleared } = prepareRestore(staged, pairs, manifest.db?.rows);
      const saved = [];
      try {
        for (const suffix of ["", "-wal", "-shm", "-journal"]) {
          const f = destDb + suffix;
          if (!fs.existsSync(f)) continue;
          if (!force) fail(`${f} already exists; refusing to replace database files.`);
          const backup = `${f}.pre-import-${path.basename(stage)}`;
          fs.renameSync(f, backup);
          saved.push([f, backup]);
        }
        // Create only if absent, even if a destination appeared while staging.
        fs.linkSync(staged, destDb);
      } catch (error) {
        for (const [original, backup] of saved.reverse()) {
          if (!fs.existsSync(original)) fs.renameSync(backup, original);
        }
        throw error;
      }
      log(`  ${moved} workspace path(s) rewritten, ${cleared} stale worktree path(s) cleared, integrity, foreign keys and row counts match`);
    } finally {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  });

  // 2. Plain hub files.
  for (const name of ["turns.jsonl", "agent-models.json", "agy-accounts.json"]) {
    const from = path.join(dir, "hub", name);
    if (fs.existsSync(from)) act(`copy ${name}`, () => copyFile(from, path.join(hubDir, name)));
  }
  const autoRunFiles = Object.keys(manifest.files).filter((r) => r.startsWith("hub/auto-run/"));
  if (autoRunFiles.length) {
    act(`restore the auto-run ledger (${autoRunFiles.length} files, paths rewritten in .json)`, () => {
      for (const rel of autoRunFiles) {
        const to = path.join(hubDir, rel.slice("hub/".length));
        const from = path.join(dir, rel);
        if (rel.endsWith(".json")) {
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.writeFileSync(to, rewriteText(fs.readFileSync(from, "utf8"), pairs));
        } else copyFile(from, to);
      }
    });
  }
  const envFrom = path.join(dir, "hub", "dot-env");
  if (fs.existsSync(envFrom)) {
    const envTo = path.join(hubTarget, ".env");
    const target = fs.existsSync(envTo) ? `${envTo}.from-carry` : envTo;
    act(`write ${path.basename(target)}${target === envTo ? "" : " (a .env already exists, merge by hand)"}`, () =>
      fs.writeFileSync(target, rewriteText(fs.readFileSync(envFrom, "utf8"), pairs), { mode: 0o600 })
    );
  }

  // 3. Claude memory, re-keyed to the new paths; existing files are never overwritten.
  const claudeDir = claudeDirOf(args);
  for (const repo of manifest.repos) {
    const memFiles = Object.keys(manifest.files).filter((r) => r.startsWith(`claude/memory/${repo.name}/`));
    if (!memFiles.length) continue;
    const memDest = path.join(claudeDir, "projects", claudeProjectKey(mapPath(repo.path, pairs)), "memory");
    act(`restore ${memFiles.length} memory file(s) for ${repo.name} -> ${memDest}`, () => {
      for (const rel of memFiles) {
        const to = path.join(memDest, rel.slice(`claude/memory/${repo.name}/`.length));
        if (!fs.existsSync(to)) copyFile(path.join(dir, rel), to);
      }
    });
  }
  const settingsFrom = path.join(dir, "claude", "settings.json");
  const settingsTo = path.join(claudeDir, "settings.json");
  if (fs.existsSync(settingsFrom)) {
    if (fs.existsSync(settingsTo)) log(`! ${settingsTo} already exists; left alone (the statusLine path may need updating by hand)`);
    else act(`write ${settingsTo} (statusLine path rewritten)`, () => {
      fs.mkdirSync(claudeDir, { recursive: true });
      fs.writeFileSync(settingsTo, rewriteText(fs.readFileSync(settingsFrom, "utf8"), pairs));
    });
  }

  log(dryRun ? "\nDry run only. Nothing was written." : "\n✓ Import done. Next: npm ci && npm run build, then npm run setup:phone and the checks in docs/mac-mini.md.");
}

// ---------- main ----------

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (os.platform() !== "darwin") {
    console.error("✗ macOS only (uses hdiutil).");
    process.exit(1);
  }
  try {
    if (cmd === "export") exportCarry(args);
    else if (cmd === "import") importCarry(args);
  } catch (error) {
    if (!(error instanceof CarryError)) throw error;
    console.error(`✗ ${error.message}`);
    process.exit(1);
  }
  if (cmd !== "export" && cmd !== "import") {
    log("Usage:\n  carry export [--hub DIR] [--out DIR] [--rehearsal]\n  carry import FILE.dmg|DIR [--hub DIR] [--projects DIR] [--dry-run] [--force]");
    process.exit(cmd ? 1 : 0);
  }
}
