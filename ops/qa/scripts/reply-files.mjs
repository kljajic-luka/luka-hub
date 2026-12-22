/**
 * Every file link in a reply opens the run's own file (ADR 0082 slice 01).
 *
 *   node ops/qa/shots.mjs --claude-fake --script ops/qa/scripts/reply-files.mjs --widths 1440,390 --themes dark
 *
 * The fake Claude writes 106 files into the run's outputs folder and links to nine of them the
 * ways replies do. The card counts all 106, each link opens its own file in the existing viewer,
 * and the list has every file: the top folder first, then folder by folder, 2 before 10. A
 * deleted file leaves the count and the list. On the Mac width a run of 520 files also says that
 * 500 of them were saved, and the Files panel has them all.
 */
const FIELD = 'textarea[aria-label="Message"]';
const REPLY = `[...document.querySelectorAll("article[data-message-id]")].at(-1)`;
const VIEWER = '[data-craft="inspector-item"], [data-craft="output-viewer"], [data-craft="md-file"], [role="dialog"]';
const LINKS = [
  ["Open the handoff", "Start-Here.html"], ["Download the package", "Handoff.zip"],
  ["Reset prompt", "RESET.md"], ["First session", "S1.md"], ["Full sequence", "SESSIONS.md"], ["Merge rules", "RUNBOOK.md"],
  ["Home at night", "home 12.png"], ["Clip", "clip-2.mp4"], ["study-3.html", "study-3.html"]
];

/** What a click on the control with this label did: the file it opened, or what it said instead. */
async function follow(page, label, filename) {
  const clicked = await page.evaluate(`(() => {
    const hit = [...${REPLY}.querySelectorAll("a, button")].find((el) => el.textContent.includes(${JSON.stringify(label)}));
    if (hit?.matches("a")) return "a plain link to " + hit.getAttribute("href").replace(/.*outputs/, "…");
    hit?.scrollIntoView({ block: "center" });
    hit?.click();
    return Boolean(hit);
  })()`);
  if (clicked !== true) return clicked || "nothing to click";
  const seen = `(() => {
    const view = [...document.querySelectorAll(${JSON.stringify(VIEWER)})].at(-1);
    const error = view && /can't open|can't be|Invalid|Couldn't|never shown|outside/.exec(view.textContent);
    if (error) return "refused: " + view.textContent.slice(view.textContent.indexOf(error[0]) - 40).slice(0, 120);
    const name = view?.querySelector('[data-craft="output-subtitle"], span[title]')?.getAttribute("title") ?? "";
    if (name.startsWith(${JSON.stringify(`${filename} · `)})) return "opened";
    return [...document.querySelectorAll('[role="status"], [data-toast]')].map((el) => el.textContent).find((t) => /Copied path|unavailable/.test(t))?.replace(/\\/.*outputs/, "…") ?? "";
  })()`;
  let result = "";
  for (let i = 0; i < 15 && !result; i += 1) {
    await page.sleep(100);
    result = await page.evaluate(seen);
  }
  return result || "nothing happened";
}

/** Sends a message and waits for its own reply: an earlier reply's card is no answer. */
async function send(page, text) {
  const count = () => page.evaluate(`document.querySelectorAll('[data-output-collection="ready"]').length`);
  const before = await count();
  await page.type(FIELD, text);
  await page.press("Enter");
  const ready = `Boolean(${REPLY}?.querySelector('[data-output-collection="ready"]'))`;
  for (let i = 0; i < 100 && !((await count()) > before && (await page.evaluate(ready))); i += 1) await page.sleep(100);
  await page.sleep(900);
}

export default async function replyFiles({ page, base, width, theme, assert, control, shot }) {
  await page.goto(`${base}/`);
  await page.waitFor("#root > *");
  await page.sleep(700);
  if (width < 900) {
    await page.click('button[aria-label="Open projects and threads"]');
    await page.sleep(400);
  }
  await page.clickText("Metronome click sound");
  await page.waitFor(FIELD);
  await page.sleep(500);
  await send(page, "qa-reply-files");
  await shot("reply");
  const card = () => page.evaluate(`${REPLY}.querySelector("[data-output-collection]").textContent`);
  const text = await card();

  const results = [];
  for (const [label, filename] of LINKS) {
    results.push([label, await follow(page, label, filename)]);
    if (label === "Open the handoff") await shot("opened");
    await page.press("Escape");
    await page.sleep(450);
  }
  await control(`${width}-${theme}: every link in the reply opens its own file`, async () => {
    assert.deepEqual(results, LINKS.map(([label]) => [label, "opened"]));
  });
  await control(`${width}-${theme}: the card counts all 106 files and lists them in order`, async () => {
    assert.match(text, /106 files/);
    await page.evaluate(`(${REPLY}.querySelector("[data-output-collection]").click(), true)`);
    await page.waitFor('[data-craft="output-list"] [data-output-state]');
    const paths = await page.evaluate(`[...document.querySelectorAll('[data-craft="output-list"] [data-output-path]')].map((el) => el.dataset.outputPath)`);
    assert.equal(paths.length, 106);
    assert.deepEqual(paths.slice(0, 4), ["Handoff.zip", "Overnight.html", "Overview.md", "Start-Here.html"]);
    assert.ok(paths.indexOf("Plan/sessions/S2.md") < paths.indexOf("Plan/sessions/S10.md"));
    await shot("files");
  });
  await control(`${width}-${theme}: a deleted file leaves the count and the list`, async () => {
    const press = (scope, name) => page.evaluate(`([...document.querySelectorAll(${JSON.stringify(scope)})].find((el) => el.textContent.trim().startsWith(${JSON.stringify(name)}))?.click(), true)`);
    const rows = () => page.evaluate(`document.querySelectorAll('[data-craft="output-list"] [data-output-path]').length`);
    await page.evaluate(`(document.querySelector('[data-craft="output-list"] [data-output-path="Overview.md"] button').click(), true)`);
    await page.waitFor('button[data-craft="output-more"]');
    await page.click('button[data-craft="output-more"]');
    await page.waitFor('[role="menuitem"]');
    await press('[role="menuitem"]', "Delete");
    await page.waitFor('[data-craft="output-delete-confirm"]');
    await press('[data-craft="output-delete-confirm"] button', "Delete");
    for (let i = 0; i < 50 && !/105 files/.test(await card()); i += 1) await page.sleep(100);
    assert.match(await card(), /105 files/);
    await page.sleep(400);
    await page.evaluate(`(${REPLY}.querySelector("[data-output-collection]").click(), true)`);
    await page.waitFor('[data-craft="output-list"] [data-output-state]');
    assert.equal(await rows(), 105);
    await page.press("Escape");
    await page.sleep(400);
  });
  if (width < 900) return;
  await control(`${width}-${theme}: a file with no record stays closed and says so`, async () => {
    // The same reply, but the hub no longer knows this file. The newest run is first.
    await page.evaluate(`(async () => {
      const { outputs } = await (await fetch("/api/outputs?path=Plan/RUNBOOK.md")).json();
      await fetch("/api/outputs/" + outputs[0].id, { method: "DELETE" });
    })()`);
    assert.match(await follow(page, "Merge rules", "RUNBOOK.md"), /^File unavailable/);
  });
  await control(`${width}-${theme}: above the limit the card and the list say how many there were`, async () => {
    await send(page, "qa-reply-files 520");
    assert.match(await card(), /500 of 520 files/);
    await page.evaluate(`(${REPLY}.querySelector("[data-output-collection]").click(), true)`);
    await page.waitFor('[data-craft="output-list"] [data-output-state]');
    assert.equal(await page.evaluate(`document.querySelectorAll('[data-craft="output-list"] [data-output-path]').length`), 500);
    assert.match(await page.evaluate(`document.querySelector('[data-craft="output-list"]').textContent`), /The first 500 of 520 files\. The rest are in the run's folder\./);
    await shot("limit");
    await page.press("Escape");
    await page.sleep(400);
  });
  await control(`${width}-${theme}: the Files panel has every saved file of both runs`, async () => {
    await page.press("Alt+Meta+2");
    await page.waitFor('[data-craft="files-run"] [data-output-path]');
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('[data-craft="files-run"]')].slice(0, 2).map((run) => run.querySelectorAll("[data-output-path]").length)`), [500, 104]);
  });
}
