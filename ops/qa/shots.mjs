#!/usr/bin/env node
/* global console, setTimeout, document, window, getComputedStyle, NodeFilter */
import assert from "node:assert/strict";
import fs from "node:fs";
import { rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { writeApng } from "./apng.mjs";
import { connect, findChrome, launchChrome } from "./cdp.mjs";
import { qaUi, uiInitScript } from "./ui.mjs";

// node:sqlite (used to seed the sample data) prints an ExperimentalWarning; keep output short.
process.removeAllListeners("warning");
import { bootHub, ensureBuild, ROOT } from "./hub.mjs";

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
  --script FILE        an ES module: export default async ({ page, width, theme, route, base, assert, control, record, agyReplay, openDevice, shot }) => {}
                       page has goto, click, clickText, type, press, waitFor, evaluate, sleep, wheel, capture
  --record DIR         let the script's record(name, { seconds, fps, selector }) write an
                       animated PNG per width and theme to DIR (a no-op without --record)
  --auto-runs          seed the auto-run ledger with sample runs
  --legacy             show the narrow legacy layout (below 900 px) instead of Calm. A wide shot is always
                       Calm: the Mac legacy layout is gone (slice 20b). Same as QA_UI=legacy
  --calm-fixture NAME  seed the Calm UI sample (idle, active, attention, replay or legacy): a second project, Studio
  --morning-brief      turn the watch loop on with the brief due at once (no GitHub, no push)
  --guards             seed a turn that ran out of usage, a cold thread and a warm one (slice d)
  --agy-replay FILE    replay an agy stream-json JSONL fixture instead of /usr/bin/false
  --claude-fake        boot the fake-Claude QA hub with native picture delivery enabled
  --whisper            give the hub this machine's local whisper.cpp, so dictation transcribes for real
  --fake-audio FILE    a WAV the fake microphone plays instead of its beep (pair with --whisper)
  --codex-fake         boot the same QA hub with Codex native picture proof seeded too
  --agy-fake           boot the same QA hub with Antigravity native picture proof seeded too
  --receipt-shots DIR  use these PNGs as a merged run's visual receipt (with --auto-runs)
  --serve              keep the throwaway hub running and print its URL (Ctrl-C ends it)
  --no-build           don't rebuild, even when sources are newer than the build
  --no-fail            still write PNGs/shots.json, exit 0 despite console/HTTP/a11y/overflow errors
  --help               this text

Examples:
  node ops/qa/shots.mjs --out /tmp/shots
  node ops/qa/shots.mjs --route "/?autoRuns=1" --auto-runs --widths 390 --themes dark
  node ops/qa/shots.mjs --click-text "Rhythm" --wait "[data-thread-id]"
`;

function parseArgs(argv) {
  const o = { out: path.resolve("qa-shots"), routes: [], widths: [1440, 390, 320], themes: ["light", "dark"], clicks: [], reducedMotion: false, build: true, failOnIssues: true };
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
    else if (a === "--record") o.record = path.resolve(next());
    else if (a === "--auto-runs") o.autoRuns = true;
    else if (a === "--calm-fixture") o.calmFixture = next();
    else if (a === "--legacy") o.legacy = true;
    else if (a === "--guards") o.guards = true;
    else if (a === "--agy-replay") o.agyReplay = path.resolve(next());
    else if (a === "--claude-fake") o.claudeFake = true;
    else if (a === "--whisper") o.whisper = true;
    else if (a === "--fake-audio") o.fakeAudio = path.resolve(next());
    else if (a === "--morning-brief") o.morningBrief = true;
    else if (a === "--codex-fake") o.codexFake = true;
    else if (a === "--agy-fake") o.agyFake = true;
    else if (a === "--receipt-shots") o.receiptShots = path.resolve(next());
    else if (a === "--serve") o.serve = true;
    else if (a === "--no-build") o.build = false;
    else if (a === "--no-fail") o.failOnIssues = false;
    else throw new Error(`Unknown option ${a} (see --help)`);
  }
  if (o.routes.length === 0) o.routes = ["/"];
  return o;
}

function slug(route) {
  const s = route.replace(/^\/+/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
  return s ? s.slice(0, 40) : "home";
}

function auditPageDOM() {
  const scrollWidth = document.documentElement.scrollWidth;
  const innerWidth = window.innerWidth;
  const overflow = scrollWidth > innerWidth + 1 ? { scrollWidth, innerWidth, delta: scrollWidth - innerWidth } : null;

  const parseColor = (str) => {
    if (!str || str === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    const srgb = str.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\)$/i);
    if (srgb) {
      const aRaw = srgb[4];
      const a = aRaw ? (aRaw.endsWith("%") ? parseFloat(aRaw) / 100 : parseFloat(aRaw)) : 1;
      return { r: parseFloat(srgb[1]) * 255, g: parseFloat(srgb[2]) * 255, b: parseFloat(srgb[3]) * 255, a };
    }
    const rgb = str.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i);
    if (rgb) {
      const aRaw = rgb[4];
      const a = aRaw ? (aRaw.endsWith("%") ? parseFloat(aRaw) / 100 : parseFloat(aRaw)) : 1;
      return { r: parseFloat(rgb[1]), g: parseFloat(rgb[2]), b: parseFloat(rgb[3]), a };
    }
    return null;
  };

  // Any CSS colour (oklch too) as sRGB, by painting one pixel with it.
  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const viaCanvas = (str) => {
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillStyle = "#000";
    pixel.fillStyle = str;
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a: a / 255 };
  };

  const blendOver = (fg, bg) => {
    const a = Math.max(0, Math.min(1, fg.a));
    return {
      r: fg.r * a + bg.r * (1 - a),
      g: fg.g * a + bg.g * (1 - a),
      b: fg.b * a + bg.b * (1 - a),
      a: 1
    };
  };

  const luminance = ({ r, g, b }) => {
    const ch = [r, g, b].map((v) => {
      const c = Math.max(0, Math.min(255, v)) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };

  const contrastRatio = (c1, c2) => {
    const l1 = luminance(c1);
    const l2 = luminance(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const baseFallback =
    document.documentElement.getAttribute("data-theme") === "light"
      ? { r: 247, g: 247, b: 250, a: 1 }
      : { r: 11, g: 11, b: 13, a: 1 };

  const contrastIssues = [];
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const text = (node.nodeValue ?? "").trim();
    if (!text || !/[A-Za-z0-9]/.test(text)) continue;
    const el = node.parentElement;
    if (!el) continue;
    if (el.closest('[aria-hidden="true"], [hidden], [disabled], [aria-disabled="true"], .sr-only')) continue;

    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;

    let hidden = false;
    let opacityProduct = 1;
    const chain = [];
    for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const st = getComputedStyle(cur);
      if (st.display === "none" || st.visibility === "hidden") {
        hidden = true;
        break;
      }
      const op = parseFloat(st.opacity);
      if (!Number.isNaN(op)) {
        if (op < 0.05) {
          hidden = true;
          break;
        }
        opacityProduct *= op;
      }
      const cr = cur.getBoundingClientRect();
      if (st.overflow === "hidden" && (cr.width <= 2 || cr.height <= 2)) {
        hidden = true;
        break;
      }
      chain.push({ st });
    }
    if (hidden) continue;

    const elStyle = chain[0].st;
    // Text painted through its background (`background-clip: text`, the shimmer) has a
    // transparent colour: judge it by the weakest colour of its gradient instead.
    const clippedStops = elStyle.backgroundClip === "text" || elStyle.webkitBackgroundClip === "text"
      ? (elStyle.backgroundImage.match(/(?:rgba?|color|oklch|oklab)\([^)]*\)/g) ?? []).map(viaCanvas).filter(Boolean)
      : [];
    const fgCandidates = clippedStops.length ? clippedStops : [parseColor(elStyle.color)];
    if (!fgCandidates[0]) continue;

    let bg = baseFallback;
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const layer = parseColor(chain[i].st.backgroundColor);
      if (layer && layer.a > 0) bg = blendOver(layer, bg);
    }

    let fg = null;
    let ratio = Infinity;
    for (const fgRaw of fgCandidates) {
      const candidate = blendOver({ ...fgRaw, a: fgRaw.a * opacityProduct }, bg);
      const r = contrastRatio(candidate, bg);
      if (r < ratio) [fg, ratio] = [candidate, r];
    }
    const fontSize = parseFloat(elStyle.fontSize) || 14;
    const fontWeight = parseInt(elStyle.fontWeight, 10) || 400;
    const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
    const required = isLarge ? 3.0 : 4.5;

    if (ratio < required - 0.05) {
      const key = `${text.slice(0, 32)}|${el.tagName}|${Math.round(ratio * 10)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      contrastIssues.push({
        text: text.slice(0, 50),
        ratio: Number(ratio.toFixed(2)),
        required,
        tag: el.tagName.toLowerCase(),
        fg: `rgb(${Math.round(fg.r)},${Math.round(fg.g)},${Math.round(fg.b)})`,
        bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`
      });
      if (contrastIssues.length >= 12) break;
    }
  }

  return { overflow, contrastIssues };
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
  let cleanupPromise;
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      hub?.child.kill("SIGTERM");
      setTimeout(() => hub?.child.kill("SIGKILL"), 3_000).unref();
      if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
        const exited = new Promise((resolve) => chrome.once("exit", resolve));
        if (browser) {
          void browser.shutdown();
          await Promise.race([exited, delay(2_000, undefined, { ref: false })]);
        }
        if (chrome.exitCode === null && chrome.signalCode === null) {
          chrome.kill("SIGKILL");
          await Promise.race([exited, delay(2_000, undefined, { ref: false })]);
        }
      }
      browser?.close();
      await rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    })();
    return cleanupPromise;
  };
  // Ctrl-C, kill and a closed terminal all stop the throwaway hub too, not just this script.
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
    process.on(sig, () => {
      void cleanup().finally(() => process.exit(code));
    });
  }
  // An uncaught error skips `finally`: still leave no Chrome or hub behind.
  process.on("exit", () => {
    chrome?.kill("SIGKILL");
    hub?.child.kill("SIGKILL");
  });

  try {
    hub = await bootHub(scratch, o);
    if (o.serve) {
      console.log(`QA kit: throwaway hub on ${hub.base} (state in ${scratch}, log ${hub.logFile}). Ctrl-C ends it.`);
      await new Promise(() => undefined);
    }
    const profile = path.join(scratch, "chrome");
    const { wsUrl } = await launchChrome(chromeBin, profile, {
      onSpawn: (child) => (chrome = child),
      // The audio service reads the file itself: out of its sandbox, or it hears silence.
      args: o.fakeAudio ? [`--use-file-for-fake-audio-capture=${o.fakeAudio}`, "--disable-features=AudioServiceSandbox"] : []
    });
    browser = await connect(wsUrl);
    let script = null;
    let scriptLoadError = null;
    if (o.script) {
      try {
        const mod = await import(pathToFileURL(o.script).href);
        if (typeof mod?.default !== "function") scriptLoadError = `${path.relative(ROOT, o.script)} has no default export function.`;
        else script = mod.default;
      } catch (err) {
        scriptLoadError = err instanceof Error ? err.message : String(err);
      }
    }
    const shots = [];
    const consoleErrors = [];
    const httpErrors = [];
    const overflowIssues = [];
    const contrastIssues = [];
    const controlsPassed = new Set();
    const controlFailures = [];
    const scriptFailures = [];
    class ControlFailure extends Error {}
    const isAssertion = (err) => Boolean(err && (err.name === "AssertionError" || err.code === "ERR_ASSERTION"));

    if (!scriptLoadError) {
      for (const route of o.routes) {
        for (const width of o.widths) {
          for (const theme of o.themes) {
            const mobile = width < 700;
            const file = `${slug(route)}-${width}-${theme}${o.reducedMotion ? "-reduced" : ""}.png`;
            // A fresh tab per view closes EventSource/SW connections cleanly so multi-route sweeps never stall.
            const page = await browser.page();
            try {
              await page.setViewport({ width, height: width >= 1024 ? 900 : width <= 340 ? 640 : 844, mobile, scale: mobile ? 2 : 1 });
              await page.setMedia({ theme, reducedMotion: o.reducedMotion });
              await page.addInitScript(uiInitScript(qaUi(process.env, o.legacy)));
              await page.goto(`${hub.base}${route === "/thread" ? "/" : route}`);
              await page.waitFor("#root > *", 15_000);
              await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
              if (route === "/thread" && o.clicks.length === 0) {
                await page.clickText("Metronome click sound");
                await page.waitFor('textarea[aria-label="Message"]', 10_000);
              } else if (route.includes("autoRuns=1")) {
                await page.waitFor('[role="dialog"]', 10_000);
              }
              for (const c of o.clicks) {
                if (c.selector) await page.click(c.selector);
                else await page.clickText(c.text);
              }
              if (script) {
                const control = async (label, fn) => {
                  try {
                    await fn();
                    controlsPassed.add(label);
                  } catch (err) {
                    controlFailures.push({
                      file,
                      route,
                      width,
                      theme,
                      control: label,
                      kind: isAssertion(err) ? "assertion" : "error",
                      name: err instanceof Error ? err.name : "Error",
                      message: err instanceof Error ? err.message : String(err)
                    });
                    throw new ControlFailure(err instanceof Error ? err.message : String(err));
                  }
                };
                try {
                  const record = async (name, { seconds = 5, fps = 10, selector } = {}) => {
                    if (!o.record) return null;
                    fs.mkdirSync(o.record, { recursive: true });
                    const clip = selector
                      ? await page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), width: Math.round(Math.min(r.width, innerWidth)), height: Math.round(Math.min(r.height, innerHeight)) }; })()`)
                      : undefined;
                    const frames = [];
                    const end = Date.now() + seconds * 1000;
                    let at = Date.now();
                    while (Date.now() < end) {
                      const png = await page.capture(clip);
                      const now = Date.now();
                      if (frames.length) frames.at(-1).ms = now - at;
                      frames.push({ png, ms: 1000 / fps });
                      at = now;
                      const wait = 1000 / fps - (Date.now() - now);
                      if (wait > 0) await delay(wait);
                    }
                    const outFile = path.join(o.record, `${name}-${width}-${theme}.png`);
                    const info = writeApng(outFile, frames);
                    console.log(`  recorded ${path.relative(process.cwd(), outFile)} (${info.frames} frames, ${Math.round(info.bytes / 1024)} KB)`);
                    return outFile;
                  };
                  // A second window on the same hub. `localhost` has its own storage, so it is another device.
                  const openDevice = async (url = hub.base.replace("127.0.0.1", "localhost"), { hideFirst = false } = {}) => {
                    const other = await browser.page();
                    // Headless Chrome hides every window but the last one; two devices are both in view.
                    if (!hideFirst) await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
                    await other.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
                    await other.setViewport({ width, height: 900, mobile, scale: 1 });
                    await other.setMedia({ theme, reducedMotion: o.reducedMotion });
                    await other.addInitScript(uiInitScript(qaUi(process.env, o.legacy)));
                    await other.goto(url);
                    return other;
                  };
                  const shot = (name) => page.screenshot(path.join(o.out, `${name}-${width}-${theme}.png`));
                  await script({ page, width, theme, route, base: hub.base, assert, control, record, agyReplay: o.agyReplay, claudeFakeLog: hub.claudeFakeLog, codexFakeLog: hub.codexFakeLog, agyFakeLog: hub.agyFakeLog, openDevice, shot });
                } catch (err) {
                  if (!(err instanceof ControlFailure)) {
                    scriptFailures.push({
                      file,
                      route,
                      width,
                      theme,
                      kind: isAssertion(err) ? "assertion" : "error",
                      name: err instanceof Error ? err.name : "Error",
                      message: err instanceof Error ? err.message : String(err)
                    });
                  }
                }
              }
              if (o.wait) await page.waitFor(o.wait);
              await page.sleep(o.reducedMotion ? 150 : 450);
              await page.screenshot(path.join(o.out, file));
              const audit = await page.evaluate(`(${auditPageDOM.toString()})()`);
              if (audit?.overflow) {
                overflowIssues.push({ file, route, width, theme, ...audit.overflow });
              }
              if (Array.isArray(audit?.contrastIssues) && audit.contrastIssues.length > 0) {
                for (const issue of audit.contrastIssues) {
                  contrastIssues.push({ file, route, width, theme, ...issue });
                }
              }
              shots.push({ file, route, width, theme, reducedMotion: o.reducedMotion });
              console.log(`  ${String(width).padStart(4)} ${theme.padEnd(5)} ${file}`);
            } finally {
              for (const message of page.errors) consoleErrors.push({ file, route, width, theme, message });
              for (const h of page.httpErrors) httpErrors.push({ file, route, width, theme, ...h });
              await page.evaluate('try { sessionStorage.clear(); for (const k of Object.keys(localStorage)) if (!k.startsWith("luka_hub_theme")) localStorage.removeItem(k); } catch {}').catch(() => undefined);
              await page.close();
            }
          }
        }
      }
    }
    const scriptResult = o.script
      ? {
          script: path.relative(ROOT, o.script),
          status: scriptLoadError ? "load-error" : controlFailures.length > 0 ? "control-failed" : scriptFailures.length > 0 ? "failed" : "passed",
          ...(scriptLoadError ? { loadError: scriptLoadError } : {}),
          controlsPassed: [...controlsPassed],
          controlFailures: controlFailures.slice(0, 20),
          failures: scriptFailures.slice(0, 20)
        }
      : undefined;
    const manifest = {
      at: new Date().toISOString(),
      shots,
      consoleErrors: consoleErrors.slice(0, 20),
      httpErrors: httpErrors.slice(0, 20),
      overflowIssues: overflowIssues.slice(0, 20),
      contrastIssues: contrastIssues.slice(0, 30),
      ...(scriptResult ? { scriptResult } : {})
    };
    fs.writeFileSync(path.join(o.out, "shots.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    const errs = consoleErrors.length;
    const httpErrs = httpErrors.length;
    const ovErrs = overflowIssues.length;
    const conErrs = contrastIssues.length;
    const scrFail = Boolean(scriptResult && scriptResult.status !== "passed");
    console.log(
      `QA kit: ${shots.length} screenshot${shots.length === 1 ? "" : "s"} in ${o.out}; ` +
        `${errs ? `${errs} console error(s)` : "no console errors"}, ` +
        `${httpErrs ? `${httpErrs} HTTP error(s)` : "no HTTP errors"}, ` +
        `${ovErrs ? `${ovErrs} overflow issue(s)` : "no overflow"}, ` +
        `${conErrs ? `${conErrs} contrast issue(s)` : "no contrast issues"}` +
        (scriptResult ? `, script ${scriptResult.status}` : "")
    );
    if (o.failOnIssues && (errs > 0 || httpErrs > 0 || ovErrs > 0 || conErrs > 0 || scrFail)) {
      if (errs > 0) console.error(`  first console error (${consoleErrors[0].route}): ${consoleErrors[0].message.slice(0, 200)}`);
      if (httpErrs > 0) console.error(`  first HTTP error (${httpErrors[0].route}): ${JSON.stringify(httpErrors[0])}`);
      if (ovErrs > 0) console.error(`  first overflow: ${JSON.stringify(overflowIssues[0])}`);
      if (conErrs > 0) console.error(`  first contrast: ${JSON.stringify(contrastIssues[0])}`);
      if (scrFail) console.error(`  script ${scriptResult.status}: ${scriptResult.loadError ?? scriptResult.controlFailures[0]?.message ?? scriptResult.failures[0]?.message ?? "failed"}`);
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(`QA kit failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  } finally {
    await cleanup();
  }
}

await main();
