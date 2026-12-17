#!/usr/bin/env node
/* global console, setTimeout, URL */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome, MOUSE_ARGS } from "./cdp.mjs";
import { BANNED_ON_CARD, cardLimitsInPage, glanceInitScript, glanceStates, stateWith } from "./autoRunCard.mjs";
import { anyWorkspace, jobPageProblems, openJobPage, pageStates } from "./autoRunPage.mjs";
import { armEscTimerInPage, armPressInPage, backdropFiltersInPage, calmWaitInPage, composerControlsInPage, focusStopInPage, heldPressInPage, detachedAfterWheelInPage, idleChromaInPage, pillTimerInPage, pointerCursorsInPage, ringOnCanvasInPage, runningAnimationsInPage, selectAllTextInPage, sidebarRowHeightsInPage, calmSidebarRowsInPage, streamPerfInPage, streamShiftInPage, threadOpenInPage, webfontsInPage } from "./craft/browser.mjs";
import { followCase, readingCase, readingFollowProblems } from "./craft/readingFollow.mjs";
import { writeLongStream } from "./fixtures/longStream.mjs";
import { auditCalm } from "./craft/calmAudit.mjs";
import { rollback } from "./craft/calmRollback.mjs";
import { titleBar } from "./craft/calmTitleBar.mjs";
import { messageBar } from "./craft/calmMessageBar.mjs";
import { replies } from "./craft/calmReplies.mjs";
import { sootScenes } from "./craft/sootScenes.mjs";
import { home } from "./craft/calmHome.mjs";
import { closeCalmPage, openCalmPage, setCalm } from "./craft/calmPage.mjs";
import { flourishes } from "./craft/flourishes.mjs";
import { CHECK_GROUPS, CHECKS } from "./craft/config.mjs";
import { classifyCraftError, infraError, judgeThreadOpen, parseCraftArgs, summarizeCraftResults } from "./craft/runner.mjs";
import { BASELINE, compareToBaseline, countByKey, lintTokens, readBaseline } from "./craft/lint.mjs";
import { CEILING_MS, motionCeiling } from "./craft/motion.mjs";
import { contrastMatrix, matrixMarkdown } from "./craft/tokens.mjs";
import { bootHub, ensureBuild, ROOT } from "./hub.mjs";
import { TIDY_QA } from "./scripts/prompt-tidy.mjs";
import { startWithRetry, waitInPage } from "./wait.mjs";

process.removeAllListeners("warning");

/**
 * The craft gate (ADR 0048): the report's acceptance checks as one command, run in CI.
 *
 *   npm run craft                      every check (boots a throwaway hub in headless Chrome)
 *   npm run craft -- --static          contrast and token lint only, no browser (a second)
 *   npm run craft -- --only calm-audit,calm-rollback --calm-out DIR   also save samples and motion
 *   npm run craft -- --matrix          also print the full contrast matrix as Markdown
 *   npm run craft -- --json FILE       write every result as JSON
 *   npm run craft -- --only a,b        run only those checks (by id from config.mjs)
 *   npm run craft -- --update-baseline shrink ops/qa/craft/baseline.json to today's counts
 *   npm run craft -- --stream-seconds N watch the fixture stream for N s (default 20; the
 *                                      acceptance run for ADR 0048 C2/C3 uses 120 and 60)
 *
 * Which checks fail the gate lives in `ops/qa/craft/config.mjs`.
 */

let opts;
try {
  opts = parseCraftArgs(process.argv.slice(2), Object.keys(CHECKS), CHECK_GROUPS);
} catch (err) {
  console.error(`craft: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
if (opts.help) {
  console.log(fs.readFileSync(new URL(import.meta.url)).toString().match(/\/\*\*\n \* The craft gate[\s\S]*?\*\//)[0]);
  process.exit(0);
}

const browserIds = ["idle-chroma", "webfonts", "mac-conventions", "keyboard-motion", "press", "inspector", "inspector-overview", "changes-review", "review-comments", "files-context", "a11y-modes", "focus-ring", "sidebar-row-height", "auto-run-card", "auto-run-page", "stream-perf", "stream-shift", "reading-follow", "composer", "tidy-stream", "thread-open", "calm-rollback", "calm-title-bar", "calm-message-bar", "calm-replies", "soot-scenes", "calm-home", ...CHECK_GROUPS["calm-audit"]];

// --only a,b runs just those checks (the rest show as skipped), for working on one check.
if (opts.only) {
  for (const id of Object.keys(CHECKS)) {
    if (!opts.only.includes(id)) CHECKS[id] = { ...CHECKS[id], mode: "skip", until: "--only" };
  }
}
if (opts.staticOnly) {
  for (const id of browserIds) {
    if (CHECKS[id].mode !== "skip") CHECKS[id] = { ...CHECKS[id], mode: "skip", until: "--static" };
  }
}

const results = [];
function record(id, pass, summary, details, extra = {}) {
  const cfg = CHECKS[id];
  const status = extra.status ?? (cfg.mode === "skip" ? "skipped" : pass ? "passed" : cfg.mode === "report" ? "advisory" : "failed");
  const failureKind = status === "failed" ? (extra.failureKind ?? "app") : extra.failureKind;
  results.push({
    id,
    mode: cfg.mode,
    until: cfg.until,
    status,
    pass: status === "passed",
    ...(failureKind ? { failureKind } : {}),
    summary,
    ...(details ? { details } : {})
  });
}

// ---- static: contrast matrix ----
if (CHECKS.contrast.mode !== "skip" || opts.matrix) {
  const rows = contrastMatrix(ROOT);
  const failing = rows.filter((r) => !r.pass);
  const worst = failing.slice(0, 6).map((r) => `${r.theme} ${r.token} on ${r.surface}: ${r.missing ? `missing ${r.missing}` : `${r.ratio} < ${r.min}`}`);
  record("contrast", failing.length === 0, `${rows.length - failing.length}/${rows.length} pairs pass`, worst.length ? worst : undefined);
  if (opts.matrix) console.log(`\n${matrixMarkdown(rows)}`);
}

// ---- static: token lint ----
if (CHECKS["token-lint"].mode !== "skip" || opts.updateBaseline) {
  const hits = lintTokens(ROOT);
  const baseline = readBaseline(ROOT);
  if (opts.updateBaseline) {
    const counts = countByKey(hits);
    const raised = Object.entries(counts).filter(([k, n]) => n > (baseline[k] ?? 0));
    if (raised.length && Object.keys(baseline).length && !opts.allowRaise) {
      console.error(`craft: refusing to raise the baseline for ${raised.map(([k]) => k).join(", ")}; fix them or pass --allow-raise with a reason in the PR.`);
      process.exit(1);
    }
    fs.writeFileSync(path.join(ROOT, BASELINE), `${JSON.stringify({ note: "Token-lint violations that existed before their slice cleaned them (ADR 0048). Only ever shrinks.", counts }, null, 2)}\n`);
    console.log(`craft: baseline now ${hits.length} known violation(s).`);
  }
  const cmp = compareToBaseline(hits, opts.updateBaseline ? countByKey(hits) : baseline);
  const details = cmp.over.flatMap((o) => o.hits.slice(0, 4).map((h) => `${h.file}:${h.line} ${h.rule} ${h.text}`));
  record("token-lint", cmp.over.length === 0, `${cmp.total} known (baseline ${cmp.baselineTotal}), ${cmp.over.reduce((a, o) => a + o.count - o.baseline, 0)} new`, details.length ? details : undefined);
}

// ---- static: motion ceiling (ADR 0048 E1) ----
if (CHECKS["motion-ceiling"].mode !== "skip") {
  const hits = motionCeiling(ROOT);
  record("motion-ceiling", hits.length === 0, `${hits.length} duration(s) above ${CEILING_MS} ms outside sheets, toasts, moments and loops`, hits.length ? hits.slice(0, 10).map((h) => `${h.file}:${h.line} ${h.text}`) : undefined);
}

// ---- browser checks ----
const streamSeconds = opts.streamSeconds;
const wantBrowser = !opts.staticOnly && browserIds.some((id) => CHECKS[id].mode !== "skip");
if (wantBrowser) {
  const chromeBin = findChrome();
  if (!chromeBin) {
    if (process.env.CI === "true") {
      for (const id of browserIds) {
        if (CHECKS[id].mode !== "skip") record(id, false, "infra: no Chrome found in CI", undefined, { status: "failed", failureKind: "infra" });
      }
    } else {
      for (const id of browserIds) {
        if (CHECKS[id].mode !== "skip") record(id, false, "no Chrome on this machine (set CHROME_BIN)", undefined, { status: "unavailable", failureKind: "infra" });
      }
    }
  } else {
    await runBrowser(chromeBin);
  }
}

async function runBrowser(chromeBin) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-craft-out-"));
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-craft-"));
  let hub;
  let chrome;
  let browser;
  const stop = () => {
    hub?.child.kill("SIGKILL");
    chrome?.kill("SIGKILL");
  };
  process.on("exit", stop);
  try {
    try {
      console.log(`craft: build ${ensureBuild(out)}`);
    } catch (err) {
      throw infraError(`ensureBuild failed: ${err instanceof Error ? err.message : String(err)}`, err);
    }
    // The agy replay streams a long fixture turn for the stream checks (ADR 0048 C2/C3).
    const agyReplay = writeLongStream(path.join(scratch, "long-stream.jsonl"), { seconds: streamSeconds + 25, wordsPerSecond: 30 });
    try {
      hub = await bootHub(scratch, { agyReplay });
    } catch (err) {
      throw infraError(`QA hub failed to start: ${err instanceof Error ? err.message : String(err)}`, err);
    }
    let wsUrl;
    try {
      ({ wsUrl } = await startWithRetry("Chrome", (n) => launchChrome(chromeBin, path.join(scratch, `chrome-${n}`), { onSpawn: (c) => (chrome = c), args: MOUSE_ARGS }), { note: (text) => console.log(`craft: ${text}`) }));
    } catch (err) {
      throw infraError(`Chrome failed to start: ${err instanceof Error ? err.message : String(err)}`, err);
    }
    try {
      browser = await connect(wsUrl);
    } catch (err) {
      throw infraError(`CDP connect failed: ${err instanceof Error ? err.message : String(err)}`, err);
    }
    // `legacy` stores an explicit off first, only when nothing is stored, so a check that flips the layout keeps its choice; otherwise the page starts as the app does (Calm on a wide window, ADR 0071).
    const open = async (theme, { legacy = false } = {}) => {
      const page = await browser.page();
      await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
      await page.setMedia({ theme, reducedMotion: false });
      if (legacy) await page.addInitScript(`try { if (localStorage.getItem("calmUi") === null) localStorage.setItem("calmUi", "0"); } catch {}`);
      await page.goto(`${hub.base}/`);
      await page.waitFor("#root > *", 15_000);
      await page.sleep(900);
      return page;
    };
    const fn = (f) => `(${f.toString()})()`;
    // Uncommitted sits beside This thread, the default since ADR 0058 slice 3.
    const openUncommitted = async (page) => {
      await page.waitFor('[data-craft="changes-review"] [role=tab]', 10_000);
      await page.evaluate(`(() => { [...document.querySelectorAll('[data-craft="changes-review"] [role=tab]')].find((b) => b.textContent.startsWith("Uncommitted")).click(); return true; })()`);
      await page.waitFor('[data-craft="changes-review"][data-scope="uncommitted"] [data-review-file]', 10_000).catch(() => undefined);
    };

    if (CHECKS["idle-chroma"].mode !== "skip") {
      const found = [];
      for (const legacy of [false, true]) {
        for (const theme of ["dark", "light"]) {
          const page = await open(theme, { legacy });
          for (const h of await page.evaluate(fn(idleChromaInPage))) found.push(`${legacy ? "legacy " : ""}${theme} ${h.what} C=${h.chroma} ${h.el} "${h.text}"`);
          await page.close();
        }
      }
      record("idle-chroma", found.length === 0, `${found.length} saturated region(s) at rest`, found.length ? found.slice(0, 12) : undefined);
    }

    if (CHECKS.webfonts.mode !== "skip") {
      const requests = [];
      const faces = [];
      for (const legacy of [false, true]) {
        const page = await open("dark", { legacy });
        const seen = await page.evaluate(fn(webfontsInPage));
        requests.push(...seen.requests.map((r) => (legacy ? `legacy ${r}` : r)));
        faces.push(...seen.faces);
        await page.close();
      }
      record("webfonts", requests.length === 0, `${requests.length} webfont request(s)`, requests.length || faces.length ? [...requests, ...faces.map((f) => `face ${f}`)] : undefined);
    }

    if (CHECKS["mac-conventions"].mode !== "skip") {
      const page = await open("dark");
      const problems = [];
      for (const p of await page.evaluate(fn(pointerCursorsInPage))) problems.push(`pointer cursor on ${p}`);
      await page.evaluate(`(() => { document.activeElement?.blur?.(); window.__craftKey = null; window.addEventListener("keydown", (e) => { setTimeout(() => { window.__craftKey = e.defaultPrevented; }, 0); }, { once: true }); return true; })()`);
      await page.press("x");
      if ((await page.evaluate("window.__craftKey")) !== true) problems.push("a stray key press outside a field is not swallowed (macOS beeps)");
      // The thread with the sample conversation (the newest Rhythm thread is a seeded error).
      await page.clickText("Metronome click sound");
      await page.waitFor('textarea[aria-label="Message"]', 10_000);
      await page.sleep(500);
      const selected = await page.evaluate(fn(selectAllTextInPage));
      for (const chrome of ["Search or jump to", "Hand off", "Send answer", "Luka Hub"]) if (selected.includes(chrome)) problems.push(`⌘A selects chrome text "${chrome}"`);
      if (!/softer click/.test(selected)) problems.push("⌘A does not select the message text");
      record("mac-conventions", problems.length === 0, problems.length ? `${problems.length} problem(s)` : "arrow cursor, no beep, ⌘A selects messages only", problems.length ? problems.slice(0, 10) : undefined);
      await page.close();
    }

    if (CHECKS["keyboard-motion"].mode !== "skip") {
      // Earlier legacy probes share this origin and can leave Calm off. Prefixes need Calm on.
      const page = await openCalmPage(browser, hub.base, { theme: "dark", calm: true, thread: false });
      const found = [];
      // Headless Chrome stops producing frames after a real Escape key press, and then nothing
      // could animate or be seen to. So the palette is closed with a synthetic Escape, which
      // the dialog takes the same way.
      const dismissPalette = () => page.evaluate(`((document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true })), true)`);
      const after = async (label, keys, closeWithEscape = false) => {
        for (const k of keys) await page.press(k);
        // The palette's code loads on first use: measure once it is on screen.
        if (closeWithEscape) await page.waitFor('[role="dialog"]', 5_000).catch(() => found.push(`${label}: nothing opened`));
        else await page.sleep(40);
        for (const a of await page.evaluate(fn(runningAnimationsInPage))) found.push(`${label}: ${a}`);
        // Script springs (motion/spring.ts) are not in getAnimations(): they report themselves.
        const springs = await page.evaluate("window.__lukaMotion ? window.__lukaMotion.running() : 0");
        if (springs > 0) found.push(`${label}: ${springs} script spring(s)`);
        if (closeWithEscape) await dismissPalette();
        await page.sleep(400);
      };
      const frames = () => page.evaluate(`new Promise((done) => { let n = 0; const t = () => { n += 1; requestAnimationFrame(t); }; requestAnimationFrame(t); setTimeout(() => done(n), 200); })`);
      await after("⌘K", ["Meta+k"], true);
      if (await page.evaluate(`Boolean(document.querySelector('[role="dialog"]'))`)) found.push("⌘K: the palette did not close");
      await page.evaluate(`(() => { const el = document.querySelector('aside button, aside a'); el && el.focus(); return true; })()`);
      await page.press("Meta+k");
      await page.waitFor('input[role="combobox"]');
      await page.type('input[role="combobox"]', ">settings");
      const scopedResult = await page.waitFor('[data-command="settings"]', 5_000).then(() => true, () => false);
      if (scopedResult) await after("Scoped command navigation", ["ArrowDown"]);
      else found.push("Scoped command navigation: >settings did not show Settings");
      await dismissPalette();
      await page.sleep(250);
      await after("↓", ["ArrowDown"]);
      await after("↑", ["ArrowUp"]);
      await after("⌥⌘I", ["Alt+Meta+i"]);
      await after("⌥⌘I again", ["Alt+Meta+i"]);
      // In a thread too: ↓ and ⏎ on the sidebar rows (the header must not animate from a key).
      await page.clickText("Metronome click sound").catch(() => undefined);
      await page.sleep(600);
      await page.evaluate(`(() => { const el = document.querySelector('[data-craft="sidebar-row"] button, button[data-craft="sidebar-row"]'); el && el.focus(); return true; })()`);
      await after("↓ in a thread", ["ArrowDown"]);
      await after("⏎ on a thread", ["Enter"]);
      // The page must still be drawing, or "nothing is animating" would prove nothing.
      if ((await frames()) < 5) found.push("the page stopped producing frames during the check");
      await closeCalmPage(page);
      // The flourish limits (ADR 0066 slice 02): real keys against real finishes, with Calm UI on.
      let notes = [];
      try {
        notes = await flourishes(browser, path.join(scratch, "flourishes"), { running: fn(runningAnimationsInPage), out: opts.calmOut });
      } catch (err) {
        if (classifyCraftError(err) === "infra") throw err;
        found.push(`flourishes: ${err instanceof Error ? err.message : String(err)}`);
      }
      record("keyboard-motion", found.length === 0, found.length ? `${found.length} problem(s)` : `0 running animations after keyboard actions; ${notes.join("; ")}`, found.length ? found.slice(0, 10) : undefined);
    }

    if (CHECKS.press.mode !== "skip") {
      // ADR 0048 E1 (report 4.6): a mouse press scales to --press-scale within 100 ms and
      // springs back on release; Space on the same button never scales.
      const page = await open("dark");
      const problems = [];
      const target = await page.evaluate(`(() => { const b = [...document.querySelectorAll(".btn, .btn-icon")].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.top > 0 && !el.disabled; }); if (!b) return null; b.setAttribute("data-press-probe", ""); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, want: Number(getComputedStyle(document.documentElement).getPropertyValue("--press-scale")) }; })()`);
      if (!target) problems.push("no button to press");
      else {
        const follow = async (name) => {
          await waitInPage(page, `window.__press.${name} !== null`, 5000);
          const seen = (await page.evaluate(`window.__press.${name}`)) ?? { error: "the transition never ended" };
          if (seen.error) problems.push(`${name === "down" ? "mouse down" : "release"}: ${seen.error}`);
          return seen.error ? null : seen;
        };
        if (target.want !== 0.97) problems.push(`--press-scale is ${target.want}, not 0.97`);
        await page.evaluate(fn(armPressInPage));
        await page.mouseDown(target.x, target.y);
        const down = await follow("down");
        if (down && down.ms > 100) problems.push(`mouse down takes ${down.ms} ms to reach its scale (max 100)`);
        if (down && Math.abs(down.rest - target.want) > 0.004) problems.push(`held down the scale is ${down.rest}, not ${target.want}`);
        await page.mouseUp(target.x + 400, target.y + 300);
        const up = await follow("up");
        if (up && !(Math.abs(up.path[0] - target.want) <= 0.004 && up.path.slice(1, -1).some((v) => v > target.want + 0.002 && v < 0.998))) problems.push(`the release jumps instead of springing back: ${up.path.join(", ")}`);
        if (up && up.rest !== 1) problems.push(`at rest the scale is ${up.rest}`);
        // Without this a real key press can hide and blur the headless page, and the button is never pressed.
        await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
        await page.evaluate(`(document.querySelector("[data-press-probe]").focus(), true)`);
        await page.keyDown("Space");
        // Twice as long as a press takes: this shows that nothing happens.
        const held = [];
        for (let i = 0; i < 10; i += 1) {
          held.push(await page.evaluate(fn(heldPressInPage)));
          await page.sleep(20);
        }
        await page.evaluate(`(document.querySelector("[data-press-probe]").blur(), true)`);
        await page.keyUp("Space");
        if (!held.some((h) => h.active)) problems.push("holding Space did not press the button, so nothing was shown");
        if (held.some((h) => h.scale !== 1 || h.moves)) problems.push(`holding Space scaled the button: ${held.map((h) => h.scale).join(", ")}`);
      }
      record("press", problems.length === 0, problems.length ? `${problems.length} problem(s)` : "mouse press 0.97 in 100 ms with a release spring; Space never scales", problems.length ? problems : undefined);
      await page.close();
    }

    if (CHECKS.inspector.mode !== "skip") {
      // ADR 0048 D1 (report slice 16): the shell's keyboard toggle is instant, the toolbar's animates,
      // and {open, width} are remembered per project across a reload.
      const page = await open("dark", { legacy: true });
      const problems = [];
      // Earlier checks share this profile's storage (keyboard-motion presses ⌥⌘I): start clean.
      await page.evaluate(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("luka_hub_inspector:")) localStorage.removeItem(k); setTimeout(() => location.reload(), 0); return true; })()`);
      await page.sleep(1500);
      await page.waitFor("#root > *", 15_000);
      await page.clickText("Metronome click sound");
      await page.waitFor('textarea[aria-label="Message"]', 10_000);
      await page.sleep(400);
      const shell = () => page.evaluate(`(() => { const el = document.querySelector('[data-craft="inspector-shell"]'); if (!el) return null; return { open: el.dataset.open, width: Math.round(el.getBoundingClientRect().width), layout: el.dataset.layout, moving: el.getAnimations().filter((a) => a.playState === "running").length }; })()`);
      if ((await shell())?.open !== "false") problems.push("the inspector is not closed at first");
      await page.press("Alt+Meta+i");
      await page.sleep(40);
      let s = await shell();
      if (s?.open !== "true") problems.push("⌥⌘I did not open the inspector");
      if (s?.moving) problems.push(`⌥⌘I opened it with ${s.moving} running animation(s)`);
      if (s && s.width !== 340) problems.push(`opened at ${s.width} px, not 340`);
      if (s?.layout !== "push") problems.push(`layout at 1440 px is ${s?.layout}, not push`);
      await page.evaluate(`(() => { document.querySelector('[data-craft="inspector-resize"]')?.focus(); return true; })()`);
      for (let i = 0; i < 5; i += 1) await page.press("ArrowLeft");
      s = await shell();
      if (s?.width !== 380) problems.push(`arrow keys on the handle gave ${s?.width} px, not 380`);
      await page.evaluate("(setTimeout(() => location.reload(), 0), true)");
      await page.sleep(1500);
      await page.waitFor('[data-craft="inspector-shell"]', 10_000).catch(() => undefined);
      s = await shell();
      if (s?.open !== "true" || s?.width !== 380) problems.push(`after a reload: open ${s?.open}, ${s?.width} px (wanted open at 380)`);
      const saved = await page.evaluate(`localStorage.getItem("luka_hub_inspector:qa-rhythm")`);
      if (!saved || !/"open":true/.test(saved)) problems.push(`not saved for the project: ${saved}`);
      await page.press("Alt+Meta+i");
      await page.sleep(40);
      s = await shell();
      if (s?.open !== "false" || s?.moving) problems.push(`⌥⌘I close: open ${s?.open}, ${s?.moving} running animation(s)`);
      // A pointer click (detail 1) after the key press has settled (the keyboard-instant
      // window is 300 ms), measured a few frames later while the width spring is in flight.
      await page.sleep(450);
      const springing = await page.evaluate(`new Promise((done) => { const b = document.querySelector('button[aria-pressed][aria-label*="nspector"]'); if (!b) return done(null); b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); setTimeout(() => done({ width: document.querySelector('[data-craft="inspector-shell"]').getBoundingClientRect().width, springs: window.__lukaMotion ? window.__lukaMotion.running() : 0 }), 60); })`);
      if (!springing) problems.push("no toolbar inspector button");
      else if (springing.springs < 1 || !(springing.width > 0 && springing.width < 380)) problems.push(`the toolbar button opened it without the spring (60 ms in: ${Math.round(springing.width)} px, ${springing.springs} spring(s))`);
      // 0.3 s is when the spring visually arrives; its last half pixel settles a little later.
      await page.sleep(300);
      s = await shell();
      if (s?.open !== "true" || Math.abs(s.width - 380) > 12) problems.push(`360 ms after the click: open ${s?.open}, ${s?.width} px (wanted within 12 px of 380)`);
      await page.sleep(400);
      s = await shell();
      const left = await page.evaluate("window.__lukaMotion ? window.__lukaMotion.running() : 0");
      if (s?.width !== 380 || left !== 0) problems.push(`760 ms after the click: ${s?.width} px, ${left} spring(s) still running`);
      // ADR 0066 slice 04: the calm title bar keeps the same button, shortcut, width and springs.
      await setCalm(page, true);
      await page.waitFor('[data-craft="title-menu"]', 10_000).catch(() => problems.push("Calm UI: no title menu"));
      s = await shell();
      if (s?.open !== "true" || s?.width !== 380) problems.push(`Calm UI moved the open inspector: open ${s?.open}, ${s?.width} px`);
      await page.press("Alt+Meta+i");
      await page.sleep(40);
      s = await shell();
      if (s?.open !== "false" || s?.moving) problems.push(`Calm UI, ⌥⌘I close: open ${s?.open}, ${s?.moving} running animation(s)`);
      await page.sleep(450);
      const calmButton = await page.evaluate(`(() => { const b = document.querySelector('header button[aria-pressed][aria-label="Show inspector"]'); if (!b) return null; const r = b.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; return { x, y, hit: b.contains(document.elementFromPoint(x, y)) }; })()`);
      if (!calmButton?.hit) problems.push("Calm UI: the inspector button is missing or covered");
      else {
        await page.mouseDown(calmButton.x, calmButton.y);
        await page.mouseUp(calmButton.x, calmButton.y);
        await page.sleep(760);
        s = await shell();
        if (s?.open !== "true" || s?.width !== 380) problems.push(`Calm UI, a click on the button: open ${s?.open}, ${s?.width} px`);
      }
      await setCalm(page, false);
      await page.evaluate(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("luka_hub_inspector:")) localStorage.removeItem(k); return true; })()`);
      record("inspector", problems.length === 0, problems.length ? `${problems.length} problem(s)` : "⌥⌘I instant, toolbar springs, width and open state kept per project, the same with Calm UI on", problems.length ? problems : undefined);
      await page.close();
    }

    if (CHECKS["inspector-overview"].mode !== "skip") {
      // ADR 0048 D2 (report slice 17). The QA hub has no signed-in agent CLI, which Health rightly
      // reports; for the "all OK" line the page sees every agent as available.
      const page = await browser.page();
      await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
      await page.setMedia({ theme: "dark", reducedMotion: false });
      await page.addInitScript(`(() => { const f = window.fetch; window.fetch = async (...a) => { const r = await f(...a); const u = String(a[0] && a[0].url || a[0]); if (!u.includes("/api/telemetry")) return r; const j = await r.clone().json(); for (const g of j.agents || []) { g.available = true; delete g.unavailableReason; } return new Response(JSON.stringify(j), { status: r.status, headers: { "content-type": "application/json" } }); }; })()`);
      await page.goto(`${hub.base}/`);
      await page.waitFor("#root > *", 15_000);
      await page.sleep(900);
      const problems = [];
      await page.evaluate(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("luka_hub_inspector:")) localStorage.removeItem(k); return true; })()`);
      await page.clickText("Metronome click sound");
      await page.waitFor('textarea[aria-label="Message"]', 10_000);
      await page.press("Meta+Shift+d");
      await openUncommitted(page);
      await page.click('[data-craft="inspector"] button[aria-keyshortcuts="Escape"]');
      await page.waitFor('[data-craft="session-overview"]', 10_000);
      await page.sleep(1500);
      const cards = await page.evaluate(`(() => [...document.querySelectorAll('[data-craft="overview-card"]')].map((c) => { const r = c.getBoundingClientRect(); return { card: c.dataset.card, text: c.innerText.replace(/\\s+/g, " ").trim(), top: r.top, bottom: r.bottom, lines: Math.round(c.querySelector("span.truncate")?.getBoundingClientRect().height ?? 0) }; }))()`);
      if (cards.map((c) => c.card).join() !== "changes,files,context,health") problems.push(`cards: ${cards.map((c) => c.card).join() || "none"}`);
      if (cards.length) {
        const span = cards[cards.length - 1].bottom - cards[0].top;
        if (span > 600) problems.push(`the four cards take ${Math.round(span)} px (budget 600)`);
      }
      const repo = path.join(scratch, "projects", "rhythm");
      const numstat = execFileSync("git", ["diff", "HEAD", "--numstat"], { cwd: repo, encoding: "utf8" }).trim().split("\n").filter(Boolean);
      const add = numstat.reduce((a, l) => a + Number(l.split("\t")[0]), 0);
      const del = numstat.reduce((a, l) => a + Number(l.split("\t")[1]), 0);
      const changes = cards.find((c) => c.card === "changes")?.text ?? "";
      if (!changes.includes(`+${add} −${del}`) || !changes.includes(`${numstat.length} file`)) problems.push(`Changes says "${changes}", git diff --numstat says +${add} −${del} in ${numstat.length} file(s)`);
      const health = cards.find((c) => c.card === "health");
      if (!/Health All OK/.test(health?.text ?? "")) problems.push(`Health says "${health?.text}"`);
      if ((health?.lines ?? 99) > 24) problems.push(`Health's line wraps (${health?.lines} px)`);
      await page.evaluate(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("luka_hub_inspector:")) localStorage.removeItem(k); return true; })()`);
      record("inspector-overview", problems.length === 0, problems.length ? `${problems.length} problem(s)` : `Changes +${add} −${del} matches numstat, Health one line, cards ${Math.round(cards[cards.length - 1].bottom - cards[0].top)} px tall`, problems.length ? problems : undefined);
      await page.close();
    }

    if (CHECKS["changes-review"].mode !== "skip") {
      // ADR 0048 D3 and ADR 0058. "Practice streaks" changed src/streaks.ts before the hub kept
      // turn history, so its start and its turn are unknown; the repo has two uncommitted files.
      const page = await open("dark", { legacy: true });
      const problems = [];
      const clean = `(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("luka_hub_inspector:") || k.startsWith("luka_hub_viewed:")) localStorage.removeItem(k); return true; })()`;
      await page.evaluate(clean);
      await page.clickText("Practice streaks on the home screen");
      await page.waitFor('textarea[aria-label="Message"]', 10_000);
      await page.sleep(600);
      await page.press("Meta+Shift+d");
      await page.waitFor('[data-craft="changes-review"][data-state="unavailable"]', 10_000).catch(() => undefined);
      await page.sleep(600);
      const state = () => page.evaluate(`(() => { const r = document.querySelector('[data-craft="changes-review"]'); if (!r) return null; return { text: r.innerText, id: r.dataset.scope, scope: r.querySelector('[role=tab][aria-selected=true]')?.textContent, files: [...r.querySelectorAll('[data-review-file]')].map((f) => f.dataset.reviewFile), split: r.dataset.split, width: Math.round(r.getBoundingClientRect().width), shell: Math.round(document.querySelector('[data-craft="inspector-shell"]')?.getBoundingClientRect().width ?? 0), viewed: r.querySelector('[data-craft="viewed-count"]')?.textContent }; })()`);
      let s = await state();
      if (!s) problems.push("⌘⇧D did not open the Changes review");
      else {
        if (s.scope !== "This thread") problems.push(`opened on "${s.scope}", not This thread`);
        if (s.files.length) problems.push(`a thread without a saved start shows ${s.files.join()}`);
        if (!/Track from now/.test(s.text)) problems.push("a thread without a saved start does not offer Track from now");
        // Its old turn explains that the lines are not saved, instead of showing current files.
        await page.evaluate(`(() => { document.querySelector(".edit-chip").click(); return true; })()`);
        await page.waitFor('[data-craft="review-expired"]', 10_000).catch(() => problems.push("an old turn's chip does not say its lines are not saved"));
        s = await state();
        if (s.files.length) problems.push(`an old turn's chip shows current files: ${s.files.join()}`);
        await openUncommitted(page);
        await page.sleep(400);
        s = await state();
        if (s.files.join() !== "net:src/streaks.ts,net:src/summary.ts") problems.push(`Uncommitted shows ${s.files.join() || "nothing"}`);
        if (!/Main folder/.test(s.text)) problems.push("Uncommitted does not name the main folder");
        const badge = await page.evaluate(`document.querySelector("[data-review-badge]")?.title ?? ""`);
        if (!badge.startsWith("Review Uncommitted: 2 changed files")) problems.push(`the badge says "${badge}"`);
        // Changes keeps the standard inspector width (340 px by default), so it never reaches a 900 px split pane.
        if (s.shell !== 340) problems.push(`Changes opens the inspector ${s.shell} px wide, not the standard 340`);
        if (s.split !== (s.width >= 900 ? "true" : "false")) problems.push(`split ${s.split} at a ${s.width} px pane`);
        if (await page.evaluate("!!document.querySelector('[data-hunk], [data-review-file] [aria-expanded=true]')")) problems.push("Changes must start folded");
        await page.evaluate(`(() => { document.querySelector('[data-craft="changes-review"] input[type=checkbox]').click(); return true; })()`);
        await page.sleep(200);
        s = await state();
        if (s.viewed !== "1 of 2 viewed") problems.push(`after one Viewed: "${s.viewed}"`);
        await page.setViewport({ width: 2200, height: 900, mobile: false, scale: 1 });
        await page.sleep(500);
        s = await state();
        if (s.shell !== 340 || s.split !== "false") problems.push(`at 2200 px Changes is ${s.shell} px wide and split is ${s.split}, not the standard 340 px and unified`);
        await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
        await page.sleep(500);
        s = await state();
        if (s.shell !== 340 || s.split !== "false") problems.push(`at 1440 px Changes is ${s.shell} px wide and split is ${s.split}, not the standard 340 px and unified`);
      }
      // ADR 0066 slice 04: with Calm UI on the badge is still in the title bar, says the same and
      // opens the same review under a real click.
      const badgeBefore = await page.evaluate(`document.querySelector("[data-review-badge]")?.title ?? ""`);
      await setCalm(page, true);
      await page.waitFor('[data-craft="title-menu"]', 10_000).catch(() => problems.push("Calm UI: no title menu"));
      await page.sleep(300);
      if (!(await page.evaluate(`!!document.querySelector('[data-craft="changes-review"]')`))) problems.push("Calm UI closed the open review");
      await page.press("Alt+Meta+i");
      await page.sleep(500);
      if (await page.evaluate(`document.querySelector('[data-craft="inspector-shell"]')?.dataset.open`) !== "false") problems.push("Calm UI: ⌥⌘I did not close the review");
      const calmBadge = await page.evaluate(`(() => { const b = document.querySelector("header [data-review-badge]"); if (!b) return null; const r = b.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; return { x, y, title: b.title, hit: b.contains(document.elementFromPoint(x, y)) }; })()`);
      if (!calmBadge?.hit) problems.push("Calm UI: the changes badge is missing or covered");
      else {
        if (calmBadge.title !== badgeBefore) problems.push(`Calm UI changed the badge: "${calmBadge.title}" was "${badgeBefore}"`);
        await page.mouseDown(calmBadge.x, calmBadge.y);
        await page.mouseUp(calmBadge.x, calmBadge.y);
        await page.waitFor('[data-craft="changes-review"] [data-review-file]', 10_000).catch(() => problems.push("Calm UI: a click on the badge did not open the review"));
      }
      // ADR 0066 slice 06: the calm reply keeps its edited file and its Review changes, and both
      // open the same review.
      await page.press("Alt+Meta+i");
      await page.sleep(500);
      if (await page.evaluate(`document.querySelector('[data-craft="inspector-shell"]')?.dataset.open`) !== "false") problems.push("Calm UI: ⌥⌘I did not close the review before the reply's button was tried");
      const calmReply = await page.evaluate(`(() => {
        const a = document.querySelector("article[data-message-id] [data-run-footer]")?.closest("article");
        if (!a) return null;
        const chip = [...a.querySelectorAll("button")].find((b) => b.textContent.includes("streaks.ts"));
        const review = [...a.querySelectorAll("[data-run-footer] button")].find((b) => b.textContent.trim() === "Review changes");
        const shown = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); };
        return { chip: shown(chip), review: shown(review), files: a.querySelector("[data-finished-stamp]")?.textContent.includes("1 file") ?? false, calm: Boolean(a.querySelector("[data-reply-actions]")) };
      })()`);
      if (!calmReply?.calm) problems.push("Calm UI: the reply has no calm footer");
      else {
        if (!calmReply.chip) problems.push("Calm UI: the edited file's chip is gone from the reply");
        if (!calmReply.files) problems.push("Calm UI: the footer no longer counts the edited files");
        if (!calmReply.review) problems.push("Calm UI: Review changes is gone from the reply");
        else {
          await page.evaluate(`(() => { [...document.querySelectorAll("article[data-message-id] [data-run-footer] button")].find((b) => b.textContent.trim() === "Review changes").click(); return true; })()`);
          await page.waitFor('[data-craft="inspector-shell"][data-open="true"] [data-craft="changes-review"]', 10_000).catch(() => problems.push("Calm UI: Review changes on the reply did not open the review"));
        }
      }
      await setCalm(page, false);
      await page.evaluate(clean);
      record("changes-review", problems.length === 0, problems.length ? `${problems.length} problem(s)` : "opens on This thread, an unsaved turn says so, Uncommitted matches the badge, Viewed 1 of 2, the inspector keeps its standard 340 px at 1440 and 2200, the badge and the reply's Review changes open it the same with Calm UI on", problems.length ? problems : undefined);
      await page.close();
    }

    if (CHECKS["review-comments"].mode !== "skip") {
      // ADR 0048 D4 (report slice 19): count chat turns the page starts while comments are drafted.
      const page = await browser.page();
      await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
      await page.setMedia({ theme: "dark", reducedMotion: false });
      await page.addInitScript(`(() => { window.__turns = []; const f = window.fetch; window.fetch = (...a) => { const u = String(a[0] && a[0].url || a[0]); if (u.includes("/api/chat/stream")) { try { window.__turns.push(JSON.parse(a[1].body)); } catch { window.__turns.push({}); } return Promise.resolve(new Response("", { status: 503 })); } return f(...a); }; })()`);
      await page.goto(`${hub.base}/`);
      await page.waitFor("#root > *", 15_000);
      await page.sleep(900);
      const problems = [];
      const clean = `(() => { for (const k of Object.keys(localStorage)) if (/^luka_hub_(inspector|viewed|review_comments):/.test(k)) localStorage.removeItem(k); return true; })()`;
      await page.evaluate(clean);
      await page.clickText("Practice streaks on the home screen");
      await page.waitFor('textarea[aria-label="Message"]', 10_000);
      await page.sleep(500);
      await page.press("Meta+Shift+d");
      await openUncommitted(page);
      await page.waitFor('[data-review-file] button[aria-expanded=false]', 10_000);
      await page.click('[data-review-file] button[aria-expanded=false]');
      await page.waitFor('[data-craft="comment-plus"]', 10_000).catch(() => undefined);
      const comment = async (nth, text) => {
        await page.evaluate(`(() => { const b = [...document.querySelectorAll('[data-craft="changes-review"] [data-craft="comment-plus"]')][${nth}]; b.click(); return true; })()`);
        await page.waitFor('[data-craft="review-comment"] textarea', 5_000);
        await page.type('[data-craft="review-comment"] textarea', text);
        await page.clickText("Add comment");
      };
      await comment(1, "Keep the helper pure");
      await comment(3, "Name it bestStreak");
      const before = await page.evaluate("window.__turns.length");
      const batch = await page.evaluate(`document.querySelector('[data-craft="comment-batch"]')?.innerText ?? ""`);
      if (before !== 0) problems.push(`${before} turn(s) sent before ⌘↩`);
      if (!/2 comments/.test(batch)) problems.push(`batch bar says "${batch}"`);
      await page.evaluate(`(() => { document.querySelector('[data-craft="changes-review"] [data-craft="comment-batch"] button').focus(); return true; })()`);
      await page.press("Meta+Enter");
      await page.sleep(1500);
      const turns = await page.evaluate("window.__turns");
      const text = JSON.stringify(turns[0] ?? {});
      if (turns.length !== 1) problems.push(`${turns.length} turn(s) after ⌘↩, wanted 1`);
      else if (!text.includes("Keep the helper pure") || !text.includes("Name it bestStreak") || !text.includes("Review comments on the diff (2 comments)")) problems.push(`the turn doesn't carry both comments: ${text.slice(0, 200)}`);
      await page.evaluate(clean);
      record("review-comments", problems.length === 0, problems.length ? `${problems.length} problem(s)` : "0 turns while drafting, 1 turn with both comments after ⌘↩", problems.length ? problems : undefined);
      await page.close();
    }

    if (CHECKS["files-context"].mode !== "skip") {
      // ADR 0048 D5 (report slice 20): Context by category, an undoable memory edit, Files feedback.
      const page = await open("dark");
      const problems = [];
      const clean = `(() => { for (const k of Object.keys(localStorage)) if (/^luka_hub_inspector:/.test(k)) localStorage.removeItem(k); return true; })()`;
      await page.evaluate(clean);
      await page.clickText("Metronome click sound");
      await page.waitFor('textarea[aria-label="Message"]', 10_000);
      await page.sleep(500);
      await page.press("Meta+Alt+3");
      await page.waitFor('[data-craft="context-bar"]', 10_000).catch(() => problems.push("⌥⌘3 did not open the Context drill-in"));
      await page.sleep(800);
      const meter = await page.evaluate(`(() => { const m = document.querySelector('[data-craft="context-meter"]'); const segs = [...document.querySelectorAll('[data-craft="context-segment"]')].map((s) => Number(s.dataset.percent)); return { percent: Number(m?.dataset.percent), segs }; })()`);
      const sum = meter.segs.reduce((a, b) => a + b, 0);
      if (!(meter.percent > 0)) problems.push(`meter shows ${meter.percent}%`);
      if (Math.abs(sum - meter.percent) > 1) problems.push(`segments sum to ${sum}%, the meter says ${meter.percent}%`);
      if (meter.segs.length < 3) problems.push(`only ${meter.segs.length} category segment(s)`);
      // Edit a loaded memory file, then undo it, and read the file back through the API each time.
      const target = await page.evaluate(`(() => { const row = [...document.querySelectorAll('[data-craft="memory-file"]')].find((r) => [...r.querySelectorAll("button")].some((b) => b.textContent.trim() === "Edit")); return row ? { layer: row.dataset.layer, path: row.dataset.path } : null; })()`);
      let undone = false;
      if (!target) problems.push("no editable memory file under Loaded now");
      else {
        const read = () => page.evaluate(`fetch("/api/context/memory-file?workspaceId=qa-rhythm&layer=${target.layer}&path=${encodeURIComponent(target.path)}").then((r) => r.json()).then((j) => j.content)`);
        const original = await read();
        await page.evaluate(`(() => { const row = document.querySelector('[data-craft="memory-file"][data-path="${target.path}"][data-layer="${target.layer}"]'); [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === "Edit").click(); return true; })()`);
        await page.waitFor('[data-craft="memory-editor"]', 5_000);
        await page.evaluate(`(() => { const t = document.querySelector('[data-craft="memory-editor"]'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); document.execCommand("insertText", false, "\\n- Craft check note"); return true; })()`);
        await page.evaluate(`(() => { [...document.querySelectorAll('[data-craft="memory-file"] button')].find((b) => b.textContent.trim().startsWith("Save")).click(); return true; })()`);
        await page.waitFor('[data-craft="memory-undo"]', 5_000).catch(() => problems.push("no Undo after saving"));
        const edited = await read();
        if (!edited.includes("Craft check note")) problems.push("the edit didn't reach the file");
        const learned = await page.evaluate(`document.querySelector('[data-craft="memory-learned"]')?.innerText ?? ""`);
        if (!/Edited/.test(learned)) problems.push("Learned this session doesn't list the edit");
        await page.evaluate(`(() => { [...document.querySelector('[data-craft="memory-undo"]').querySelectorAll("button")].find((b) => b.textContent.trim() === "Undo").click(); return true; })()`);
        await page.sleep(800);
        const restored = await read();
        if (restored !== original) problems.push("Undo did not restore the file");
        else undone = true;
      }
      // Files: grouped by run, and Send feedback pre-fills the composer.
      await page.press("Escape");
      await page.press("Meta+Alt+2");
      await page.waitFor('[data-craft="files-run"]', 10_000).catch(() => problems.push("⌥⌘2 shows no run group"));
      const run = await page.evaluate(`(() => { const g = document.querySelector('[data-craft="files-run"]'); return g ? { title: g.querySelector("h3")?.textContent ?? "", files: g.querySelectorAll('[data-craft="send-feedback"]').length } : null; })()`);
      if (run && !/softer click/.test(run.title)) problems.push(`run group titled "${run?.title}", not its prompt`);
      if (run && run.files !== 2) problems.push(`run group holds ${run.files} file(s), wanted 2`);
      await page.evaluate(`(() => { document.querySelector('[data-craft="send-feedback"]')?.click(); return true; })()`);
      await page.sleep(400);
      const draft = await page.evaluate(`document.querySelector('textarea[aria-label="Message"]')?.value ?? ""`);
      if (!/^Feedback on .+\(.+\): $/.test(draft)) problems.push(`composer holds "${draft.slice(0, 80)}"`);
      await page.evaluate(clean);
      record("files-context", problems.length === 0, problems.length ? `${problems.length} problem(s)` : `segments ${sum}% = meter ${meter.percent}%, memory edit ${undone ? "undone" : "kept"}, feedback pre-filled`, problems.length ? problems : undefined);
      await page.close();
    }

    if (CHECKS["a11y-modes"].mode !== "skip") {
      // ADR 0048 E2 (report 4.7, slice 22). The shells call window.__lukaSetNativeA11y; here the
      // page gets the same call, and the media queries are flipped through DevTools.
      const page = await open("dark");
      const problems = [];
      const notes = [];
      const flags = () => page.evaluate(`(() => { const d = document.documentElement; return ["data-reduce-motion", "data-reduce-transparency", "data-increase-contrast", "data-cross-fade"].filter((a) => d.hasAttribute(a)).join(" ") || "none"; })()`);
      if ((await flags()) !== "none") problems.push(`flags at rest: ${await flags()}`);
      // Reduce Transparency: a blurred element exists before, none after.
      await page.evaluate(`(() => { const p = document.createElement("div"); p.id = "craft-blur-probe"; p.className = "backdrop-blur-sm"; p.style.cssText = "position:fixed;left:0;top:0;width:40px;height:40px"; document.body.append(p); return true; })()`);
      const blurredBefore = (await page.evaluate(fn(backdropFiltersInPage))).length;
      if (blurredBefore === 0) problems.push("no backdrop-filter to switch off: the probe is broken");
      const t0 = Date.now();
      await page.evaluate(`(window.__lukaSetNativeA11y({ reduceTransparency: true }), true)`);
      const rtOn = await waitInPage(page, `document.documentElement.hasAttribute("data-reduce-transparency")`, 1000);
      const rtMs = Date.now() - t0;
      if (!rtOn) problems.push("the native Reduce Transparency flag did not reach <html> within 1 s");
      const blurredAfter = await page.evaluate(fn(backdropFiltersInPage));
      if (blurredAfter.length) problems.push(`${blurredAfter.length} element(s) keep a backdrop-filter: ${blurredAfter.slice(0, 4).join(", ")}`);
      await page.evaluate(`(window.__lukaSetNativeA11y({ reduceTransparency: false }), document.getElementById("craft-blur-probe")?.remove(), true)`);
      if (!(await waitInPage(page, `!document.documentElement.hasAttribute("data-reduce-transparency")`, 1000))) problems.push("Reduce Transparency did not turn off");
      // Increase Contrast from the media query, without a reload: rings become text-tertiary.
      await page.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-contrast", value: "more" }] });
      if (!(await waitInPage(page, `document.documentElement.hasAttribute("data-increase-contrast")`, 1000))) problems.push("prefers-contrast: more did not set data-increase-contrast");
      const rings = await page.evaluate(`(() => { const s = getComputedStyle(document.documentElement); return [s.getPropertyValue("--color-hairline-strong").trim(), s.getPropertyValue("--color-fg-3").trim()]; })()`);
      if (rings[0] !== rings[1] && !/fg-3/.test(rings[0])) problems.push(`Increase Contrast rings are ${rings[0]}, not text-tertiary`);
      await page.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-contrast", value: "no-preference" }] });
      if (!(await waitInPage(page, `!document.documentElement.hasAttribute("data-increase-contrast")`, 1000))) problems.push("Increase Contrast did not turn off");
      await page.close();
      // Reduce Motion from the media query at load (headless Chrome fires no change event when the
      // emulated prefers-reduced-motion flips; the live path is the same listener as contrast's).
      const rm = await browser.page();
      await rm.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
      await rm.setMedia({ theme: "dark", reducedMotion: true });
      await rm.goto(`${hub.base}/`);
      await rm.waitFor("#root > *", 15_000);
      await rm.sleep(900);
      const rmFlags = await rm.evaluate(`["data-reduce-motion", "data-cross-fade"].every((a) => document.documentElement.hasAttribute(a))`);
      if (!rmFlags) problems.push("prefers-reduced-motion did not set data-reduce-motion and data-cross-fade");
      await rm.press("Meta+k");
      await rm.sleep(30);
      const moving = await rm.evaluate(`document.getAnimations().filter((a) => a.playState === "running").filter((a) => (a.effect?.getKeyframes?.() ?? []).some((k) => (k.transform && k.transform !== "none") || (k.translate && k.translate !== "none") || (k.scale && k.scale !== "none"))).map((a) => a.animationName || a.transitionProperty)`);
      if (moving.length) problems.push(`under Reduce Motion ${moving.length} transform animation(s) ran: ${moving.slice(0, 4).join(", ")}`);
      const press = await rm.evaluate(`(() => { const b = document.querySelector(".btn-icon"); if (!b) return "no .btn-icon"; const t = getComputedStyle(b).transitionProperty; return /scale|transform|all/.test(t) ? t : ""; })()`);
      if (press) problems.push(`under Reduce Motion a press still animates: ${press}`);
      await rm.press("Escape");
      await rm.close();
      // Slice 07: with Reduce Motion Soot has no life at rest. He is drawn once and stays as he is.
      const countSoot = `(() => { window.__sootDraws = 0; const clear = CanvasRenderingContext2D.prototype.clearRect; CanvasRenderingContext2D.prototype.clearRect = function (...a) { if (this.canvas.closest?.(".buddy-lane")) window.__sootDraws += 1; return clear.apply(this, a); }; })()`;
      // The count goes in before the page's first document, so the first draw is counted too.
      const counting = { ...browser, page: async () => { const p = await browser.page(); await p.addInitScript(countSoot); return p; } };
      const rest = await openCalmPage(counting, hub.base, { reducedMotion: true });
      const sootThere = await rest.evaluate(`Boolean(document.querySelector(".buddy-lane canvas"))`);
      if (!sootThere) problems.push("under Reduce Motion Soot is missing from the calm message bar");
      const drawnFirst = await rest.evaluate("window.__sootDraws");
      // A breath every 6 s and the first blink after 3.8 s would both fall inside this.
      await rest.sleep(6500);
      const drawnAtRest = (await rest.evaluate("window.__sootDraws")) - drawnFirst;
      if (drawnAtRest !== 0) problems.push(`under Reduce Motion Soot drew ${drawnAtRest} time(s) in 6.5 s at rest`);
      await closeCalmPage(rest);
      notes.push(`under Reduce Motion Soot drew ${drawnFirst} time(s) on load and ${drawnAtRest} in the next 6.5 s`);
      notes.push(`backdrop-filter on ${blurredBefore} element(s) before, ${blurredAfter.length} with Reduce Transparency; native flag applied in ${rtMs} ms`);
      record("a11y-modes", problems.length === 0, problems.length ? `${problems.length} problem(s)` : "flags follow media and bridge live; no backdrop-filter, no transform motion, rings text-tertiary", [...problems, ...notes]);
    }

    if (CHECKS["focus-ring"].mode !== "skip") {
      // ADR 0048 E2 (report slice 22): Tab through Home, then a thread with the inspector and its
      // Changes review open, in both themes. Text fields show the caret, so only their cover counts.
      const problems = [];
      const notes = [];
      for (const theme of ["dark", "light"]) {
        const page = await open(theme, { legacy: true });
        const clean = `(() => { for (const k of Object.keys(localStorage)) if (/^luka_hub_(inspector|viewed|review_comments):/.test(k)) localStorage.removeItem(k); return true; })()`;
        await page.evaluate(clean);
        notes.push(`${theme}: ring on canvas ${await page.evaluate(fn(ringOnCanvasInPage))}:1`);
        const seen = new Set();
        let stops = 0;
        let worst = 99;
        const walk = async (where, presses) => {
          for (let i = 0; i < presses; i += 1) {
            await page.press("Tab");
            await page.sleep(40);
            const s = await page.evaluate(fn(focusStopInPage));
            if (!s || !s.visible || s.offscreen) continue;
            const key = `${where} ${s.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            stops += 1;
            if (s.hiddenBy) problems.push(`${theme} ${key}: hidden behind ${s.hiddenBy}`);
            if (s.isText) continue;
            if (!s.outline && !s.boxShadow) problems.push(`${theme} ${key}: no focus ring ${s.debug ?? ""}`);
            else if (s.outline) {
              if (s.width < 2) problems.push(`${theme} ${key}: ring ${s.width} px`);
              if (s.ringVsAround !== null) {
                worst = Math.min(worst, s.ringVsAround);
                if (s.ringVsAround < 3) problems.push(`${theme} ${key}: ring ${s.ringVsAround}:1 against its surroundings`);
              }
            }
          }
        };
        await page.evaluate(`(() => { document.activeElement?.blur?.(); return true; })()`);
        await walk("home", 40);
        await page.clickText("Practice streaks on the home screen");
        await page.waitFor('textarea[aria-label="Message"]', 10_000);
        await page.press("Meta+Shift+d");
        await page.waitFor('[data-craft="changes-review"]', 10_000).catch(() => undefined);
        await page.sleep(600);
        await page.evaluate(`(() => { document.querySelector('[data-craft="changes-review"] button')?.focus(); return true; })()`);
        await walk("changes", 40);
        await page.press("Escape");
        await page.sleep(300);
        await page.evaluate(`(() => { document.querySelector('textarea[aria-label="Message"]')?.focus(); return true; })()`);
        await walk("thread", 30);
        // ADR 0066 slice 06: with Calm UI on the reply's own stops (the edited file, Review
        // changes, Copy, Reply options) wear the same ring.
        await setCalm(page, true);
        await page.waitFor("[data-reply-actions]", 10_000).catch(() => problems.push(`${theme}: Calm UI showed no reply actions`));
        await page.sleep(400);
        await page.evaluate(`(() => { document.querySelector("article[data-message-id] [data-run-footer]")?.closest("article").querySelector("button")?.focus(); return true; })()`);
        await walk("calm reply", 8);
        await page.press("Meta+k");
        await page.waitFor('input[role="combobox"]');
        await page.type('input[role="combobox"]', ">transcript");
        await page.waitFor('[data-command="transcript-detail"]');
        await walk("scoped palette", 4);
        await page.press("Escape");
        await page.sleep(220);
        for (const want of ["Copy reply", "Reply options"]) {
          if (![...seen].some((key) => key.startsWith("calm reply") && key.includes(want))) problems.push(`${theme}: Tab did not reach ${want} with Calm UI on`);
        }
        await setCalm(page, false);
        await page.sleep(300);
        notes.push(`${theme}: ${stops} stops, lowest ring contrast ${worst === 99 ? "n/a" : `${worst}:1`}`);
        await page.evaluate(clean);
        await page.close();
      }
      record("focus-ring", problems.length === 0, problems.length ? `${problems.length} problem(s)` : `every stop has a 2 px ring ≥ 3:1, none hidden`, [...problems.slice(0, 14), ...notes]);
    }

    if (CHECKS["sidebar-row-height"].mode !== "skip") {
      const page = await open("dark", { legacy: true });
      const heights = await page.evaluate(fn(sidebarRowHeightsInPage));
      const off = heights.filter((h) => Math.abs(h - 28) > 0.5);
      // The same gate with Calm UI on (ADR 0066 slice 11): the mock's 34 px rows, 16 px poses, one row per thread.
      await setCalm(page, true);
      await page.waitFor("aside [data-calm-sidebar]", 10_000);
      await page.sleep(400);
      const calmHeights = await page.evaluate(fn(sidebarRowHeightsInPage));
      const calmOff = calmHeights.filter((h) => Math.abs(h - 34) > 0.5);
      const calm = await page.evaluate(fn(calmSidebarRowsInPage));
      await setCalm(page, false);
      const problems = [
        ...(off.length ? [`heights: ${[...new Set(off)].join(", ")}`] : []),
        ...(calmOff.length ? [`Calm UI heights: ${[...new Set(calmOff)].join(", ")}`] : []),
        ...(calm.rows === 0 ? ["Calm UI: no thread rows found"] : []),
        ...(calm.poses === 0 ? ["Calm UI: no mini Soot pose found on the seeded waiting threads"] : []),
        ...calm.problems.map((p) => `Calm UI: ${p}`)
      ];
      record(
        "sidebar-row-height",
        heights.length > 0 && calmHeights.length > 0 && problems.length === 0,
        heights.length ? `${heights.length} row(s), ${off.length} not 28 px; Calm UI ${calmHeights.length} row(s), ${calmOff.length} not 34 px, ${calm.poses} crisp 16 px pose(s)` : "no [data-craft=sidebar-row] rows found",
        problems.length ? problems : undefined
      );
      await page.close();
    }

    if (CHECKS["auto-run-card"].mode !== "skip") {
      // The approved pictures' busiest states, fed to the app in place of the hub's state stream.
      const states = glanceStates();
      const problems = [];
      let seen = 0;
      for (const view of [{ name: "mac", width: 1440, height: 900, mobile: false }, { name: "iphone", width: 390, height: 844, mobile: true }]) {
        for (const name of ["picture", "two-jobs", "paused"]) {
          const page = await browser.page();
          await page.setViewport({ width: view.width, height: view.height, mobile: view.mobile, scale: 1 });
          await page.setMedia({ theme: "dark", reducedMotion: true });
          await page.addInitScript(glanceInitScript(stateWith(states[name])));
          await page.goto(`${hub.base}/?autoRuns=1`);
          const m = await page
            .waitFor(".glance-card, .glance-sheet", 15_000)
            .then(() => page.sleep(600))
            .then(() => page.evaluate(fn(cardLimitsInPage)))
            .catch(() => null);
          const at = `${name} ${view.name}`;
          if (!m) problems.push(`${at}: the card did not open`);
          else {
            seen += 1;
            if (m.words > 60) problems.push(`${at}: ${m.words} words`);
            if (m.pressables.length > 8) problems.push(`${at}: ${m.pressables.length} things to press: ${m.pressables.join(" | ")}`);
            if (m.scrolls || m.pageScrolls || !m.inside) problems.push(`${at}: the card scrolls or leaves the window`);
            if (!view.mobile && m.width !== 372) problems.push(`${at}: ${m.width} px wide, not 372`);
            for (const re of BANNED_ON_CARD) if (re.test(m.text)) problems.push(`${at}: banned on the card: ${re}`);
            for (const c of m.coloured) problems.push(`${at}: colour that is not "needs you": ${c}`);
          }
          await page.close();
        }
      }
      record("auto-run-card", problems.length === 0, problems.length ? `${problems.length} problem(s)` : `${seen} cards inside their limits`, problems.length ? problems.slice(0, 12) : undefined);
    }

    if (CHECKS["auto-run-page"].mode !== "skip") {
      // The approved job pages, opened with a real press on the card.
      const states = pageStates();
      const workspaceId = await anyWorkspace(hub.base);
      const problems = [];
      let seen = 0;
      for (const view of [{ name: "mac", width: 1440, height: 900, mobile: false }, { name: "iphone", width: 390, height: 844, mobile: true }]) {
        for (const name of ["merged", "running", "needs-you", "already-fixed"]) {
          const page = await browser.page();
          await page.setViewport({ width: view.width, height: view.height, mobile: view.mobile, scale: 1 });
          await page.setMedia({ theme: "dark", reducedMotion: true });
          const bad = await openJobPage(page, { base: hub.base, workspaceId, state: states[name] })
            .then(() => jobPageProblems(page, states[name]))
            .catch((err) => [err.message]);
          seen += 1;
          problems.push(...bad.map((b) => `${name} ${view.name}: ${b}`));
          await page.close();
        }
      }
      record("auto-run-page", problems.length === 0, problems.length ? `${problems.length} problem(s)` : `${seen} job pages as approved`, problems.length ? problems.slice(0, 12) : undefined);
    }

    if (CHECKS["stream-perf"].mode !== "skip") {
      const page = await open("dark", { legacy: true });
      const res = await sendFixtureStream(page);
      const out = await page.evaluate(`(${streamPerfInPage.toString()})(${streamSeconds}, ${JSON.stringify(res.finishedIds)})`);
      await stopRun(page);
      await page.close();
      if (out.error) record("stream-perf", false, out.error);
      else {
        // Calm UI's wait (ADR 0066 slice 08): the same two rules from the send on, through the
        // step at 400 ms, the ribbed line's burst from 3 s and the first words in its place.
        writeLongStream(agyReplay, { seconds: streamSeconds + 25, wordsPerSecond: 30, leadMs: 4600 });
        const calmPage = await open("dark", { legacy: true });
        await calmPage.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
        await setCalm(calmPage, true);
        await calmPage.sleep(300);
        const sent = await sendFixtureStream(calmPage, { timed: true });
        const wait = await calmPage.evaluate(`(${calmWaitInPage.toString()})(${JSON.stringify(sent.finishedIds)}, 1000)`);
        await stopRun(calmPage);
        await setCalm(calmPage, false);
        await calmPage.close();
        writeLongStream(agyReplay, { seconds: streamSeconds + 25, wordsPerSecond: 30 });

        const rerendered = Object.entries(out.finishedRenders);
        const waitRerendered = Object.entries(wait.finishedRenders ?? {});
        const problems = [
          ...out.longTasks.map((ms) => `main-thread task ${ms} ms`),
          ...rerendered.map(([id, n]) => `finished turn ${id} rendered ${n}×`),
          ...(out.grewBy <= 0 ? ["the streaming turn did not grow"] : []),
          ...(wait.error ? [wait.error] : [
            ...wait.longTasks.map((ms) => `main-thread task ${ms} ms`),
            ...waitRerendered.map(([id, n]) => `finished turn ${id} rendered ${n}×`),
            ...(wait.ribAt === null ? ["the ribbed line never showed"] : wait.ribMoved < 20 ? [`the ribbed line moved on ${wait.ribMoved} frame(s), so its burst was not measured`] : [])
          ]).map((p) => `Calm UI's wait: ${p}`)
        ];
        record("stream-perf", problems.length === 0, `${out.seconds} s: ${out.longTasks.length} task(s) > 50 ms, ${rerendered.length} finished turn(s) re-rendered, ${out.fps} fps, +${out.grewBy} chars${wait.error ? "" : ` · Calm UI's wait to the first words (${wait.wordsAt} ms): ${wait.longTasks.length} task(s) > 50 ms, ${waitRerendered.length} finished turn(s) re-rendered, ribs moving on ${wait.ribMoved} frames`}`, problems.length ? problems.slice(0, 10) : undefined);
      }
    }

    if (CHECKS["stream-shift"].mode !== "skip") {
      // A faster stream that keeps adding edit chips and thought rows above the prose; the
      // replay rereads its file on every turn.
      writeLongStream(agyReplay, { seconds: streamSeconds + 45, wordsPerSecond: 60, toolEvery: 20, edits: true });
      const allProblems = [];
      const summaries = [];
      // The second pass is the calm reply (ADR 0066 slice 06): no line above the prose while it
      // streams, and its footer with Copy and Reply options arrives at the finish.
      for (const calm of [false, true]) {
      const page = await open("dark", { legacy: true });
      if (calm) {
        // Silent for 3.6 s first, so the ribbed line shows and the first words take its place.
        writeLongStream(agyReplay, { seconds: streamSeconds + 45, wordsPerSecond: 60, toolEvery: 20, edits: true, leadMs: 3600 });
        await setCalm(page, true);
        await page.sleep(300);
      }
      const res = await sendFixtureStream(page, { timed: calm });
      // Following the reply, not scrolled up: the wait must not move a line either.
      const wait = calm ? await page.evaluate(`(${calmWaitInPage.toString()})(${JSON.stringify(res.finishedIds)}, 150)`) : null;
      const tall = await page.evaluate(`(async () => {
        const ids = ${JSON.stringify(res.finishedIds)};
        const main = document.querySelector('main[aria-label="Conversation"]');
        const end = Date.now() + 40000;
        while (Date.now() < end) {
          const turn = [...document.querySelectorAll("article[data-message-id]")].find((el) => !ids.includes(el.dataset.messageId));
          if (turn && turn.getBoundingClientRect().height > main.clientHeight + 500) return true;
          await new Promise((r) => setTimeout(r, 100));
        }
        return false;
      })()`);
      const problems = [];
      let summary = "";
      if (wait?.error) problems.push(wait.error);
      else if (wait) {
        if (!wait.reserved) problems.push("the reply's first line had no reserved place at the send");
        if (wait.early.line || wait.early.rib) problems.push(`something new showed before 400 ms (${wait.early.line ? `"${wait.early.line}"` : "the ribbed line"})`);
        if (wait.lineAt === null || wait.lineAt > 500) problems.push(`the slot's step showed at ${wait.lineAt} ms (400 expected)`);
        if (wait.ribAt === null || wait.ribAt < 2950 || wait.ribAt > 3150) problems.push(`the ribbed line showed at ${wait.ribAt} ms (3000 expected)`);
        if (wait.wordsAt === null) problems.push("the first words never showed");
        if (wait.maxShift > 0) problems.push(`${wait.moved} moved ${wait.maxShift} px while waiting for the first words`);
      }
      const timer = tall ? await page.evaluate(fn(pillTimerInPage)) : { error: "the streaming turn never grew taller than the thread + 500 px" };
      if (timer.error) problems.push(timer.error);
      else {
        const at = await page.evaluate(`(() => { const r = document.querySelector('main[aria-label="Conversation"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await page.wheel(at.x, at.y, -1);
        const det = await page.evaluate(`(${detachedAfterWheelInPage.toString()})(1000)`);
        if (!det.pill) problems.push("a 1 px wheel up did not show Jump to latest");
        else if (det.pillMs === null || det.pillMs > 100) problems.push(`Jump to latest showed ${det.pillMs} ms after the wheel (max 100)`);
        if (det.followed > 0) problems.push(`after a 1 px wheel up the thread still followed the stream (+${det.followed} px)`);
        await page.wheel(at.x, at.y, -400);
        await page.sleep(700);
        const out = await page.evaluate(`(${streamShiftInPage.toString()})(${streamSeconds})`);
        if (out.error) problems.push(out.error);
        else {
          if (out.maxShift > 0.5) problems.push(`the first visible line (${out.line}) moved ${out.maxShift} px`);
          if (out.replaced) problems.push(`the first visible line (${out.line}) was replaced while streaming`);
          if (out.followed) problems.push("the thread scrolled back to the bottom by itself");
          if (out.grewPx <= 0) problems.push("the thread did not grow while measuring");
          // Finishing the turn folds its live header above the reader's line: still 0 px.
          const fin = await page.evaluate(`(async () => {
            const measuring = (${streamShiftInPage.toString()})(2.5);
            setTimeout(() => document.querySelector('button[aria-label="Stop generation"]')?.click(), 300);
            return measuring;
          })()`);
          if (fin.error) problems.push(`at the finish: ${fin.error}`);
          else {
            if (fin.maxShift > 0.5) problems.push(`stopping the run moved the first visible line (${fin.line}) ${fin.maxShift} px`);
            if (fin.replaced) problems.push(`stopping the run replaced the first visible line (${fin.line})`);
          }
          summary = `${out.seconds} s scrolled up: first line moved ${out.maxShift} px (${out.samples} samples, content above it grew ${out.aboveGrewPx} px); ${fin.maxShift ?? "?"} px when the turn finished (above it ${fin.aboveGrewPx ?? "?"} px); pill ${det.pillMs} ms after a 1 px wheel`;
          if (wait && !wait.error) summary += `; waiting: step at ${wait.lineAt} ms, ribbed line at ${wait.ribAt} ms, first words at ${wait.wordsAt} ms, the sent message and the reply's first line moved ${wait.maxShift} px (${wait.samples} frames)`;
        }
      }
      if (calm && !problems.length) {
        const footer = await page.evaluate(`(() => { const all = [...document.querySelectorAll("article[data-message-id]")]; const a = all.findLast((el) => !${JSON.stringify(res.finishedIds)}.includes(el.dataset.messageId) && el.querySelector(".md")); return { actions: a?.querySelectorAll("[data-reply-actions] button").length ?? 0, stamp: a?.querySelector("[data-finished-stamp]")?.textContent ?? "" }; })()`);
        if (footer.actions !== 2) problems.push(`the stopped turn shows ${footer.actions} reply actions (2 expected)`);
        if (!/Stopped/.test(footer.stamp)) problems.push(`the stopped turn's footer reads "${footer.stamp}"`);
      }
      allProblems.push(...problems.map((p) => (calm ? `Calm UI: ${p}` : p)));
      if (summary) summaries.push(calm ? `Calm UI: ${summary}` : summary);
      await stopRun(page);
      if (calm) await setCalm(page, false);
      await page.close();
      }
      record("stream-shift", allProblems.length === 0, allProblems.length ? `${allProblems.length} problem(s)` : summaries.join(" · "), allProblems.length ? allProblems.slice(0, 10) : undefined);
    }
    if (CHECKS["reading-follow"].mode !== "skip") {
      // ADR 0073 F01 B and F04 A, audit S07: the iPhone's follow and stable words (session 11b).
      try {
        const report = { follow: await followCase(browser, hub.base, agyReplay), reading: {} };
        for (const width of [390, 1440]) report.reading[width] = await readingCase(browser, hub.base, agyReplay, width);
        const problems = readingFollowProblems(report);
        const { follow, held, selected } = report.follow;
        const words = Object.entries(report.reading).map(([w, r]) => `${w} px ${r.rewraps} moved word(s), labels ${JSON.stringify(r.labels.filter(Boolean))}`).join(", ");
        record("reading-follow", problems.length === 0, problems.length ? `${problems.length} problem(s)` :
          `following: ${follow.jumps} one-frame jumps (at most ${follow.maxFrameMove} px a frame); a finger mid-glide: first line ${held.maxShift} px while the reply grew ${held.grewPx} px, Jump to latest resumed; a selection: ${selected.maxShift} px; ${words}`,
          problems.length ? problems : undefined);
      } catch (err) {
        record("reading-follow", false, `error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (CHECKS["composer"].mode !== "skip") {
      writeLongStream(agyReplay, { seconds: 60, wordsPerSecond: 20 });
      // The QA hub has no transcriber: say it has one, so the mic records (Chrome's fake
      // microphone). Nothing is transcribed; the check only measures where the controls sit.
      const page = await browser.page();
      await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
      await page.setMedia({ theme: "dark", reducedMotion: false });
      // This first pass is the original layout (an explicit off); the Calm pass is below.
      await page.addInitScript(`try { localStorage.setItem("calmUi", "0"); } catch {}`);
      const TRANSCRIBE_STUB = `(() => {
        const real = window.fetch.bind(window);
        window.fetch = (input, init) => {
          const url = typeof input === "string" ? input : input.url;
          if (/\\/api\\/transcribe\\/(status|warm)$/.test(new URL(url, location.href).pathname)) {
            return Promise.resolve(new Response(JSON.stringify({ available: true, running: true }), { headers: { "content-type": "application/json" } }));
          }
          return real(input, init);
        };
      })()`;
      await page.addInitScript(TRANSCRIBE_STUB);
      await page.goto(`${hub.base}/`);
      await page.waitFor("#root > *", 15_000);
      await page.sleep(900);
      const problems = [];
      const notes = [];
      const draft = "Also update the README";
      const running = `Boolean(document.querySelector('button[aria-label="Stop generation"]'))`;
      // Exercise the real picker, then switch between two threads on the same engine.
      const modelChip = 'button[aria-label^="Model:"]';
      for (const [title, model] of [["Metronome click sound", "Haiku"], ["Release checklist", "Sonnet"]]) {
        await page.clickText(title);
        await page.click(modelChip);
        await page.clickText(model);
        await page.waitFor(`button[aria-label^="Model: ${model}"]`);
      }
      await page.clickText("Metronome click sound");
      await page.waitFor('button[aria-label^="Model: Haiku"]');
      await page.goto(hub.base);
      await page.waitFor('button[aria-label^="Model: Haiku"]');
      await page.clickText("Release checklist");
      await page.waitFor('button[aria-label^="Model: Sonnet"]');

      // The same measurements in both layouts: the original bar, then the calm one-row bar.
      const measure = async (page, label) => {
        const controls = () => page.evaluate(fn(composerControlsInPage));
        await openFixtureThread(page);
        await setDraft(page, draft);
        const idle = await controls();

        await setDraft(page, "Explain the streak helper in detail");
        await page.press("Enter");
        if (!(await waitInPage(page, running, 10_000))) problems.push(label + "the fixture run never started");
        await setDraft(page, draft);
        const busy = await controls();

        // ⏎ while running queues a chip; ✎ brings it back into the composer.
        await page.press("Enter");
        const queued = await waitInPage(page, `[...document.querySelectorAll("[data-queued-chip]")].some((c) => c.textContent.includes(${JSON.stringify(draft)}))`, 2000);
        if (!queued) problems.push(label + "⏎ while running did not queue a chip");
        else {
          await page.click('button[aria-label="Edit queued message"]');
          const back = await page.evaluate(`({ value: document.querySelector('textarea[aria-label="Message"]').value, chips: document.querySelectorAll("[data-queued-chip]").length })`);
          if (back.value !== draft || back.chips !== 0) problems.push(`${label}✎ did not move the chip back into the composer (${JSON.stringify(back)})`);
        }

        // Dictating (Chrome's fake microphone).
        let voice = null;
        if (await page.evaluate(`Boolean(document.querySelector('button[aria-label="Dictate"]:not([disabled])'))`)) {
          await page.click('button[aria-label="Dictate"]');
          if (await waitInPage(page, `Boolean(document.querySelector('button[aria-label="Stop dictation"]'))`, 5000)) {
            await page.sleep(300);
            voice = await controls();
            await page.click('button[aria-label="Stop dictation"]');
            await waitInPage(page, `Boolean(document.querySelector('button[aria-label="Dictate"]:not([disabled])'))`, 15_000);
          } else problems.push(label + "dictation did not start with the fake microphone");
        } else notes.push(label + "no dictation in this build: voice positions not measured");

        const compare = (label, other) => {
          if (!other) return;
          if (other.length !== idle.length) {
            problems.push(`${label}${label}: ${other.length} controls, idle has ${idle.length} (${other.map((c) => c.label).join(", ")})`);
            return;
          }
          other.forEach((c, i) => {
            if (c.x !== idle[i].x) problems.push(`${label}${label}: "${c.label}" at x=${c.x}, idle "${idle[i].label}" at x=${idle[i].x}`);
          });
        };
        if (!idle?.length) problems.push(label + "no composer controls found");
        else {
          compare("running", busy);
          compare("dictating", voice);
        }

        // Esc stops: from the keypress until Send is back.
        await setDraft(page, "");
        let esc = null;
        if (await page.evaluate(running)) {
          await page.evaluate(fn(armEscTimerInPage));
          await page.press("Escape");
          await waitInPage(page, "window.__qaEsc.stopped !== null", 5000);
          esc = await page.evaluate("({ acknowledged: window.__qaEsc.acknowledged, stopped: window.__qaEsc.stopped })");
          if (esc.stopped === null) problems.push(label + "Esc did not stop the agent within 5 s");
          else if (esc.stopped > 300) problems.push(`${label}Esc stopped the agent after ${esc.stopped} ms (max 300)`);
        } else problems.push(label + "the run had ended before the Esc test");

        // ⌘⏎ steers: stop, then send the new message at once.
        await setDraft(page, "Explain the streak helper in detail");
        await page.press("Enter");
        let steered = false;
        if (await waitInPage(page, running, 10_000)) {
          await setDraft(page, "Shorter, please");
          await page.press("Meta+Enter");
          steered = await waitInPage(page, `[...document.querySelectorAll("[data-user-prompt]")].some((a) => a.innerText.includes("Shorter, please"))`, 8000);
          if (!steered) problems.push(label + "⌘⏎ while running did not stop and send the message");
        } else problems.push(label + "the second fixture run never started");
        await stopRun(page);
        return { idle, voice, esc, steered };
      };
      const { idle, voice, esc, steered } = await measure(page, "");
      await page.close();

      // Calm UI (ADR 0066 slice 05): five controls at rest, and none of them moves.
      // Its own hub: the first pass leaves a stopped run and a saved recording behind.
      const calmHub = await bootHub(path.join(scratch, "composer-calm"), { agyReplay });
      const calmPage = await browser.page();
      await calmPage.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
      await calmPage.setMedia({ theme: "dark", reducedMotion: false });
      await calmPage.addInitScript(TRANSCRIBE_STUB);
      await calmPage.addInitScript(`try { localStorage.setItem("calmUi", "1"); } catch {}`);
      await calmPage.goto(`${calmHub.base}/`);
      await calmPage.waitFor("#root > *", 15_000);
      await calmPage.sleep(900);
      const calm = await measure(calmPage, "Calm UI: ");
      const calmLabels = (calm.idle ?? []).map((c) => c.label);
      if (calmLabels.length !== 4) problems.push(`Calm UI: ${calmLabels.length} buttons beside the draft, expected 4 (+, engine, dictate, send): ${calmLabels.join(", ")}`);
      const page2 = calmPage;

      const summary = `${idle?.length ?? 0} controls hold their x idle → running${voice ? " → dictating" : ""}; ⏎ queued an editable chip; Esc stopped the agent in ${esc?.stopped ?? "?"} ms${steered ? "; ⌘⏎ steered" : ""}; the same with Calm UI on (${calm.idle?.length ?? 0} buttons, Esc ${calm.esc?.stopped ?? "?"} ms)`;
      record("composer", problems.length === 0, problems.length ? `${problems.length} problem(s)` : summary, problems.length || notes.length ? [...problems, ...notes].slice(0, 12) : undefined);
      await page2.close();
      calmHub.child.kill("SIGKILL");
    }
    if (CHECKS["tidy-stream"].mode !== "skip") {
      // The clean call is answered in the page by a scripted stream, so this measures the
      // composer alone: no model, and the same words at the same pace every time (ADR 0061).
      const problems = [];
      const notes = [];
      for (const [width, calm] of [[1440, false], [390, false], [1440, true]]) {
        const mobile = width < 1024;
        const page = await browser.page();
        await page.setViewport({ width, height: mobile ? 844 : 900, mobile, scale: mobile ? 2 : 1 });
        await page.setMedia({ theme: "dark", reducedMotion: false });
        await page.addInitScript(`try { localStorage.setItem("calmUi", "${calm ? 1 : 0}"); } catch {}`);
        await page.goto(`${hub.base}/`);
        await page.waitFor("#root > *", 15_000);
        await page.sleep(900);
        if (mobile) await page.click('button[aria-label="Open projects and threads"]');
        const scope = mobile ? '[role="dialog"]' : "aside";
        await page.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
        await page.evaluate(`(() => { [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})].find((b) => b.textContent.includes("Onboarding copy"))?.click(); return true; })()`);
        await page.waitFor(TIDY_QA.composer, 10_000);
        await waitInPage(page, `!document.querySelector('[role="dialog"]')`, 3000);
        await page.sleep(400);
        await page.evaluate(TIDY_QA.mock);
        // With references, questions and a clash, so the row carries every kind of chip while it is measured.
        await page.evaluate(`(() => { window.__tidyMock.refs = ${JSON.stringify(TIDY_QA.refs)}; window.__tidyMock.questions = ${JSON.stringify(TIDY_QA.questions)}; window.__tidyMock.clashes = ${JSON.stringify(TIDY_QA.clashes)}; return true; })()`);
        await setDraft(page, TIDY_QA.original);
        await page.evaluate(TIDY_QA.watch);
        await page.sleep(50);
        const at = await page.evaluate(`(() => { const r = document.querySelector("[data-tidy-button]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await page.mouseDown(at.x, at.y);
        await page.mouseUp(at.x, at.y);
        const landed = await waitInPage(page, `Boolean(document.querySelector('${TIDY_QA.row}[data-phase="done"]'))`, 10_000);
        await page.sleep(600);
        const w = await page.evaluate(TIDY_QA.read);
        const text = await page.evaluate(`document.querySelector(${JSON.stringify(TIDY_QA.composer)}).value`);
        const where = `${width} px${calm ? " with Calm UI" : ""}`;
        if (!landed || text !== TIDY_QA.tidied) problems.push(`${where}: the tidied text never landed in the box`);
        if (!(w.pressed > 0 && w.pressed <= 100)) problems.push(`${where}: the button showed its pressed state after ${Math.round(w.pressed)} ms (max 100)`);
        if (!(w.dimmed > 0 && w.dimmed <= 100)) problems.push(`${where}: the box dimmed after ${Math.round(w.dimmed)} ms (max 100)`);
        if (!(w.words > 0 && w.words <= 100)) problems.push(`${where}: the first words showed ${Math.round(w.words)} ms after they arrived (max 100)`);
        if (w.heights.length !== 1) problems.push(`${where}: the box changed height (${w.heights.join(", ")} px)`);
        if (w.tops.length !== 1) problems.push(`${where}: the box moved (top at ${w.tops.join(", ")} px)`);
        if (w.worst > 50) problems.push(`${where}: a frame took ${Math.round(w.worst)} ms while the words streamed (max 50)`);
        notes.push(`${where}: pressed ${Math.round(w.pressed)} ms, first words ${Math.round(w.words)} ms after arriving, ${w.frames} frames, slowest ${Math.round(w.worst * 10) / 10} ms`);
        await page.close();
      }
      record("tidy-stream", problems.length === 0, problems.length ? `${problems.length} problem(s)` : "pressed and dimmed within 100 ms, the box holds its size and place while the words stream and land, no frame over 50 ms", [...problems, ...notes]);
    }
    if (CHECKS["thread-open"].mode !== "skip") {
      // The app reopens the last thread on load, and a click on an open thread measures nothing.
      const LAST = JSON.stringify("luka_last_thread_id");
      const samples = [];
      let before;
      for (let i = 0; i < 3 && !samples.some((s) => s.error); i += 1) {
        const page = await open("dark");
        if (i === 0) before = await page.evaluate(`localStorage.getItem(${LAST})`);
        samples.push(await page.evaluate(`(${threadOpenInPage.toString()})(500, "Release checklist")`));
        if (i < 2) await page.evaluate(before === null ? `localStorage.removeItem(${LAST})` : `localStorage.setItem(${LAST}, ${JSON.stringify(before)})`);
        await page.close();
      }
      const broken = samples.find((s) => s.error);
      if (broken) record("thread-open", false, broken.error);
      else {
        const navPage = await open("dark");
        const nav = await navPage.evaluate(`(${threadOpenInPage.toString()})(500, "Release checklist", true)`);
        await navPage.close();
        const out = judgeThreadOpen(samples);
        const problems = [...out.problems, ...(nav.error ? [nav.error] : nav.problems)];
        const each = (key) => samples.map((s) => s[key]).join(", ");
        record("thread-open", problems.length === 0, `${samples[0].turns}-turn thread, 3 openings: newest turn painted ${each("ms")} ms after the click (${samples[0].rendered} turns in the DOM), longest task over 50 ms: ${each("longest")}, all mounted by ${each("full")} ms, shift ${each("shift")} px`, problems.length ? problems : undefined);
      }
    }

    const proof = opts.calmOut;
    for (const [id, runCalmCheck] of [
      ["calm-rollback", async () => {
        await rollback(browser, path.join(scratch, "rollback"), proof);
        record("calm-rollback", true, "⌘K twice during a stream, queued chip, draft, selection and Settings reload at both widths; the default is on at 1440 and off at 390, an explicit off or on is kept, Settings and ⌘K roll back from the default");
      }],
      ["calm-title-bar", async () => {
        const notes = await titleBar(browser, path.join(scratch, "title-bar"), proof);
        record("calm-title-bar", true, "Thread-only title menu and relocated global commands by pointer and keys, ⌃O, usage boundaries, stale data, dirty changes and send", notes);
      }],
      ["calm-message-bar", async () => {
        const notes = await messageBar(browser, path.join(scratch, "message-bar"), proof);
        record("calm-message-bar", true, "5 controls at rest in On, Quiet and Off with 0 px drift; Tidy up at 40 characters, Context at 70%; working, done, failed and needs you each said once; a failure and a question stayed with a draft typed", notes);
      }],
      ["calm-home", async () => {
        const notes = await home(browser, path.join(scratch, "home"), proof);
        record("calm-home", true, "Home B: a 646 × 130 bar centred on the canvas, 5 controls, a story 50 px above that moves nothing, the draft's project marked, Inter from this hub only, dark and light", notes);
      }],
      ["soot-scenes", async () => {
        const notes = await sootScenes(browser, path.join(scratch, "soot-scenes"), proof);
        record("soot-scenes", true, "each confirmed action shows its own scene and words at one height, Mac and phone; still within five seconds and no draw at rest; failed, unknown and lost never celebrate; typing, scrolling, reconnecting and Reduce Motion replay nothing", notes);
      }],
      ["calm-replies", async () => {
        const notes = await replies(browser, path.join(scratch, "replies"), proof);
        record("calm-replies", true, "model and duration in plain text, Copy and Reply options on the newest reply, older actions on hover and Tab, every old action a row of the menu or the phone's sheet, 44 pt on iPhone, prose and selection untouched", notes);
      }]
    ]) {
      if (CHECKS[id].mode === "skip") continue;
      try {
        await runCalmCheck();
      } catch (err) {
        const failureKind = classifyCraftError(err);
        if (failureKind === "infra") throw err;
        record(id, false, `app: ${err instanceof Error ? err.message.slice(0, 1200) : String(err)}`, undefined, { status: "failed", failureKind: "app" });
      }
    }
    if (CHECK_GROUPS["calm-audit"].some((id) => CHECKS[id].mode !== "skip")) {
      const audit = await auditCalm(browser, scratch, proof);
      const integrityKind = audit.errors.length > 0 && audit.errors.every((e) => classifyCraftError(e.error) === "infra") ? "infra" : "app";
      if (CHECKS["calm-audit-integrity"].mode !== "skip") {
        record("calm-audit-integrity", audit.integrity.pass, audit.integrity.summary, audit.integrity.details.length ? audit.integrity.details : undefined, { failureKind: integrityKind });
      }
      if (CHECKS["calm-audit-a11y"].mode !== "skip") {
        record("calm-audit-a11y", audit.accessibility.pass, audit.accessibility.summary, audit.accessibility.details.length ? audit.accessibility.details : undefined);
      }
      if (CHECKS["calm-audit-historical"].mode !== "skip") {
        record("calm-audit-historical", audit.historical.pass, audit.historical.summary, audit.historical.details.length ? audit.historical.details : undefined);
      }
      if (CHECKS["calm-audit-counts"].mode !== "skip") {
        record("calm-audit-counts", audit.counts.pass, audit.counts.summary, audit.counts.details.length ? audit.counts.details : undefined);
      }
      if (CHECKS["calm-audit-budgets"].mode !== "skip") {
        record("calm-audit-budgets", audit.budgets.pass, audit.budgets.summary, audit.budgets.details.length ? audit.budgets.details : undefined);
      }
    }
  } catch (err) {
    const failureKind = classifyCraftError(err);
    const msg = `${failureKind}: ${err instanceof Error ? err.message.slice(0, 1200) : String(err)}`;
    for (const id of browserIds) {
      if (CHECKS[id].mode !== "skip" && !results.some((r) => r.id === id)) {
        record(id, false, msg, undefined, { status: "failed", failureKind });
      }
    }
  } finally {
    await browser?.shutdown();
    browser?.close();
    stop();
    await new Promise((r) => setTimeout(r, 200));
    await rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }).catch(() => undefined);
    await rm(out, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Stops the thread's run, if one is going, so the next check's prompt doesn't queue. */
async function stopRun(page) {
  await page.evaluate(`(() => { document.querySelector('button[aria-label="Stop generation"]')?.click(); return true; })()`);
  const end = Date.now() + 15_000;
  while (Date.now() < end && (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"]'))`))) await page.sleep(200);
}

/** Opens the antigravity thread and waits until nothing runs in it; returns the turns already there. */
async function openFixtureThread(page) {
  await page.evaluate(`(() => {
    const row = [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes("Practice streaks on the home screen"));
    row?.click();
    return Boolean(row);
  })()`);
  await page.waitFor('textarea[aria-label="Message"]', 10_000);
  await page.waitFor("article[data-message-id]", 10_000);
  const idleBy = Date.now() + 15_000;
  while (Date.now() < idleBy && (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"]'))`))) await page.sleep(200);
  return page.evaluate(`[...document.querySelectorAll("[data-message-id]")].map((el) => el.dataset.messageId)`);
}

/** Opens the antigravity thread and sends a prompt; the agy replay answers with the long stream. */
async function sendFixtureStream(page, { timed = false } = {}) {
  const finishedIds = await openFixtureThread(page);
  // `timed` notes the Enter that sends, for a check that measures from the send (calmWaitInPage).
  if (timed) await page.evaluate(`(() => {
    window.__craftSent = 0;
    document.querySelector('textarea[aria-label="Message"]').addEventListener("keydown", (e) => { if (e.key === "Enter") window.__craftSent ||= performance.now(); }, { capture: true });
    return true;
  })()`);
  await page.type('textarea[aria-label="Message"]', "Explain the streak helper in detail");
  await page.press("Enter");
  return { finishedIds };
}

/** Replaces the composer's text the way typing does (undo and React both see it). */
async function setDraft(page, text) {
  return page.evaluate(`(() => {
    const t = document.querySelector('textarea[aria-label="Message"]');
    t.focus();
    t.select();
    document.execCommand(${text ? `"insertText", false, ${JSON.stringify(text)}` : `"delete"`});
    return t.value;
  })()`);
}

// ---- summary ----
for (const [id, cfg] of Object.entries(CHECKS)) {
  if (cfg.mode === "skip" && !results.some((r) => r.id === id)) {
    const reason = cfg.until === "--only" || cfg.until === "--static" ? `skipped (${cfg.until})` : `turns on in ${cfg.until}`;
    results.push({ id, mode: "skip", until: cfg.until, status: "skipped", pass: false, summary: reason });
  }
}
results.sort((a, b) => Object.keys(CHECKS).indexOf(a.id) - Object.keys(CHECKS).indexOf(b.id));
for (const r of results) {
  const statusLabel =
    r.status === "skipped"
      ? "skip"
      : r.status === "unavailable"
        ? "unav"
        : r.status === "passed"
          ? "ok  "
          : r.status === "advisory"
            ? "note"
            : `FAIL [${r.failureKind ?? "app"}]`;
  const tag = r.mode === "report" ? ` (report until ${r.until})` : "";
  console.log(`${statusLabel.padEnd(12)} ${r.id.padEnd(22)} ${r.summary}${tag}`);
  if (r.details && r.status !== "skipped" && r.status !== "unavailable") for (const d of r.details) console.log(`               ${d}`);
}
const summary = summarizeCraftResults(results);
if (opts.jsonOut) fs.writeFileSync(path.resolve(opts.jsonOut), `${JSON.stringify({ at: new Date().toISOString(), summary, results }, null, 2)}\n`);
console.log(summary.summaryLine);
console.log(summary.verdictLine);
process.exit(summary.ok ? 0 : 1);
