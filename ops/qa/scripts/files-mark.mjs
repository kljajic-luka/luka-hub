/**
 * Pick and point on an open file (ADR 0082 slice 08), with a mouse, a keyboard and real touch events:
 *
 *   HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake \
 *     --script ops/qa/scripts/files-mark.mjs --widths 1440,390 --themes light,dark [--record DIR]
 *
 * What a mark adds to a message is tested in `packages/core/test/fileMarks.test.ts` and
 * `apps/server/test/fileMarks.test.ts`. The native message bar is in `FilesUITests.swift`.
 */
const FIELD = 'textarea[aria-label="Message"]';
const STAGE = "[data-files-stage]";
const PICTURE = `document.querySelector("${STAGE} [data-here] .file-picture, ${STAGE} .file-mat .file-picture")`;
const NOTE = `${STAGE} .file-note-field`;

export default async function filesMark({ page, width, theme, assert, control, record, shot }) {
  const at = `${width}-${theme}`;
  const touch = width < 700;
  const until = async (expression, what, ms = 8_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(`Boolean(${expression})`))) {
      assert.ok(Date.now() < end, `timed out: ${what}`);
      await page.sleep(30);
    }
  };
  const settle = () => page.sleep(450);
  const mouse = (type, [x, y], buttons = 1) => page.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  const click = async (spot) => {
    await mouse("mousePressed", spot);
    await mouse("mouseReleased", spot, 0);
  };
  const fingers = (type, ...points) => page.cdp("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const hold = async (spot, ms = 620) => {
    await fingers("touchStart", spot);
    await page.sleep(ms);
    await fingers("touchEnd");
    await page.sleep(120);
  };
  const tap = async (spot) => {
    await fingers("touchStart", spot);
    await fingers("touchEnd");
    await page.sleep(120);
  };
  /** Where a spot in percent is on the screen now. */
  const spotAt = (x, y) => page.evaluate(`(() => { const r = ${PICTURE}.getBoundingClientRect(); return [r.left + r.width * ${x} / 100, r.top + r.height * ${y} / 100]; })()`);
  const middleOf = (el) => page.evaluate(`(() => { const r = ${el}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const point = async (x, y) => (touch ? hold(await spotAt(x, y)) : click(await spotAt(x, y)));
  const press = async (selector) => page.evaluate(`(document.querySelector(${JSON.stringify(selector)}).click(), true)`);
  const pins = () => page.evaluate(`[...document.querySelectorAll("${STAGE} [data-pin]")].map((el) => [Number(el.dataset.pin), Math.round(parseFloat(el.style.left)), Math.round(parseFloat(el.style.top))])`);
  const chips = () => page.evaluate(`[...document.querySelectorAll('.mark-chips:not([data-placement="sent"]) .mark-words')].map((el) => [...el.children].map((c) => c.textContent).join(": "))`);
  const focused = () => page.evaluate(`document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName`);
  const tile = (path) => `document.querySelector('[data-file-tile="${path}"]')`;
  const open = async (path) => {
    await page.evaluate(`(${tile(path)}.scrollIntoView({ block: "center" }), ${tile(path)}.click(), true)`);
    await until(`${PICTURE}?.hasAttribute("data-sized")`, `${path} opens`);
    await settle();
  };
  const close = async () => {
    await press(`${STAGE} button[aria-label="Close preview"]`);
    await until(`!document.querySelector("${STAGE}")`, "it closes");
    await settle();
  };

  if (touch) await page.click('button[aria-label="Open projects and threads"]');
  await page.clickText("Metronome click sound");
  await page.waitFor(FIELD);
  await page.type(FIELD, "qa-files-touch");
  await page.press("Enter");
  if (touch) await page.setViewport({ width, height: 844, mobile: true, scale: 1 });
  await until(`${tile("dusk.png")} && !document.querySelector('button[aria-label^="Stop"]')`, "the reply is done", 15_000);
  await settle();

  await control(`${at}: a pick is a chip, one at a time, and the button and the chip both take it off`, async () => {
    await open("lagoon.png");
    await shot("open");
    await press('[data-craft="file-pick"]');
    assert.deepEqual(await chips(), ["Go with Lagoon"]);
    assert.equal(await page.evaluate(`document.querySelector('[data-craft="file-pick"]').getAttribute("aria-pressed")`), "true");
    await press(`${STAGE} [aria-label="Next file"]`);
    await settle();
    assert.equal(await page.evaluate(`document.querySelector('[data-craft="file-point"]')`), null, "a running page takes no points");
    await press('[data-craft="file-pick"]');
    assert.deepEqual(await chips(), ["Go with Page"]);
    await press('.mark-chip button[aria-label^="Take off"]');
    assert.deepEqual(await chips(), []);
    await close();
  });

  await control(`${at}: a ${touch ? "held finger" : "click"} sets a numbered point where it is, with a note`, async () => {
    await open("lagoon.png");
    await point(30, 40);
    assert.deepEqual(await pins(), [[1, 30, 40]]);
    if (!touch) assert.equal(await focused(), "Note for point 1");
    else assert.notEqual(await focused(), "Note for point 1", "no keyboard over the picture");
    if (touch) await page.evaluate(`(document.querySelector("${NOTE}").focus(), true)`);
    await page.type(NOTE, "warmer here");
    assert.deepEqual(await chips(), ["Lagoon, point 1: warmer here"]);
    await shot("point");
    await page.press("Enter");
    assert.equal(await page.evaluate(`Boolean(document.querySelector("${NOTE}"))`), false);
    assert.equal(await focused(), "Message", "on to the message");
    await point(70, 80);
    assert.deepEqual(await pins(), [[1, 30, 40], [2, 70, 80]]);
    await shot("two-points");
  });

  await control(`${at}: Escape and a second press take a point off, and one with a note asks for a second Escape`, async () => {
    if (touch) await page.evaluate(`(document.querySelector("${NOTE}").focus(), true)`);
    await page.press("Escape");
    assert.deepEqual(await pins(), [[1, 30, 40]], "without a note it goes at once");
    assert.equal(await page.evaluate(`Boolean(document.querySelector("${STAGE}"))`), true, "the file stays open");
    const pin = `document.querySelector('${STAGE} [data-pin="1"]')`;
    const hit = async () => (touch ? tap(await middleOf(pin)) : click(await middleOf(pin)));
    await hit();
    assert.equal(await page.evaluate(`document.querySelector("${NOTE}").value`), "warmer here");
    await page.evaluate(`(document.querySelector("${NOTE}").focus(), true)`);
    await page.press("Escape");
    assert.deepEqual([(await pins()).length, await focused()], [1, "Point 1, 30% from the left, 40% from the top: warmer here"]);
    await page.press("Escape");
    assert.deepEqual([await pins(), await chips()], [[], []]);
    await point(50, 50);
    await hit();
    assert.deepEqual(await pins(), [], "a second press");
  });

  await control(`${at}: a point can be dragged`, async () => {
    await point(50, 50);
    const [from, to] = [await spotAt(50, 50), await spotAt(80, 30)];
    const steps = Array.from({ length: 8 }, (_, i) => [from[0] + ((to[0] - from[0]) * (i + 1)) / 8, from[1] + ((to[1] - from[1]) * (i + 1)) / 8]);
    await (touch ? fingers("touchStart", from) : mouse("mousePressed", from));
    for (const step of steps) {
      await (touch ? fingers("touchMove", step) : mouse("mouseMoved", step));
      await page.sleep(12);
    }
    await (touch ? fingers("touchEnd") : mouse("mouseReleased", to, 0));
    await page.sleep(100);
    const [[n, x, y]] = await pins();
    assert.ok(n === 1 && Math.abs(x - 80) <= 1 && Math.abs(y - 30) <= 1, `${[n, x, y]}`);
    assert.equal(await page.evaluate(`document.querySelector("${STAGE} h2").textContent`), "Lagoon", "and the file did not move");
    await press('.mark-chip button[aria-label^="Take off"]');
  });

  if (touch) {
    await control(`${at}: a tap, a drag and a double tap set nothing, and on a zoomed picture the spot is the same`, async () => {
      const spot = await spotAt(40, 60);
      await tap(spot);
      await page.sleep(500);
      await fingers("touchStart", spot);
      for (let i = 1; i <= 6; i += 1) await fingers("touchMove", [spot[0], spot[1] - i * 8]);
      await page.sleep(700);
      await fingers("touchEnd");
      await settle();
      assert.deepEqual(await pins(), []);
      await tap(spot);
      await tap(spot);
      await settle();
      const scale = await page.evaluate(`new DOMMatrix(getComputedStyle(document.querySelector("[data-here] .file-lift")).transform).a`);
      assert.equal(scale, 2.5);
      await hold(await spotAt(40, 60));
      assert.deepEqual(await pins(), [[1, 40, 60]]);
      const size = await page.evaluate(`Math.round(document.querySelector("${STAGE} [data-pin]").getBoundingClientRect().width)`);
      assert.equal(size, 24, "the point keeps its size");
      await shot("zoomed-point");
      await press('.mark-chip button[aria-label^="Take off"]');
    });
    await close();
    await open("lagoon.png");
  }

  await control(`${at}: without a pointer: the button, the sliders and Escape`, async () => {
    await page.evaluate(`(document.querySelector('[data-craft="file-point"]').focus(), true)`);
    await page.press("Enter");
    await page.sleep(150);
    assert.deepEqual(await pins(), [[1, 50, 50]]);
    assert.equal(await focused(), touch ? "Point 1, 50% from the left, 50% from the top" : "Note for point 1");
    const slider = `document.querySelector('${STAGE} input[type="range"]')`;
    await page.evaluate(`(${slider}.focus(), true)`);
    await page.press("ArrowRight");
    await page.press("ArrowRight");
    assert.deepEqual([await pins(), await page.evaluate(`${slider}.getAttribute("aria-valuetext")`)], [[[1, 52, 50]], "52% from the left"]);
    assert.equal(await page.evaluate(`document.querySelector("${STAGE} h2").textContent`), "Lagoon", "the arrow moved the point, not the file");
    await page.press("Escape");
    assert.deepEqual(await pins(), []);
  });

  await control(`${at}: they stay with the draft, over another file, a closed stage, another thread and a reload`, async () => {
    await point(25, 60);
    if (touch) await page.evaluate(`(document.querySelector("${NOTE}").focus(), true)`);
    await page.type(NOTE, "less green");
    await page.press("Enter");
    await press('[data-craft="file-pick"]');
    const all = ["Go with Lagoon", "Lagoon, point 1: less green"];
    assert.deepEqual(await chips(), all);
    await press(`${STAGE} [aria-label="Next file"]`);
    await settle();
    assert.deepEqual([await pins(), await chips()], [[], all]);
    await close();
    assert.deepEqual(await chips(), all);
    await shot("chips");
    await page.evaluate("location.reload()");
    await page.sleep(400);
    await until(`document.querySelector(${JSON.stringify(FIELD)}) && document.querySelector(".mark-chip")`, "the thread is back", 15_000);
    assert.deepEqual(await chips(), all);
    await page.sleep(600);
    await press(".mark-chip:last-child .mark-open");
    await until(`document.querySelector("${STAGE} [data-pin]")`, "a chip opens its file");
    assert.deepEqual(await pins(), [[1, 25, 60]]);
    await close();
  });

  await control(`${at}: they go with a message of no words, and leave the box with it`, async () => {
    await page.evaluate(`(document.querySelector(${JSON.stringify(FIELD)}).focus(), true)`);
    await page.evaluate(`(document.querySelector('button[aria-label="Send message"]').click(), true)`);
    await until(`document.querySelectorAll('.mark-chips[data-placement="sent"] .mark-chip').length === 2`, "the sent message shows them");
    assert.deepEqual(await chips(), []);
    await until(`!document.querySelector('button[aria-label^="Stop"]') && document.querySelector(".thread-scroller").textContent.includes("I saw 1 picture (image/png)")`, "the engine got the crop", 15_000);
    await settle();
    assert.equal(await page.evaluate(`localStorage.getItem("luka-hub-file-marks-v1")`), null);
    await shot("sent");
  });

  await control(`${at}: they wait in the queue with their message, and the engine gets the crop when it leaves`, async () => {
    const sent = () => page.evaluate(`document.querySelectorAll('.mark-chips[data-placement="sent"]').length`);
    const before = await sent();
    await page.type(FIELD, "qa-files-while-working done");
    await page.press("Enter");
    await until(`document.querySelector('button[aria-label^="Stop"]')`, "it works");
    await open("lagoon.png");
    await point(60, 20);
    await close();
    await page.type(FIELD, "and this one");
    await page.press("Enter");
    await until(`document.querySelectorAll('.mark-chips:not([data-placement="sent"])').length === 0`, "the box is empty");
    assert.equal(await sent(), before, "it is not sent yet");
    await shot("queued");
    await until(`document.querySelectorAll('.mark-chips[data-placement="sent"]').length === ${before + 1}`, "it leaves with its point", 25_000);
    await until(`!document.querySelector('button[aria-label^="Stop"]') && document.querySelector(".thread-scroller").textContent.split("I saw 1 picture").length === 3`, "the engine got the crop", 15_000);
    await settle();
  });

  // For a pull request, with --record DIR.
  const showing = record("point-pick-send", { seconds: 6, fps: 20 });
  await open("dusk.png");
  await point(34, 38);
  if (touch) await page.evaluate(`(document.querySelector("${NOTE}").focus(), true)`);
  for (const letter of "warmer") {
    await page.type(NOTE, letter);
    await page.sleep(60);
  }
  await page.press("Enter");
  await page.sleep(500);
  await press('[data-craft="file-pick"]');
  await showing;
}
