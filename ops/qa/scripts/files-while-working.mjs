/* global console */
/**
 * The files of a running reply stand in one row, and move into the reply at its end (ADR 0082 slice 05).
 *
 *   HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake \
 *     --script ops/qa/scripts/files-while-working.mjs --widths 1440 --themes light,dark [--record DIR] [--reduced-motion]
 *
 * One process for each width can run at the same time. The page notes every frame of its turns:
 * one that ends, one that is stopped and one that fails. A second window opens in the middle of the
 * first, reloads and loses its connection, and must end with the same page.
 */
const FIELD = 'textarea[aria-label="Message"]';
const LAST = `[...document.querySelectorAll("article[data-message-id]")].at(-1)`;
const FILES = ["comparison.md", "home/dusk.png", "home/lagoon.png", "page.html", "steps/sketch.png"];

/**
 * Notes a frame whenever it differs from the one before. The thread corrects its place in a resize
 * observer, after every animation frame callback and before the paint. So this looks in one too,
 * made anew in each frame to be the last.
 */
const WATCH = `window.__frames = [];
const probe = document.createElement("i");
probe.style.cssText = "position:fixed;width:1px;height:1px;pointer-events:none";
(function look() {
  if (document.body && !probe.isConnected) document.body.append(probe);
  const last = new ResizeObserver(() => { last.disconnect(); note(); });
  last.observe(probe);
  requestAnimationFrame(look);
})();
function note() {
  const reply = ${LAST};
  if (reply && window.__watch) {
    const row = reply.querySelector("[data-files-live]");
    const base = row?.getBoundingClientRect();
    const strip = row?.firstElementChild.scrollLeft ?? 0;
    const at = (el) => { const r = el.getBoundingClientRect(); return [r.left - base.left + strip, r.width, r.height].map((v) => Math.round(v * 2) / 2).join(" "); };
    const placed = [...reply.querySelectorAll(".file-figure:not([data-files-live]) [data-file-tile]")];
    const words = [...reply.querySelectorAll(".md-stream > *")];
    const line = window.__line?.isConnected ? window.__line : null;
    const frame = {
      row: row ? { height: base.height, said: row.getAttribute("aria-label"), boxes: [...row.querySelectorAll("figure")].map((f) => [f.lastChild.textContent, at(f.firstChild), f.firstChild.tagName].join("|")) } : null,
      inRow: row ? [...row.querySelectorAll("[data-file-tile]")].map((t) => t.dataset.fileTile) : [],
      flying: [...reply.querySelectorAll("[data-file-flight]")].map((t) => t.dataset.fileFlight),
      placed: placed.map((t) => t.dataset.fileTile),
      seen: placed.filter((t) => getComputedStyle(t).opacity !== "0").map((t) => t.dataset.fileTile),
      line: line ? Math.round(line.getBoundingClientRect().top * 10) / 10 : null,
      wide: document.documentElement.scrollWidth > innerWidth
    };
    const key = JSON.stringify(frame);
    if (key !== window.__lastFrame) window.__frames.push({ ...frame, at: Math.round(performance.now()) });
    window.__lastFrame = key;
  }
}`;

/** What a finished reply is, from its first word or file on. The card of a failed run above it has a height of its own. */
const PAGE = `(() => {
  const parts = [...${LAST}.querySelectorAll(".md-stream > *, .file-figure, [data-file-tile], [data-files-line], [data-files-live]")];
  const top = parts[0]?.getBoundingClientRect().top;
  return parts.map((el) => {
    const r = el.getBoundingClientRect();
    return [el.dataset.fileTile ?? el.className ?? el.tagName, el.textContent, Math.round(r.top - top), Math.round(r.width), Math.round(r.height)].join(" ");
  });
})()`;
const ROW = `(() => { const row = ${LAST}?.querySelector("[data-files-live]"); return row ? [row.getAttribute("aria-label"), ...[...row.querySelectorAll("figure")].map((f) => [f.innerText, f.firstChild.tagName, f.firstChild.offsetLeft].join(" "))].join(" / ") : null; })()`;

export default async function filesWhileWorking({ page, base, width, theme, assert, control, record, openDevice, shot }) {
  const at = `${width}-${theme}`;
  const phone = width < 900;
  const still = await page.evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
  await page.addInitScript(WATCH);
  const until = async (expression, what, on = page, ms = 25_000) => {
    const end = Date.now() + ms;
    while (!(await on.evaluate(`Boolean(${expression})`))) {
      assert.ok(Date.now() < end, `timed out: ${what}`);
      await page.sleep(40);
    }
  };
  const openThread = async (on, url = base) => {
    await on.goto(`${url}/`);
    await on.waitFor("#root > *");
    await on.sleep(600);
    if (await on.evaluate(`document.querySelector("header")?.innerText.includes("Metronome click sound") ?? false`)) return;
    if (phone) {
      await on.click('button[aria-label="Open projects and threads"]');
      await on.sleep(300);
    }
    await on.clickText("Metronome click sound");
    await on.waitFor(FIELD);
    await on.sleep(300);
  };
  const send = async (ending) => {
    const before = await page.evaluate(`document.querySelectorAll("article[data-message-id]").length`);
    await page.evaluate(`(window.__frames = [], window.__line = null, window.__watch = false, true)`);
    await page.type(FIELD, `qa-files-while-working ${ending}`);
    await page.press("Enter");
    await until(`document.querySelectorAll("article[data-message-id]").length > ${before} && ${LAST}.querySelector(".md-stream")?.innerText.includes("Three")`, "the reply starts");
    await page.evaluate(`(window.__watch = true)`);
  };
  /** The last words are there. From now on their line is watched. */
  const lastWords = async (on = page) => {
    await until(`${LAST}.innerText.includes("keep Dusk for the")`, "the last words", on);
    await page.sleep(500);
    await on.evaluate(`(window.__line = [...${LAST}.querySelectorAll("p")].at(-1), true)`);
  };
  /** A reader who went up a little reads the top line of the window. That one is watched. */
  const scrollUp = async (by) => {
    await page.wheel(width / 2, 300, -by);
    await page.sleep(500);
    await page.evaluate(`(() => {
      const top = document.querySelector(".thread-scroller").getBoundingClientRect().top;
      window.__line = [...document.querySelectorAll("article p, article[data-user-prompt], [data-user-prompt]")].find((el) => el.getBoundingClientRect().top >= top);
      window.__frames = []; window.__lastFrame = "";
      return true;
    })()`);
    await page.sleep(100);
  };
  const ended = `!${LAST}.querySelector("[data-files-live], .file-flight") && !document.querySelector('button[aria-label^="Stop"]')`;
  const frames = (on = page) => on.evaluate(`window.__frames`);
  const problems = (all) => {
    const found = [];
    const rows = all.filter((f) => f.row);
    if (new Set(rows.map((f) => f.row.height)).size !== 1) found.push(`the row has several heights: ${[...new Set(rows.map((f) => f.row.height))]}`);
    // A box stays where it is once it is there. At the end one that was never finished may go.
    const place = new Map();
    for (const { row } of rows) for (const box of row.boxes) {
      const [name, where] = box.split("|");
      if (name.trim() && place.has(name) && place.get(name) !== where) found.push(`${name} moved from ${place.get(name)} to ${where}`);
      place.set(name, where);
    }
    let ready = new Set();
    for (const frame of all) {
      const shown = [...frame.inRow, ...frame.flying, ...frame.seen];
      if (new Set(shown).size !== shown.length) found.push(`twice at ${frame.at}: ${shown}`);
      for (const file of ready) if (!shown.includes(file) && (frame.row || frame.placed.includes(file))) found.push(`${file} is nowhere at ${frame.at}`);
      ready = new Set(shown);
      if (frame.wide) found.push("the page got wider than the window");
    }
    return found;
  };
  const lineMoved = (all) => {
    const tops = all.map((f) => f.line).filter((top) => top !== null);
    assert.ok(tops.length > 1, "the line was watched");
    return Math.max(...tops) - Math.min(...tops);
  };
  /** The names a box had, from its first frame to its last. */
  const said = (all) => [...new Set(all.flatMap((f) => (f.row ? [f.row.said] : [])))];

  await openThread(page);

  // One that ends, watched from the start, with a second window from the middle.
  await send("done");
  await until(`${LAST}.querySelector("[data-files-live]")`, "the row");
  await shot("first-file");
  const other = await openDevice();
  await openThread(other, base.replace("127.0.0.1", "localhost"));
  await control(`${at}: a second window in the middle of the run shows the same row`, async () => {
    let [one, two] = [null, ""];
    for (let i = 0; i < 60 && (one !== two || !one); i += 1) {
      [one, two] = await Promise.all([page.evaluate(ROW), other.evaluate(ROW)]);
      if (one !== two) await page.sleep(80);
    }
    assert.ok(one);
    assert.equal(two, one);
  });
  await openThread(other, base.replace("127.0.0.1", "localhost"));
  await other.cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await lastWords();
  await shot("while-it-works");
  await other.cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await control(`${at}: a box is a button when its file is ready, and says what it is`, async () => {
    const names = await page.evaluate(`[...${LAST}.querySelectorAll("[data-files-live] button, [data-files-live] [role=img]")].map((el) => [el.tagName, el.getAttribute("aria-label")].join(" "))`);
    assert.deepEqual(names, ["BUTTON Open Lagoon, picture", "BUTTON Open Dusk, picture", "BUTTON Open Page, design", "BUTTON Open Sketch, picture", "DIV Late, picture, not ready yet"]);
  });
  await control(`${at}: every picture of the row is loaded, also past its edge`, async () => {
    assert.deepEqual(await page.evaluate(`[...${LAST}.querySelectorAll("[data-files-live] img")].filter((img) => !img.naturalWidth).length`), 0);
  });
  const recording = record("into-the-reply", { seconds: 4, fps: 25 });
  await until(ended, "the run ends");
  await recording;
  await page.sleep(700);
  await shot("done");
  const watched = await page.evaluate(PAGE);
  await control(`${at}: the row keeps its height and every box its place, and no file is shown twice or lost`, async () => {
    const all = await frames();
    assert.deepEqual(problems(all), []);
    assert.equal(all.at(-1).row, null);
    assert.deepEqual([...all.at(-1).seen].sort(), FILES.filter((f) => /png|html/.test(f)));
    const flown = Math.max(...all.map((f) => f.flying.length));
    assert.ok(still ? flown === 0 : flown >= 2, `${flown} pictures moved`);
    console.log(`  ${at}: ${all.length} different frames, ${flown} pictures moved, said: ${said(all).join(" | ")}`);
  });
  await control(`${at}: the last words stay where they are for a reader who follows the end`, async () => {
    assert.ok(lineMoved(await frames()) <= 1, `moved: ${JSON.stringify((await frames()).map((f) => [f.at, f.line, Boolean(f.row), f.flying.length]))}`);
  });
  await control(`${at}: a second window that reloaded and lost its connection ends with the same page`, async () => {
    await until(ended, "the second window sees the end", other);
    await other.sleep(500);
    assert.deepEqual(await other.evaluate(PAGE), watched);
  });

  // One that leaves a single document, so the thread gets shorter at its end. The first window
  // scrolled up a little, the second one only follows.
  await other.addInitScript(WATCH);
  await send("document");
  await openThread(other, base.replace("127.0.0.1", "localhost"));
  await other.evaluate(`(window.__watch = true)`);
  await Promise.all([lastWords(), lastWords(other)]);
  await shot("one-document");
  await scrollUp(60);
  await until(ended, "the run with a document ends");
  await until(ended, "also in the second window", other);
  await page.sleep(500);
  await shot("one-document-done");
  await control(`${at}: when the thread gets shorter, the line being read stays for both readers`, async () => {
    for (const [who, on] of [["scrolled up", page], ["follows the end", other]]) {
      const all = await frames(on);
      assert.deepEqual(problems(all), []);
      assert.ok(all.some((f) => f.row) && !all.at(-1).row, "the row was there and is gone");
      assert.ok(lineMoved(all) <= 1, `${who}: ${JSON.stringify(all.map((f) => [f.at, f.line, Boolean(f.row)]))}`);
    }
  });
  await other.close();

  // One that is stopped, for a reader who scrolled up a little.
  await send("stopped");
  await lastWords();
  await scrollUp(120);
  await page.evaluate(`(document.querySelector('button[aria-label^="Stop"]').click(), true)`);
  await until(ended, "the run is stopped");
  await page.sleep(700);
  await shot("stopped");
  const stopped = await page.evaluate(PAGE);
  await control(`${at}: a stopped run keeps its ready files, and the line being read stays`, async () => {
    const all = await frames();
    assert.deepEqual(problems(all), []);
    assert.ok(lineMoved(all) <= 1, `moved: ${JSON.stringify(all.map((f) => [f.at, f.line, Boolean(f.row), f.flying.length]))}`);
    assert.ok(all.at(-1).seen.includes("home/lagoon.png") && all.at(-1).seen.includes("home/dusk.png"), String(all.at(-1).seen));
  });
  await openThread(page);
  await until(`${LAST}.querySelector("[data-file-tile]")`, "the stopped reply after a reload");
  await page.sleep(400);
  await control(`${at}: a stopped run is the same page after a reload`, async () => {
    assert.deepEqual(await page.evaluate(PAGE), stopped);
  });

  // One that fails, for somebody at the keyboard: no motion, and the focus goes with the file.
  await send("failed");
  await lastWords();
  await page.evaluate(`(${LAST}.querySelector('[data-files-live] [data-file-tile="home/dusk.png"]').focus(), true)`);
  await page.evaluate(`(window.__frames = [], window.__lastFrame = "", true)`);
  while (!(await page.evaluate(`Boolean(${ended})`))) await page.press("F13");
  await page.sleep(500);
  await shot("failed");
  const failed = await page.evaluate(PAGE);
  await control(`${at}: a failed run keeps its ready files, and at the keyboard nothing moves`, async () => {
    const all = await frames();
    assert.deepEqual(problems(all), []);
    assert.equal(Math.max(...all.map((f) => f.flying.length)), 0);
    assert.equal(await page.evaluate(`document.activeElement?.dataset.fileTile ?? document.activeElement?.outerHTML.slice(0, 200)`), "home/dusk.png");
  });
  await openThread(page);
  await until(`${LAST}.querySelector("[data-file-tile]")`, "the failed reply after a reload");
  await page.sleep(400);
  await control(`${at}: a failed run is the same page after a reload`, async () => {
    assert.deepEqual(await page.evaluate(PAGE), failed);
  });

  // The same over a slow connection. The stored reply has no words, so it comes in the middle of the motion.
  await send("failed");
  await lastWords();
  await page.cdp("Network.emulateNetworkConditions", { offline: false, latency: 120, downloadThroughput: -1, uploadThroughput: -1 });
  await until(ended, "the run fails over a slow connection");
  await page.sleep(1_200);
  await page.cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await control(`${at}: a failed run over a slow connection shows no file twice, and is the same page`, async () => {
    const all = await frames();
    assert.deepEqual(problems(all), []);
    const flown = all.filter((f) => f.flying.length).length;
    assert.ok(still ? flown === 0 : flown > 0, `${flown} frames with motion`);
    assert.deepEqual(await page.evaluate(PAGE), failed);
  });
}
