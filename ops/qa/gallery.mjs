#!/usr/bin/env node
/* global console, URL */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

/**
 * Before/after gallery for craft PRs (ADR 0048).
 *
 *   npm run craft:gallery -- --slice a1-colour-tokens [options]
 *
 *   --slice NAME     folder name, also the folder on the gallery branch (required)
 *   --base REF       "before" build (default origin/main); --no-before skips it
 *   --route PATH     page(s) to shoot, repeatable (default / and /thread)
 *   --script FILE    a QA kit script run before each shot (see ops/qa/shots.mjs --help)
 *   --agy-replay FILE  agy stream-json fixture the QA hub's Antigravity agent replays
 *   --record         the after build's script may record(...) animated PNGs (recording/)
 *   --widths LIST    default 1440,390     --themes LIST   default dark,light
 *   --publish        push the PNGs to the never-merged `chore/craft-gallery` branch
 *
 * Shots go to qa-gallery/<slice>/{before,after}/ through the QA kit (`ops/qa/shots.mjs`,
 * which starts Chrome only through `launchChrome`). "Before" is shot from a temporary git
 * worktree of the base ref that borrows this checkout's node_modules. `gallery.md` holds a
 * PR-ready table whose images point at the gallery branch, so main never stores PNGs.
 * Shots of the real Mac or iPhone app are taken by hand; put them in qa-gallery/<slice>/native/
 * and `--publish` takes them along.
 */

const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const GALLERY_BRANCH = "chore/craft-gallery";

function parse(argv) {
  const o = { base: "origin/main", routes: [], widths: "1440,390", themes: "dark,light", before: true, publish: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--slice") o.slice = next();
    else if (a === "--base") o.base = next();
    else if (a === "--route") o.routes.push(next());
    else if (a === "--script") o.script = path.resolve(next());
    else if (a === "--agy-replay") o.agyReplay = path.resolve(next());
    else if (a === "--widths") o.widths = next();
    else if (a === "--themes") o.themes = next();
    else if (a === "--no-before") o.before = false;
    else if (a === "--publish") o.publish = true;
    else if (a === "--record") o.record = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new Error(`Unknown option ${a}`);
  }
  if (o.routes.length === 0) o.routes = ["/", "/thread"];
  return o;
}

const git = (args, cwd = ROOT, env = process.env) => execFileSync("git", args, { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Gives a base worktree this checkout's installed packages, but its own workspace links. */
function borrowNodeModules(base) {
  const dirs = ["."];
  for (const group of ["apps", "packages"]) {
    for (const d of fs.readdirSync(path.join(ROOT, group), { withFileTypes: true })) if (d.isDirectory()) dirs.push(path.join(group, d.name));
  }
  for (const dir of dirs) {
    const src = path.join(ROOT, dir, "node_modules");
    if (!fs.existsSync(src) || !fs.existsSync(path.join(base, dir))) continue;
    const dest = path.join(base, dir, "node_modules");
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      const from = path.join(src, entry);
      if (entry === "@luka-ai-hub") {
        fs.mkdirSync(path.join(dest, entry), { recursive: true });
        for (const pkg of fs.readdirSync(from)) {
          const link = path.join(from, pkg);
          const target = fs.lstatSync(link).isSymbolicLink() ? fs.readlinkSync(link) : link;
          fs.symlinkSync(target, path.join(dest, entry, pkg));
        }
      } else {
        fs.symlinkSync(from, path.join(dest, entry));
      }
    }
  }
}

function shoot(cwd, outDir, o, recordDir) {
  const args = [path.join(cwd, "ops", "qa", "shots.mjs"), "--out", outDir, "--widths", o.widths, "--themes", o.themes, "--no-fail"];
  for (const r of o.routes) args.push("--route", r);
  if (o.script) args.push("--script", o.script);
  if (o.agyReplay) args.push("--agy-replay", o.agyReplay);
  if (recordDir) args.push("--record", recordDir);
  const res = spawnSync(process.execPath, args, { cwd, stdio: "inherit" });
  return res.status === 0;
}

function repoSlug() {
  const url = git(["remote", "get-url", "origin"]);
  const m = url.match(/github\.com[:/]([^/]+\/[^/.]+)(?:\.git)?$/);
  return m ? m[1] : "kljajic-luka/luka-hub";
}

function writeMarkdown(dir, o) {
  const list = (side) => (fs.existsSync(path.join(dir, side)) ? fs.readdirSync(path.join(dir, side)).filter((f) => f.endsWith(".png")) : []);
  const before = new Set(list("before"));
  const after = list("after");
  const order = (f) => {
    const m = f.match(/-(\d+)-(light|dark)/);
    return m ? [m[2] === "dark" ? 0 : 1, -Number(m[1])] : [2, 0];
  };
  after.sort((a, b) => {
    const [ta, wa] = order(a);
    const [tb, wb] = order(b);
    return ta - tb || wa - wb || a.localeCompare(b);
  });
  const url = (side, f) => `https://github.com/${repoSlug()}/blob/${GALLERY_BRANCH}/${o.slice}/${side}/${f}?raw=true`;
  const lines = ["### Before / after", "", `Shots from \`npm run craft:gallery -- --slice ${o.slice}\` (QA kit sample data; dark first, light checked).`, "", "| View | Before | After |", "|---|---|---|"];
  for (const f of after) {
    const label = f.replace(/\.png$/, "");
    const b = before.has(f) ? `<img src="${url("before", f)}" width="${f.includes("-390-") ? 180 : 360}">` : "—";
    lines.push(`| \`${label}\` | ${b} | <img src="${url("after", f)}" width="${f.includes("-390-") ? 180 : 360}"> |`);
  }
  const recordings = fs.existsSync(path.join(dir, "recording")) ? fs.readdirSync(path.join(dir, "recording")).filter((f) => f.endsWith(".png")).sort() : [];
  if (recordings.length) {
    lines.push("", "### Recording", "", "Animated PNG of the after build, recorded by the QA kit (`--record`).", "");
    for (const f of recordings) lines.push(`<img src="${url("recording", f)}" width="${f.includes("-390-") ? 260 : 560}">`);
  }
  fs.writeFileSync(path.join(dir, "gallery.md"), `${lines.join("\n")}\n`);
}

function publish(dir, o) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-gallery-"));
  const wt = path.join(tmp, "wt");
  const name = git(["config", "user.name"]);
  const email = git(["config", "user.email"]);
  const env = { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
  let exists = true;
  try {
    git(["fetch", "origin", `refs/heads/${GALLERY_BRANCH}:refs/remotes/origin/${GALLERY_BRANCH}`]);
  } catch {
    exists = false;
  }
  try {
    if (exists) git(["worktree", "add", "--detach", wt, `origin/${GALLERY_BRANCH}`]);
    else git(["worktree", "add", "--orphan", wt]);
    fs.writeFileSync(path.join(wt, "README.md"), "# Craft gallery\n\nBefore/after screenshots for premium-craft PRs (ADR 0048). Never merged; PR bodies link here.\n");
    for (const side of ["before", "after", "recording", "native"]) {
      const src = path.join(dir, side);
      if (!fs.existsSync(src)) continue;
      const dest = path.join(wt, o.slice, side);
      fs.rmSync(dest, { recursive: true, force: true });
      fs.mkdirSync(dest, { recursive: true });
      for (const f of fs.readdirSync(src)) if (f.endsWith(".png")) fs.copyFileSync(path.join(src, f), path.join(dest, f));
    }
    git(["add", "-A"], wt);
    if (git(["status", "--porcelain"], wt)) git(["commit", "-q", "-m", `chore(gallery): ${o.slice}`], wt, env);
    git(["push", "-q", "origin", `HEAD:refs/heads/${GALLERY_BRANCH}`], wt);
    console.log(`gallery: published to ${GALLERY_BRANCH}/${o.slice}`);
  } finally {
    try {
      git(["worktree", "remove", "--force", wt]);
    } catch {
      // Already gone.
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  let o;
  try {
    o = parse(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
  if (o.help || !o.slice) {
    console.log(fs.readFileSync(new URL(import.meta.url), "utf8").match(/\/\*\*\n \* Before\/after[\s\S]*?\*\//)[0]);
    process.exit(o.help ? 0 : 2);
  }
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(o.slice)) {
    console.error("gallery: --slice must be kebab-case, e.g. a1-colour-tokens");
    process.exit(2);
  }
  const dir = path.join(ROOT, "qa-gallery", o.slice);
  fs.mkdirSync(dir, { recursive: true });
  if (o.before) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-gallery-base-"));
    const base = path.join(tmp, "base");
    try {
      git(["worktree", "add", "--detach", base, o.base]);
      borrowNodeModules(base);
      console.log(`gallery: before (${o.base}, ${git(["rev-parse", "--short", "HEAD"], base)})`);
      fs.rmSync(path.join(dir, "before"), { recursive: true, force: true });
      if (!shoot(base, path.join(dir, "before"), o)) console.error("gallery: the before shots reported problems (kept what was taken)");
    } finally {
      try {
        git(["worktree", "remove", "--force", base]);
      } catch {
        // Already gone.
      }
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  console.log("gallery: after (this checkout)");
  fs.rmSync(path.join(dir, "after"), { recursive: true, force: true });
  fs.rmSync(path.join(dir, "recording"), { recursive: true, force: true });
  if (!shoot(ROOT, path.join(dir, "after"), o, o.record ? path.join(dir, "recording") : undefined)) console.error("gallery: the after shots reported problems (kept what was taken)");
  writeMarkdown(dir, o);
  if (o.publish) publish(dir, o);
  console.log(`gallery: ${path.relative(ROOT, path.join(dir, "gallery.md"))}`);
}

main();
