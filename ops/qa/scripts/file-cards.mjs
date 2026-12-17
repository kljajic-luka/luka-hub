/* global window, Response, ReadableStream, TextEncoder, document, HTMLImageElement */
import { existsSync } from "node:fs";
// node ops/qa/shots.mjs --route / --script ops/qa/scripts/file-cards.mjs
// Simulate the stream and raster responses without touching a real run.
function fixture() {
  const original = window.fetch;
  window.pendingReads = 0;
  const canvas = document.createElement("canvas");
  canvas.width = 100;
  canvas.height = 160;
  const ctx = canvas.getContext("2d");
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...src, set(url) {
      if (url.includes("pending-")) window.pendingReads++;
      const match = /outputs\/capture-(\d+)/.exec(url);
      if (!match) {
        src.set.call(this, url);
        return;
      }
      const n = Number(match[1]);
      ctx.fillStyle = ["#253556", "#e3e8f0", "#383043"][n % 3];
      ctx.fillRect(0, 0, 100, 160);
      ctx.fillStyle = ["#a4d3c5", "#584e97", "#e6cbab"][n % 3];
      ctx.fillRect(10, 15, 62, 10);
      ctx.fillRect(10, 40, 80, 35 + n);
      src.set.call(this, canvas.toDataURL());
    }
  });
  window.fetch = async (url, init) => {
    if (String(url).includes("pending-")) window.pendingReads++;
    if (String(url).includes("/capture-")) return new Response("{}");
    if (url !== "/api/chat/stream") return original(url, init);
    const { workspaceId, threadId } = JSON.parse(init.body);
    let id = 0;
    const files = ["alpha", "beta", "gamma"].flatMap((folder, index) =>
      Array.from({ length: index === 2 ? 11 : 13 }, (_, i) => {
        const filename = i ? `failed-${i}-dark.png` : "shots.json";
        return {
          id: "capture-" + ++id, filename, kind: i ? "image" : "report", title: i ? "Failed " + i : "Shots",
          mimeType: i ? "image/png" : "application/json", workspaceId, threadId,
          runId: "qa-preview", relPath: folder + "/" + filename, sizeBytes: 1720, agent: "claude",
          previewText: null, createdAt: new Date().toISOString()
        };
      }));
    return new Response(new ReadableStream({ start(controller) {
      const send = (event, data) => controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      send("delta", { text: "I’m checking the layouts at phone and desktop widths." });
      send("outputs", { outputs: files.map(o => ({ ...o, generating: true, sizeBytes: 0, id: "pending-" + o.id })) });
      window.finishFiles = () => send("done", { outputs: files, messageId: "qa-finished" });
    } }), { headers: { "Content-Type": "text/event-stream" } });
  };
}

export default async function fileCards({ page, width, control, assert, base, record, shot }) {
  await page.goto(base + "/");
  await page.waitFor("#root > *");
  await page.sleep(700);
  if (width < 900) {
    await page.click('button[aria-label="Open projects and threads"]');
    await page.sleep(400);
  }
  await page.clickText("Metronome click sound");
  const field = 'textarea[aria-label="Message"]';
  await page.waitFor(field);
  await page.sleep(500);
  await page.evaluate(`(${fixture.toString()})()`);
  await page.type(field, "Check the layout variants");
  await page.press("Enter");
  await page.sleep(800);
  const pack = "main [data-output-collection]";
  const rows = '[data-craft="output-list"] [data-output-state]';
  const count = selector => page.evaluate(`document.querySelectorAll('${selector}').length`);
  if (!existsSync("apps/web/src/components/RunOutputs.tsx")) {
    await control("Old build reproduces the grid", async () => {
      assert.equal(await count('[data-output-state="generating"]'), 37);
      assert.equal(await count(pack), 0);
    });
    return;
  }
  await page.waitFor(pack);
  await control("One pending row without contents", async () => {
    assert.equal(await count(pack), 1);
    assert.equal(await count(pack + " img"), 0);
    await page.click(pack);
    await page.waitFor('[data-craft="output-list"]');
    assert.equal(await count('[data-craft="output-list"] p'), 38);
    assert.equal(await page.evaluate("window.pendingReads"), 0);
    await page.press("Escape");
    await page.sleep(300);
  });
  await shot("pending");
  await page.evaluate(`window.pack = document.querySelector('${pack}'); window.heightBefore = window.pack.offsetHeight; setTimeout(window.finishFiles, 450); true`);
  await record("indexed", { seconds: 1.4, fps: 20, selector: pack });
  await page.waitFor('[data-output-collection="ready"]');
  await control("Same row and height, three thumbnails and all files", async () => {
    assert.ok(await page.evaluate("window.pack.isConnected && window.pack.offsetHeight === window.heightBefore"));
    assert.equal(await count(pack + " img"), 3);
    await page.click(pack);
    await page.waitFor(rows);
    assert.equal(await count(rows), 37);
    await shot("files");
    await page.evaluate(`window.lastFile = [...document.querySelectorAll('${rows} button')].at(-1); window.lastFile.focus(); true`);
    await page.sleep(250);
    const y = () => page.evaluate("window.lastFile.getBoundingClientRect().top");
    const before = await y();
    await page.press("Enter");
    await page.waitFor('[data-craft="output-viewer"]');
    await page.press("Escape");
    await page.waitFor(rows);
    assert.equal(await y(), before);
    assert.ok(await page.evaluate("document.activeElement === window.lastFile"));
    await page.press("Escape");
    await page.sleep(300);
    assert.ok(await page.evaluate("document.activeElement === window.pack"));
  });
}
