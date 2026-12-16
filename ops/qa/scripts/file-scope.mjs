/* global process */
/**
 * Files stay in their thread, and Delete waits under More (ADR 0075 F40 and F71, S27;
 * iPhone audit 05 session 03).
 *
 *   node ops/qa/shots.mjs --route / --widths 1440,390 --themes light,dark \
 *     --script ops/qa/scripts/file-scope.mjs --out /tmp/file-scope
 *   FILE_SCOPE_DELETE=1 node ops/qa/shots.mjs --route / --widths 390 --themes dark --script ...
 *     (also deletes the sample sketch for real, once: run it on its own hub)
 *
 * The sample's two files belong to "Metronome click sound". The Inspector's Files must not list
 * them in "Lesson plan for week two" or on Home, and must list both in their own thread. A file
 * opened slowly must not open over the thread you switched to. The viewer names the file and
 * the engine ("Claude"), shows its full path on demand, keeps Delete under More, asks about the
 * exact file, and never moves Close.
 */
const FILES = '[data-craft="files-run"]';
const VIEWER = '[role="dialog"]:has(button[aria-label="Close preview"])';
const CLOSE = 'button[aria-label="Close preview"]';
const MORE = 'button[data-craft="output-more"]';
const CONFIRM = '[data-craft="output-delete-confirm"]';

export default async function ({ page, width, theme, base, assert, control, shot }) {
  const desktop = width >= 900;
  const tag = `${width}-${theme}`;
  const until = async (expression, what, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("file-scope-failed");
        assert.fail(`${what}\n${await page.evaluate(`document.body.innerText.slice(0, 600)`)}`);
      }
      await page.sleep(60);
    }
  };
  // The card's own label ("Open, waveform.svg, image"), the same before and after this change.
  const fileNames = () => page.evaluate(`[...document.querySelectorAll('${FILES} button[aria-label*=", "]')].map((b) => b.getAttribute("aria-label").split(", ")[1]).filter((n) => n && !/^(Copy|Copied)/.test(n))`);
  const openFile = (name) => page.evaluate(`([...document.querySelectorAll('${FILES} button[aria-label*=", "]')].find((b) => b.getAttribute("aria-label").split(", ")[1] === ${JSON.stringify(name)})?.click(), true)`);
  const openThread = async (title) => {
    const scope = desktop ? "aside" : '[role="dialog"]';
    if (!desktop) {
      await page.waitFor('button[aria-label="Open projects and threads"]', 10_000);
      await page.click('button[aria-label="Open projects and threads"]');
    }
    await page.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
    await page.evaluate(`(() => { document.querySelector(${JSON.stringify(`${scope} button[aria-label^="Open Rhythm"]`)})?.click(); return true; })()`);
    await page.sleep(300);
    await page.evaluate(`(() => {
      [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})]
        .find((b) => b.textContent.includes(${JSON.stringify(title)})).click();
      return true;
    })()`);
    await until(`[...document.querySelectorAll("h1, h2, header")].some((h) => h.textContent.includes(${JSON.stringify(title)}))`, `${title} is open`);
    await page.waitFor('textarea[aria-label="Message"]', 10_000);
    await page.sleep(400);
  };
  /** ⌥⌘2 opens Files from a thread and from Home (where the button lives in View). */
  const openFiles = async () => {
    await page.press("Alt+Meta+2");
    await until(`document.querySelector('[data-craft="inspector"]')?.dataset.view === "files"`, "⌥⌘2 opened Files");
    await page.sleep(500);
  };
  const closeInspector = async () => {
    await page.evaluate(`(document.querySelector('button[aria-label="Close inspector"]')?.click(), true)`);
    await page.sleep(400);
  };
  const rect = (selector) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(",") : null; })()`);

  await page.evaluate(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("luka_hub_inspector")) localStorage.removeItem(k); return true; })()`);
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);

  await control(`${tag}: Files in another thread lists none of the Metronome thread's files`, async () => {
    await openThread("Lesson plan for week two");
    await openFiles();
    const names = await fileNames();
    await shot("files-other-thread");
    assert.deepEqual(names, [], `"Lesson plan for week two" lists ${names.join(", ")}`);
    await closeInspector();
  });

  await control(`${tag}: Files on Home lists no thread's files, not even the one just left`, async () => {
    await openThread("Metronome click sound");
    // Home: the new-draft page on the Mac layout, "Home" in the narrow drawer.
    if (!desktop) {
      await page.click('button[aria-label="Open projects and threads"]');
      await page.waitFor('[role="dialog"] [data-craft="sidebar-row"]', 10_000);
    }
    const scope = desktop ? "aside" : '[role="dialog"]';
    const label = desktop ? "New thread" : "Home";
    await page.evaluate(`([...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((b) => (b.getAttribute("aria-label") || b.textContent.trim()) === ${JSON.stringify(label)}).click(), true)`);
    await until(`![...document.querySelectorAll("header, [data-calm-titlebar]")].some((h) => h.textContent.includes("Metronome"))`, "Home is showing");
    await page.sleep(600);
    await openFiles();
    const names = await fileNames();
    await shot("files-home");
    assert.deepEqual(names, [], `Home lists ${names.join(", ")}`);
    await closeInspector();
  });

  if (desktop) {
    await control(`${tag}: Files behind the Inbox lists none of the thread under it`, async () => {
      await openThread("Metronome click sound");
      await page.evaluate(`([...document.querySelectorAll("aside button")].find((b) => (b.getAttribute("aria-label") || b.textContent.trim()) === "Inbox").click(), true)`);
      await until(`Boolean(document.querySelector('[aria-label="Close Inbox"]'))`, "the Inbox is open");
      await page.press("Alt+Meta+2");
      await until(`document.querySelector('[data-craft="inspector"]')?.dataset.view === "files"`, "⌥⌘2 opened Files");
      await page.sleep(400);
      const names = await fileNames();
      assert.deepEqual(names, [], `the Inbox's Files lists ${names.join(", ")}`);
      await page.evaluate(`(document.querySelector('[aria-label="Close Inbox"]').click(), true)`);
      await until(`!document.querySelector('[aria-label="Close Inbox"]')`, "the Inbox closed");
      await page.sleep(400);
      assert.deepEqual((await fileNames()).sort(), ["click-sounds.md", "waveform.svg"], "back in the thread, its files return");
      await closeInspector();
    });
  }

  await control(`${tag}: Files in its own thread lists both, with whole names on the Session card`, async () => {
    await openThread("Metronome click sound");
    await openFiles();
    const names = (await fileNames()).sort();
    assert.deepEqual(names, ["click-sounds.md", "waveform.svg"]);
    await page.evaluate(`(document.querySelector('[data-craft="inspector"] button[aria-keyshortcuts="Escape"]')?.click(), true)`);
    await until(`document.querySelector('[data-craft="inspector"]')?.dataset.view === "overview"`, "back on Session");
    const chips = await page.evaluate(`[...document.querySelectorAll('[data-craft="session-overview"] [data-file-chip]')].map((c) => ({ text: c.textContent, cut: c.querySelector("[data-file-chip-name]").scrollWidth > c.querySelector("[data-file-chip-name]").clientWidth + 1 }))`);
    await shot("session-card");
    assert.deepEqual(chips.map((c) => c.text).sort(), ["click-sounds.md", "waveform.svg"], "the Session card names both files");
    assert.ok(chips.every((c) => !c.cut), `a name is cut: ${JSON.stringify(chips)}`);
  });

  await control(`${tag}: the viewer names file and engine, keeps Delete under More and Close still`, async () => {
    await page.press("Alt+Meta+2");
    await until(`document.querySelector('[data-craft="inspector"]')?.dataset.view === "files"`, "Files is open");
    await page.sleep(300);
    await openFile("waveform.svg");
    await until(`Boolean(document.querySelector('${VIEWER}'))`, "the viewer opened");
    await page.sleep(400);
    const header = await page.evaluate(`document.querySelector('${VIEWER} [data-craft="output-subtitle"]')?.textContent ?? ""`);
    assert.match(header, /waveform\.svg/, "the subtitle names the file");
    assert.match(header, /Claude/, `the subtitle names the engine as "Claude": ${header}`);
    assert.doesNotMatch(header, /claude/, "no lower-case engine id");
    const topDelete = await page.evaluate(`[...document.querySelectorAll('${VIEWER} button')].filter((b) => /delete/i.test(b.getAttribute("aria-label") ?? b.textContent)).length`);
    assert.equal(topDelete, 0, "Delete is not in the header row");
    await shot("viewer");
    const closeBefore = await rect(CLOSE);
    await page.click(MORE);
    await until(`[...document.querySelectorAll('[role="menuitem"]')].some((i) => /Delete/.test(i.textContent))`, "More lists Delete");
    await shot("viewer-more");
    const items = await page.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent.trim())`);
    assert.ok(items.some((i) => /Show full path/.test(i)), `More offers the full path: ${items.join(" | ")}`);
    // The full path on demand.
    await page.evaluate(`([...document.querySelectorAll('[role="menuitem"]')].find((i) => /Show full path/.test(i.textContent)).click(), true)`);
    await until(`Boolean(document.querySelector('${VIEWER} [data-craft="output-path"]'))`, "the path shows");
    const shown = await page.evaluate(`document.querySelector('${VIEWER} [data-craft="output-path"]').textContent`);
    assert.match(shown, /runs\/qa-run-click-1\/outputs\/waveform\.svg$/, `full path: ${shown}`);
    // Delete asks about this exact file, and Close stays where it was.
    await page.click(MORE);
    await until(`[...document.querySelectorAll('[role="menuitem"]')].some((i) => /Delete/.test(i.textContent))`, "More lists Delete again");
    await page.evaluate(`([...document.querySelectorAll('[role="menuitem"]')].find((i) => /Delete/.test(i.textContent)).click(), true)`);
    await until(`Boolean(document.querySelector('${CONFIRM}'))`, "Delete asks first");
    const ask = await page.evaluate(`document.querySelector('${CONFIRM}').textContent`);
    assert.match(ask, /Delete waveform\.svg\?/, `the question names the file: ${ask}`);
    assert.match(ask, /can.t be undone/, "it says there is no Undo");
    const focused = await page.evaluate(`document.activeElement?.textContent?.trim() ?? ""`);
    assert.equal(focused, "Cancel", "focus starts on Cancel");
    assert.equal(await rect(CLOSE), closeBefore, "Close did not move");
    await shot("viewer-confirm");
    // Escape backs out of the question only; the viewer and the file stay.
    await page.press("Escape");
    await page.sleep(300);
    assert.equal(await page.evaluate(`Boolean(document.querySelector('${CONFIRM}'))`), false, "Escape cancels the question");
    assert.equal(await page.evaluate(`Boolean(document.querySelector('${VIEWER}'))`), true, "the viewer stays open");
    const still = await page.evaluate(`fetch("/api/outputs").then((r) => r.json()).then((d) => d.outputs.map((o) => o.filename))`);
    assert.ok(still.includes("waveform.svg"), "nothing was deleted");
    await page.press("Escape");
    await until(`!document.querySelector('${VIEWER}')`, "Escape then closes the viewer");
  });

  await control(`${tag}: a file opened slowly does not open over the next thread`, async () => {
    // Hold the availability check, switch thread meanwhile, then let it answer.
    await page.evaluate(`(() => {
      const real = window.__fileScopeFetch ?? window.fetch;
      window.__fileScopeFetch = real;
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        if (init?.method === "HEAD" && /\\/api\\/outputs\\/.+\\/content/.test(url)) return new Promise((r) => setTimeout(r, 1500)).then(() => real(input, init));
        return real(input, init);
      };
      return true;
    })()`);
    await openFile("click-sounds.md");
    await page.sleep(150);
    await closeInspector();
    await openThread("Lesson plan for week two");
    await page.sleep(1800);
    const open = await page.evaluate(`Boolean(document.querySelector('${VIEWER}'))`);
    await page.evaluate(`(window.fetch = window.__fileScopeFetch, true)`);
    await shot("stale-open");
    assert.equal(open, false, "the Metronome report opened over Lesson plan");
  });

  if (process.env.FILE_SCOPE_DELETE === "1") {
    await control(`${tag}: Delete removes exactly that file`, async () => {
      await openThread("Metronome click sound");
      await openFiles();
      await openFile("waveform.svg");
      await until(`Boolean(document.querySelector('${VIEWER}'))`, "the viewer opened");
      await page.click(MORE);
      await until(`[...document.querySelectorAll('[role="menuitem"]')].some((i) => /Delete/.test(i.textContent))`, "More lists Delete");
      await page.evaluate(`([...document.querySelectorAll('[role="menuitem"]')].find((i) => /Delete/.test(i.textContent)).click(), true)`);
      await until(`Boolean(document.querySelector('${CONFIRM}'))`, "Delete asks first");
      const pressDelete = () => page.evaluate(`([...document.querySelectorAll('${CONFIRM} button')].find((b) => b.textContent.trim() === "Delete").click(), true)`);
      // A protected target: the hub refuses (its own 409, see outputDelete.test.ts). The reason
      // shows in place, the viewer stays, and nothing claims success.
      await page.evaluate(`(() => {
        const real = window.fetch;
        window.fetch = (input, init) => {
          window.fetch = real;
          if (init?.method !== "DELETE") return real(input, init);
          return Promise.resolve(new Response(JSON.stringify({ error: "The hub left waveform.svg in place: its path now leads to a link or out of the run's folder." }), { status: 409, headers: { "content-type": "application/json" } }));
        };
        return true;
      })()`);
      await pressDelete();
      await until(`/left waveform\\.svg in place/.test(document.querySelector('${CONFIRM} [role="alert"]')?.textContent ?? "")`, "the refusal shows in place");
      assert.equal(await page.evaluate(`Boolean(document.querySelector('${VIEWER}'))`), true, "the viewer stays after a refusal");
      await shot("delete-refused");
      await pressDelete();
      await until(`!document.querySelector('${VIEWER}')`, "the viewer closes after Delete");
      const left = await page.evaluate(`fetch("/api/outputs").then((r) => r.json()).then((d) => d.outputs.map((o) => o.filename).sort())`);
      assert.deepEqual(left, ["click-sounds.md"], "only the sketch went");
      await until(`!document.querySelector('${FILES} button[aria-label="Open, waveform.svg, image"]')`, "Files no longer lists it");
      assert.deepEqual(await fileNames(), ["click-sounds.md"]);
      await shot("after-delete");
    });
  }
}
