/**
 * What the stage does besides keeping the thread's place (ADR 0082 slice 06): the message box and its
 * draft, the keys, a run that works and ends, the wall, the inspector in the same slot, the width.
 *
 *   HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake \
 *     --script ops/qa/scripts/files-stage-use.mjs --widths 1440,1100,1024,390 --themes light,dark [--reduced-motion]
 *
 * `QA_PART=box` or `QA_PART=slot` runs one half, so that both can run at the same time.
 */
import process from "node:process";
import { FIELD, readyThread, REPLY, STAGE } from "./files-stage.mjs";

const LAST = `[...document.querySelectorAll("article[data-message-id]")].at(-1)`;
const DRAFT = "A draft that must stay as it is";

export default async function filesStageUse(qa) {
  const { page, assert, shot } = qa;
  const half = (part) => (what, check) => (!process.env.QA_PART || process.env.QA_PART === part ? qa.control(what, check) : undefined);
  const [inBox, inSlot] = [half("box"), half("slot")];
  const { at, beside, phone, until, openThread, shown, focused, settle, press, point, mouse, watch, kept, tile, box, boxState, close, opens, show } = await readyThread(qa);
  const where = () => page.evaluate(`document.querySelector("${STAGE} .file-stage-nav")?.innerText.trim() ?? null`);
  const said = () => page.evaluate(`document.querySelector("${STAGE} [role=status]")?.textContent ?? null`);
  const gone = `!document.querySelector("${STAGE}")`;
  const dusk = tile("home/dusk.png");
  const slot = () => page.evaluate(`document.querySelector('[data-craft="inspector-shell"]')?.dataset.holds ?? null`);

  await inBox(`${at}: arrow keys go through the files of the run, and Escape closes`, async () => {
    await show(dusk, 160);
    await press(dusk);
    await opens();
    assert.deepEqual([await shown(), await where(), await said(), await focused()], ["Dusk", "2 of 27", "Dusk, picture, 2 of 27", "Dusk, picture, 2 of 27"]);
    await page.press("ArrowRight");
    await page.sleep(150);
    assert.deepEqual([await shown(), await where()], ["Meadow", "3 of 27"]);
    for (let i = 0; i < 4; i += 1) await page.press("ArrowLeft");
    await page.sleep(150);
    assert.deepEqual([await shown(), await where()], ["Lagoon", "1 of 27"], "it stops at the first");
    const names = await page.evaluate(`[...document.querySelectorAll("${STAGE} button, ${STAGE} a")].map((el) => [el.getAttribute("aria-label"), el.getAttribute("aria-disabled")].filter(Boolean).join(" "))`);
    assert.deepEqual(names, ["Previous file true", "Next file", "Point at a spot in Lagoon", "Go with Lagoon", "More for lagoon.png", "Close preview"]);
    await page.press("Escape");
    await until(gone, "Escape closes");
    await settle();
    assert.equal(await page.evaluate(`document.activeElement === ${dusk}`), true, await focused());
    await page.press("Enter");
    await opens();
    assert.equal(await shown(), "Dusk", "Enter opens it too");
    await page.press("Escape");
    await until(gone, "Escape closes");
  });

  await inBox(`${at}: Escape in the file's own menu and question leaves the file open`, async () => {
    await press(dusk);
    await opens();
    await press(`document.querySelector('${STAGE} [data-craft="output-more"]')`);
    await until(`document.querySelector("[role=menu]")`, "the menu");
    await page.sleep(250);
    await page.press("Escape");
    await until(`!document.querySelector("[role=menu]")`, "the menu closes");
    assert.equal(await shown(), "Dusk");
    await page.sleep(200);
    await page.press("Escape");
    await until(gone, "then the file");
    await settle();
  });

  await inBox(`${at}: the draft, its selection and the focus stay, and the box is not covered`, async () => {
    await page.type(FIELD, DRAFT);
    await page.evaluate(`(${box}.setSelectionRange(2, 7), true)`);
    const before = await boxState();
    assert.deepEqual(before, { value: DRAFT, from: 2, to: 7, focus: true });
    await press(dusk);
    await opens();
    assert.deepEqual(await boxState(), before, "after opening");
    assert.equal(await page.evaluate(`(() => { const r = ${box}.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === ${box}; })()`), true, "it can be clicked");
    await press(`document.querySelector('${STAGE} [aria-label="Next file"]')`);
    await page.sleep(150);
    assert.equal(await shown(), "Meadow");
    assert.deepEqual(await boxState(), before, "after the next file");
    await page.press("ArrowRight");
    assert.equal(await shown(), "Meadow", "in the box an arrow key moves the caret");
    await page.evaluate(`(${box}.setSelectionRange(2, 7), true)`);
    await shot("draft");
    await page.press("Escape");
    await until(gone, "Escape closes the file from the box too");
    await settle();
    assert.deepEqual(await boxState(), before, "after closing");
  });

  await inBox(`${at}: a message is sent with a file open, and Escape closes the file before it stops the run`, async () => {
    await press(dusk);
    await opens();
    const many = await page.evaluate(`document.querySelectorAll("article[data-message-id]").length`);
    await page.evaluate(`(${box}.select(), true)`);
    await page.type(FIELD, "qa-files-while-working done");
    await page.press("Enter");
    await until(`document.querySelectorAll("article[data-message-id]").length > ${many}`, "it is sent");
    assert.deepEqual([await shown(), (await boxState()).value], ["Dusk", ""]);
    await until(`${LAST}.querySelector("[data-files-live] button[data-file-tile]")`, "the run's first file");
    await page.press("Escape");
    await until(gone, "the file closes");
    assert.equal(await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"]'))`), true, "the run still works");
    await settle();
  });

  await inBox(`${at}: a file of the working run stays open, in its place, when the run ends`, async () => {
    const lagoon = `${LAST}.querySelector('[data-files-live] [data-file-tile="home/lagoon.png"], [data-file-figure] [data-file-tile="home/lagoon.png"]')`;
    await until(`${LAST}.querySelector('[data-files-live] button[data-file-tile="home/lagoon.png"]')`, "Lagoon is ready");
    await watch(lagoon);
    await press(lagoon);
    await opens();
    if (beside) await kept("in the row");
    assert.equal(await shown(), "Lagoon");
    await shot("while-it-works");
    await watch(lagoon);
    await until(`!document.querySelector('button[aria-label^="Stop"]') && !${LAST}.querySelector("[data-files-live], .file-flight")`, "the run ends");
    await settle();
    if (beside) await kept("from the row into the reply", false);
    assert.equal(await shown(), "Lagoon");
    assert.match(await where(), /^1 of \d+$/);
    // Agent HTML runs only here, and only in the box it had before.
    assert.equal(await page.evaluate(`document.querySelectorAll("iframe").length`), 0);
    for (let i = 0; i < 8 && !(await page.evaluate(`Boolean(document.querySelector("${STAGE} iframe"))`)); i += 1) {
      await page.evaluate(`(document.querySelector('${STAGE} [aria-label="Next file"]').click(), true)`);
      await page.sleep(120);
      // On a phone a page that was not tapped is a picture (slice 07).
      if (phone && (await page.evaluate(`Boolean(document.querySelector("${STAGE} [data-here] .file-run"))`))) await press(`document.querySelector("${STAGE} [data-here] .file-run")`);
      await page.sleep(60);
    }
    assert.equal(await page.evaluate(`document.querySelector("${STAGE} iframe").getAttribute("sandbox")`), "allow-scripts");
    await shot("design");
    await close();
  });

  await inSlot(`${at}: a file from the wall opens here, Escape goes back to the wall and Close to the thread`, async () => {
    const line = `${REPLY}.querySelector("[data-files-line]")`;
    const wall = `document.querySelector("[data-file-folder]")`;
    await show(line, 300);
    for (const how of ["Escape", "Close"]) {
      await press(line);
      await until(wall, "the wall");
      await settle();
      await press(`document.querySelector('[data-file-folder] [aria-label="Open Dusk, picture"]')`);
      await opens();
      assert.equal(await page.evaluate(`Boolean(${wall})`), false, "the wall gave way");
      if (how === "Escape") {
        await page.press("ArrowRight");
        await page.sleep(150);
        await page.press("Escape");
        await until(wall, "the wall is back");
        await settle();
        assert.deepEqual([await focused(), await shown()], ["Open Meadow, picture", null]);
        await page.press("Escape");
        await until(`!${wall}`, "the wall closes");
      } else await close();
      await settle();
      assert.equal(await page.evaluate(`Boolean(${wall})`), false);
      assert.equal(await page.evaluate(`document.activeElement === ${line}`), true, `${how}: ${await focused()}`);
    }
  });

  if (beside) {
    const toggle = `document.querySelector('button[aria-pressed][aria-label*="nspector"]')`;
    await inSlot(`${at}: the inspector and a file share the slot, and the inspector is back as it was`, async () => {
      await press(toggle);
      await until(`document.querySelector('[data-holds="inspector"]')`, "the inspector");
      await settle();
      await page.evaluate(`(window.__inspector = document.querySelector('[data-craft="inspector-shell"] aside').firstElementChild.firstElementChild, true)`);
      await show(dusk, 160);
      await watch(dusk);
      await press(dusk);
      await opens();
      await kept("over the inspector");
      assert.deepEqual([await slot(), await page.evaluate(`window.__inspector.isConnected && !window.__inspector.checkVisibility()`)], ["file", true]);
      assert.match(await page.evaluate(`${toggle}.getAttribute("aria-label")`), /^Show inspector/);
      await watch(dusk);
      await close();
      await kept("back to the inspector");
      assert.deepEqual([await slot(), await page.evaluate(`window.__inspector.checkVisibility()`)], ["inspector", true], "the same one, with what was typed in it");
      await press(dusk);
      await opens();
      await press(toggle);
      await until(gone, "the inspector takes the slot");
      await settle();
      assert.equal(await slot(), "inspector");
      await press(toggle);
      await until(`document.querySelector('[data-holds="nothing"]')`, "the slot is closed");
      await settle();
    });

    await inSlot(`${at}: the edge sets the width, the clicked picture stays, and the width is kept`, async () => {
      const wide = () => page.evaluate(`Math.round(document.querySelector("${STAGE}").getBoundingClientRect().width)`);
      const edge = `document.querySelector('[aria-label="Open file width"]')`;
      await show(dusk, 160);
      await press(dusk);
      await opens();
      if (!(await page.evaluate(`Boolean(${edge})`))) {
        // The thread and the file have half of a small window each.
        const thread = await page.evaluate(`document.querySelector(".thread-scroller").clientWidth`);
        assert.ok(Math.abs((await wide()) - thread) <= 16 && thread < 380, `${await wide()} and ${thread}`);
        return close();
      }
      const first = await wide();
      await watch(dusk);
      const from = await point(edge);
      await mouse("mousePressed", from.x, 400);
      for (let i = 1; i <= 40; i += 1) {
        await mouse("mouseMoved", from.x + (i <= 20 ? i * 6 : 120 - (i - 20) * 9), 400);
        if (i % 3 === 0) await page.sleep(16);
      }
      await mouse("mouseReleased", from.x - 60, 400);
      await settle();
      await kept("dragged");
      const dragged = await wide();
      assert.notEqual(dragged, first);
      await close();
      await openThread();
      await show(dusk, 160);
      await press(dusk);
      await opens();
      assert.equal(await wide(), dragged, "after a reload");
      await page.evaluate(`(${edge}.focus(), true)`);
      await page.press("ArrowRight");
      await settle();
      assert.deepEqual([await shown(), await wide()], ["Dusk", dragged - 8], "on the edge an arrow key sets the width");
      await page.evaluate(`(${edge}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true)`);
      await settle();
      assert.equal(await wide(), first, "a double-click resets it");
      await close();
    });
  }

  await inSlot(`${at}: another thread never shows the file`, async () => {
    await show(dusk, 160);
    await press(dusk);
    await opens();
    if (phone) await page.click('header button[aria-label="Back"]');
    else await page.clickText("Release checklist");
    await until(`!document.querySelector("header")?.innerText.includes("Metronome click sound")`, "the thread is left");
    await settle();
    assert.equal(await shown(), null);
    await openThread();
  });
}
