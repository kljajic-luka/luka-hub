#!/usr/bin/env node
/* global console, fetch */
/**
 * Losing the Mac (iPhone audit M08, ADR 0073 F64 A; ADR 0075 F44). A throwaway hub with a
 * replayed Antigravity run, a counting proxy in front of it, and a phone-width Chromium page.
 * The hub is paused (kill -STOP) during typing, a run and an unconfirmed send, and refused (as a
 * stopped hub) during a send; then it comes back, with and without a committed turn.
 *
 *   node ops/qa/hub-loss.mjs --out /tmp/loss                     assert (the after)
 *   node ops/qa/hub-loss.mjs --measure --web /path/to/dist       print what happens (a before)
 *   node ops/qa/hub-loss.mjs --width 1440 --theme dark --phases typing
 *   node ops/qa/hub-loss.mjs --phases latency                 a send at once, at 400 ms and at 3 s (opt-in)
 *
 * Asserted for every phase: zero automatic resends (POSTs to /api/chat/stream reaching the hub),
 * the draft kept, one line that says the Mac is unreachable and names no engine, no raw network
 * text ("Load failed", "Failed to fetch"), no "run failed", Send held until the thread was read
 * again, and nothing sent on its own after the return.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "./cdp.mjs";
import { cleanGitEnv, liveHub } from "./changes/live.mjs";
import { ensureBuild } from "./hub.mjs";
import { writeLongStream } from "./fixtures/longStream.mjs";
import { lossProxy, pauseHub, resumeHub } from "./lossProxy.mjs";

process.removeAllListeners("warning");

function parseArgs(argv) {
  const o = { out: null, web: null, measure: false, width: 390, theme: "light", reducedMotion: false, phases: ["typing", "running", "unconfirmed", "gateway", "refused", "stopped"] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[(i += 1)];
    if (a === "--out") o.out = path.resolve(next());
    else if (a === "--web") o.web = path.resolve(next());
    else if (a === "--measure") o.measure = true;
    else if (a === "--width") o.width = Number(next());
    else if (a === "--theme") o.theme = next();
    else if (a === "--reduced-motion") o.reducedMotion = true;
    else if (a === "--phases") o.phases = next().split(",");
    else throw new Error(`Unknown option ${a}`);
  }
  return o;
}

/** Everything the phone shows about the hub, in one read. */
const READ = `(() => {
  const text = document.body.innerText;
  const slot = document.querySelector(".calm-status");
  const field = document.querySelector('textarea[aria-label="Message"]');
  const send = document.querySelector('button[aria-label="Send message"], button[aria-label="Queue follow-up"]');
  const toasts = [...document.querySelectorAll('[role="status"], [role="alert"], .toast, [data-sonner-toast]')]
    .map((el) => el.innerText.trim()).filter(Boolean);
  const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  return {
    slotKind: slot?.getAttribute("data-calm-status") ?? null,
    slotText: slot ? [...slot.querySelectorAll(".calm-status-line, .calm-step-fallback")].map((e) => e.innerText.trim()).filter(Boolean).join(" | ") : null,
    retry: document.querySelector(".calm-status-retry")?.getAttribute("aria-label") ?? null,
    clipped: (() => { const el = document.querySelector('[data-hub-reach] > .truncate'); return el ? el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 : null; })(),
    retryBox: (() => { const r = document.querySelector(".calm-status-retry")?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; })(),
    draft: field?.value ?? null,
    sendDisabled: send ? send.disabled : null,
    soot: visible(document.querySelector("[data-buddy], .buddy-lane, [data-living-buddy]")),
    blamesClaude: /Couldn.t check Claude|Reconnect Claude to send/.test(text),
    rawNetwork: /Load failed|Failed to fetch|NetworkError/.test(text),
    runFailed: /The run failed|hit a snag|Failed · Run stopped/.test(text),
    agentStillRunning: /Your agent is still running/.test(text),
    lostLine: /(Mac|Hub) unreachable|Offline ·/.test(text),
    stop: Boolean(document.querySelector('button[aria-label="Stop generation"]')),
    toasts
  };
})()`;

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const out = o.out ?? fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-loss-"));
  fs.mkdirSync(out, { recursive: true });
  if (!o.web) console.log(`hub-loss: web build ${ensureBuild(out)}`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-loss-hub-"));
  cleanGitEnv();
  const replay = writeLongStream(path.join(scratch, "loss-stream.jsonl"), { seconds: 90, wordsPerSecond: 5, toolEvery: 4, edits: true });
  const hub = await liveHub(scratch, { agyReplay: replay, freshConnections: true, ...(o.web ? { webDist: o.web } : {}) });
  const proxy = await lossProxy(hub.base);
  const { threads } = await (await fetch(`${hub.base}/api/threads`)).json();
  const id = (title) => threads.find((t) => t.title === title)?.id;
  const claudeThread = id("Onboarding copy for the first lesson");
  const agyThread = id("Practice streaks on the home screen");
  let chrome;
  const report = { web: o.web ? "before" : "after", width: o.width, theme: o.theme, reducedMotion: o.reducedMotion, phases: {} };
  const failures = [];
  const check = (phase, ok, message) => {
    if (!ok) failures.push(`${phase}: ${message}`);
  };
  try {
    const launched = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
    const browser = await connect(launched.wsUrl);
    const page = await browser.page();
    const mobile = o.width < 700;
    await page.setViewport({ width: o.width, height: mobile ? 844 : 900, mobile, scale: mobile ? 2 : 1 });
    await page.setMedia({ theme: o.theme, reducedMotion: o.reducedMotion });
    const read = () => page.evaluate(READ);
    const shot = (name) => page.screenshot(path.join(out, `${name}-${o.width}-${o.theme}${o.reducedMotion ? "-reduced" : ""}.png`));
    const open = async (threadId) => {
      await page.goto(`${proxy.url}/?thread=${threadId}`);
      await page.waitFor('textarea[aria-label="Message"]', 20_000);
      await page.sleep(1500);
    };
    const setDraft = async (text) => {
      await page.evaluate(`(() => {
        const t = document.querySelector('textarea[aria-label="Message"]');
        t.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ${JSON.stringify(text)});
        t.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      })()`);
      await page.sleep(100);
    };
    // The send button, or the keyboard's Return when it is held (the audit's silent send key).
    const pressSend = () => page.evaluate(`(() => {
      const b = document.querySelector('button[aria-label="Send message"]');
      if (b && !b.disabled) { b.click(); return "button"; }
      const t = document.querySelector('textarea[aria-label="Message"]');
      t.focus();
      t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
      return "return";
    })()`);
    /** Samples every 250 ms until `until` holds or `ms` passes; returns the first hit time and the samples. */
    const watch = async (ms, until) => {
      const t0 = Date.now();
      const samples = [];
      while (Date.now() - t0 < ms) {
        const s = { t: Date.now() - t0, ...(await read()) };
        samples.push(s);
        if (until(s)) return { at: s.t, last: s, samples };
        await page.sleep(250);
      }
      return { at: null, last: samples.at(-1), samples };
    };
    const userMessages = async (threadId, words) => {
      const data = await (await fetch(`${hub.base}/api/threads/${threadId}`)).json();
      return data.messages.filter((m) => m.role === "user" && m.content.includes(words)).length;
    };
    const everyFrame = (samples, key) => samples.some((s) => s[key]);

    // The line as it stays on screen, not only its first frame: read it for a while, record each
    // text and whether any frame cut it off (the first frame can still say "Checking…").
    const shown = async (ms) => {
      const frames = [];
      for (const end = Date.now() + ms; Date.now() < end; await page.sleep(200)) {
        const s = await read();
        if (s.slotKind === "unreachable") frames.push({ text: s.slotText, clipped: s.clipped });
      }
      return { texts: [...new Set(frames.map((f) => f.text))], clipped: frames.some((f) => f.clipped !== false), frames: frames.length };
    };

    // --- Typing while the Mac is frozen (Claude selected: the audit blamed Claude) ---
    if (o.phases.includes("typing")) {
      await open(claudeThread);
      const words = "Plan the streak copy for week two";
      await setDraft(words);
      const posts = proxy.counts.chatPosts;
      pauseHub(hub.child);
      const lost = await watch(30_000, (s) => s.lostLine);
      await shot("m08-typing-lost");
      const onScreen = await shown(1000);
      const how = await pressSend();
      await page.sleep(600);
      const afterSend = await read();
      await shot("m08-typing-send-held");
      await page.sleep(1500);
      resumeHub(hub.child);
      const back = await watch(20_000, (s) => !s.lostLine && s.slotKind !== "unreachable" && !/Reconnected/.test(s.slotText ?? ""));
      await page.sleep(6000);
      const settled = await read();
      await shot("m08-typing-back");
      report.phases.typing = {
        lineAfterMs: lost.at, line: lost.last?.slotText, onScreen, retry: lost.last?.retry, retryBox: lost.last?.retryBox, sendHow: how, afterSend,
        backAfterMs: back.at, settled, posts: proxy.counts.chatPosts - posts,
        blamedClaude: everyFrame([...lost.samples, ...back.samples], "blamesClaude"),
        sootHidden: lost.samples.some((s) => !s.soot)
      };
      check("typing", lost.at !== null && lost.at <= 10_000, `no unreachable line within 10 s (${lost.at})`);
      check("typing", !report.phases.typing.blamedClaude, "Claude was blamed for a silent Mac");
      check("typing", /^Mac unreachable · Draft kept here/.test(lost.last?.slotText ?? "") || !mobile, `line was "${lost.last?.slotText}"`);
      check("typing", afterSend.draft === words, `draft after the send key was "${afterSend.draft}"`);
      check("typing", onScreen.frames > 0 && !onScreen.clipped && afterSend.clipped === false, `the unreachable line is cut off (${JSON.stringify(onScreen.texts)})`);
      check("typing", (lost.last?.retryBox?.h ?? 0) >= (mobile ? 44 : 28) && (lost.last?.retryBox?.w ?? 0) >= (mobile ? 44 : 28), `Try again is ${JSON.stringify(lost.last?.retryBox)}`);
      check("typing", proxy.counts.chatPosts - posts === 0, "a send left while the Mac was frozen");
      check("typing", back.at !== null, "the line never cleared after the Mac came back");
      check("typing", settled.draft === words && proxy.counts.chatPosts - posts === 0, "the draft went or was sent on its own after the return");
    }

    // --- A run while the Mac is frozen ---
    if (o.phases.includes("running")) {
      await open(agyThread);
      const words = "Make the cache key stable";
      await setDraft(words);
      const posts = proxy.counts.chatPosts;
      await pressSend();
      await watch(15_000, (s) => s.stop);
      await page.sleep(5000);
      pauseHub(hub.child);
      const lost = await watch(30_000, (s) => s.lostLine);
      await page.sleep(1500);
      await shot("m08-running-lost");
      const onScreen = await shown(2000);
      resumeHub(hub.child);
      const back = await watch(20_000, (s) => !s.lostLine && s.slotKind !== "unreachable");
      await page.sleep(3000);
      const settled = await read();
      await shot("m08-running-back");
      const committed = await userMessages(agyThread, words);
      report.phases.running = {
        lineAfterMs: lost.at, line: lost.last?.slotText, onScreen, stopStillThere: lost.last?.stop, backAfterMs: back.at, settled,
        posts: proxy.counts.chatPosts - posts, committed, agentStillRunningToast: everyFrame(lost.samples, "agentStillRunning")
      };
      check("running", lost.at !== null && lost.at <= 12_000, `no unreachable line within 12 s (${lost.at})`);
      check("running", /Last seen · |Run not confirmed/.test(lost.last?.slotText ?? ""), `line was "${lost.last?.slotText}"`);
      check("running", onScreen.frames > 0 && !onScreen.clipped, `the unreachable line is cut off (${JSON.stringify(onScreen.texts)})`);
      check("running", proxy.counts.chatPosts - posts === 1 && committed === 1, `posts ${proxy.counts.chatPosts - posts}, committed ${committed}`);
      check("running", back.at !== null, "the line never cleared");
      check("running", !report.phases.running.agentStillRunningToast, "a toast claimed the agent was still running");
      // Leave the thread at rest for the next phase.
      await page.evaluate(`(document.querySelector('button[aria-label="Stop generation"]')?.click(), true)`);
      await watch(15_000, (s) => !s.stop);
      await page.sleep(1500);
    }

    // --- A send the hub has not confirmed when the Mac freezes; it commits once on return ---
    if (o.phases.includes("unconfirmed")) {
      await open(agyThread);
      const words = "Hash only the lockfile";
      await setDraft(words);
      const posts = proxy.counts.chatPosts;
      pauseHub(hub.child);
      await page.sleep(300);
      await pressSend();
      const lost = await watch(30_000, (s) => s.lostLine);
      await page.sleep(1000);
      await shot("m08-unconfirmed-lost");
      const onScreen = await shown(1500);
      resumeHub(hub.child);
      const back = await watch(25_000, (s) => !s.lostLine && s.slotKind !== "unreachable");
      await page.sleep(4000);
      const settled = await read();
      await shot("m08-unconfirmed-back");
      const committed = await userMessages(agyThread, words);
      report.phases.unconfirmed = { lineAfterMs: lost.at, line: lost.last?.slotText, onScreen, backAfterMs: back.at, settled, posts: proxy.counts.chatPosts - posts, committed };
      check("unconfirmed", /Message not confirmed/.test(lost.last?.slotText ?? ""), `line was "${lost.last?.slotText}"`);
      check("unconfirmed", onScreen.frames > 0 && !onScreen.clipped, `the unreachable line is cut off (${JSON.stringify(onScreen.texts)})`);
      check("unconfirmed", proxy.counts.chatPosts - posts === 1, `posts ${proxy.counts.chatPosts - posts}`);
      check("unconfirmed", committed === 1, `committed ${committed}`);
      check("unconfirmed", settled.draft === "", `draft after the committed return was "${settled.draft}"`);
      await page.evaluate(`(document.querySelector('button[aria-label="Stop generation"]')?.click(), true)`);
      await watch(15_000, (s) => !s.stop);
      await page.sleep(1500);
    }

    // --- A gateway answers for a hub that is down: no run failed, no "Bad Gateway", draft back ---
    if (o.phases.includes("gateway")) {
      await open(agyThread);
      const words = "Through a gateway with no hub behind it";
      await setDraft(words);
      const posts = proxy.counts.chatPosts;
      proxy.gateway(502);
      await pressSend();
      const lost = await watch(15_000, (s) => s.lostLine);
      await page.sleep(1500);
      const gone = await read();
      await shot("m08-gateway-lost");
      proxy.gateway(0);
      const back = await watch(25_000, (s) => !s.lostLine && s.slotKind !== "unreachable" && !/Reconnected/.test(s.slotText ?? ""));
      await page.sleep(6000);
      const settled = await read();
      const committed = await userMessages(agyThread, words);
      report.phases.gateway = {
        lineAfterMs: lost.at, line: lost.last?.slotText, gone, backAfterMs: back.at, settled, posts: proxy.counts.chatPosts - posts, committed,
        rawNetwork: /Bad Gateway/.test(JSON.stringify(gone)) || everyFrame([...lost.samples, gone], "rawNetwork"),
        runFailed: everyFrame([...lost.samples, gone, settled], "runFailed")
      };
      check("gateway", lost.at !== null && lost.at <= 3_000, `no line within 3 s (${lost.at})`);
      check("gateway", gone.draft === words && settled.draft === words, `draft "${gone.draft}" then "${settled.draft}"`);
      check("gateway", !report.phases.gateway.rawNetwork, "raw gateway text was shown");
      check("gateway", !report.phases.gateway.runFailed, "a run was called failed though none started");
      check("gateway", committed === 0 && proxy.counts.chatPosts - posts === 1, `committed ${committed}, posts ${proxy.counts.chatPosts - posts} (the one refused by the gateway)`);
      // Clear the box for the next phase: the same words would reconcile against this try.
      await setDraft("");
    }

    // --- Send with the hub refusing (stopped): nothing committed, draft back, nothing on return ---
    if (o.phases.includes("refused")) {
      await open(agyThread);
      const words = "Sent while the Mac is gone";
      await setDraft(words);
      const posts = proxy.counts.chatPosts;
      await proxy.refuse();
      await pressSend();
      const lost = await watch(15_000, (s) => s.lostLine);
      await page.sleep(1500);
      const gone = await read();
      await shot("m08-refused-lost");
      await proxy.open();
      const back = await watch(25_000, (s) => !s.lostLine && s.slotKind !== "unreachable" && !/Reconnected/.test(s.slotText ?? ""));
      await page.sleep(8000);
      const settled = await read();
      await shot("m08-refused-back");
      const committedBefore = await userMessages(agyThread, words);
      report.phases.refused = {
        lineAfterMs: lost.at, line: lost.last?.slotText, gone, backAfterMs: back.at, settled,
        posts: proxy.counts.chatPosts - posts, committed: committedBefore,
        rawNetwork: everyFrame([...lost.samples, gone], "rawNetwork"), runFailed: everyFrame([...lost.samples, gone], "runFailed")
      };
      check("refused", lost.at !== null && lost.at <= 3_000, `no line within 3 s of a refused send (${lost.at})`);
      check("refused", gone.draft === words, `draft was "${gone.draft}"`);
      check("refused", !report.phases.refused.rawNetwork, "raw network text was shown");
      check("refused", !report.phases.refused.runFailed, "a run was called failed though none started");
      check("refused", committedBefore === 0 && proxy.counts.chatPosts - posts === 0, `committed ${committedBefore}, posts ${proxy.counts.chatPosts - posts}`);
      check("refused", back.at !== null && settled.draft === words, "the draft did not survive the return");
      // The send is offered again only now, and goes once.
      await pressSend();
      await watch(15_000, (s) => s.stop);
      await page.sleep(1500);
      report.phases.refused.afterManualSend = { posts: proxy.counts.chatPosts - posts, committed: await userMessages(agyThread, words) };
      check("refused", report.phases.refused.afterManualSend.posts === 1 && report.phases.refused.afterManualSend.committed === 1, "the manual send after the return did not go exactly once");
      await page.evaluate(`(document.querySelector('button[aria-label="Stop generation"]')?.click(), true)`);
      await watch(15_000, (s) => !s.stop);
    }

    // --- A send over a link that answers at once, in 400 ms or slowly (iPhone audit 24, F54) ---
    // Opt-in (--phases latency). The page owns the send: the bubble and the empty box come before
    // the hub hears it, it goes exactly once, and a 400 ms link shows no loss line or raw text.
    if (o.phases.includes("latency")) {
      report.phases.latency = {};
      for (const ms of [0, 400, 3000]) {
        await open(agyThread);
        const words = `Check the tempo map at ${ms} ms`;
        await setDraft(words);
        const posts = proxy.counts.chatPosts;
        proxy.delayChat(ms);
        // Frame-timed in the page: the first frame with the words in the thread and an empty box.
        await page.evaluate(`(() => {
          const w = ${JSON.stringify(words)};
          const r = (window.__lat = { bubble: null, cleared: null });
          const t0 = performance.now();
          const tick = () => {
            const t = performance.now() - t0;
            const field = document.querySelector('textarea[aria-label="Message"]');
            if (r.cleared === null && field && field.value === "") r.cleared = Math.round(t);
            if (r.bubble === null && document.body.innerText.includes(w)) r.bubble = Math.round(t);
            if ((r.bubble === null || r.cleared === null) && t < 10000) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          return true;
        })()`);
        await pressSend();
        const started = await watch(ms + 15_000, (s) => s.stop);
        const after = await watch(1500, () => false);
        const frames = [...started.samples, ...after.samples];
        const painted = await page.evaluate("window.__lat");
        await shot(`f54-latency-${ms}`);
        const row = {
          bubbleMs: painted.bubble, clearedMs: painted.cleared, runShownMs: started.at,
          posts: proxy.counts.chatPosts - posts, committed: await userMessages(agyThread, words),
          lostLine: everyFrame(frames, "lostLine"), rawNetwork: everyFrame(frames, "rawNetwork"), runFailed: everyFrame(frames, "runFailed")
        };
        report.phases.latency[ms] = row;
        proxy.delayChat(0);
        check("latency", row.posts === 1 && row.committed === 1, `${ms} ms: posts ${row.posts}, committed ${row.committed}`);
        check("latency", row.bubbleMs !== null && row.bubbleMs <= 300, `${ms} ms: the sent words showed after ${row.bubbleMs} ms`);
        check("latency", row.clearedMs !== null && row.clearedMs <= 300, `${ms} ms: the box emptied after ${row.clearedMs} ms`);
        check("latency", !row.rawNetwork && !row.runFailed, `${ms} ms: raw network text or a failed run was shown`);
        if (ms <= 400) check("latency", !row.lostLine, `${ms} ms: a loss line showed on a working link`);
        await page.evaluate(`(document.querySelector('button[aria-label="Stop generation"]')?.click(), true)`);
        await watch(15_000, (s) => !s.stop);
        await page.sleep(1500);
      }
    }

    // --- The hub process ends for good ---
    if (o.phases.includes("stopped")) {
      await open(claudeThread);
      await setDraft("Last words before the Mac went away");
      hub.child.kill("SIGKILL");
      await proxy.refuse();
      const lost = await watch(15_000, (s) => s.lostLine);
      await page.sleep(2500);
      const gone = await read();
      await shot("m08-stopped");
      report.phases.stopped = { lineAfterMs: lost.at, line: gone.slotText, retry: gone.retry, gone };
      check("stopped", lost.at !== null && lost.at <= 8_000, `no line within 8 s (${lost.at})`);
      check("stopped", !gone.blamesClaude && !gone.rawNetwork, "blamed Claude or showed raw text");
    }

    report.counts = proxy.counts;
    report.failures = failures;
    fs.writeFileSync(path.join(out, `hub-loss-${o.width}-${o.theme}${o.reducedMotion ? "-reduced" : ""}.json`), JSON.stringify(report, (k, v) => (k === "samples" ? undefined : v), 2));
    console.log(JSON.stringify(report, null, 2));
    if (!o.measure && failures.length) {
      console.error(`hub-loss: FAIL\n  ${failures.join("\n  ")}`);
      return 1;
    }
    console.log(o.measure ? "hub-loss: measured" : "hub-loss: PASS");
    return 0;
  } finally {
    resumeHub(hub.child);
    proxy.close();
    hub.child.kill("SIGKILL");
    chrome?.kill("SIGKILL");
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 4 });
  }
}

main().then((code) => process.exit(code), (err) => {
  console.error(err instanceof assert.AssertionError ? err.message : err);
  process.exit(1);
});
