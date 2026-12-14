/**
 * Pictures in the composer: a sharp upright thumbnail at once, the text the agent gets of a
 * screenshot, the prepared copy in three sizes, zoom, the two shortcuts for an error, and a real
 * send that claims no more than it did (PR 12 / ADR 0064). Needs a Mac: ImageIO and Vision.
 *
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route / \
 *     --script ops/qa/scripts/attachment-images.mjs \
 *     --agy-replay ops/qa/fixtures/agy-interrupted-stream.jsonl --out /tmp/pr12-shots
 */
import { CRASH_LINES, drawPicture, jpegClaiming, withExif } from "../imageFixtures.mjs";
import { clearTiles, openSampleThread, setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';
const VIEWER = "[data-attachment-viewer]";
const SKY = [96, 165, 220];
const GRASS = [88, 150, 84];
const HOUSE = [196, 96, 72];

/** Drawn once for all sizes and themes. A name per run keeps the files apart. */
const crash = drawPicture({ width: 1170, height: 2532, lines: CRASH_LINES, size: 44, top: 260, dark: true });
/** Lying on its side with the note "turn me", as an iPhone stores an upright photo. */
const photo = drawPicture({
  type: "heic", width: 4032, height: 3024, properties: { Orientation: 6 },
  boxes: [[0, 0, 2000, 3024, SKY], [2000, 0, 2032, 3024, GRASS], [1500, 1100, 900, 800, HOUSE]]
});
const settings = drawPicture({ width: 1170, height: 1400, lines: ["Crash reports", "Send error logs automatically", "Notifications", "Sound and haptics"], size: 48, top: 120 });

export default async function ({ page: tab, width, theme, assert, control, shot }) {
  const policy = await tab.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  assert.equal(policy?.attachments, true, "run with HUB_ATTACHMENTS_TEST_ONLY=on");
  const tag = `${width}-${theme}`;

  const until = async (expression, what, ms = 45_000) => {
    const end = Date.now() + ms;
    while (!(await tab.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("images-failed");
        assert.fail(`${what}\n${await tab.evaluate(`(document.querySelector(${JSON.stringify(VIEWER)}) ?? document.querySelector("main"))?.innerText.slice(-900) ?? ""`)}`);
      }
      await tab.sleep(80);
    }
  };
  /** Pastes pictures. Answers how long the first one took to stand in its tile, in ms. */
  const attach = (files) =>
    tab.evaluate(`(async () => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      const dt = new DataTransfer();
      for (const f of ${JSON.stringify(files.map(([name, type, bytes]) => ({ name, type, data: bytes.toString("base64") })))}) {
        dt.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
      }
      const start = performance.now();
      t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      while (performance.now() - start < 1500) {
        const img = document.querySelector("[data-attachment-tile] img");
        if (img?.complete && img.naturalWidth > 0) return performance.now() - start;
        await new Promise((r) => requestAnimationFrame(r));
      }
      return null;
    })()`);
  const tile = (n) => `document.querySelector('[data-attachment-tile]:nth-child(${n})')`;
  const tileText = (n) => `(${tile(n)}?.innerText ?? "")`;
  const thumb = (n) => `${tile(n)}?.querySelector("img")`;
  const viewerText = `(document.querySelector(${JSON.stringify(VIEWER)})?.innerText ?? "")`;
  const payload = `(document.querySelector('[data-agent-sees-payload]')?.textContent ?? "")`;
  const facts = `(document.querySelector('[data-prepared-facts]')?.innerText ?? "")`;
  const draft = `document.querySelector(${JSON.stringify(COMPOSER)}).value`;
  const open = async (n) => {
    await tab.click(`[data-attachment-tile]:nth-child(${n}) [data-tile-trigger]`);
    await tab.waitFor(VIEWER, 5_000);
  };
  const close = async () => {
    await tab.press("Escape");
    await until(`!document.querySelector(${JSON.stringify(VIEWER)})`, "viewer closes");
  };
  const noSideways = async (what) =>
    assert.ok(await tab.evaluate(`document.querySelector(${JSON.stringify(VIEWER)}).scrollWidth <= document.querySelector(${JSON.stringify(VIEWER)}).clientWidth + 1`), `${what}: nothing sticks out sideways`);

  await openSampleThread(tab, width);
  await clearTiles(tab);
  await setDraft(tab, "");
  const name = `crash-${tag}.png`;

  await control(`${tag}: a screenshot stands in its tile at once, and the hub's copy takes its place without a jump`, async () => {
    const took = await attach([[name, "image/png", crash]]);
    assert.ok(took !== null && took < 100, `the thumbnail took ${took === null ? "too long" : `${Math.round(took)} ms`}`);
    const before = await tab.evaluate(`(() => { const r = ${thumb(1)}.getBoundingClientRect(); return [r.width, r.height]; })()`);
    await until(`${thumb(1)}?.dataset.thumb === "hub"`, "the hub's thumbnail arrives");
    const after = await tab.evaluate(`(() => { const r = ${thumb(1)}.getBoundingClientRect(); return [r.width, r.height, ${thumb(1)}.naturalWidth]; })()`);
    assert.deepEqual(after.slice(0, 2), before, "same size before and after");
    assert.ok(after[2] >= 3 * after[0], `sharp on every screen (${after[2]} px for ${after[0]})`);
    await until(`${tileText(1)}.includes("Text only")`, "the tile says what goes along");
    assert.match(await tab.evaluate(`${tile(1)}.querySelector("[data-tile-trigger]").getAttribute("aria-label")`), /Text only/, "and says it aloud");
  });

  await control(`${tag}: a tap on a shortcut writes after his words and sends nothing`, async () => {
    await until(`document.querySelectorAll("[data-screenshot-chip]").length === 2`, "two shortcuts for an error");
    assert.deepEqual(await tab.evaluate(`[...document.querySelectorAll("[data-screenshot-chip]")].map((b) => b.innerText)`), ["Fix this", "Explain this"]);
    await setDraft(tab, "Only touch the streak card.");
    await tab.sleep(150);
    await shot("crash-chips");
    const sent = await tab.evaluate(`document.querySelectorAll("[data-sent-attachments]").length`);
    await tab.click('[data-screenshot-chip="fix"]');
    await until(`${draft} === "Only touch the streak card. Fix the error in this screenshot."`, "the words stand after his own");
    assert.deepEqual(
      await tab.evaluate(`(() => { const t = document.querySelector(${JSON.stringify(COMPOSER)}); return [t.selectionStart, t.selectionEnd, t.value.length]; })()`).then(([a, b, end]) => [a === end, b === end]),
      [true, true],
      "the cursor is at the end"
    );
    assert.equal(await tab.evaluate(`document.querySelectorAll("[data-screenshot-chip]").length`), 0, "the shortcuts are gone once used");
    assert.equal(await tab.evaluate(`document.querySelectorAll("[data-sent-attachments]").length`), sent, "nothing was sent");
    await shot("chip-used");
  });

  await control(`${tag}: the viewer says that only the text goes, and shows the copy in three sizes`, async () => {
    await open(1);
    await until(`${payload}.includes("TypeError")`, "the text of the picture");
    const text = await tab.evaluate(viewerText);
    assert.match(text, /gets only the text below, not the picture itself/);
    assert.match(await tab.evaluate(payload), /^\[Only the text in this picture was sent, not the picture itself/);
    assert.match(text, /Prepared copy, not sent/);
    await until(`/1053 × 2279 · PNG · .* · no location or camera data/.test(${facts})`, "the facts of the standard copy");
    await tab.sleep(250);
    await shot("crash-agent-view");
    await noSideways("agent view");
    const panel = await tab.evaluate(`document.querySelector('[data-agent-sees-panel]').getBoundingClientRect().height`);
    assert.ok(panel >= 180, `the text has room to be read (${Math.round(panel)} px)`);
    const tokens = await tab.evaluate(`document.querySelector('[data-agent-sees-tokens]').innerText`);
    await tab.click('[data-picture-size="compact"]');
    await until(`${facts}.startsWith("729 × 1578")`, "the small copy");
    await until(`document.querySelector('[data-agent-sees-tokens]').innerText === ${JSON.stringify(tokens)}`, "the estimate counts the text, so it stays");
    await tab.evaluate(`(document.querySelector("[data-prepared-picture]").scrollIntoView({ block: "end" }), true)`);
    await tab.sleep(250);
    await shot("crash-small-copy");
    await close();
    await tab.sleep(900);
    const saved = await tab.evaluate(`(async () => {
      const id = localStorage.getItem("luka_last_thread_id");
      const { threads } = await (await fetch("/api/threads")).json();
      const thread = threads.find((t) => t.id === id);
      const { draft } = await (await fetch("/api/attachments/drafts?" + new URLSearchParams({ workspaceId: thread.workspaceId, threadId: id }))).json();
      return draft.items[0]?.selection;
    })()`);
    assert.deepEqual(saved, { resizePreset: "compact" }, "the draft keeps the size");
  });

  await control(`${tag}: the original zooms with a button, a double tap, a pinch and the keyboard`, async () => {
    await open(1);
    await tab.click('[data-viewer-tab="original"]');
    const box = `document.querySelector("[data-original-panel] [data-zoom-box]")`;
    const shown = `${box}.querySelector("img").getBoundingClientRect().width`;
    await until(`Boolean(${box}?.querySelector("img[data-ready]"))`, "the original opens");
    const fit = await tab.evaluate(shown);
    assert.ok(await tab.evaluate(`${box}.scrollHeight <= ${box}.clientHeight + 1`), "it fits whole");
    await tab.sleep(200);
    await shot("original-fit");
    await tab.click("[data-original-panel] [data-zoom-toggle]");
    await until(`${shown} >= ${fit} * 1.9`, "the button zooms in");
    await shot("original-zoomed");
    await tab.click("[data-original-panel] [data-zoom-toggle]");
    await until(`Math.abs(${shown} - ${fit}) < 1`, "and back");
    const touch = (type, points) => tab.evaluate(`(() => {
      const el = ${box};
      const r = el.getBoundingClientRect();
      const all = ${JSON.stringify(points)}.map(([x, y], i) => new Touch({ identifier: i, target: el, clientX: r.left + x, clientY: r.top + y }));
      el.dispatchEvent(new TouchEvent(${JSON.stringify(type)}, { touches: ${type === "touchend" ? "[]" : "all"}, changedTouches: all, bubbles: true, cancelable: true }));
      return ${shown};
    })()`);
    for (let i = 0; i < 2; i += 1) {
      await touch("touchstart", [[90, 120]]);
      await touch("touchend", [[90, 120]]);
    }
    assert.ok((await tab.evaluate(shown)) >= fit * 1.9, "a double tap zooms in");
    await tab.evaluate(`(${box}.focus(), true)`);
    await tab.press("0");
    await until(`Math.abs(${shown} - ${fit}) < 1`, "0 fits it again");
    await touch("touchstart", [[100, 120], [140, 120]]);
    const twice = await touch("touchmove", [[80, 120], [160, 120]]);
    await touch("touchend", [[80, 120]]);
    assert.ok(Math.abs(twice - fit * 2) < 2, `two fingers twice as far apart make it twice as large (${Math.round(fit)} to ${Math.round(twice)})`);
    await noSideways("original");
    await close();
  });

  await control(`${tag}: sends the text only, and the sent file says so and keeps its size choice`, async () => {
    await tab.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await tab.press("Enter");
    await until(`document.querySelector("main").innerText.includes(${JSON.stringify(`I got 1 file: ${name}`)})`, "the agent got it", 20_000);
    const chip = `[...document.querySelectorAll('[data-sent-attachment]')].find((b) => b.innerText.includes(${JSON.stringify(name)}))`;
    await until(`${chip}?.innerText.includes("Text only") && Boolean(${chip}.querySelector('img[data-thumb="hub"]'))`, "the receipt has the picture and the same words");
    await tab.evaluate(`(${chip}.scrollIntoView({ block: "center" }), true)`);
    await tab.sleep(200);
    await shot("sent-picture");
    await tab.evaluate(`(${chip}.click(), true)`);
    await until(`document.querySelector('[data-receipt-omission]')?.innerText === "The agent got the text the hub read in this picture, not the picture itself."`, "it says what did not go along");
    await until(`Boolean(document.querySelector('[data-sent-attachment-viewer] img[data-ready]'))`, "the original opens");
    await tab.sleep(250);
    await shot("sent-picture-open");
    const kept = await tab.evaluate(`(async () => {
      const id = localStorage.getItem("luka_last_thread_id");
      const { messages } = await (await fetch("/api/threads/" + id)).json();
      return messages.flatMap((m) => m.metadata?.attachments ?? []).filter((a) => a.filename === ${JSON.stringify(name)}).map((a) => [a.deliveryMode, a.selection]);
    })()`);
    assert.deepEqual(kept, [["inline_text", { resizePreset: "compact" }]]);
    await tab.press("Escape");
    await until(`!document.querySelector('[data-sent-attachment-viewer]')`, "receipt closes");
  });

  await control(`${tag}: a rotated HEIC waits calmly for the hub and stands upright; nothing doubtful gets a shortcut`, async () => {
    await clearTiles(tab);
    await setDraft(tab, "");
    const broken = withExif(jpegClaiming(900, 600, { cut: true }), 1);
    await attach([
      [`garden-${tag}.heic`, "image/heic", photo],
      [`settings-${tag}.png`, "image/png", settings],
      [`broken-${tag}.jpg`, "image/jpeg", broken]
    ]);
    assert.ok(await tab.evaluate(`Boolean(${tile(1)}.querySelector(".att-thumb svg, .att-thumb img"))`), "a placeholder until then");
    await until(`${thumb(1)}?.dataset.thumb === "hub"`, "the hub's copy of the HEIC");
    const colors = await tab.evaluate(`(() => {
      const img = ${thumb(1)};
      const c = document.createElement("canvas");
      [c.width, c.height] = [img.naturalWidth, img.naturalHeight];
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const at = (x, y) => [...g.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), 1, 1).data].slice(0, 3);
      return { tall: c.height > c.width, top: at(0.1, 0.1), bottom: at(0.1, 0.9) };
    })()`);
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 24);
    assert.ok(colors.tall && near(colors.top, SKY) && near(colors.bottom, GRASS), `upright, sky above: ${JSON.stringify(colors)}`);
    await until(`${tileText(1)}.includes("Name only") && ${tileText(2)}.includes("Text only") && ${tileText(3)}.includes("Name only")`, "each tile says what goes along");
    await until(`Boolean(${tile(3)}.querySelector(".att-thumb svg")) && !${thumb(3)}`, "a damaged picture shows its icon, not an empty square");
    assert.equal(await tab.evaluate(`document.querySelectorAll("[data-screenshot-chip]").length`), 0, "a settings page is no error");
    await tab.sleep(150);
    await shot("three-pictures");

    await open(1);
    await until(`/No readable text was found in this picture/.test(${viewerText})`, "the real reason");
    await until(`/1342 × 1789 · JPEG/.test(${facts})`, "an upright copy");
    await tab.sleep(250);
    await shot("heic-agent-view");
    await tab.click('[data-viewer-tab="original"]');
    await until(`/This browser cannot show this kind of picture\\. This is the hub.s copy, 3024 × 4032/.test(${viewerText})`, "the copy is not called the original");
    await until(`Boolean(document.querySelector("[data-original-panel] img[data-ready]"))`, "and it is shown");
    await tab.sleep(250);
    await shot("heic-original");
    await close();

    await open(3);
    await until(`/This picture is damaged and could not be opened/.test(${viewerText})`, "a damaged picture says so");
    assert.equal(await tab.evaluate(`Boolean(document.querySelector("[data-prepared-picture]"))`), false, "and has no copy");
    await tab.sleep(150);
    await shot("damaged");
    await close();
    await clearTiles(tab);
  });
}
