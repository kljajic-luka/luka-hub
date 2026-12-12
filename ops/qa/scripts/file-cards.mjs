/* global window, fetch, Response, ReadableStream, TextEncoder, document, console */
// node ops/qa/shots.mjs --route / --script ops/qa/scripts/file-cards.mjs
// A controlled SSE stream exercises the normal reducer and both real renderers.
// Only the gallery's old build uses baseline mode.
async function fixture() {
  const original = window.fetch;
  const { outputs } = await (await fetch("/api/outputs")).json();
  const image = outputs.find(o => o.kind === "image");
  window.fetch = async (url, init) => {
    if (String(url).includes("/qa-report/content")) return new Response("Gone", { status: 404 });
    if (url !== "/api/chat/stream") return original(url, init);
    const { workspaceId, threadId } = JSON.parse(init.body);
    const files = [
      ["image", "waveform.svg", "Waveform", "image/svg+xml"],
      ["mockup", "player.html", "Player", "text/html"],
      ["file", "samples.zip", "Samples", "application/octet-stream"],
      ["report", "summary.md", "Summary", "text/markdown"]
    ].map(([kind, filename, title, mimeType]) => ({
      id: kind === "image" ? image.id : "qa-" + kind, filename, kind, title, mimeType, workspaceId, threadId,
      runId: "qa-preview", relPath: "preview/" + filename, sizeBytes: 1720, agent: "claude",
      previewText: "Soft click selected.", createdAt: new Date().toISOString()
    }));
    return new Response(new ReadableStream({ start(controller) {
      const send = (event, data) => controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      send("delta", { text: "Here are the player files." });
      send("outputs", { outputs: files.map(o => ({ ...o, generating: true, id: "pending-" + o.id })) });
      window.finishFiles = () => send("done", { outputs: files, messageId: "qa-finished" });
    } }), { headers: { "Content-Type": "text/event-stream" } });
  };
}

function measure() {
  return [...document.querySelectorAll('[data-output-path^="preview/"]')].map(el => ({
    place: el.closest("main") ? "thread" : "files",
    path: el.dataset.outputPath, height: el.getBoundingClientRect().height,
    state: el.dataset.outputState, label: el.querySelector("button").ariaLabel,
    disabled: el.querySelector("button").disabled, buttons: el.querySelectorAll("button").length,
    animations: el.getAnimations({ subtree: true }).map(a => a.animationName)
  }));
}

export default async function fileCards({ page, width, theme, control, assert, base, baseline = false, pendingShot = false }) {
  await page.evaluate(`localStorage.removeItem("luka_last_thread_id"); for(const k of Object.keys(localStorage)) if(k.startsWith("luka_hub_inspector")) localStorage.removeItem(k); true`);
  await page.goto(base + "/");
  await page.waitFor("#root > *");
  await page.sleep(700);
  if (width < 1024) {
    await page.click('button[aria-label="Open projects and threads"]');
    await page.sleep(400);
  }
  await page.clickText("Metronome click sound");
  const field = 'textarea[aria-label="Message"]';
  await page.waitFor(field);
  await page.sleep(500);
  await page.evaluate(`(${fixture.toString()})()`);
  await page.type(field, "Prepare the player files");
  await page.press("Enter");
  await page.sleep(600);
  if (baseline) return;
  await page.waitFor('[data-output-state="generating"]', 3000);
  await page.click(width >= 1024 ? 'button[aria-pressed][aria-label*="nspector"]' : 'button[aria-label^="Open inspector"]');
  await page.waitFor('[data-card="files"]');
  await page.sleep(400);
  await page.click('[data-card="files"]');
  await page.sleep(500);
  const read = () => page.evaluate(`(${measure.toString()})()`);
  const before = await read();
  await control("Generating has no actions and shimmers only on the name", async () => {
    assert.equal(before.length, 8);
    for (const card of before) {
      assert.equal(card.state, "generating");
      assert.match(card.label, /Generating/);
      assert.ok(card.disabled);
      assert.equal(card.buttons, 1);
      assert.deepEqual(card.animations, ["text-shimmer"]);
    }
    await page.setMedia({ theme, reducedMotion: true });
    await page.sleep(200);
    await page.waitFor("html[data-reduce-motion]");
    assert.ok((await read()).every(c => !c.animations.includes("text-shimmer")));
    await page.setMedia({ theme, reducedMotion: false });
  });
  if (pendingShot) return;
  await page.evaluate(`window.pendingNodes = [...document.querySelectorAll('[data-output-path^="preview/"]')]; window.finishFiles(); true`);
  await page.sleep(400);
  const after = await read();
  await control("All four kinds keep their height and position in both lists", async () => {
    assert.ok(await page.evaluate("window.pendingNodes.every(node => node.isConnected)"));
    assert.equal(after.length, before.length);
    for (const [i, card] of after.entries()) {
      assert.equal(card.state, "done");
      assert.equal(card.place, before[i].place);
      assert.equal(card.path, before[i].path);
      assert.equal(card.height, before[i].height);
    }
    console.log(width, theme, after.map(c => c.place + "/" + c.path + "=" + c.height).join(" "));
  });
  await control("A content 404 disables both copies and removes Copy", async () => {
    await page.evaluate(`document.querySelector('main [aria-label="Copy summary.md"]').click(); true`);
    await page.sleep(250);
    const missing = (await read()).filter(c => c.state === "missing");
    assert.equal(missing.length, 2);
    assert.ok(missing.every(c => c.disabled && c.buttons === 1 && c.label.includes("File is missing")));
  });
}
