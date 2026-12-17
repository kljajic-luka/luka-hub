/* global document, getSelection, Response, performance, requestAnimationFrame, ResizeObserver, window, NodeFilter */
/**
 * Session 11b reading probes (ADR 0073 F01 B and F04 A, audit S07), shared by the craft check
 * `reading-follow` and `ops/qa/reading-follow.mjs`. Chromium at 390 px with touch emulation:
 * web proof, not device proof.
 *
 * Follow: per-frame movement while following (a jump is a frame whose movement differs from the
 * previous frame's by more than 6 px), then a finger resting on the text during a glide, its
 * release, Jump to latest and a selection. Reading: complete words that change place, every code
 * language label shown, and the last fragment after the stream ends.
 */
import { closeCalmPage, openCalmPage } from "./calmPage.mjs";
import { openSampleThread } from "../openThread.mjs";
import { writeLongStream, writeReadingStream } from "../fixtures/longStream.mjs";

const MAIN = `document.querySelector('main[aria-label="Conversation"]')`;
const STREAMING = `Boolean(document.querySelector('button[aria-label^="Stop"]'))`;

async function until(page, expr, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(expr)) return;
    await page.sleep(50);
  }
  throw new Error(`timed out: ${what}`);
}

async function send(page, text) {
  const ids = await page.evaluate(`[...document.querySelectorAll("article[data-message-id]")].map((el) => el.dataset.messageId)`);
  await page.type('textarea[aria-label="Message"]', text);
  await page.click('button[aria-label="Send message"]');
  await until(page, STREAMING, 10_000, "the reply started");
  return ids;
}

const touch = (page, type, x, y) => page.cdp("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });

/** Per-frame scroll movement while following. */
function followInPage(ms) {
  const main = document.querySelector('main[aria-label="Conversation"]');
  const moves = [];
  const gaps = [];
  let prev = main.scrollTop;
  const end = performance.now() + ms;
  return new Promise((resolve) => {
    const frame = () => {
      const top = main.scrollTop;
      moves.push(top - prev);
      prev = top;
      gaps.push(main.scrollHeight - main.clientHeight - top);
      if (performance.now() < end) return requestAnimationFrame(frame);
      const jerks = moves.slice(1).map((m, i) => Math.abs(m - moves[i]));
      const r = (n) => Math.round(n * 10) / 10;
      resolve({
        frames: moves.length,
        moved: r(moves.reduce((a, b) => a + b, 0)),
        maxFrameMove: r(Math.max(...moves.map(Math.abs))),
        jumps: jerks.filter((j) => j > 6).length,
        maxJerk: r(Math.max(0, ...jerks)),
        maxGap: r(Math.max(...gaps)),
        endGap: r(gaps.at(-1))
      });
    };
    requestAnimationFrame(frame);
  });
}

/**
 * Arms a probe: on the next touchstart (capture, before the app hears it) or on `select()`,
 * takes the first visible line and samples it every frame, layout and scroll for `ms`.
 */
function armProbeInPage(ms) {
  const main = document.querySelector('main[aria-label="Conversation"]');
  const content = main.firstElementChild;
  let last = main.scrollTop;
  let lastMoveAt = -1;
  let armed = true;
  const track = () => {
    if (main.scrollTop !== last) {
      last = main.scrollTop;
      lastMoveAt = performance.now();
    }
    if (armed) requestAnimationFrame(track);
  };
  requestAnimationFrame(track);
  // Resolves on the frame a glide has moved and still has at least 12 px to go.
  window.__whenGliding = (wait) => new Promise((resolve) => {
    const end = performance.now() + wait;
    const check = () => {
      const left = main.scrollHeight - main.clientHeight - main.scrollTop;
      if (performance.now() - lastMoveAt < 20 && left > 12) return resolve(true);
      if (performance.now() > end) return resolve(false);
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
  const start = (how) => {
    armed = false;
    const box = main.getBoundingClientRect();
    const column = content.getBoundingClientRect();
    let line = null;
    for (const dy of [6, 20, 40]) for (const f of [0.5, 0.3, 0.7]) {
      const n = line ? null : document.elementFromPoint(column.left + column.width * f, box.top + dy);
      if (n && main.contains(n) && n !== content && n.getBoundingClientRect().height < box.height / 2) line = n;
    }
    const result = { how, gliding: performance.now() - lastMoveAt < 40, line: line && line.textContent.trim().slice(0, 40), maxShift: 0, samples: 0, scrolled: 0, grewPx: 0 };
    if (!line) {
      result.error = "no line at the top";
      window.__probe = result;
      return;
    }
    const top0 = line.getBoundingClientRect().top;
    const scroll0 = main.scrollTop;
    const height0 = main.scrollHeight;
    const sample = () => {
      if (!line.isConnected) {
        result.replaced = true;
        return;
      }
      result.samples += 1;
      result.maxShift = Math.max(result.maxShift, Math.round(Math.abs(line.getBoundingClientRect().top - top0) * 10) / 10);
      result.scrolled = Math.round((main.scrollTop - scroll0) * 10) / 10;
      result.grewPx = main.scrollHeight - height0;
    };
    const ro = new ResizeObserver(sample);
    ro.observe(content);
    main.addEventListener("scroll", sample, { passive: true });
    const end = performance.now() + ms;
    const frame = () => {
      sample();
      if (performance.now() < end) return requestAnimationFrame(frame);
      ro.disconnect();
      main.removeEventListener("scroll", sample);
      result.dock = Boolean(document.querySelector("[data-latest-dock] button"));
      window.__probe = result;
    };
    requestAnimationFrame(frame);
  };
  window.__probe = null;
  window.addEventListener("touchstart", () => start("touch"), { capture: true, once: true });
  window.__selectAndProbe = () => {
    const p = [...content.querySelectorAll(".md-stream p")].find((el) => {
      const r = el.getBoundingClientRect();
      return r.top > main.getBoundingClientRect().top + 60 && r.bottom < main.getBoundingClientRect().bottom;
    }) ?? content.querySelector(".md-stream p");
    start("selection");
    const range = document.createRange();
    range.selectNodeContents(p);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  };
  return true;
}

/** Words that change place after they were complete, and every code label shown. */
function readingInPage(finishedIds, maxMs) {
  const turns = () => [...document.querySelectorAll("article[data-message-id]")].filter((a) => !finishedIds.includes(a.dataset.messageId));
  const root = () => turns().map((a) => a.querySelector(".md-stream")).filter(Boolean).at(-1);
  const seen = new Map();
  const rewraps = [];
  const labels = [];
  let label = null;
  let frames = 0;
  let finishedAt = null;
  const snap = (final) => {
    const md = root();
    if (!md) return;
    frames += 1;
    const base = md.getBoundingClientRect();
    const walker = document.createTreeWalker(md, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest("pre, .md-pre") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    });
    const words = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) for (const m of n.data.matchAll(/\S+/g)) words.push([n, m.index, m[0]]);
    words.forEach(([n, i, w], k) => {
      if (!final && k === words.length - 1) return;
      const range = document.createRange();
      range.setStart(n, i);
      range.setEnd(n, i + w.length);
      const rect = range.getClientRects()[0];
      if (!rect) return;
      const pos = { top: Math.round((rect.top - base.top) * 10) / 10, left: Math.round((rect.left - base.left) * 10) / 10, w };
      const old = seen.get(k);
      if (old && old.w === w && (Math.abs(old.top - pos.top) > 0.5 || Math.abs(old.left - pos.left) > 0.5)) {
        rewraps.push({ word: w, at: k, from: [old.top, old.left], to: [pos.top, pos.left], final });
      }
      seen.set(k, pos);
    });
    const now = [...md.querySelectorAll(".md-pre-head .font-mono")].map((s) => s.textContent).join("|");
    if (now !== label) labels.push((label = now));
  };
  return new Promise((resolve) => {
    const end = performance.now() + maxMs;
    const frame = () => {
      const live = Boolean(document.querySelector('button[aria-label^="Stop"]'));
      if (!live && finishedAt === null) finishedAt = performance.now();
      snap(finishedAt !== null);
      if (performance.now() < end && (finishedAt === null || performance.now() - finishedAt < 1500)) return requestAnimationFrame(frame);
      const md = root();
      const text = (md?.innerText ?? "").replace(/\s+/g, " ").trim();
      resolve({
        frames,
        finished: finishedAt !== null,
        rewraps: rewraps.length,
        rewrapsWhileStreaming: rewraps.filter((r) => !r.final).length,
        rewrapsAtFinish: rewraps.filter((r) => r.final).length,
        examples: rewraps.slice(0, 6),
        labels,
        tail: text.slice(-60)
      });
    };
    requestAnimationFrame(frame);
  });
}

/**
 * Prepends `turns` finished turns to every thread the page loads, before the app's own code runs,
 * so a long history stays through the send, the stream and every refetch.
 */
function longHistoryInPage(turns) {
  const at = (i, k) => new Date(Date.parse("2026-12-01T09:00:00Z") + i * 60000 + k * 1000).toISOString();
  const fake = [];
  for (let i = 0; i < turns; i += 1) {
    fake.push({ id: `qa-hu${i}`, role: "user", content: `Step ${i}: tighten the cache key for job ${i}.`, createdAt: at(i, 0) });
    fake.push({
      id: `qa-ha${i}`, role: "assistant", agent: "antigravity", createdAt: at(i, 30), metadata: { durationMs: 42000 },
      content: `Changed the key for job ${i} to hash only the lockfile.\n\n- restore keys keep a partial hit\n- tests pass\n\nThe next run should restore in a few seconds.`
    });
  }
  const orig = window.fetch;
  window.fetch = async (url, init) => {
    const res = await orig(url, init);
    if ((init?.method ?? "GET") !== "GET" || !/\/api\/threads\/[^/?]+(\?|$)/.test(String(url))) return res;
    const body = await res.clone().json().catch(() => null);
    if (!body || !Array.isArray(body.messages)) return res;
    const thread = body.messages[0]?.threadId;
    body.messages = [...fake.map((m) => ({ ...m, threadId: thread })), ...body.messages];
    return new Response(JSON.stringify(body), { status: res.status, headers: { "content-type": "application/json" } });
  };
}

/** From the newest turn's first paint: how far it moves while older turns mount above it. */
function openInPage(ms) {
  return new Promise((resolve) => {
    let first = null;
    let maxMove = 0;
    let end = Infinity;
    let main = null;
    const frame = () => {
      main = document.querySelector('main[aria-label="Conversation"]');
      const last = main && [...main.querySelectorAll("article[data-message-id]")].at(-1);
      if (last && !last.dataset.messageId.startsWith("qa-h")) {
        const pos = last.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom;
        if (first === null) {
          first = pos;
          end = performance.now() + ms;
        }
        maxMove = Math.max(maxMove, Math.abs(pos - first));
      }
      if (performance.now() < end) return requestAnimationFrame(frame);
      resolve({ maxMove: Math.round(maxMove * 10) / 10, turns: main.querySelectorAll("article[data-message-id]").length });
    };
    requestAnimationFrame(frame);
  });
}

const fn = (f, ...a) => `(${f.toString()})(${a.map((x) => JSON.stringify(x)).join(", ")})`;

export async function followCase(browser, base, replay, { reducedMotion = false, history = 300 } = {}) {
  writeLongStream(replay, { seconds: 120, wordsPerSecond: 20, toolEvery: 1e9 });
  const page = await openCalmPage(browser, base, { width: 390, calm: true, reducedMotion, thread: false, init: fn(longHistoryInPage, history) });
  try {
    await page.evaluate(`(window.__openProbe = ${fn(openInPage, 2500)}, true)`);
    await openSampleThread(page, 390);
    const opened = await page.evaluate("window.__openProbe");
    await until(page, `!${STREAMING}`, 15_000, "the sample thread is idle");
    await send(page, "Explain the streak helper in detail");
    await until(page, `[...document.querySelectorAll("article[data-message-id]")].at(-1).getBoundingClientRect().height > ${MAIN}.clientHeight * 1.5`, 40_000, "the reply grew past a screen and a half");
    const follow = await page.evaluate(fn(followInPage, 4000));
    const at = await page.evaluate(`(() => { const r = ${MAIN}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.45 }; })()`);
    const dockAt = () => page.evaluate(`(() => { const b = document.querySelector("[data-latest-dock] button"); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
    let held;
    let dock;
    let resumed = null;
    // A finger that rests on the text during a glide, then lets go while output keeps coming.
    // A finger that lands just as a glide settles proves less, so it tries again after Jump to latest.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await page.evaluate(fn(armProbeInPage, 6000));
      // Reduce Motion has no glide: the finger lands while the reply is live.
      await page.evaluate(`window.__whenGliding(${reducedMotion ? 0 : 5000})`);
      await touch(page, "touchStart", at.x, at.y);
      await page.sleep(3000);
      await touch(page, "touchEnd");
      await until(page, "window.__probe", 8000, "the touch probe");
      held = { ...(await page.evaluate("window.__probe")), attempts: attempt + 1 };
      // Jump to latest is the only way back.
      dock = await dockAt();
      resumed = null;
      if (dock) {
        await touch(page, "touchStart", dock.x, dock.y);
        await touch(page, "touchEnd");
        await page.sleep(600);
        resumed = await page.evaluate(fn(followInPage, 2000));
        resumed.dockGone = await page.evaluate(`!document.querySelector("[data-latest-dock] button")`);
      }
      if (held.gliding || !dock || reducedMotion) break;
    }
    // A selection made while following.
    await page.evaluate(fn(armProbeInPage, 3000));
    await page.evaluate("window.__selectAndProbe()");
    await until(page, "window.__probe", 6000, "the selection probe");
    const selected = await page.evaluate("window.__probe");
    selected.kept = await page.evaluate(`!getSelection().isCollapsed`);
    return { reducedMotion, opened, follow, held, dock, resumed, selected };
  } finally {
    await page.evaluate(`document.querySelector('button[aria-label^="Stop"]')?.click()`).catch(() => undefined);
    await closeCalmPage(page);
  }
}

export async function readingCase(browser, base, replay, width, { reducedMotion = false } = {}) {
  writeReadingStream(replay, { seconds: 12 });
  const page = await openCalmPage(browser, base, { width, calm: true, reducedMotion });
  try {
    const finished = await send(page, "Show the cache step");
    return await page.evaluate(fn(readingInPage, finished, 40_000));
  } finally {
    await closeCalmPage(page);
  }
}

/** What `reading-follow` enforces. Empty when every measure holds. */
export function readingFollowProblems({ follow, reading }) {
  const p = [];
  if (follow) {
    // Rounding at a 1x scale moves it 0.7 px before and after 11b: the limit is under a pixel.
    if (follow.opened.maxMove >= 1) p.push(`long history: the newest turn moved ${follow.opened.maxMove} px while older turns mounted`);
    if (follow.opened.turns < 50) p.push(`long history: only ${follow.opened.turns} turns mounted`);
    // Reduce Motion replaces travel with an immediate change (ADR 0073): no glide to measure.
    if (!follow.reducedMotion && follow.follow.jumps > 0) p.push(`following: ${follow.follow.jumps} one-frame jump(s), up to ${follow.follow.maxJerk} px`);
    if (follow.held.error) p.push(`resting finger: ${follow.held.error}`);
    else {
      if (!follow.held.gliding && !follow.reducedMotion) p.push("resting finger: no glide was in flight when the finger landed");
      if (follow.held.maxShift > 0.5) p.push(`resting finger: the first visible line moved ${follow.held.maxShift} px`);
      if (follow.held.grewPx <= 0) p.push("resting finger: the reply did not grow while measured");
      if (!follow.held.dock) p.push("resting finger: Jump to latest did not show for unread output");
    }
    if (!follow.resumed) p.push("Jump to latest was not there to tap");
    else {
      if (!follow.resumed.dockGone) p.push("Jump to latest stayed after the tap");
      if (follow.resumed.endGap > 40 || follow.resumed.moved <= 0) p.push(`Jump to latest did not resume following (gap ${follow.resumed.endGap} px)`);
    }
    if (follow.selected.error) p.push(`selection: ${follow.selected.error}`);
    else if (follow.selected.maxShift > 0.5) p.push(`selection: the first visible line moved ${follow.selected.maxShift} px`);
  }
  for (const [width, r] of Object.entries(reading ?? {})) {
    if (!r.finished) p.push(`${width} px: the reading stream never finished`);
    if (r.rewraps > 0) p.push(`${width} px: ${r.rewraps} complete word(s) changed place (${r.rewrapsAtFinish} at the finish), first "${r.examples[0]?.word}"`);
    const shown = r.labels.filter(Boolean);
    if (shown.length !== 1 || shown[0] !== "yaml") p.push(`${width} px: code labels shown ${JSON.stringify(shown)}`);
    if (!r.tail.endsWith("at the end of the stream")) p.push(`${width} px: the last fragment is missing ("${r.tail.slice(-30)}")`);
  }
  return p;
}
