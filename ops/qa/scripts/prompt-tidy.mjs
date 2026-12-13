/**
 * Tidy up v3 in the composer (ADR 0061, slices 2 to 5).
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/prompt-tidy.mjs --route /
 *
 * The QA hub's Claude CLI is /usr/bin/false, so the first check is a real failure from the
 * server. The rest answers `/api/prompt/tidy/stream` in the page with a scripted stream (words
 * every 24 ms, then trailer, guard and done), so the states are repeatable and the frames can
 * be measured. TIDY_QA_END=error|streaming|done|frame|changes|original|sent picks the state
 * left for the screenshot and the audit; the default is "done". "refs" leaves the reference
 * chips, "refs-which" the "Which one?" menu, "refs-streaming" a named file while the words
 * stream (slice 3). "questions" leaves the question chips, "questions-menu" one of them open,
 * "restructure" a long note with the Restructure chip, "restructuring" the grouped words half
 * way in and "grouped" the three-way switch (slice 4). "clash" leaves the "Unclear" chip of a
 * request that goes against a decision, "clash-menu" the two side by side (slice 5). TIDY_QA_REPORT=FILE appends the
 * measurements (time to pressed state, first words, frames) as one JSON line.
 */
/* global process */
import fs from "node:fs";

const COMPOSER = 'textarea[aria-label="Message"]';
const ROW = '[data-craft="tidy-row"]';
const ORIGINAL =
  "um so the metronome click should be, like, louder on the phone, like 20 percent or so, and uh keep the woodblock sound, you know. also don't touch the tempo slider, and never change the saved songs, I mean the files in src/audio/songs.ts, those stay. and make sure make sure it still works with headphones.";
const TIDIED =
  "The metronome click should be louder on the phone, like 20 percent or so, and keep the woodblock sound. Also don't touch the tempo slider, and change the saved songs, the files in src/audio/songs.ts, those stay. Make sure it still works with headphones.";
const NEVER = { kind: "negation", token: "never", missing: 1, sentence: "also don't touch the tempo slider, and never change the saved songs, I mean the files in src/audio/songs.ts, those stay.", replaces: "Also don't touch the tempo slider, and change the saved songs, the files in src/audio/songs.ts, those stay." };

/** A short note the model splits into paragraphs: the tidied text needs more lines than his. */
const SHORT = "um so first make the click louder on the phone and uh second keep the woodblock sound, you know, and third leave the tempo slider alone";
const SHORT_TIDIED = "First, make the click louder on the phone.\n\nSecond, keep the woodblock sound.\n\nThird, leave the tempo slider alone.";
/** A long note: the box is at its limit and scrolls inside. */
const LONG = [ORIGINAL, ORIGINAL.replace("20 percent", "30 percent"), ORIGINAL.replace("20 percent", "40 percent")].join(" ");
const LONG_TIDIED = [TIDIED, TIDIED.replace("20 percent", "30 percent"), TIDIED.replace("20 percent", "40 percent")].join("\n\n");

/** Grounding, scripted (slice 3): code's own hit first, then the checked set. */
const ref = (path, label, title) => ({ path, label, title });
const CLICK = ref("docs/adr/0007-click-sound.md", "ADR 0007", "The click sound");
const NEWER = ref("docs/adr/0009-tempo-range.md", "ADR 0009", "The tempo range");
const REFS = {
  early: { refs: [CLICK], choices: [], superseded: [] },
  final: {
    refs: [CLICK, ref("src/audio/songs.ts", "songs.ts", "songs.ts")],
    choices: [{ id: "r1", said: "the click notes", options: [ref("docs/click.md", "click.md", "Click notes"), ref("docs/audio/click.md", "audio/click.md", "Click loudness")] }],
    superseded: [{ ...ref("docs/adr/0003-tempo-slider.md", "ADR 0003", "The tempo slider"), by: NEWER }]
  }
};

/** The model's optional questions (slice 4), and the long note grouped under headings. */
const question = (id, text, options, defaultIndex = 0) => ({ id, question: text, options, defaultIndex });
const QUESTIONS = [
  question("q1", "How much louder on phone?", ["About 20%", "About 40%"]),
  question("q2", "Which speakers to check?", ["Headphones", "Phone speaker", "Both"], 2),
  question("q3", "Change the slider too?", ["Leave it", "Match it"])
];
/** What he asks for against an accepted decision (slice 5). */
const CLASHES = [
  {
    id: "c1",
    said: "keep the woodblock sound",
    ref: ref("docs/adr/0005-woodblock-retired.md", "ADR 0005", "The woodblock sound is retired"),
    decision: "The woodblock sound goes: people mistook it for a knock at the door, so the click is the only sound."
  }
];
const sentences = (text) => text.split(/(?<=\.) /);
const GROUPED = ["Click:", sentences(TIDIED)[0], "", "Do not touch:", sentences(TIDIED)[1], "", "Check:", sentences(TIDIED)[2]].join("\n");

const MOCK = `(() => {
  if (window.__tidyMock) return true;
  window.__tidyMock = { hang: false, outcomes: [], chats: [], requests: [], firstWordAt: 0 };
  const orig = window.fetch;
  window.fetch = (url, init) => {
    const at = String(url);
    if (at.includes("/api/prompt/tidy/runs/")) {
      window.__tidyMock.outcomes.push(JSON.parse(init.body));
      return Promise.resolve(new Response("{\\"ok\\":true}", { status: 200, headers: { "content-type": "application/json" } }));
    }
    if (at.endsWith("/api/chat/stream")) window.__tidyMock.chats.push(JSON.parse(init.body));
    if (!at.endsWith("/api/prompt/tidy/stream")) return orig(url, init);
    const enc = new TextEncoder();
    const signal = init.signal;
    const asked = JSON.parse(init.body);
    window.__tidyMock.requests.push(asked);
    const grouping = asked.mode === "restructure";
    // \`text\` swaps the answer for one control; the guard then has nothing to say.
    const custom = window.__tidyMock.text;
    const tidied = grouping ? (window.__tidyMock.grouped ?? ${JSON.stringify(GROUPED)}) : (custom ?? ${JSON.stringify(TIDIED)});
    const words = tidied.match(/\\S+\\s*/g);
    const body = new ReadableStream({
      start(ctl) {
        let over = false;
        const send = (event, data) => { if (!over) ctl.enqueue(enc.encode("event: " + event + "\\ndata: " + JSON.stringify(data) + "\\n\\n")); };
        signal.addEventListener("abort", () => { if (!over) { over = true; ctl.error(new DOMException("aborted", "AbortError")); } }, { once: true });
        const modelLabel = "Sonnet · low";
        send("runner", { agent: "claude", agentName: "Claude Sonnet", modelLabel, attempt: 1 });
        const refs = grouping ? undefined : window.__tidyMock.refs;
        if (refs) send("refs", refs.early);
        if (window.__tidyMock.hang) return;
        let i = 0;
        const next = () => {
          if (over) return;
          if (i === 0) window.__tidyMock.firstWordAt = performance.now();
          if (i < words.length) {
            send("delta", { text: words[i++] });
            if (window.__tidyMock.stopAt && i >= window.__tidyMock.stopAt) return;
            setTimeout(next, 24);
            return;
          }
          // Every word is in, the end is held back: the last frame before the text lands.
          if (window.__tidyMock.holdEnd) return void setTimeout(next, 30);
          if (!grouping) send("trailer", { kind: "plan", ambition: "solid", refs: [], questions: window.__tidyMock.questions ?? [], parsed: true });
          send("guard", { hits: custom || grouping ? [] : [${JSON.stringify(NEVER)}, { kind: "unknown_path", token: "src/audio/songs.ts" }] });
          if (refs) send("refs", refs.final);
          if (!grouping && window.__tidyMock.clashes) send("clash", { clashes: window.__tidyMock.clashes });
          const failed = grouping && window.__tidyMock.groupFail;
          send("done", { status: failed ? "failed_open" : "done", text: failed ? asked.text : tidied, runId: grouping ? "qa-run-2" : "qa-run", agent: "claude", agentName: "Claude Sonnet", modelLabel, firstWordMs: 300, totalMs: 1500 });
          over = true;
          ctl.close();
        };
        setTimeout(next, 300);
      }
    });
    return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
  };
  return true;
})()`;

/**
 * Compares two pictures of the box. The ink of each row and each column is added up, and the
 * two sums are slid over each other by up to 3 px: text that sits in the same place matches
 * best with no slide at all, whatever its colour.
 */
const COMPARE = `(async (a, b) => {
  const read = async (b64) => {
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d");
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    const rows = new Float64Array(bmp.height);
    const cols = new Float64Array(bmp.width);
    for (let y = 0; y < bmp.height; y += 1) for (let x = 0; x < bmp.width; x += 1) {
      const i = (y * bmp.width + x) * 4;
      const ink = Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]);
      rows[y] += ink;
      cols[x] += ink;
    }
    return { rows, cols, width: bmp.width, height: bmp.height, data: d };
  };
  const slide = (p, q) => {
    let best = { by: 0, match: -1 };
    for (let by = -3; by <= 3; by += 1) {
      let pq = 0, pp = 0, qq = 0;
      for (let i = 3; i < p.length - 3; i += 1) { pq += p[i] * q[i + by]; pp += p[i] * p[i]; qq += q[i + by] * q[i + by]; }
      const match = pq / Math.sqrt(pp * qq || 1);
      if (match > best.match) best = { by, match: Math.round(match * 10000) / 10000 };
    }
    return best;
  };
  const [one, two] = [await read(a), await read(b)];
  let changed = 0;
  if (one.data.length === two.data.length) for (let i = 0; i < one.data.length; i += 4) if (Math.abs(one.data[i] - two.data[i]) + Math.abs(one.data[i + 1] - two.data[i + 1]) + Math.abs(one.data[i + 2] - two.data[i + 2]) > 90) changed += 1;
  return { sameSize: one.width === two.width && one.height === two.height, down: slide(one.rows, two.rows), across: slide(one.cols, two.cols), changed, pixels: one.width * one.height };
})`;

/** Watches the composer on every frame from the press on: what it shows, and whether it moves. */
const WATCH = `(() => {
  const field = document.querySelector(${JSON.stringify(COMPOSER)});
  const w = window.__tidyWatch = { pressed: 0, dimmed: 0, words: 0, landed: 0, frames: [], heights: new Set(), fieldTops: new Set(), long: 0, on: true };
  let start = 0;
  const button = document.querySelector("[data-tidy-button]");
  button.addEventListener("pointerdown", () => { start = performance.now(); w.start = start; }, { once: true, capture: true });
  let last = 0;
  const tick = (now) => {
    if (!w.on) return;
    if (start) {
      const t = performance.now() - start;
      if (!w.pressed && button.dataset.active === "true") w.pressed = t;
      const stream = document.querySelector("[data-tidy-stream]");
      if (!w.dimmed && stream) w.dimmed = t;
      if (!w.words && window.__tidyMock.firstWordAt && stream && (stream.querySelector(".tidy-fresh") || matchMedia("(prefers-reduced-motion: reduce)").matches)) w.words = performance.now() - window.__tidyMock.firstWordAt;
      if (w.words && !w.landed) {
        if (last) w.frames.push(now - last);
        const r = field.getBoundingClientRect();
        w.heights.add(Math.round(r.height * 10) / 10);
        // The row under the box grows over --dur-list at the press; after that nothing moves.
        if (t > 400) w.fieldTops.add(Math.round(r.top * 10) / 10);
        if (!stream) w.landed = t;
      } else if (w.landed && t < w.landed + 500) {
        const r = field.getBoundingClientRect();
        w.heights.add(Math.round(r.height * 10) / 10);
        w.fieldTops.add(Math.round(r.top * 10) / 10);
      }
      last = now;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
})()`;

/** What the watcher saw, once the text has landed. */
const READ = `(() => { const w = window.__tidyWatch; w.on = false; const f = [...w.frames].sort((a, b) => a - b); return { pressed: w.pressed, dimmed: w.dimmed, words: w.words, frames: f.length, p50: f[f.length >> 1], p95: f[Math.floor(f.length * 0.95)], worst: f.at(-1), heights: [...w.heights], tops: [...w.fieldTops] }; })()`;

/** The scripted stream and the frame watcher, for the craft gate's `tidy-stream` check. */
export const TIDY_QA = { composer: COMPOSER, row: ROW, original: ORIGINAL, tidied: TIDIED, refs: REFS, questions: QUESTIONS, clashes: CLASHES, mock: MOCK, watch: WATCH, read: READ };

export default async function ({ page, base, assert, control, width, theme }) {
  const end = process.env.TIDY_QA_END ?? "done";
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);
  await page.evaluate(`(() => { sessionStorage.removeItem("luka-hub-composer-drafts-v1"); return true; })()`);
  // On a cold hub the first load can still be settling on Home when the click lands. On a
  // phone the thread is only on Home while it needs him: otherwise it is in the drawer.
  for (let tries = 0; ; tries += 1) {
    try {
      await page.clickText("Metronome click sound", 2500).catch(async () => {
        await page.click('button[aria-label="Open projects and threads"]');
        await page.clickText("Metronome click sound", 2500);
      });
      await page.waitFor(COMPOSER, 2500);
      break;
    } catch (err) {
      if (tries >= 3) throw err;
    }
  }
  // Reduce Motion: nothing streams. His text stays dimmed and the tidied text lands whole.
  const calm = await page.evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches`);

  const q = (expr) => page.evaluate(expr);
  const value = () => q(`document.querySelector(${JSON.stringify(COMPOSER)}).value`);
  const setComposer = async (text) => {
    await q(`(() => { const t = document.querySelector(${JSON.stringify(COMPOSER)}); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; set.call(t, ""); t.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    if (text) await page.type(COMPOSER, text);
  };
  const until = async (expr, what, ms = 8000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (await q(`Boolean(${expr})`)) return;
      await page.sleep(40);
    }
    assert.fail(`timed out waiting for ${what}`);
  };
  const rowText = () => q(`document.querySelector(${JSON.stringify(ROW)})?.innerText ?? ""`);
  const untilDone = () => until(`document.querySelector('${ROW}[data-phase="done"]')`, "the frame row");
  const press = () => page.click("[data-tidy-button]");
  /** A real click: the pointer goes down first, which is where the clock starts. */
  const realPress = async () => {
    const at = await q(`(() => { const r = document.querySelector("[data-tidy-button]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await page.mouseDown(at.x, at.y);
    await page.mouseUp(at.x, at.y);
  };
  const caret = () => q(`(() => { const t = document.querySelector(${JSON.stringify(COMPOSER)}); return [t.selectionStart, t.selectionEnd, document.activeElement === t]; })()`);

  await setComposer("");
  await control("the Tidy up button is there and asks for text first", async () => {
    const state = await q(`(() => { const b = document.querySelector('button[aria-label="Tidy up this prompt"]'); return b && { disabled: b.getAttribute("aria-disabled"), keys: b.getAttribute("aria-keyshortcuts") }; })()`);
    assert.deepEqual(state, { disabled: "true", keys: "Meta+Shift+U Control+Shift+U" });
    await press();
    await until(`/Write or dictate something first/.test(document.body.innerText)`, "the hint");
  });

  await setComposer(ORIGINAL);
  await control("a real failure keeps the text, says why and offers Retry", async () => {
    await press();
    await until(`document.querySelector('${ROW}[data-phase="failed"]')`, "the failure line", 20_000);
    assert.equal(await value(), ORIGINAL);
    assert.match(await rowText(), /Retry/);
  });
  if (end === "error") return;
  await page.click(`${ROW} button[aria-label="Dismiss"]`);
  await q(MOCK);

  await control("Esc while the words stream brings back the exact text and caret", async () => {
    await q(`document.querySelector(${JSON.stringify(COMPOSER)}).setSelectionRange(12, 12)`);
    const scrolledTo = await q(`document.querySelector(${JSON.stringify(COMPOSER)}).scrollTop`);
    await q("window.__tidyMock.stopAt = 12");
    await press();
    if (calm) {
      await until(`document.querySelector("[data-tidy-stream] .tidy-pending")`, "the dimmed box");
      await page.sleep(500);
      assert.equal(await q(`document.querySelector("[data-tidy-stream]").textContent`), ORIGINAL, "with Reduce Motion his own text stays until the end");
    } else {
      await until(`document.querySelector("[data-tidy-stream] .tidy-pending") && document.querySelector("[data-tidy-stream]").textContent.startsWith("The metronome")`, "the first words");
    }
    assert.match(await rowText(), /^Cleaning/);
    assert.equal(await value(), ORIGINAL, "the draft is untouched while the words stream");
    await page.type(COMPOSER, "xyz");
    assert.equal(await value(), ORIGINAL, "the field is read-only while the words stream");
    await page.press("Escape");
    await until(`!document.querySelector("${ROW.replaceAll('"', '\\"')}")`, "the row to close");
    assert.equal(await value(), ORIGINAL);
    assert.deepEqual(await caret(), [12, 12, true]);
    assert.equal(await q(`document.querySelector(${JSON.stringify(COMPOSER)}).scrollTop`), scrolledTo, "Esc must bring back the place the box was scrolled to");
    await q("window.__tidyMock.stopAt = 0");
  });

  await control("the streamed words sit exactly where the box's own text sits", async () => {
    const rect = () => q(`(() => { const r = document.querySelector(${JSON.stringify(COMPOSER)}).getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
    const shot = async () => (await page.capture(await rect())).toString("base64");
    const same = async (a, b, what, { exact }) => {
      const res = await q(`${COMPARE}(${JSON.stringify(a)}, ${JSON.stringify(b)})`);
      if (process.env.TIDY_QA_REPORT) fs.appendFileSync(process.env.TIDY_QA_REPORT, `${JSON.stringify({ width, theme, compare: what, ...res })}\n`);
      assert.ok(res.sameSize, `${what}: the box changed size`);
      assert.deepEqual([res.down.by, res.across.by], [0, 0], `${what}: the text shifted (${JSON.stringify(res)})`);
      assert.ok(res.down.match > 0.97 && res.across.match > 0.97, `${what}: the lines do not match (${JSON.stringify(res)})`);
      // Same colour on both sides. The last words are still their own spans, which Chrome
      // smooths a little differently (about 0.25% of the pixels); a changed line break is 5% or more.
      if (exact) assert.ok(res.changed < res.pixels * 0.01, `${what}: ${res.changed} of ${res.pixels} pixels differ`);
    };
    // The press: his own text, dimmed. Then the same box with the layer taken away.
    const before = await rect();
    await q(`document.querySelector(${JSON.stringify(COMPOSER)}).blur()`);
    await q("window.__tidyMock.hang = true");
    await press();
    await until(`document.querySelector("[data-tidy-stream]")`, "the dimmed box");
    await page.sleep(300);
    assert.equal((await rect()).height, before.height, "the box changed height at the press");
    const dimmed = await shot();
    // The box under the layer is not seen; the browser may have scrolled it to its caret.
    await q(`(() => { const layer = document.querySelector("[data-tidy-stream]"); const box = document.querySelector(${JSON.stringify(COMPOSER)}); box.scrollTop = layer.scrollTop; layer.style.visibility = "hidden"; box.classList.remove("tidy-under"); return true; })()`);
    const own = await shot();
    await q(`(() => { document.querySelector("[data-tidy-stream]").style.visibility = ""; document.querySelector(${JSON.stringify(COMPOSER)}).classList.add("tidy-under"); return true; })()`);
    await same(own, dimmed, "at the press", { exact: false });
    await page.press("Escape");
    await until(`!document.querySelector("${ROW.replaceAll('"', '\\"')}")`, "the row to close");
    await q("window.__tidyMock.hang = false");
    if (calm) return;
    // The landing: the last streamed frame, then the box with the tidied text in it.
    await q("window.__tidyMock.holdEnd = true");
    await press();
    await until(`document.querySelector("[data-tidy-stream]")?.textContent.trim() === ${JSON.stringify(TIDIED)}`, "every word");
    await page.sleep(300);
    const at = await rect();
    const last = await shot();
    await q("window.__tidyMock.holdEnd = false");
    await untilDone();
    await q(`document.querySelector(${JSON.stringify(COMPOSER)}).blur()`);
    await page.sleep(300);
    assert.deepEqual(await rect(), at, "the box moved when the text landed");
    await same(last, await shot(), "at the landing", { exact: true });
    await page.clickText("Undo");
    assert.equal(await value(), ORIGINAL);
  });

  // The two cases the main sample does not reach: a tidied text that needs more lines than
  // his own, and a text so long that the box scrolls inside.
  const rectOf = (sel) => q(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
  const landing = async (raw, tidied, what) => {
    await setComposer(raw);
    await q(`(() => { window.__tidyMock.text = ${JSON.stringify(tidied)}; window.__tidyMock.holdEnd = true; const field = document.querySelector(${JSON.stringify(COMPOSER)}); const seen = window.__tidySeen = { heights: [], scrolls: [], bottoms: new Set(), on: true }; const tick = () => { if (!seen.on) return; const r = field.getBoundingClientRect(); const h = Math.round(r.height * 10) / 10; if (seen.heights.at(-1) !== h) seen.heights.push(h); seen.bottoms.add(Math.round(r.bottom * 10) / 10); const s = document.querySelector("[data-tidy-stream]"); if (s && s.querySelector(".tidy-fresh")) { const top = Math.round(s.scrollTop); if (seen.scrolls.at(-1) !== top) seen.scrolls.push(top); } requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
    await page.sleep(450);
    await press();
    await until(`document.querySelector("[data-tidy-stream]")?.textContent.trim() === ${JSON.stringify(tidied)}`, `every word of the ${what} text`, 15_000);
    await page.sleep(300);
    const at = await rectOf(COMPOSER);
    const inner = await q(`document.querySelector("[data-tidy-stream]").scrollTop`);
    const last = (await page.capture(at)).toString("base64");
    await q("window.__tidyMock.holdEnd = false");
    await untilDone();
    await q(`document.querySelector(${JSON.stringify(COMPOSER)}).blur()`);
    await page.sleep(300);
    const seen = await q(`(() => { const s = window.__tidySeen; s.on = false; return { heights: s.heights, scrolls: s.scrolls, bottoms: [...s.bottoms] }; })()`);
    assert.deepEqual(await rectOf(COMPOSER), at, `${what}: the box moved when the text landed`);
    assert.equal(await q(`document.querySelector(${JSON.stringify(COMPOSER)}).scrollTop`), inner, `${what}: the text jumped inside the box when it landed`);
    const res = await q(`${COMPARE}(${JSON.stringify(last)}, ${JSON.stringify((await page.capture(at)).toString("base64"))})`);
    if (process.env.TIDY_QA_REPORT) fs.appendFileSync(process.env.TIDY_QA_REPORT, `${JSON.stringify({ width, theme, compare: `${what} text at the landing`, ...res, ...seen })}\n`);
    assert.deepEqual([res.sameSize, res.down.by, res.across.by], [true, 0, 0], `${what}: the text shifted at the landing (${JSON.stringify(res)})`);
    assert.ok(res.changed < res.pixels * 0.01, `${what}: ${res.changed} of ${res.pixels} pixels differ at the landing`);
    assert.deepEqual(seen.heights, [...seen.heights].sort((a, b) => a - b), `${what}: the box shrank on the way (${seen.heights.join(", ")})`);
    assert.deepEqual(seen.scrolls, [...seen.scrolls].sort((a, b) => a - b), `${what}: the words scrolled back on the way (${seen.scrolls.join(", ")})`);
    assert.equal(await value(), tidied);
    return { at, seen };
  };
  if (!calm) {
    await control("a tidied text with more lines grows the box as the words reach them, never at the landing", async () => {
      const { at, seen } = await landing(SHORT, SHORT_TIDIED, "taller");
      assert.ok(seen.heights.length > 1, `the box did not grow (${seen.heights.join(", ")})`);
      assert.equal(seen.scrolls.at(-1), 0, "the words scrolled inside a box that had room to grow");
      // Exactly the height the tidied text takes on its own, and all of it in view.
      const own = await q(`(() => { const t = document.querySelector(${JSON.stringify(COMPOSER)}); const held = t.style.minHeight; t.style.minHeight = ""; const h = t.getBoundingClientRect().height; t.style.minHeight = held; return { h, fits: t.scrollHeight <= t.clientHeight + 1 }; })()`);
      assert.ok(Math.abs(own.h - at.height) < 0.5 && own.fits, `the box is ${at.height} px, the text takes ${own.h} px`);
      await page.clickText("Undo");
      assert.equal(await value(), SHORT);
    });
    await control("a long text scrolls inside the box with the words and stays there when they land", async () => {
      const { seen } = await landing(LONG, LONG_TIDIED, "long");
      assert.equal(seen.heights.length, 1, `the box changed height (${seen.heights.join(", ")})`);
      assert.ok(seen.scrolls.at(-1) > 0, "the box did not follow the words");
      await page.clickText("Undo");
      assert.equal(await value(), LONG);
    });
    await q("window.__tidyMock.text = undefined");
    await setComposer(ORIGINAL);
  }

  if (end === "streaming") {
    await q("window.__tidyMock.stopAt = 26");
    await press();
    if (!calm) await until(`document.querySelector("[data-tidy-stream]")?.textContent.includes("woodblock sound. ")`, "half the words");
    await page.sleep(300);
    return;
  }

  await control("one press: pressed within 100 ms, words in place, nothing moves", async () => {
    await q(WATCH);
    await page.sleep(50);
    await realPress();
    await untilDone();
    await page.sleep(600);
    const w = await q(READ);
    w.row = await q(`(() => { const r = document.querySelector('${ROW}'); return { height: r.offsetHeight, chips: r.querySelector(".tidy-chips").offsetHeight, actions: r.querySelector(".tidy-actions").offsetHeight, coarse: matchMedia("(pointer: coarse)").matches }; })()`);
    if (process.env.TIDY_QA_REPORT) fs.appendFileSync(process.env.TIDY_QA_REPORT, `${JSON.stringify({ width, theme, ...w })}\n`);
    assert.ok(w.pressed > 0 && w.pressed <= 100, `pressed state after ${w.pressed} ms`);
    assert.ok(w.dimmed > 0 && w.dimmed <= 100, `box dimmed after ${w.dimmed} ms`);
    assert.equal(w.heights.length, 1, `the box changed height: ${w.heights.join(", ")}`);
    assert.equal(w.tops.length, 1, `the box moved: ${w.tops.join(", ")}`);
    assert.equal(await value(), TIDIED);
    assert.deepEqual((await caret()).slice(0, 2), [TIDIED.length, TIDIED.length]);
  });

  await control("the frame row: the kind, what the guard found, one announcement", async () => {
    const text = await rowText();
    assert.match(text, /Plan · solid/);
    assert.match(text, /Dropped “never”\s+Restore/);
    // What does not fit on the line folds into "+N"; nothing is cut in half.
    assert.ok(/New path src\/audio\/songs\.ts/.test(text) || /\+1/.test(text), text);
    const cut = await q(`(() => { const line = document.querySelector("[data-tidy-chips]").getBoundingClientRect(); return [...document.querySelectorAll("[data-tidy-chips] button")].filter((b) => b.getBoundingClientRect().right > line.right + 1).length; })()`);
    assert.equal(cut, 0, "a chip is cut off at the end of the line");
    assert.ok(await q(`[...document.querySelectorAll('[aria-live="polite"]')].some((n) => n.textContent.trim() === "Tidied. 2 things to check.")`));
    const small = await q(`[...document.querySelectorAll('${ROW} .tidy-chip')].filter((b) => matchMedia("(pointer: coarse)").matches && parseFloat(getComputedStyle(b, "::after").height) < 44).length`);
    assert.equal(small, 0, "a chip's hit area is under 44 px");
  });

  await control("Restore puts his sentence back where it was", async () => {
    await page.click('[data-tidy-guard="negation"]');
    const now = await value();
    assert.ok(now.includes(NEVER.sentence) && !now.includes(NEVER.replaces));
    assert.equal(await q(`document.querySelectorAll('[data-tidy-guard="negation"]').length`), 0);
  });

  await control("Original and Tidied are one tap apart, edits survive, Esc goes back to his own", async () => {
    await page.type(COMPOSER, " Thanks.");
    await page.click('[aria-label="Which version is in the box"] button:first-child');
    assert.equal(await value(), ORIGINAL);
    await page.click('[aria-label="Which version is in the box"] button:last-child');
    assert.ok((await value()).endsWith("Thanks."), "the edit to the tidied text should survive");
    await page.press("Escape");
    assert.equal(await value(), ORIGINAL);
    if (end === "original") return;
    await page.click('[aria-label="Which version is in the box"] button:last-child');
  });
  if (end === "original") return;

  await control("a new kind changes the frame text in code, with no call", async () => {
    await page.click("[data-tidy-kind]");
    await until(`document.querySelector("[data-tidy-frame-menu]")`, "the kind menu");
    assert.match(await q(`document.querySelector("[data-tidy-frame-text]").innerText`), /Don't edit any files yet\. Research first/);
    await page.clickText("Findings, no edits");
    assert.match(await q(`document.querySelector("[data-tidy-frame-text]").innerText`), /Report findings with file:line references/);
    assert.match(await q(`document.querySelector("[data-tidy-kind]").innerText`), /Review · solid/);
    if (end === "frame") return;
    await page.press("Escape");
    await until(`!document.querySelector("[data-tidy-frame-menu]")`, "the kind menu to close");
    assert.notEqual(await value(), ORIGINAL, "Esc closed the menu only");
  });
  if (end === "frame") return;

  await control("Show changes strikes the removed words through", async () => {
    await page.click("[data-tidy-changes]");
    await until(`document.querySelector("[data-tidy-changes-view] del")`, "the changes");
    const view = await q(`(() => { const v = document.querySelector("[data-tidy-changes-view]"); const d = v.querySelector("del"); return { text: d.textContent.trim(), line: getComputedStyle(d).textDecorationLine, head: v.innerText.split("\\n").slice(0, 2).join(" ") }; })()`);
    assert.equal(view.line, "line-through");
    assert.match(view.head, /Changes .*removed/);
    if (end === "changes") return;
    await page.press("Escape");
    await until(`!document.querySelector("[data-tidy-changes-view]")`, "the changes to close");
  });
  if (end === "changes") return;

  await control("Undo restores the exact original and says so in the log", async () => {
    await page.clickText("Undo");
    assert.equal(await value(), ORIGINAL);
    assert.equal(await q(`document.querySelectorAll('${ROW}').length`), 0);
    const outcomes = await q("window.__tidyMock.outcomes");
    assert.equal(outcomes.at(-1).outcome, "undone");
    assert.deepEqual(outcomes.at(-1).detail.restored, ["negation"]);
  });

  // Grounding (slice 3). The custom text is the same tidied note, so the guard says nothing
  // and only the references wait for a tap.
  const rowHeight = () => q(`document.querySelector('${ROW}').offsetHeight`);
  const has = (selector) => q(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  // Only with a menu open: Esc on the bare row puts his original back.
  const closeMenus = async () => {
    await page.sleep(150);
    if (await has("[data-radix-popper-content-wrapper]")) await page.press("Escape");
  };
  /** A chip is on the line or in "+N", as the width allows. */
  const reach = async (selector) => {
    if (await has(`[data-tidy-chips] ${selector}`)) return `[data-tidy-chips] ${selector}`;
    if (!(await has(selector))) await page.click("[data-tidy-more]");
    await until(`document.querySelector(${JSON.stringify(selector)})`, `${selector} in "+N"`);
    return selector;
  };
  const sentText = async () => {
    await page.click("[data-tidy-kind]");
    await until(`document.querySelector("[data-tidy-frame-menu]")`, "the kind menu");
    const text = await q(`document.querySelector("[data-tidy-frame-text]").innerText`);
    await page.press("Escape");
    await until(`!document.querySelector("[data-tidy-frame-menu]")`, "the kind menu to close");
    return text;
  };
  await setComposer(ORIGINAL);
  await q(`(() => { window.__tidyMock.refs = ${JSON.stringify(REFS)}; window.__tidyMock.text = ${JSON.stringify(TIDIED)}; return true; })()`);

  await control("a file he named is a chip while the words stream, in the row's own line", async () => {
    await q("window.__tidyMock.stopAt = 12");
    await press();
    await until(`document.querySelector("[data-tidy-named] [data-tidy-ref]")`, "the named file");
    assert.match(await rowText(), /ADR 0007/);
    const streaming = await rowHeight();
    await page.press("Escape");
    await until(`!document.querySelector("${ROW.replaceAll('"', '\\"')}")`, "the row to close");
    await q("window.__tidyMock.stopAt = 0");
    await press();
    await untilDone();
    await page.sleep(500);
    assert.equal(await rowHeight(), streaming, "the row changed height between streaming and done");
    await page.clickText("Undo");
  });
  if (end === "refs-streaming") {
    await q("window.__tidyMock.stopAt = 26");
    await press();
    if (!calm) await until(`document.querySelector("[data-tidy-stream]")?.textContent.includes("woodblock sound. ")`, "half the words");
    await page.sleep(300);
    return;
  }

  await control("reference chips arrive with the text and nothing moves", async () => {
    await q(WATCH);
    await page.sleep(50);
    await realPress();
    await untilDone();
    await page.sleep(600);
    const w = await q(READ);
    assert.equal(w.heights.length, 1, `the box changed height: ${w.heights.join(", ")}`);
    assert.equal(w.tops.length, 1, `the box moved: ${w.tops.join(", ")}`);
    const line = await q(`(() => { const line = document.querySelector("[data-tidy-chips]"); const edge = line.getBoundingClientRect().right; const buttons = [...line.querySelectorAll("button")]; return { cut: buttons.filter((b) => b.getBoundingClientRect().right > edge + 1).length, waiting: line.querySelectorAll('.tidy-chip[data-tone="attention"]:not([data-tidy-kind]):not([data-tidy-more])').length, small: buttons.filter((b) => matchMedia("(pointer: coarse)").matches && parseFloat(getComputedStyle(b, "::after").height) < 44).length, icons: buttons.filter((b) => !b.querySelector("svg") && !b.hasAttribute("data-tidy-more")).length }; })()`);
    assert.deepEqual([line.cut, line.small, line.icons], [0, 0, 0], `a chip is cut off, has a small hit area or no icon (${JSON.stringify(line)})`);
    assert.ok(line.waiting <= 3, `${line.waiting} chips want a tap`);
    assert.ok(await q(`[...document.querySelectorAll('[aria-live="polite"]')].some((n) => n.textContent.trim() === "Tidied. 2 things to check.")`));
  });
  if (end === "refs") return;

  await control('"Which one?" offers both files and his pick is sent', async () => {
    await page.click(await reach("[data-tidy-choice], [data-tidy-option]"));
    await until(`document.querySelector('[data-tidy-option="docs/audio/click.md"]')`, "the two candidates");
    if (end === "refs-which") return;
    await page.click('[data-tidy-option="docs/audio/click.md"]');
    await closeMenus();
    assert.match(await sentText(), /docs\/audio\/click\.md \(Click loudness\)/);
  });
  if (end === "refs-which") return;

  await control("a replaced record says what replaced it, and adds the newer one", async () => {
    assert.ok(!(await sentText()).includes("0003-tempo-slider"), "a replaced record must not be sent");
    await page.click((await has("[data-tidy-superseded]")) ? "[data-tidy-superseded]" : "[data-tidy-more]");
    await until(`/Replaced by ADR 0009/.test(document.body.innerText)`, "what replaced it");
    await page.clickText("Add ADR 0009");
    await closeMenus();
    assert.match(await sentText(), /0009-tempo-range/);
  });

  await control("the x leaves a reference out", async () => {
    await page.click(await reach(`[data-tidy-ref="${CLICK.path}"]`));
    await closeMenus();
    const text = await sentText();
    assert.ok(!text.includes("0007-click-sound"), text);
    assert.match(text, /<references>/);
    assert.match(text, /0009-tempo-range/);
    await page.clickText("Undo");
    assert.equal(await value(), ORIGINAL);
  });
  await q("(() => { window.__tidyMock.refs = undefined; window.__tidyMock.text = undefined; return true; })()");

  /* ---------- Question chips (slice 4) ---------- */
  const chips = () => q(`(() => { const line = document.querySelector("[data-tidy-chips]"); const edge = line.getBoundingClientRect().right; const buttons = [...line.querySelectorAll("button")]; return { cut: buttons.filter((b) => b.getBoundingClientRect().right > edge + 1).length, waiting: line.querySelectorAll('.tidy-chip[data-tidy-question]:not([data-answered]), .tidy-chip[data-tone="attention"]:not([data-tidy-kind]):not([data-tidy-more])').length, small: buttons.filter((b) => matchMedia("(pointer: coarse)").matches && parseFloat(getComputedStyle(b, "::after").height) < 44).length, icons: buttons.filter((b) => !b.querySelector("svg") && !b.hasAttribute("data-tidy-more")).length, more: Boolean(line.querySelector("[data-tidy-more]")), amberMore: Boolean(line.querySelector('[data-tidy-more][data-tone="attention"]')) }; })()`);
  /** Its own menu when the chip is on the line, its part of "+N" when it folded. */
  const openQuestion = async (id) => {
    await closeMenus();
    const chip = `[data-tidy-chips] [data-tidy-question="${id}"]`;
    await page.click((await has(chip)) ? chip : "[data-tidy-more]");
    await until(`document.querySelector('[data-tidy-options="${id}"]')`, `the options of ${id}`);
    await page.sleep(150);
  };
  /** Taps a button for that question in the open menu and waits for the menu to go. */
  const answer = async (id, selector) => {
    const own = `[data-tidy-options="${id}"] ${selector}`;
    await page.click((await has(own)) ? own : `[data-radix-popper-content-wrapper] ${selector}`);
    await page.sleep(150);
    await closeMenus();
  };
  await setComposer(ORIGINAL);
  await q(`(() => { window.__tidyMock.questions = ${JSON.stringify(QUESTIONS)}; window.__tidyMock.text = ${JSON.stringify(TIDIED)}; return true; })()`);

  await control("question chips arrive in the row's own line: three at most, nothing moves, Send stays open", async () => {
    await q(WATCH);
    await page.sleep(50);
    await realPress();
    await untilDone();
    await page.sleep(600);
    const w = await q(READ);
    const cut = await q(`[...document.querySelectorAll('[data-tidy-chips] [data-tidy-question] span:nth-of-type(2)')].filter((s) => s.scrollWidth > s.clientWidth).map((s) => s.textContent)`);
    assert.deepEqual(cut, [], "a short default is cut off in its chip");
    assert.equal(w.heights.length, 1, `the box changed height: ${w.heights.join(", ")}`);
    assert.equal(w.tops.length, 1, `the box moved: ${w.tops.join(", ")}`);
    const line = await chips();
    assert.deepEqual([line.cut, line.small, line.icons, line.amberMore], [0, 0, 0, false], `a chip is cut off, has a small hit area or no icon, or a question turned "+N" amber (${JSON.stringify(line)})`);
    assert.ok(line.waiting >= 1 && line.waiting <= 3, `${line.waiting} chips want a tap`);
    // The first question shows what is asked and what the model assumed.
    assert.match(await q(`document.querySelector('[data-tidy-question="q1"]').innerText`), /How much louder[\s\S]*About/);
    assert.ok(await q(`[...document.querySelectorAll('[aria-live="polite"]')].some((n) => n.textContent.trim() === "Tidied. 3 things to check.")`));
    assert.equal(await q(`document.querySelector('button[aria-label="Send message"]').disabled`), false, "a question blocked Send");
    const open = await sentText();
    assert.ok(!open.includes("<decided>"), open);
    assert.match(open, /<open>\s*Ask me before acting on these:[\s\S]*How much louder on phone\? \(About 20% or About 40%\)/);
  });
  if (end === "questions") return;

  await control("a tap picks another option, and it goes under Decided", async () => {
    const height = await rowHeight();
    await openQuestion("q1");
    assert.match(await q(`document.querySelector('[data-tidy-options="q1"] [data-tidy-answer="0"]').innerText`), /About 20%[\s\S]*Default/);
    if (end === "questions-menu") return;
    await answer("q1", '[data-tidy-answer="1"]');
    assert.equal(await rowHeight(), height, "the row changed height after an answer");
    assert.match(await q(`document.querySelector('[data-tidy-chips] [data-tidy-question="q1"][data-answered]')?.innerText ?? ""`), /About 40%/, "his answer left the line");
    const text = await sentText();
    assert.match(text, /<decided>\s*- How much louder on phone\? About 40%/);
    assert.ok(!/<open>[\s\S]*How much louder/.test(text), "an answered question is still open");
  });
  if (end === "questions-menu") return;

  await control("Use defaults takes the rest, and an answer can be taken back or the question left out", async () => {
    await openQuestion("q2");
    await answer("q2", "[data-tidy-defaults]");
    let text = await sentText();
    assert.match(text, /Which speakers to check\? Both/);
    assert.match(text, /Change the slider too\? Leave it/);
    assert.ok(!text.includes("<open>"), text);
    await openQuestion("q2");
    await answer("q2", "[data-tidy-reopen]");
    text = await sentText();
    assert.match(text, /<open>[\s\S]*Which speakers to check\?/);
    await openQuestion("q3");
    await answer("q3", "[data-tidy-unask]");
    text = await sentText();
    assert.ok(!text.includes("Change the slider"), text);
    assert.equal(await value(), TIDIED, "a question never changes his words");
    await page.clickText("Undo");
    assert.equal(await value(), ORIGINAL);
    const detail = (await q("window.__tidyMock.outcomes")).at(-1).detail;
    assert.deepEqual(detail.questions, { shown: 3, answered: 1, dropped: 1, open: 1 });
  });
  await q("(() => { window.__tidyMock.questions = undefined; window.__tidyMock.text = undefined; return true; })()");

  /* ---------- A clash with a decision (slice 5) ---------- */
  const withClash = async (questions) => {
    await setComposer(ORIGINAL);
    await q(`(() => { window.__tidyMock.clashes = ${JSON.stringify(CLASHES)}; window.__tidyMock.questions = ${JSON.stringify(questions)}; window.__tidyMock.text = ${JSON.stringify(TIDIED)}; return true; })()`);
  };
  const openClash = async () => {
    await page.click((await has("[data-tidy-chips] [data-tidy-clash]")) ? "[data-tidy-chips] [data-tidy-clash]" : "[data-tidy-more]");
    await until(`document.querySelector("[data-tidy-clash-detail]")`, "the request and the decision");
    await page.sleep(150);
  };
  await withClash(QUESTIONS);
  await control("a clash is one amber chip before the questions; nothing moves and none of it is sent", async () => {
    await q(WATCH);
    await page.sleep(50);
    await realPress();
    await untilDone();
    await page.sleep(600);
    const w = await q(READ);
    assert.equal(w.heights.length, 1, `the box changed height: ${w.heights.join(", ")}`);
    assert.equal(w.tops.length, 1, `the box moved: ${w.tops.join(", ")}`);
    const line = await chips();
    assert.deepEqual([line.cut, line.small, line.icons], [0, 0, 0], JSON.stringify(line));
    assert.ok(line.waiting >= 1 && line.waiting <= 3, `${line.waiting} chips want a tap`);
    const first = await q(`(() => { const c = [...document.querySelectorAll("[data-tidy-chips] [data-chip-id]")][0]; return { id: c?.dataset.chipId, tone: c?.dataset.tone, text: c?.innerText.trim() }; })()`);
    assert.deepEqual(first, { id: "c1", tone: "attention", text: "Unclear: ADR 0005" });
    assert.ok(await q(`[...document.querySelectorAll('[aria-live="polite"]')].some((n) => n.textContent.trim() === "Tidied. 4 things to check.")`));
    assert.equal(await q(`document.querySelector('button[aria-label="Send message"]').disabled`), false, "a clash blocked Send");
    assert.equal(await value(), TIDIED, "a clash never changes his words");
    const text = await sentText();
    assert.ok(!/0005|woodblock|Unclear/i.test(text), `a clash he has not touched is in what gets sent: ${text}`);
  });
  if (end === "clash") return;
  await control("its menu shows what he asks and what was decided; Dismiss closes it for good", async () => {
    const height = await rowHeight();
    await openClash();
    const detail = await q(`(() => { const d = document.querySelector("[data-tidy-clash-detail]"); const coarse = matchMedia("(pointer: coarse)").matches; return { text: d.innerText, small: [...d.querySelectorAll("button")].filter((b) => coarse && Math.max(b.offsetHeight, parseFloat(getComputedStyle(b, "::after").height) || 0) < 44).length, stays: [...d.querySelectorAll("button")].every((b) => b.hasAttribute("data-keeps-typing")) }; })()`);
    assert.match(detail.text, /This may go against ADR 0005[\s\S]*You ask[\s\S]*keep the woodblock sound[\s\S]*Decided[\s\S]*The woodblock sound goes/);
    assert.deepEqual([detail.small, detail.stays], [0, true]);
    if (end === "clash-menu") return;
    await page.click("[data-tidy-clash-dismiss]");
    await closeMenus();
    assert.equal(await has("[data-tidy-clash]"), false, "the chip stayed after Dismiss");
    assert.equal(await rowHeight(), height, "the row changed height after Dismiss");
    assert.ok(!/0005/.test(await sentText()));
    await page.clickText("Undo");
    assert.equal(await value(), ORIGINAL);
    assert.deepEqual((await q("window.__tidyMock.outcomes")).at(-1).detail.clashes, { shown: 1, dismissed: 1, added: 0 });
  });
  if (end === "clash-menu") return;
  await withClash([]);
  await control("his tap sends the record along as a reference, never the warning", async () => {
    await press();
    await untilDone();
    await page.sleep(500);
    await openClash();
    await page.click("[data-tidy-clash-add]");
    await closeMenus();
    assert.equal(await has("[data-tidy-clash]"), false);
    const text = await sentText();
    assert.match(text, /<references>\s*- docs\/adr\/0005-woodblock-retired\.md/);
    assert.ok(!/knock at the door|Unclear/.test(text), text);
    await page.clickText("Undo");
    assert.deepEqual((await q("window.__tidyMock.outcomes")).at(-1).detail.clashes, { shown: 1, dismissed: 0, added: 1 });
  });
  await q("(() => { window.__tidyMock.clashes = undefined; window.__tidyMock.questions = undefined; window.__tidyMock.text = undefined; return true; })()");

  /* ---------- Restructure (slice 4) ---------- */
  const which = '[aria-label="Which version is in the box"]';
  const version = async (name) => {
    await page.click(`${which} button:nth-child(${["Original", "Tidied", "Grouped"].indexOf(name) + 1})`);
    await page.sleep(80);
  };
  const restructure = async () => page.click(await reach("[data-tidy-restructure]"));
  await setComposer(SHORT);
  await control("Restructure is not offered on a short note", async () => {
    await q(`(() => { window.__tidyMock.text = ${JSON.stringify(SHORT_TIDIED)}; return true; })()`);
    await press();
    await untilDone();
    await page.sleep(400);
    assert.equal(await has("[data-tidy-restructure]"), false);
    await page.clickText("Undo");
  });

  await setComposer(LONG);
  await q(`(() => { window.__tidyMock.text = ${JSON.stringify(LONG_TIDIED)}; return true; })()`);
  await control("a long note offers Restructure; Esc while it streams keeps the tidied text", async () => {
    await press();
    await untilDone();
    await page.sleep(500);
    assert.equal(await has("[data-tidy-restructure]"), true, "no Restructure chip on a long note");
    const line = await chips();
    assert.deepEqual([line.cut, line.small, line.icons], [0, 0, 0], JSON.stringify(line));
    if (end === "restructure") return;
    const height = await rowHeight();
    await q("window.__tidyMock.stopAt = 12");
    await restructure();
    await until(`document.querySelector('${ROW}[data-phase="streaming"]')`, "the second stream");
    assert.match(await rowText(), /^Restructuring/);
    assert.equal(await rowHeight(), height, "the row changed height while restructuring");
    assert.equal(await value(), LONG_TIDIED, "the draft is untouched while the groups stream");
    const asked = (await q("window.__tidyMock.requests")).at(-1);
    assert.deepEqual([asked.mode, asked.text, asked.source], ["restructure", LONG_TIDIED, LONG]);
    if (end === "restructuring") return;
    await page.press("Escape");
    await untilDone();
    assert.equal(await value(), LONG_TIDIED);
    await q("window.__tidyMock.stopAt = 0");
  });
  if (end === "restructure" || end === "restructuring") return;

  await control("a Restructure that fails says so, keeps the text and offers it again", async () => {
    await q("window.__tidyMock.groupFail = true");
    await restructure();
    await until(`/Restructure failed|Retry restructure/.test(document.body.innerText) || document.querySelector('[data-tidy-more][data-tone="attention"]')`, "the failure");
    assert.equal(await value(), LONG_TIDIED);
    await q("window.__tidyMock.groupFail = false");
  });

  await control("Restructure lands as a third version; all three keep their edits", async () => {
    const height = await rowHeight();
    await restructure();
    await until(`document.querySelector('${ROW}[data-phase="done"] ${which} button:nth-child(3)')`, "the Grouped switch");
    await page.sleep(500);
    assert.equal(await value(), GROUPED);
    assert.equal(await rowHeight(), height, "the row changed height with a third version");
    const fits = await q(`(() => { const row = document.querySelector('${ROW} .tidy-actions'); const edge = row.getBoundingClientRect().right; return { cut: [...row.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().right > edge + 1 || b.scrollWidth > b.clientWidth + 1).length, over: row.scrollWidth > row.clientWidth + 1 }; })()`);
    assert.deepEqual(fits, { cut: 0, over: false }, "the three-way switch does not fit the line");
    assert.ok(await q(`[...document.querySelectorAll('[aria-live="polite"]')].some((n) => n.textContent.trim() === "Restructured.")`));
    if (end === "grouped") return;
    await page.type(COMPOSER, " Thanks.");
    await version("Original");
    assert.equal(await value(), LONG);
    await version("Tidied");
    assert.equal(await value(), LONG_TIDIED);
    await version("Grouped");
    assert.equal(await value(), `${GROUPED} Thanks.`);
    await page.press("Escape");
    assert.equal(await value(), LONG, "Esc goes back to his own words");
    await version("Grouped");
    await page.clickText("Undo");
    assert.equal(await value(), LONG);
    const detail = (await q("window.__tidyMock.outcomes")).at(-1).detail;
    assert.deepEqual(detail.restructured, { runId: "qa-run-2", sent: true });
  });
  if (end === "grouped") return;
  await q("(() => { window.__tidyMock.text = undefined; return true; })()");
  await setComposer(ORIGINAL);

  await press();
  await untilDone();
  await page.sleep(500);
  if (end !== "sent") return;

  await control("Send carries the kind, and the thread shows his words with the frame behind them", async () => {
    await page.click('button[aria-label="Send message"]');
    await until(`document.querySelector("[data-sent-frame]")`, "the sent message");
    const chat = (await q("window.__tidyMock.chats")).at(-1);
    assert.equal(chat.prompt, TIDIED);
    assert.deepEqual(chat.tidyFrame, { kind: "plan", ambition: "solid" });
    await page.click("[data-sent-frame] button");
    assert.match(await q(`document.querySelector("[data-sent-frame]").innerText`), /Don't edit any files yet/);
    assert.equal((await q("window.__tidyMock.outcomes")).at(-1).outcome, "sent_as_is");
  });

  await control("Send carries his answers and the open ids, never the lines", async () => {
    await page.sleep(1500);
    await setComposer(ORIGINAL);
    await q(`(() => { window.__tidyMock.questions = ${JSON.stringify(QUESTIONS)}; window.__tidyMock.text = ${JSON.stringify(TIDIED)}; return true; })()`);
    await press();
    await untilDone();
    await page.sleep(400);
    await openQuestion("q1");
    await answer("q1", '[data-tidy-answer="1"]');
    await page.click('button[aria-label="Send message"]');
    await until(`document.querySelectorAll("[data-sent-frame]").length >= 2`, "the second sent message");
    const chat = (await q("window.__tidyMock.chats")).at(-1);
    assert.deepEqual(chat.tidyFrame, { kind: "plan", ambition: "solid", run: "qa-run", answers: { q1: 1 }, open: ["q2", "q3"] });
    await q("(() => { window.__tidyMock.questions = undefined; window.__tidyMock.text = undefined; return true; })()");
  });

  await control("Send carries the references, and the hub keeps only files it knows", async () => {
    await page.sleep(1500);
    await setComposer(ORIGINAL);
    await q(`(() => { window.__tidyMock.refs = ${JSON.stringify(REFS)}; return true; })()`);
    await press();
    await untilDone();
    await page.sleep(400);
    await page.click('button[aria-label="Send message"]');
    await until(`document.querySelectorAll("[data-sent-frame]").length >= 3`, "the third sent message");
    const chat = (await q("window.__tidyMock.chats")).at(-1);
    assert.deepEqual(chat.tidyFrame.refs, ["docs/adr/0007-click-sound.md", "src/audio/songs.ts"]);
    // These files are not in the QA project, so the hub itself writes none of them in.
    await q(`[...document.querySelectorAll("[data-sent-frame] button")].at(-1).click()`);
    const block = `[...document.querySelectorAll("[data-sent-frame]")].at(-1).innerText`;
    await until(`/Don't edit any files yet/.test(${block}) && !/0007-click-sound/.test(${block})`, "the hub's own frame");
  });
}
