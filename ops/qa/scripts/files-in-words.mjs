/**
 * Files stand in the words of a reply (ADR 0082 slice 04).
 *
 *   HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake \
 *     --script ops/qa/scripts/files-in-words.mjs --widths 1440,1024,390 --themes light,dark
 *
 * The fake Claude streams a reply that names its files. While it streams no path shows and a name
 * is the file as soon as it is whole. The reader has scrolled up when the run ends: the line they
 * read stays where it is. After a reload the pictures are held back, and nothing moves when they come.
 * Then the keyboard, the names VoiceOver says, the queue and the wall.
 */
const FIELD = 'textarea[aria-label="Message"]';
const REPLY = `[...document.querySelectorAll("article[data-message-id]")].at(-1)`;
const count = (selector) => `${REPLY}?.querySelectorAll(${JSON.stringify(selector)}).length ?? 0`;

/** Notes, every frame, what the last reply shows. Runs before the page's own code. */
const WATCH = `window.__seen = { paths: [], names: 0 };
window.__held = [];
if (sessionStorage.getItem("qa-hold")) {
  // Pictures of files wait here until the check lets them go.
  const set = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (window.__held && this.tagName === "IMG" && name === "src" && /outputs/.test(value)) window.__held.push(() => set.call(this, name, value));
    else set.call(this, name, value);
  };
  // React sets it a second time, as a property.
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  Object.defineProperty(HTMLImageElement.prototype, "src", { ...src, set(value) { this.setAttribute("src", value); } });
}
(function look() {
  const reply = [...document.querySelectorAll("article[data-message-id]")].at(-1);
  const words = reply?.querySelector(".md-stream");
  if (words) {
    const path = /\\S*(?:file:\\/\\/|\\/outputs\\/)\\S*/.exec(words.innerText)?.[0];
    if (path) window.__seen.paths.push(path);
    window.__seen.names = Math.max(window.__seen.names, words.querySelectorAll("[data-file-name]").length);
  }
  requestAnimationFrame(look);
})();`;

export default async function filesInWords({ page, base, width, theme, assert, control, shot }) {
  const at = `${width}-${theme}`;
  const phone = width < 900;
  await page.addInitScript(WATCH);
  const openThread = async () => {
    await page.goto(`${base}/`);
    await page.waitFor("#root > *");
    await page.sleep(700);
    // The phone comes back to the thread it had open.
    if (await page.evaluate(`document.querySelector("header")?.innerText.includes("Metronome click sound") ?? false`)) return;
    if (phone) {
      await page.click('button[aria-label="Open projects and threads"]');
      await page.sleep(400);
    }
    await page.clickText("Metronome click sound");
    await page.waitFor(FIELD);
    await page.sleep(500);
  };
  const until = async (expression, what, ms = 30_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(`Boolean(${expression})`))) {
      assert.ok(Date.now() < end, `timed out: ${what}`);
      await page.sleep(60);
    }
  };
  /** Clicks in the last reply: the thread keeps the one of an earlier theme. */
  const press = (selector) => page.evaluate(`(() => { const el = ${REPLY}.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: "center" }); el.focus(); el.click(); return true; })()`);
  const focused = () => page.evaluate(`document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? ""`);

  await openThread();
  await page.type(FIELD, "qa-files-in-words");
  await page.press("Enter");
  await until(`${REPLY}?.querySelector(".md-stream")?.innerText.includes("Dusk")`, "the reply streams");
  await shot("streaming");
  await until(`${REPLY}.innerText.includes("That is")`, "the words are there, but for the last one that the page holds back");
  await page.sleep(500);

  await control(`${at}: while it streams a name is its file, and no path shows`, async () => {
    const seen = await page.evaluate(`({ paths: window.__seen.paths, names: window.__seen.names })`);
    assert.deepEqual(seen, { paths: [], names: 16 });
    assert.equal(await page.evaluate(count("[data-file-figure]")), 0, "figures wait for the end");
  });
  await control(`${at}: the line being read stays where it is when the run ends`, async () => {
    // With the wheel, as a reader does it, until the page's own paragraph is the top line. Every
    // figure of the first paragraph lands above it. A low window has room to scroll that far.
    const size = await page.evaluate(`({ height: innerHeight, scale: devicePixelRatio })`);
    if (!phone) await page.setViewport({ width, height: 420, mobile: false, scale: size.scale });
    const top = `[...${REPLY}.querySelectorAll("p")].find((p) => p.innerText.includes("The same look on the web")).getBoundingClientRect().top`;
    const edge = await page.evaluate(`${REPLY}.closest("main, [data-craft='thread-scroll'], section").getBoundingClientRect().top`);
    await page.wheel(width / 2, 200, -30);
    await page.sleep(300);
    await page.wheel(width / 2, 200, (await page.evaluate(top)) - edge);
    await page.sleep(700);
    const read = await page.evaluate(top);
    assert.ok(Math.abs(read - edge) < 24, `the paragraph is the top line: ${read}, the edge is ${edge}`);
    assert.equal(await page.evaluate(count("[data-file-figure]")), 0, "the run still works");
    await until(count("[data-file-figure]"), "the run ends");
    await page.sleep(900);
    const after = await page.evaluate(top);
    assert.ok(Math.abs(after - read) <= 1, `moved from ${read} to ${after}`);
    if (!phone) await page.setViewport({ width, ...size, mobile: false });
  });

  await page.evaluate(`(${REPLY}.scrollIntoView({ block: "start" }), true)`);
  await page.sleep(900);
  await shot("reply-top");
  await page.evaluate(`(${REPLY}.querySelector("[data-files-line]").scrollIntoView({ block: "end" }), true)`);
  await page.sleep(900);
  await shot("reply-end");

  await control(`${at}: each file is drawn once, then the queue and the line`, async () => {
    assert.deepEqual(await page.evaluate(`[...${REPLY}.querySelectorAll("[data-file-figure]")].map((f) => [f.dataset.fileFigure, f.querySelectorAll("[data-file-tile]").length])`), [["row", 3], ["one", 1], ["strip", 5]]);
    assert.equal(await page.evaluate(count("[data-file-queue] > li")), 3);
    assert.match(await page.evaluate(`${REPLY}.querySelector("[data-files-line]").innerText`), /All 27 files\s*9 pictures, 1 clip, 16 documents, 1 other file/);
    assert.equal(await page.evaluate(count("[data-output-collection]")), 0);
  });
  await control(`${at}: a name keeps its full stop, and nothing is wider than the page`, async () => {
    const loose = await page.evaluate(`[...${REPLY}.querySelectorAll(".file-name-line")].filter((line) => {
      const end = line.lastChild;
      if (end.nodeType !== 3 || !end.data) return false;
      const range = document.createRange(); range.selectNodeContents(end);
      const [stop, name] = [range.getBoundingClientRect(), line.firstChild.getBoundingClientRect()];
      return stop.top > name.bottom || stop.bottom < name.top || stop.left < name.right - 1;
    }).map((line) => line.innerText)`);
    assert.deepEqual(loose, []);
    assert.ok(await page.evaluate(`[...${REPLY}.querySelectorAll(".file-name-line, .file-figure, .file-queue, .file-last-line")].every((el) => el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0)`));
  });

  await page.evaluate(`(sessionStorage.setItem("qa-hold", "1"), true)`);
  await openThread();
  await until(`${REPLY}?.querySelector("[data-file-figure]")`, "the reply is there after a reload");
  await page.sleep(500);
  await control(`${at}: nothing moves when the pictures load`, async () => {
    const places = () => page.evaluate(`(() => {
      const top = ${REPLY}.getBoundingClientRect().top;
      return [...${REPLY}.querySelectorAll("p, h2, table, .file-name-line, [data-file-tile], figcaption, [data-file-queue], [data-files-line]")].map((el) => {
        const r = el.getBoundingClientRect();
        return [el.className || el.tagName, r.left, r.top - top, r.width, r.height].map((v) => (typeof v === "number" ? Math.round(v * 10) / 10 : v)).join(" ");
      });
    })()`);
    const before = await places();
    assert.equal(await page.evaluate(`[...${REPLY}.querySelectorAll("img")].filter((img) => img.src).length`), 0, "no picture has loaded yet");
    await page.evaluate(`(() => { const held = window.__held; window.__held = null; sessionStorage.removeItem("qa-hold");
      ${REPLY}.querySelectorAll("img").forEach((img) => { img.loading = "eager"; }); held.forEach((go) => go()); return true; })()`);
    await until(`(() => { const all = [...${REPLY}.querySelectorAll("img")]; return all.length >= 13 && all.every((img) => img.complete && img.naturalWidth); })()`, "every picture loads");
    await page.sleep(300);
    assert.deepEqual(await places(), before);
  });

  await control(`${at}: names, tiles and buttons work with the keyboard and say what they are`, async () => {
    const said = await page.evaluate(`[...${REPLY}.querySelectorAll("[data-file-name], [data-file-tile], [data-file-queue] button, [data-files-line]")].filter((el) => el.matches("button")).map((el) => el.getAttribute("aria-label") ?? el.innerText.replace(/\\s+/g, " "))`);
    assert.deepEqual(said.slice(0, 6), ["Lagoon, picture", "Dusk, picture", "Meadow, picture", "Open Lagoon, picture", "Open Dusk, picture", "Open Meadow, picture"]);
    assert.ok(said.includes("Copy Build the names") && said.includes("Open Build the names, document"), said.join(" | "));
    await page.evaluate(`(${REPLY}.querySelector("[data-file-name]").focus(), true)`);
    const walked = [await focused()];
    for (let i = 0; i < 5; i += 1) {
      await page.press("Tab");
      walked.push(await focused());
    }
    assert.deepEqual(walked, said.slice(0, 6));
    await shot("focus");
    await page.evaluate(`(${REPLY}.querySelector("[data-file-name]").focus(), true)`);
    await page.press("Enter");
    await until(`document.querySelector('[data-craft="inspector-item"], [data-craft="output-viewer"], [role="dialog"]')`, "Enter opens the file");
    await page.sleep(500);
    await shot("opened");
    await page.press("Escape");
    await page.sleep(600);
    assert.equal(await focused(), "Lagoon, picture");
    // The last tile of the strip comes into view when it gets the focus.
    assert.ok(await page.evaluate(`(async () => {
      const tile = [...${REPLY}.querySelectorAll('[data-file-figure="strip"] [data-file-tile]')].at(-1);
      tile.focus(); await new Promise((r) => setTimeout(r, 400));
      const [a, b] = [tile.getBoundingClientRect(), tile.closest("[data-file-figure]").getBoundingClientRect()];
      return a.right <= b.right + 5 && a.left >= b.left - 5;
    })()`));
  });

  await control(`${at}: Copy marks the next prompt, also after a reload`, async () => {
    await page.cdp("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] }).catch(() => undefined);
    const next = () => page.evaluate(`${REPLY}.querySelector('[data-file-queue] [aria-current="step"]')?.innerText.replace(/\\s+/g, " ")`);
    assert.match(await next(), /^1 Build the names/);
    await press('[data-file-queue] button[aria-label="Copy Build the names"]');
    await until(`${REPLY}.querySelector('button[aria-label="Copied Build the names"]')`, "it says Copied");
    assert.match(await next(), /^2 Build the wall/);
    await shot("queue");
  });

  await control(`${at}: the wall has every file, by folder and by kind`, async () => {
    await press("[data-files-line]");
    await until(`document.querySelectorAll("[data-file-folder] [data-output-path]").length === 27`, "27 files on the wall");
    await page.sleep(700);
    await shot("wall");
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll("[data-file-folder]")].map((el) => el.dataset.fileFolder)`), ["", "clips", "home", "notes", "prompts", "site", "steps"]);
    await page.evaluate(`([...document.querySelectorAll(".file-wall-kind")].find((b) => b.innerText === "9 pictures").click(), true)`);
    await page.sleep(100);
    assert.equal(await page.evaluate(`document.querySelectorAll("[data-file-folder] [data-output-path]").length`), 9);
    await page.click('[data-file-folder] [aria-label="Open Dusk, picture"]');
    await page.sleep(600);
    await shot("wall-file");
    await page.press("Escape");
    await page.sleep(500);
    await page.press("Escape");
    await page.sleep(500);
  });
}
