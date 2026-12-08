#!/usr/bin/env node
/* global console, fetch, setTimeout */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { connect, findChrome, launchChrome } from "./cdp.mjs";

// node:sqlite (used to seed the sample data) prints an ExperimentalWarning; keep output short.
process.removeAllListeners("warning");
import { seedAccounts, seedAutoRunLedger, seedDatabase, seedProjectRepo } from "./fixtures.mjs";

/**
 * QA kit: screenshots of this checkout's hub (ADR 0028).
 *
 * Boots a throwaway hub from this checkout's build on a free port, with its own state in
 * a temp folder and sample data, then takes screenshots in headless Chrome at desktop and
 * phone widths in light and dark. Auto-runs use it to look at their change and to leave
 * visual receipts; Luka's sessions use it for the same checks. It never touches the real
 * `.hub` or port 3001.
 */

const HELP = `Usage: node ops/qa/shots.mjs [options]

  --out DIR            where the PNGs and shots.json go (default: ./qa-shots)
  --route PATH         page to open, repeatable (default: /)
  --widths LIST        default 1440,390,320
  --themes LIST        default light,dark
  --reduced-motion     emulate Reduce Motion
  --wait SELECTOR      wait for this element before each screenshot
  --click SELECTOR     click it before each screenshot, repeatable, in order
  --click-text TEXT    click the first button or link containing TEXT, repeatable
  --script FILE        an ES module: export default async ({ page, width, theme, route }) => {}
                       page has goto, click, clickText, type, press, waitFor, evaluate, sleep
  --auto-runs          seed the auto-run supervisor with sample runs
  --receipt-shots DIR  use these PNGs as a merged run's visual receipt (with --auto-runs)
  --serve              keep the throwaway hub running and print its URL (Ctrl-C ends it)
  --no-build           don't rebuild, even when sources are newer than the build
  --help               this text

Examples:
  node ops/qa/shots.mjs --out /tmp/shots
  node ops/qa/shots.mjs --route "/?autoRuns=1" --auto-runs --widths 390 --themes dark
  node ops/qa/shots.mjs --click-text "Rhythm" --wait "[data-thread-id]"
`;

function parseArgs(argv) {
  const o = { out: path.resolve("qa-shots"), routes: [], widths: [1440, 390, 320], themes: ["light", "dark"], clicks: [], reducedMotion: false, build: true };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${a} needs a value`);
      i += 1;
      return v;
    };
    if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--out") o.out = path.resolve(next());
    else if (a === "--route") o.routes.push(next());
    else if (a === "--widths") o.widths = next().split(",").map((n) => Number.parseInt(n, 10)).filter((n) => n >= 240 && n <= 3000);
    else if (a === "--themes") o.themes = next().split(",").filter((t) => t === "light" || t === "dark");
    else if (a === "--reduced-motion") o.reducedMotion = true;
    else if (a === "--wait") o.wait = next();
    else if (a === "--click") o.clicks.push({ selector: next() });
    else if (a === "--click-text") o.clicks.push({ text: next() });
    else if (a === "--script") o.script = path.resolve(next());
    else if (a === "--auto-runs") o.autoRuns = true;
    else if (a === "--receipt-shots") o.receiptShots = path.resolve(next());
    else if (a === "--serve") o.serve = true;
    else if (a === "--no-build") o.build = false;
    else throw new Error(`Unknown option ${a} (see --help)`);
  }
  if (o.routes.length === 0) o.routes = ["/"];
  return o;
}

const ROOT = path.resolve(import.meta.dirname, "..", "..");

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
function ensureBuild(out) {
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

/** Starts this checkout's server against a temp state folder. Inert agents: no real CLI runs. */
async function bootHub(scratch, o) {
  const stateDir = path.join(scratch, ".hub");
  fs.mkdirSync(stateDir, { recursive: true });
  const repo = seedProjectRepo(path.join(scratch, "projects", "rhythm"));
  const dbPath = path.join(stateDir, "hub.sqlite");
  await seedDatabase(ROOT, dbPath, repo);
  if (o.autoRuns) seedAccounts(stateDir);
  fs.mkdirSync(path.join(scratch, "brain"), { recursive: true });
  const port = await freePort();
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
    HUB_DB_PATH: dbPath,
    WEB_DIST_DIR: path.join(ROOT, "apps", "web", "dist"),
    BRAIN_DIR: path.join(scratch, "brain"),
    PROJECTS_ROOT: path.join(scratch, "projects"),
    CLAUDE_BIN: inert,
    AGY_BIN: inert,
    CLAUDE_CONFIG_DIR: path.join(scratch, ".claude"),
    WHISPER_SERVER_BIN: inert,
    HUB_RETRO: "off",
    HUB_MORNING_BRIEF: "false",
    PERSONAL_GIT_NAME: "QA Kit",
    PERSONAL_GIT_EMAIL: "qa@example.invalid"
  };
  const child = spawn(process.execPath, [path.join(ROOT, "apps", "server", "dist", "index.js")], { cwd: scratch, env, stdio: ["ignore", log, log] });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitHealthy(base, child);
  } catch (err) {
    child.kill("SIGKILL");
    const tail = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").slice(-1200) : "";
    throw new Error(`${err.message}\n${tail}`);
  }
  if (o.autoRuns) seedAutoRunLedger(stateDir, { receiptShotsDir: o.receiptShots });
  return { child, base, logFile };
}

function slug(route) {
  const s = route.replace(/^\/+/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
  return s ? s.slice(0, 40) : "home";
}

async function main() {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(String(err.message ?? err));
    process.exit(2);
  }
  if (o.help) {
    console.log(HELP);
    return;
  }
  fs.mkdirSync(o.out, { recursive: true });
  const chromeBin = findChrome();
  if (!chromeBin && !o.serve) {
    console.error("QA kit: no Chrome or Chromium found. Install Google Chrome, or set CHROME_BIN.");
    process.exit(3);
  }
  if (o.build) console.log(`QA kit: build ${ensureBuild(o.out)}`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-qa-"));
  let hub;
  let chrome;
  let browser;
  const cleanup = () => {
    try {
      browser?.close();
    } catch {
      // Already closed.
    }
    chrome?.child.kill("SIGKILL");
    hub?.child.kill("SIGTERM");
    setTimeout(() => hub?.child.kill("SIGKILL"), 3_000).unref();
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  };
  // Ctrl-C, kill and a closed terminal all stop the throwaway hub too, not just this script.
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
    process.on(sig, () => {
      cleanup();
      process.exit(code);
    });
  }

  try {
    hub = await bootHub(scratch, o);
    if (o.serve) {
      console.log(`QA kit: throwaway hub on ${hub.base} (state in ${scratch}, log ${hub.logFile}). Ctrl-C ends it.`);
      await new Promise(() => undefined);
    }
    const profile = path.join(scratch, "chrome");
    chrome = await launchChrome(chromeBin, profile);
    browser = await connect(chrome.wsUrl);
    const page = await browser.page();
    const script = o.script ? (await import(pathToFileURL(o.script).href)).default : null;
    const shots = [];
    for (const route of o.routes) {
      for (const width of o.widths) {
        for (const theme of o.themes) {
          const mobile = width < 700;
          await page.setViewport({ width, height: width >= 1024 ? 900 : width <= 340 ? 640 : 844, mobile, scale: mobile ? 2 : 1 });
          await page.setMedia({ theme, reducedMotion: o.reducedMotion });
          await page.goto(`${hub.base}${route}`);
          await page.waitFor("#root > *", 15_000);
          await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
          for (const c of o.clicks) {
            if (c.selector) await page.click(c.selector);
            else await page.clickText(c.text);
          }
          if (script) await script({ page, width, theme, route, base: hub.base });
          if (o.wait) await page.waitFor(o.wait);
          await page.sleep(o.reducedMotion ? 150 : 450);
          const file = `${slug(route)}-${width}-${theme}${o.reducedMotion ? "-reduced" : ""}.png`;
          await page.screenshot(path.join(o.out, file));
          shots.push({ file, route, width, theme, reducedMotion: o.reducedMotion });
          console.log(`  ${String(width).padStart(4)} ${theme.padEnd(5)} ${file}`);
        }
      }
    }
    const manifest = { at: new Date().toISOString(), shots, consoleErrors: page.errors.slice(0, 20) };
    fs.writeFileSync(path.join(o.out, "shots.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    const errs = page.errors.length;
    console.log(`QA kit: ${shots.length} screenshot${shots.length === 1 ? "" : "s"} in ${o.out}; ${errs ? `${errs} console error${errs === 1 ? "" : "s"}, first: ${page.errors[0].slice(0, 200)}` : "no console errors"}`);
  } catch (err) {
    console.error(`QA kit failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  } finally {
    cleanup();
  }
}

await main();
