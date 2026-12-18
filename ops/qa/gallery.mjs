#!/usr/bin/env node
/* global console, URL */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * Before/after gallery for craft PRs (ADR 0048).
 *
 *   npm run craft:gallery -- --slice a1-colour-tokens [options]
 *
 *   --slice NAME       folder name, also the folder on the gallery branch (required)
 *   --base REF         "before" build (default origin/main); --no-before skips it
 *   --route PATH       page(s) to shoot, repeatable (default / and /thread)
 *   --script FILE      a QA kit script run before each shot (see ops/qa/shots.mjs --help)
 *   --agy-replay FILE  agy stream-json fixture the QA hub's Antigravity agent replays
 *   --record           the after build's script may record(...) animated PNGs (recording/)
 *   --legacy           shoot the narrow legacy layout (390) instead of Calm; 1440 is always Calm (slice 20b; same as QA_UI=legacy)
 *   --widths LIST      default 1440,390     --themes LIST   default dark,light
 *   --publish          push the PNGs to the never-merged `chore/craft-gallery` branch (requires verified manifest)
 *   --allow-unverified permit --publish even when the manifest is not verified (evidence only)
 *
 * Shots go to qa-gallery/<slice>/{before,after}/ through the QA kit (`ops/qa/shots.mjs`,
 * which starts Chrome only through `launchChrome`). Failure evidence is always preserved,
 * while `manifest.json` and `gallery.md` only label a gallery `verified` when the manifest
 * is complete and error-free.
 */

const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const GALLERY_BRANCH = "chore/craft-gallery";

export function parse(argv) {
  const o = { base: "origin/main", routes: [], widths: "1440,390", themes: "dark,light", before: true, publish: false, allowUnverified: false };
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
    else if (a === "--allow-unverified") o.allowUnverified = true;
    else if (a === "--record") o.record = true;
    else if (a === "--legacy") o.legacy = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new Error(`Unknown option ${a}`);
  }
  if (o.routes.length === 0) o.routes = ["/", "/thread"];
  return o;
}

export function expectedGalleryShots({ routes, widths, themes }) {
  const widthList = (Array.isArray(widths) ? widths : String(widths).split(",")).map((w) => Number(w)).filter((w) => Number.isFinite(w) && w > 0);
  const themeList = (Array.isArray(themes) ? themes : String(themes).split(",")).map((t) => String(t).trim()).filter(Boolean);
  const routeList = Array.isArray(routes) && routes.length ? routes : ["/", "/thread"];
  const expected = [];
  for (const route of routeList) {
    for (const width of widthList) {
      for (const theme of themeList) {
        expected.push({ route, width, theme, key: `${route}@${width}-${theme}` });
      }
    }
  }
  return expected;
}

/**
 * Evaluates one captured side (`before` or `after`) from its `shots.json` and PNG files.
 * Preserves all captured evidence while reporting completeness and errors explicitly.
 */
export function evaluateSideManifest(sideDir, { routes, widths, themes, hasScript = false, exitOk = true }) {
  const expected = expectedGalleryShots({ routes, widths, themes });
  const manifestPath = path.join(sideDir, "shots.json");
  const reasons = [];
  let manifest = null;
  let manifestPresent = false;
  let infraFailure = !exitOk;

  if (!exitOk) reasons.push("shots runner exited non-zero (infrastructure or launch failure)");

  if (!fs.existsSync(manifestPath)) {
    infraFailure = true;
    reasons.push("shots.json manifest missing");
  } else {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      manifestPresent = true;
    } catch (err) {
      infraFailure = true;
      reasons.push(`shots.json unreadable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const shots = Array.isArray(manifest?.shots) ? manifest.shots : [];
  const byKey = new Map();
  for (const s of shots) {
    if (s && typeof s.route === "string" && typeof s.width === "number" && typeof s.theme === "string") {
      byKey.set(`${s.route}@${s.width}-${s.theme}`, s);
    }
  }

  const missingShots = [];
  for (const exp of expected) {
    const rec = byKey.get(exp.key);
    if (!rec || !rec.file) {
      missingShots.push(exp.key);
      continue;
    }
    const pngPath = path.join(sideDir, rec.file);
    if (!fs.existsSync(pngPath) || fs.statSync(pngPath).size === 0) {
      missingShots.push(`${exp.key} (missing or empty ${rec.file})`);
    }
  }
  if (missingShots.length > 0) {
    reasons.push(`missing ${missingShots.length}/${expected.length} expected shot(s): ${missingShots.slice(0, 6).join(", ")}`);
  }

  const consoleErrors = Array.isArray(manifest?.consoleErrors) ? manifest.consoleErrors.length : 0;
  const httpErrors = Array.isArray(manifest?.httpErrors) ? manifest.httpErrors.length : 0;
  const overflowIssues = Array.isArray(manifest?.overflowIssues) ? manifest.overflowIssues.length : 0;
  const contrastIssues = Array.isArray(manifest?.contrastIssues) ? manifest.contrastIssues.length : 0;
  if (consoleErrors > 0) reasons.push(`${consoleErrors} console error(s)`);
  if (httpErrors > 0) reasons.push(`${httpErrors} HTTP error(s)`);
  if (overflowIssues > 0) reasons.push(`${overflowIssues} overflow issue(s)`);
  if (contrastIssues > 0) reasons.push(`${contrastIssues} contrast issue(s)`);

  let scriptStatus = manifest?.scriptResult?.status ?? null;
  let scriptError = null;
  if (hasScript) {
    if (!manifest?.scriptResult) {
      scriptError = "scriptResult missing from shots.json";
    } else if (manifest.scriptResult.status !== "passed") {
      const detail =
        manifest.scriptResult.loadError ??
        manifest.scriptResult.controlFailures?.[0]?.message ??
        manifest.scriptResult.failures?.[0]?.message ??
        "failed";
      scriptError = `script ${manifest.scriptResult.status}: ${detail}`;
    }
    if (scriptError) reasons.push(scriptError);
  }

  const complete = Boolean(exitOk && manifestPresent && expected.length > 0 && missingShots.length === 0);
  const clean = Boolean(complete && consoleErrors === 0 && httpErrors === 0 && overflowIssues === 0 && contrastIssues === 0 && !scriptError);
  const failureKind = clean ? null : infraFailure ? "infra" : "app";

  return {
    complete,
    clean,
    exitOk,
    manifestPresent,
    failureKind,
    counts: {
      expected: expected.length,
      captured: expected.length - missingShots.length,
      missing: missingShots.length,
      consoleErrors,
      httpErrors,
      overflowIssues,
      contrastIssues
    },
    missingShots,
    scriptStatus,
    reasons
  };
}

/**
 * Only a complete, successful manifest may be labelled `verified`.
 * - `after` must be both complete (all expected shots present) and clean (0 errors).
 * - `before` (when enabled) must be complete so comparisons aren't silently partial;
 *   any issues on `before` are still reported transparently in the manifest.
 */
export function evaluateGalleryManifest({ slice, before = null, after }) {
  const reasons = [];
  if (!after || !after.complete || !after.clean) {
    for (const r of after?.reasons ?? ["after capture missing"]) reasons.push(`after: ${r}`);
  }
  if (before && !before.complete) {
    for (const r of before.reasons) reasons.push(`before: ${r}`);
  }
  const verified = Boolean(after?.complete && after?.clean && (!before || before.complete));
  const failureKind = verified
    ? null
    : after?.failureKind === "infra" || before?.failureKind === "infra"
      ? "infra"
      : "app";

  return {
    slice,
    at: new Date().toISOString(),
    status: verified ? "verified" : "unverified",
    verified,
    failureKind,
    reasons,
    ...(before ? { before } : {}),
    after
  };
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
  // The environment, not a flag: an older base checkout's shots runner ignores it instead of refusing it.
  const env = o.legacy ? { ...process.env, QA_UI: "legacy" } : process.env;
  const res = spawnSync(process.execPath, args, { cwd, stdio: "inherit", env });
  return res.status === 0;
}

function repoSlug() {
  const url = git(["remote", "get-url", "origin"]);
  const m = url.match(/github\.com[:/]([^/]+\/[^/.]+)(?:\.git)?$/);
  return m ? m[1] : "kljajic-luka/luka-hub";
}

export function renderGalleryMarkdown(dir, o, evaluation, slug = "kljajic-luka/luka-hub") {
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
  const url = (side, f) => `https://github.com/${slug}/blob/${GALLERY_BRANCH}/${o.slice}/${side}/${f}?raw=true`;
  const statusLine = evaluation.verified
    ? `Status: **verified** (${evaluation.after.counts.captured}/${evaluation.after.counts.expected} after shots, 0 console/HTTP/overflow/contrast/script errors).`
    : `Status: **UNVERIFIED** (failure evidence only; ${evaluation.failureKind ?? "app"} failure).`;
  const lines = [
    "### Before / after",
    "",
    `Shots from \`npm run craft:gallery -- --slice ${o.slice}\` (QA kit sample data; dark first, light checked).`,
    "",
    statusLine
  ];
  if (!evaluation.verified && evaluation.reasons.length) {
    lines.push("", "Verification failures:");
    for (const r of evaluation.reasons) lines.push(`- ${r}`);
  } else if (evaluation.before && !evaluation.before.clean) {
    lines.push("", `Baseline notes (before build): ${evaluation.before.reasons.join("; ")}.`);
  }
  lines.push("", "| View | Before | After |", "|---|---|---|");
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
  return `${lines.join("\n")}\n`;
}

function writeMarkdown(dir, o, evaluation) {
  fs.writeFileSync(path.join(dir, "manifest.json"), `${JSON.stringify(evaluation, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, "gallery.md"), renderGalleryMarkdown(dir, o, evaluation, repoSlug()));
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
  const evalSpec = { routes: o.routes, widths: o.widths, themes: o.themes, hasScript: Boolean(o.script) };

  let beforeEval = null;
  if (o.before) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-gallery-base-"));
    const base = path.join(tmp, "base");
    try {
      git(["worktree", "add", "--detach", base, o.base]);
      borrowNodeModules(base);
      console.log(`gallery: before (${o.base}, ${git(["rev-parse", "--short", "HEAD"], base)})`);
      const beforeDir = path.join(dir, "before");
      fs.rmSync(beforeDir, { recursive: true, force: true });
      const beforeExitOk = shoot(base, beforeDir, o);
      beforeEval = evaluateSideManifest(beforeDir, { ...evalSpec, exitOk: beforeExitOk });
      if (!beforeEval.clean) {
        console.error(`gallery: before shots reported problems (evidence kept): ${beforeEval.reasons.join("; ")}`);
      }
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
  const afterDir = path.join(dir, "after");
  fs.rmSync(afterDir, { recursive: true, force: true });
  fs.rmSync(path.join(dir, "recording"), { recursive: true, force: true });
  const afterExitOk = shoot(ROOT, afterDir, o, o.record ? path.join(dir, "recording") : undefined);
  const afterEval = evaluateSideManifest(afterDir, { ...evalSpec, exitOk: afterExitOk });
  if (!afterEval.clean) {
    console.error(`gallery: after shots reported problems (evidence kept): ${afterEval.reasons.join("; ")}`);
  }

  const evaluation = evaluateGalleryManifest({ slice: o.slice, before: beforeEval, after: afterEval });
  writeMarkdown(dir, o, evaluation);

  if (o.publish) {
    if (!evaluation.verified && !o.allowUnverified) {
      console.error("gallery: refusing to publish unverified gallery (evidence kept locally; pass --allow-unverified to publish failure evidence)");
    } else {
      publish(dir, o);
    }
  }

  console.log(
    evaluation.verified
      ? `gallery: verified (${path.relative(ROOT, path.join(dir, "gallery.md"))})`
      : `gallery: UNVERIFIED [${evaluation.failureKind ?? "app"}] (${path.relative(ROOT, path.join(dir, "gallery.md"))})`
  );
  process.exit(evaluation.verified ? 0 : 1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
