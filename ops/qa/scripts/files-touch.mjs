/**
 * Fingers on an open file (ADR 0082 slice 07), as real touch events in Chromium:
 *
 *   HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake \
 *     --script ops/qa/scripts/files-touch.mjs --widths 390 --themes light,dark [--reduced-motion] [--record DIR]
 *
 * What a drag means is tested in `apps/web/test/filesTouch.test.ts`. Safari's own fingers, the native
 * message bar and the back swipe of the app are in `apps/ios/LukaHubUITests/FilesUITests.swift`.
 */
/* global console */
const FIELD = 'textarea[aria-label="Message"]';
const STAGE = "[data-files-stage]";
const HERE = `document.querySelector("${STAGE} [data-here]")`;
const GONE = `!document.querySelector("${STAGE}")`;

export default async function filesTouch({ page, width, theme, assert, control, record, shot }) {
  const at = `${width}-${theme}`;
  const still = await page.evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
  const until = async (expression, what, ms = 6_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(`Boolean(${expression})`))) {
      assert.ok(Date.now() < end, `timed out: ${what}`);
      await page.sleep(30);
    }
  };
  const fingers = (type, ...points) => page.cdp("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  /** Down at `from` and through `way`. `up` false: the finger stays down. */
  const drag = async (from, way, { steps = 8, ms = 16, up = true } = {}) => {
    await fingers("touchStart", from);
    let last = from;
    for (const to of way) {
      for (let i = 1; i <= steps; i += 1) {
        await fingers("touchMove", [last[0] + ((to[0] - last[0]) * i) / steps, last[1] + ((to[1] - last[1]) * i) / steps]);
        await page.sleep(ms);
      }
      last = to;
    }
    if (up) await fingers("touchEnd");
  };
  const tap = async (el) => {
    const [x, y] = await page.evaluate(`(() => { const r = ${el}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + Math.min(r.height / 2, 60)]; })()`);
    await fingers("touchStart", [x, y]);
    await fingers("touchEnd");
  };
  const settle = () => page.sleep(650);
  const shown = () => page.evaluate(`document.querySelector("${STAGE} h2")?.textContent ?? null`);
  const said = () => page.evaluate(`document.querySelector("${STAGE} [role=status]")?.textContent ?? null`);
  const matrix = (el) => page.evaluate(`(() => { const m = new DOMMatrix(getComputedStyle(${el}).transform); return { x: Math.round(m.e), y: Math.round(m.f), scale: Math.round(m.a * 100) / 100 }; })()`);
  const track = `document.querySelector(".file-track")`;
  const lift = `document.querySelector("[data-here] .file-lift")`;
  const tile = (path) => `document.querySelector('[data-file-tile="${path}"]')`;
  const box = `document.querySelector('${FIELD}')`;
  const middle = [width / 2, 420];
  const next = () => drag([330, 420], [[60, 424]]);
  const open = async (path, before) => {
    // As a reader who scrolled there: the thread follows its end until someone does.
    for (let i = 0; i < 4; i += 1) {
      const off = await page.evaluate(`(() => { const r = ${tile(path)}.getBoundingClientRect(); return Math.round(r.top + r.height / 2 - 400) || 0; })()`);
      if (Math.abs(off) < 60 || (i > 0 && off > 0 && (await page.evaluate(`(() => { const el = document.querySelector(".thread-scroller"); return el.scrollHeight - el.clientHeight - el.scrollTop < 2; })()`)))) break;
      await page.wheel(width / 2, 300, off);
      await page.sleep(200);
    }
    await before?.();
    await tap(tile(path));
    await until(HERE, `${path} opens (${JSON.stringify(await page.evaluate(`(() => { const r = ${tile(path)}?.getBoundingClientRect(); const x = r && document.elementFromPoint(r.left + r.width / 2, r.top + 60); return { top: r?.top, over: x?.className, stages: document.querySelectorAll(".file-stage").length }; })()`))})`);
    await settle();
  };
  const spread = async (from, to, together = false) => {
    if (!together) await fingers("touchStart", [middle[0] - from, middle[1]]);
    await fingers("touchStart", [middle[0] - from, middle[1]], [middle[0] + from, middle[1]]);
    for (let i = 1; i <= 8; i += 1) {
      const by = from + ((to - from) * i) / 8;
      await fingers("touchMove", [middle[0] - by, middle[1]], [middle[0] + by, middle[1]]);
      await page.sleep(12);
    }
    await fingers("touchEnd");
    await settle();
  };
  const closed = async () => {
    await until(GONE, "the file closes");
    await settle();
  };
  const close = async () => {
    await page.evaluate(`(document.querySelector('${STAGE} button[aria-label="Close preview"]').click(), true)`);
    await closed();
  };

  await page.click('button[aria-label="Open projects and threads"]');
  await page.clickText("Metronome click sound");
  await page.waitFor(FIELD);
  await page.type(FIELD, "qa-files-touch");
  await page.press("Enter");
  // A sandboxed frame has a process of its own, and the emulated scale does not reach it.
  await page.setViewport({ width, height: 844, mobile: true, scale: 1 });
  await page.sleep(300);
  await until(`${tile("dusk.png")} && !document.querySelector('button[aria-label^="Stop"]')`, "the reply is done", 15_000);
  await settle();

  await control(`${at}: a swipe follows the finger, can be turned around, and goes to the next file`, async () => {
    await open("lagoon.png");
    assert.deepEqual([await shown(), await said()], ["Lagoon", "Lagoon, picture, 1 of 4"]);
    await drag([300, 420], [[180, 424]], { up: false });
    if (still) assert.equal(await page.evaluate(`Number(getComputedStyle(${HERE}).opacity) < 0.8`), true, "it shows through");
    else assert.equal((await matrix(track)).x, -120, "under the finger");
    await shot("between-two-files");
    for (let x = 180; x <= 310; x += 10) {
      await fingers("touchMove", [x, 424]);
      await page.sleep(12);
    }
    await fingers("touchEnd");
    await settle();
    assert.deepEqual([await shown(), (await matrix(track)).x], ["Lagoon", 0], "turned around it stays");
    await drag([80, 420], [[330, 420]], { up: false });
    if (!still) assert.ok((await matrix(track)).x < 130, "there is nothing before the first file");
    await fingers("touchEnd");
    await settle();
    assert.equal(await shown(), "Lagoon");
    await next();
    await settle();
    assert.deepEqual([await said(), (await matrix(track)).x], ["Page, design, 2 of 4", 0]);
    await close();
  });

  await control(`${at}: a design whose size is not known yet is as large as one with a size`, async () => {
    await open("lagoon.png");
    await next();
    await settle();
    const poster = await page.evaluate(`(() => { const picture = ${HERE}.querySelector(".file-picture"); if (!picture?.querySelector("img")) return null; const wide = () => Math.round(picture.querySelector("img").getBoundingClientRect().width); const known = wide(); picture.removeAttribute("data-sized"); return [known, wide()]; })()`);
    if (poster) assert.ok(Math.abs(poster[0] - poster[1]) < 3 && poster[0] > width - 40, `${poster}`);
    await close();
  });

  await control(`${at}: the files keep their place while the head says another name`, async () => {
    const tops = [];
    await open("lagoon.png");
    for (let i = 0; i < 4; i += 1) {
      tops.push(await page.evaluate(`Math.round(document.querySelector(".file-swipe").getBoundingClientRect().top)`));
      await page.evaluate(`(document.querySelector('${STAGE} [aria-label="Next file"]').click(), true)`);
      await settle();
    }
    assert.equal(new Set(tops).size, 1, `${tops}`);
    await close();
  });

  await control(`${at}: a page runs after a tap, keeps its own fingers, and lets a swipe through`, async () => {
    await open("lagoon.png");
    await next();
    await settle();
    assert.equal(await page.evaluate(`document.querySelectorAll("iframe").length`), 0, "a swipe runs nothing");
    await shot("page-asleep");
    await tap(`document.querySelector(".file-run")`);
    await until(`document.querySelector("iframe[data-there]")`, "it runs");
    await settle();
    assert.equal(await page.evaluate(`document.querySelector("iframe").getAttribute("sandbox")`), "allow-scripts");
    const top = await page.evaluate(`document.querySelector("iframe").getBoundingClientRect().top`);
    await shot("page-runs");
    await drag([330, top + 200], [[90, top + 200]]);
    await settle();
    assert.equal(await shown(), "Page", "its own row scrolls");
    await drag([200, top + 420], [[200, top + 180]]);
    await settle();
    await drag([200, top + 180], [[200, top + 320]]);
    await settle();
    assert.equal(await shown(), "Page", "it scrolls up first");
    await drag([330, top + 420], [[200, top + 422]], { up: false });
    if (!still) assert.equal((await matrix(track)).x, -130, "under the finger");
    await fingers("touchMove", [60, top + 422]);
    await fingers("touchEnd");
    await settle();
    assert.equal(await shown(), "Report");
    assert.equal(await page.evaluate(`document.querySelectorAll("iframe").length`), 0);
    await drag([60, 420], [[330, 420]]);
    await settle();
    assert.deepEqual([await shown(), await page.evaluate(`document.querySelectorAll("iframe").length`)], ["Page", 0], "it waits for its own tap");
    await next();
    await settle();
  });

  await control(`${at}: a text scrolls, its code sideways too, and down from its top closes it`, async () => {
    assert.equal(await shown(), "Report");
    const code = await page.evaluate(`(() => { const r = ${HERE}.querySelector("pre").getBoundingClientRect(); return r.top + r.height / 2; })()`);
    await shot("report");
    assert.equal(await page.evaluate(`${HERE}.scrollWidth`), width, "one long line does not cut the others off");
    await drag([330, code], [[60, code]]);
    await settle();
    assert.equal(await shown(), "Report", "the code scrolls sideways");
    await drag([200, 560], [[200, 300]]);
    await settle();
    const down = await page.evaluate(`${HERE}.scrollTop`);
    assert.ok(down > 100, `it scrolled ${down}`);
    await drag([200, 300], [[200, 360]]);
    assert.equal(await shown(), "Report");
    await page.evaluate(`(${HERE}.scrollTo(0, 0), true)`);
    await drag([200, 300], [[202, 600]]);
    await closed();
  });

  await control(`${at}: pinch, pan and double tap stay on the picture`, async () => {
    await open("lagoon.png");
    await spread(40, 120, true);
    const zoomed = await matrix(lift);
    assert.ok(zoomed.scale > 2.7 && zoomed.scale < 3.1, JSON.stringify(zoomed));
    await shot("zoomed");
    await drag([300, 420], [[100, 380]]);
    await settle();
    const panned = await matrix(lift);
    assert.deepEqual([await shown(), panned.scale], ["Lagoon", zoomed.scale]);
    assert.ok(panned.x < zoomed.x - 80, JSON.stringify([zoomed, panned]));
    const twice = async () => {
      for (let i = 0; i < 2; i += 1) {
        await fingers("touchStart", middle);
        await fingers("touchEnd");
        await page.sleep(60);
      }
      await settle();
    };
    await twice();
    assert.deepEqual(await matrix(lift), { x: 0, y: 0, scale: 1 });
    await twice();
    assert.equal((await matrix(lift)).scale, 2.5);
    await spread(120, 30);
    assert.equal((await matrix(lift)).scale, 1, "never smaller than all of it");
    await close();
  });

  await control(`${at}: down closes it, and the thread, the draft and the focus are as they were`, async () => {
    await page.type(FIELD, "A draft that must stay");
    await page.evaluate(`(${box}.setSelectionRange(2, 7), true)`);
    const state = `JSON.stringify([${box}.value, ${box}.selectionStart, ${box}.selectionEnd, document.activeElement === ${box}])`;
    const before = await page.evaluate(state);
    await open("lagoon.png");
    assert.equal(await page.evaluate(state), before, "open");
    await shot("open-with-draft");
    const top = await page.evaluate(`document.querySelector(".thread-scroller").scrollTop`);
    await drag([200, 300], [[210, 480]], { up: false });
    if (!still) assert.ok((await matrix(lift)).y === 180, JSON.stringify(await matrix(lift)));
    await shot("on-its-way-down");
    await fingers("touchMove", [212, 560]);
    await fingers("touchEnd");
    await until(GONE, "it is gone at once");
    await settle();
    assert.equal(await page.evaluate(`document.querySelectorAll(".file-stage").length`), 0, "nothing is left of it");
    assert.deepEqual([await page.evaluate(state), await page.evaluate(`document.querySelector(".thread-scroller").scrollTop`)], [before, top]);
  });

  await control(`${at}: the picture comes from its place and goes back there, and the thread holds still`, async () => {
    /** In each frame: the thread's height, and where the picture is between its small and its large place. */
    const look = () => page.evaluate(`(window.__frames = [], (function look() {
      const box = (el) => { const r = el?.getBoundingClientRect(); return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width } : null; };
      window.__frames.push({ height: document.querySelector(".thread-scroller").clientHeight, large: box(document.querySelector(".file-stage .file-picture")), small: box(${tile("lagoon.png")}.querySelector("img")) });
      if (window.__frames.length < 60) requestAnimationFrame(look);
    })(), true)`);
    const frames = async () => {
      await until(`window.__frames.length >= 60`, "the frames");
      const all = await page.evaluate(`window.__frames`);
      const heights = [...new Set(all.map((f) => f.height))];
      // The button to the latest message has a row of 44 px, and is not there under a file.
      assert.ok(Math.max(...heights) - Math.min(...heights) <= 44, `the thread's height: ${heights}`);
      return all.filter((f) => f.large);
    };
    const far = ({ large, small }) => Math.hypot(large.x - small.x, large.y - small.y) + Math.abs(large.w - small.w);
    await open("lagoon.png", look);
    const came = await frames();
    await look();
    await page.evaluate(`(document.querySelector('${STAGE} button[aria-label="Close preview"]').click(), true)`);
    const left = await frames();
    await closed();
    console.log(`  ${at}: from its place ${came.slice(0, 40).filter((_, i) => i % 5 === 0).map((f) => Math.round(far(f)))}, back ${left.filter((_, i) => i % 5 === 0).map((f) => Math.round(far(f)))} (${left.length} frames)`);
    if (still) return assert.ok(left.length <= 3, "no travel");
    assert.ok(far(came[0]) < far(came.at(-1)) / 2, "it starts near its place");
    assert.ok(far(left.at(-1)) < 12, "and ends there");
    assert.ok(new Set(left.map((f) => Math.round(far(f)))).size > 5, "in steps");
  });

  await control(`${at}: a drag from the left edge leaves the file, not the thread`, async () => {
    await open("dusk.png");
    assert.equal(await said(), "Dusk, picture, 4 of 4");
    await drag([6, 420], [[150, 420]], { up: false });
    if (!still) assert.equal((await matrix(`document.querySelector("${STAGE}")`)).x, 144);
    await fingers("touchMove", [320, 420]);
    await fingers("touchEnd");
    await closed();
    assert.equal(await page.evaluate(`Boolean(${tile("dusk.png")})`), true, "the thread is still there");
  });

  await control(`${at}: a small picture that is not there is asked for a few times, not all the time`, async () => {
    const asked = await page.evaluate(`performance.getEntriesByType("resource").filter((r) => /\\/still\\?/.test(r.name)).length`);
    assert.ok(asked < 60, `${asked} requests`);
  });

  if (!still) {
    await control(`${at}: a finger catches the files on their way`, async () => {
      await open("lagoon.png");
      await next();
      await page.sleep(60);
      const caught = (await matrix(track)).x;
      await fingers("touchStart", [100, 420]);
      const kept = (await matrix(track)).x;
      assert.ok(caught > 0 && kept > 0 && kept <= caught, `${caught} and ${kept}`);
      for (let x = 100; x <= 330; x += 23) {
        await fingers("touchMove", [x, 420]);
        await page.sleep(12);
      }
      await fingers("touchEnd");
      await settle();
      assert.equal(await shown(), "Lagoon", "and takes them back");
      await close();
    });
  }

  // For a pull request, with --record DIR.
  let showing = null;
  await open("lagoon.png", () => void (showing = record("open-swipe-pinch-close", { seconds: 7, fps: 25 })));
  await next();
  await settle();
  await drag([60, 420], [[330, 420]]);
  await settle();
  await spread(40, 110);
  await drag([300, 420], [[180, 380]]);
  await settle();
  await spread(110, 30);
  await drag([200, 300], [[206, 330], [212, 560]]);
  await showing;
}
