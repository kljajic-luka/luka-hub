/* global console */
/**
 * A click on a file opens it beside the thread, and the thread keeps its place (ADR 0082 slice 06).
 *
 *   HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake \
 *     --script ops/qa/scripts/files-stage.mjs --widths 1440,1100,1024,390 --themes light,dark [--record DIR] [--reduced-motion]
 *
 * The page notes the height of what was clicked in every frame. From 1100 px the file stands in the
 * one slot on the right, and below that over the thread, with the message box still there. What else
 * the stage does is in `files-stage-use.mjs`. Each width can run in a process of its own.
 */
export const FIELD = 'textarea[aria-label="Message"]';
export const REPLY = `[...document.querySelectorAll("article[data-message-id]")].findLast((el) => el.querySelector("[data-file-queue]"))`;
export const STAGE = "[data-files-stage]";

/** The thread corrects its place in a resize observer, before the paint. This one is made anew in each frame to be the last. */
const WATCH = `window.__tops = [];
const probe = document.createElement("i");
probe.style.cssText = "position:fixed;width:1px;height:1px;pointer-events:none";
(function look() {
  if (document.body && !probe.isConnected) document.body.append(probe);
  const last = new ResizeObserver(() => {
    last.disconnect();
    const el = window.__kept?.();
    if (el) {
      const [r, view] = [el.getBoundingClientRect(), document.querySelector(".thread-scroller").getBoundingClientRect()];
      window.__tops.push([r.top, view.width, r.right > view.left && r.left < view.right].map((v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v)));
    }
  });
  last.observe(probe);
  requestAnimationFrame(look);
})();`;

/** The thread with a reply that names its files, and the hands and eyes for it. */
export async function readyThread({ page, base, width, theme, assert }) {
  const at = `${width}-${theme}`;
  const beside = width >= 1100;
  const phone = width < 900;
  const still = await page.evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
  await page.addInitScript(WATCH);
  const until = async (expression, what, ms = 30_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(`Boolean(${expression})`))) {
      assert.ok(Date.now() < end, `timed out: ${what}`);
      await page.sleep(40);
    }
  };
  const openThread = async () => {
    await page.goto(`${base}/`);
    await page.waitFor("#root > *");
    await page.sleep(700);
    if (await page.evaluate(`document.querySelector("header")?.innerText.includes("Metronome click sound") ?? false`)) return;
    if (phone) {
      await page.click('button[aria-label="Open projects and threads"]');
      await page.sleep(400);
    }
    await page.clickText("Metronome click sound");
    await page.waitFor(FIELD);
    await page.sleep(500);
  };
  const shown = () => page.evaluate(`document.querySelector("${STAGE} h2")?.textContent ?? null`);
  const focused = () => page.evaluate(`(() => { const el = document.activeElement; return el?.getAttribute("aria-label") ?? el?.textContent ?? ""; })()`);
  const settle = () => page.sleep(700);
  /** Puts `el` at a height in the window, as a reader who scrolled there. */
  const scrollTo = async (el, top) => {
    await page.evaluate(`(document.querySelector(".thread-scroller").focus({ preventScroll: true }), true)`);
    for (let i = 0; i < 4; i += 1) {
      const off = (await page.evaluate(`${el}.getBoundingClientRect().top`)) - top;
      if (Math.abs(off) < 2) break;
      await page.wheel(phone ? width / 2 : 600, 300, off);
      await page.sleep(350);
    }
  };
  const point = (el) => page.evaluate(`(() => { const r = ${el}.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 60), y: r.top + Math.min(r.height / 2, 60) }; })()`);
  const mouse = async (type, x, y) => page.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: type === "mouseMoved" ? 0 : 1 });
  const press = async (el) => {
    const { x, y } = await point(el);
    await mouse("mousePressed", x, y);
    await mouse("mouseReleased", x, y);
  };
  const watch = (el) => page.evaluate(`(window.__kept = () => ${el}, window.__tops = [], true)`);
  /** At most 2 px in any frame, also while the thread gets its other width. */
  const kept = async (what, steps = beside && !still) => {
    const tops = await page.evaluate(`(window.__kept = null, window.__tops)`);
    const heights = tops.map(([top]) => top);
    const moved = Math.max(...heights) - Math.min(...heights);
    const widths = new Set(tops.map(([, w]) => w));
    console.log(`  ${at}: ${what}: moved ${moved.toFixed(2)} px over ${tops.length} frames and ${widths.size} widths`);
    assert.ok(tops.length > 2, "frames were watched");
    assert.ok(moved <= 2, `${what}: moved ${moved} px: ${JSON.stringify(tops.slice(0, 40))}`);
    assert.ok(tops.every(([, , inside]) => inside), `${what}: it stays inside the thread`);
    if (steps) assert.ok(widths.size >= 4, `${what}: the thread changed its width in steps: ${[...widths]}`);
  };
  const closeButton = `document.querySelector('${STAGE} button[aria-label="Close preview"]')`;
  const tile = (path) => `${REPLY}.querySelector('[data-file-tile="${path}"]')`;
  const name = (path) => `${REPLY}.querySelector('.md-stream [data-file-name][title="${path}"]')`;
  const box = `document.querySelector('${FIELD}')`;
  const boxState = () => page.evaluate(`(() => { const el = ${box}; return { value: el.value, from: el.selectionStart, to: el.selectionEnd, focus: document.activeElement === el }; })()`);

  await openThread();
  if (!(await page.evaluate(`Boolean(${REPLY})`))) {
    await page.type(FIELD, "qa-files-in-words");
    await page.press("Enter");
    await until(`${REPLY}?.querySelector("[data-files-line]")`, "the reply is done");
    await page.sleep(900);
  }

  const close = async () => {
    await press(closeButton);
    await until(`!document.querySelector("${STAGE}")`, "it closes");
    await settle();
  };
  const opens = async () => {
    await until(`document.querySelector("${STAGE} h2")`, "the stage opens");
    await settle();
  };
  /** In sight, `top` px down in the window. */
  const show = async (el, top) => {
    await page.evaluate(`(${el}.scrollIntoView({ block: "center", inline: "nearest" }), true)`);
    await page.sleep(200);
    await scrollTo(el, top);
  };
  return { at, beside, phone, still, until, openThread, shown, focused, settle, press, point, mouse, watch, kept, tile, name, box, boxState, close, opens, show };
}

export default async function filesStage(qa) {
  const { page, width, assert, control, record, shot } = qa;
  const { at, beside, press, watch, kept, tile, name, close, opens, show, focused } = await readyThread(qa);
  // One tile near the top, one lower, a name in the words, the strip, and the line that is last.
  const places = [["a picture", tile("home/dusk.png"), 140], ["the page's picture", tile("site/landing.png"), 330], ["a name", name("comparison.md"), 260], ["the last of the strip", tile("steps/step-5.png"), 200]];
  for (const [what, el, top] of places) {
    await control(`${at}: ${what} keeps its height when its file opens and closes`, async () => {
      await show(el, top);
      await watch(el);
      const recording = what === "a picture" ? record("open-and-close", { seconds: 4, fps: 25 }) : null;
      if (recording) await page.sleep(500);
      await press(el);
      await opens();
      if (beside) await kept(`${what}, open`);
      const layout = await page.evaluate(`(() => { const [s, t] = ["${STAGE}", ".thread-scroller"].map((q) => document.querySelector(q).getBoundingClientRect()); return { s: s.width, t: t.width, left: s.left, right: t.right, kind: document.querySelector("${STAGE}").dataset.filesStage }; })()`);
      assert.equal(layout.kind, beside ? "beside" : "over");
      if (beside) {
        assert.ok(layout.t >= (width === 1100 ? 374 : 379) && layout.left >= layout.right - 1, JSON.stringify(layout));
        if (width === 1440) assert.ok(Math.abs(layout.s / (layout.s + layout.t) - 0.58) < 0.01, JSON.stringify(layout));
      }
      assert.equal(await page.evaluate(`${el}.getAttribute("aria-current")`), "true");
      assert.equal(await page.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
      const inView = await page.evaluate(`(() => { const [r, view] = [${el}, ${el}.closest(".file-figure-row") ?? document.querySelector(".thread-scroller")].map((e) => e.getBoundingClientRect()); return r.left >= view.left - 1 && r.right <= view.right + 1; })()`);
      if (beside) assert.ok(inView, "all of it is in sight");
      if (what === "a picture") await shot("open");
      await watch(el);
      await close();
      if (recording) await recording;
      await kept(`${what}, closed`);
      assert.equal(await page.evaluate(`document.activeElement === ${el}`), true, `the focus is back: ${await focused()}`);
    });
  }
}
