/* global Buffer */
/**
 * Native picture delivery to Claude (PR 13 / ADR 0064): verifies "Picture and text" and
 * "Picture only" tiles & spoken labels, token estimates next to Full/Standard/Small, delivery
 * mode toggles, instant engine switching back to text-only, fail-closed secret-hold 3-choice
 * flow, stdin NDJSON delivery via fake `claude`, sent receipts, and `--resume` without repeating
 * images across 1440 / 390 / 320 px and light / dark themes.
 *
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route / \
 *     --script ops/qa/scripts/attachment-claude-images.mjs --claude-fake --out /tmp/pr13-claude-shots
 */
import fs from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { clearTiles, openSampleThread, setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';
const VIEWER = "[data-attachment-viewer]";

const pngChunk = (type, data) => {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
};

function makeRealPng(width, height, accent) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const rowLen = 1 + width * 3;
  const band = Buffer.alloc(rowLen);
  const body = Buffer.alloc(rowLen);
  for (let x = 0; x < width; x += 1) {
    band[1 + x * 3] = accent[0];
    band[2 + x * 3] = accent[1];
    band[3 + x * 3] = accent[2];
    body[1 + x * 3] = 236;
    body[2 + x * 3] = 240;
    body[3 + x * 3] = 246;
  }
  const rows = Buffer.alloc(rowLen * height);
  const split = Math.max(1, Math.floor(height * 0.25));
  for (let y = 0; y < height; y += 1) {
    (y < split ? band : body).copy(rows, y * rowLen);
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

const cardPng = makeRealPng(2400, 1600, [68, 128, 224]);
const secretPng = makeRealPng(1600, 1200, [210, 96, 68]);
const photoPng = makeRealPng(1800, 1200, [88, 152, 92]);

function readCalls(logPath) {
  if (!logPath || !fs.existsSync(logPath)) return [];
  return JSON.parse(fs.readFileSync(logPath, "utf8"));
}

export default async function ({ page, width, theme, assert, control, claudeFakeLog, shot }) {
  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  assert.equal(policy?.attachments, true, "run with HUB_ATTACHMENTS_TEST_ONLY=on");
  assert.ok(claudeFakeLog, "run with --claude-fake");
  const tag = `${width}-${theme}`;

  const until = async (expression, what, ms = 25_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("claude-images-failed");
        assert.fail(
          `${what}\n${await page.evaluate(
            `(document.querySelector(${JSON.stringify(VIEWER)}) ?? document.querySelector("main"))?.innerText.slice(-900) ?? ""`
          )}`
        );
      }
      await page.sleep(80);
    }
  };

  const attach = (files) =>
    page.evaluate(`(async () => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      const dt = new DataTransfer();
      for (const f of ${JSON.stringify(files.map(([name, type, bytes]) => ({ name, type, data: Buffer.from(bytes).toString("base64") })))}) {
        dt.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
      }
      t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      return true;
    })()`);

  const switchEngine = async (labelPart) => {
    await page.click('button[aria-label*="Open agent status"]');
    await page.waitFor('[role="dialog"] button, .menu button', 5_000);
    const clicked = await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll('[role="dialog"] button, .menu button')].find((b) => b.innerText.includes(${JSON.stringify(labelPart)}));
      btn?.click();
      return Boolean(btn);
    })()`);
    assert.ok(clicked, `could not find engine button "${labelPart}"`);
    await page.sleep(250);
    await page.press("Escape");
  };

  const tile = (n) => `document.querySelector('[data-attachment-tile]:nth-child(${n})')`;
  const tileText = (n) => `(${tile(n)}?.innerText ?? "")`;
  const viewerText = `(document.querySelector(${JSON.stringify(VIEWER)})?.innerText ?? "")`;
  const facts = `(document.querySelector('[data-prepared-facts]')?.innerText ?? "")`;
  const open = async (n) => {
    await page.click(`[data-attachment-tile]:nth-child(${n}) [data-tile-trigger]`);
    await page.waitFor(VIEWER, 5_000);
  };
  const close = async () => {
    await page.press("Escape");
    await until(`!document.querySelector(${JSON.stringify(VIEWER)})`, "viewer closes");
  };
  const noSideways = async (what) =>
    assert.ok(
      await page.evaluate(
        `document.querySelector(${JSON.stringify(VIEWER)}).scrollWidth <= document.querySelector(${JSON.stringify(VIEWER)}).clientWidth + 1`
      ),
      `${what}: nothing overflows horizontally`
    );

  await openSampleThread(page, width);
  await clearTiles(page);
  await setDraft(page, "");
  await switchEngine("Claude Code");

  const cardName = `card-${tag}.png`;
  const secretName = `secret-${tag}.png`;
  const photoName = `photo-${tag}.png`;

  await control(`${tag}: verified Claude shows Picture and text, token sizes, mode toggle, and flips on engine switch`, async () => {
    await attach([[cardName, "image/png", cardPng]]);
    await until(`${tileText(1)}.includes("Picture and text")`, "tile shows Picture and text");
    assert.match(
      await page.evaluate(`${tile(1)}.querySelector('[data-tile-trigger]').getAttribute('aria-label')`),
      /Picture and text/,
      "tile spoken label says Picture and text"
    );

    await open(1);
    await until(`${viewerText}.includes("Copy sent to Claude")`, "viewer heading says Copy sent to Claude");
    await until(`Boolean(document.querySelector('[data-prepared-picture] img[data-ready]'))`, "prepared picture decodes in Chrome");
    assert.match(await page.evaluate(viewerText), /Claude(?: Code)? gets this picture and the text below\./);
    assert.match(await page.evaluate(`document.querySelector('[data-picture-size="original"]')?.innerText ?? ""`), /~.*k|~/);
    await noSideways("claude-native-viewer");
    await page.sleep(200);
    await shot("claude-viewer-native");

    const tokBefore = await page.evaluate(`document.querySelector('[data-agent-sees-tokens]')?.innerText ?? ""`);
    await page.click('[data-picture-size="compact"]');
    await until(`document.querySelector('[data-agent-sees-tokens]')?.innerText !== ${JSON.stringify(tokBefore)}`, "changing copy size updates token estimate");
    await until(`!/^\\d/.test(${facts}) ? false : true`, "facts present");

    await page.click('[data-picture-mode="vision"]');
    await until(`${viewerText}.includes("Picture only")`, "mode=vision switches delivery to Picture only");
    await until(`(document.querySelector('[data-agent-sees-payload]')?.textContent ?? "").includes("No text was included.")`, "vision mode omits OCR text");

    await page.click('[data-picture-mode="ocr"]');
    await until(`${viewerText}.includes("Text only")`, "mode=ocr switches delivery to Text only");

    await page.click('[data-picture-mode="auto"]');
    await until(`${viewerText}.includes("Picture and text")`, "mode=auto restores Picture and text");
    await page.click('[data-picture-size="balanced"]');
    await until(`document.querySelector('[data-picture-size="balanced"]')?.getAttribute('aria-pressed') === "true"`, "restores Standard size");
    await close();

    // Switching engine immediately flips preview back to Text only + Prepared copy, not sent
    await switchEngine("Codex");
    await until(`${tileText(1)}.includes("Text only")`, "switching to unverified Codex immediately shows Text only");
    await open(1);
    await until(`${viewerText}.includes("Prepared copy, not sent")`, "Codex viewer says Prepared copy, not sent");
    await until(
      `${viewerText}.includes("Pictures for Codex need a verified live check")`,
      "Codex footer explains that a verified live check is needed"
    );
    await close();

    await switchEngine("Antigravity");
    await until(`${tileText(1)}.includes("Text only")`, "switching to unverified Antigravity shows Text only");
    await open(1);
    await until(
      `${viewerText}.includes("Pictures for Antigravity need a verified live check")`,
      "Antigravity footer explains that a verified live check is needed"
    );
    await close();

    await switchEngine("Claude Code");
    await until(`${tileText(1)}.includes("Picture and text")`, "switching back to Claude restores Picture and text");
  });

  await control(`${tag}: masked secret picture is held back with 3 calm choices until explicitly approved`, async () => {
    await attach([[secretName, "image/png", secretPng]]);
    await until(`${tileText(2)}.includes("Text only")`, "masked screenshot defaults to Text only");
    await open(2);
    await until(`Boolean(document.querySelector('[data-picture-secret-hold]'))`, "secret-hold card renders");
    await until(
      `document.querySelectorAll('[data-picture-secret-hold] button').length === 3`,
      "secret-hold card shows at most 3 choices"
    );
    await noSideways("secret-hold-viewer");
    await page.sleep(200);
    await shot("claude-secret-hold");

    await page.click('[data-approve-picture-secret]');
    await until(`${viewerText}.includes("Picture and text")`, "approving unlocks Picture and text");
    await until(`Boolean(document.querySelector('[data-revoke-picture-secret]'))`, "offers Hold picture back");
    await page.click('[data-revoke-picture-secret]');
    await until(`Boolean(document.querySelector('[data-approve-picture-secret]'))`, "revoking holds picture back again");
    await page.click('[data-remove-secret-picture]');
    await until(`!document.querySelector(${JSON.stringify(VIEWER)}) && document.querySelectorAll('[data-attachment-tile]').length === 1`, "Remove drops held picture");
  });

  await control(`${tag}: sends 2 ordered pictures via stdin and omits them on --resume`, async () => {
    await attach([[photoName, "image/png", photoPng]]);
    await until(`${tileText(2)}.includes("Picture only")`, "no-text photo shows Picture only");

    const beforeCalls = readCalls(claudeFakeLog).length;
    await setDraft(page, `Compare ${cardName} and ${photoName}`);
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await page.press("Enter");

    await until(
      `(() => {
        const tail = [...document.querySelectorAll('[data-message-id]')].slice(-2);
        return tail.length === 2 && tail[0].innerText.includes(${JSON.stringify(cardName)}) && tail[1].innerText.includes("I saw 2 pictures (image/png, image/png) natively over stdin.");
      })()`,
      "fake Claude received both PNG pictures over stdin"
    );
    await until(`Boolean(${JSON.stringify(claudeFakeLog)})`, "log exists");
    const afterFirst = readCalls(claudeFakeLog);
    assert.equal(afterFirst.length, beforeCalls + 1, "first turn recorded one Claude invocation");
    assert.equal(afterFirst[beforeCalls].imageCount, 2, "two image blocks passed over stdin");
    assert.equal(afterFirst[beforeCalls].args.join(" ").includes("iVBORw0KGgo"), false, "no base64 in CLI args");

    const chip1 = `[...document.querySelectorAll('[data-sent-attachment]')].find((b) => b.innerText.includes(${JSON.stringify(cardName)}))`;
    const chip2 = `[...document.querySelectorAll('[data-sent-attachment]')].find((b) => b.innerText.includes(${JSON.stringify(photoName)}))`;
    await until(`${chip1}?.innerText.includes("Picture and text") && ${chip2}?.innerText.includes("Picture only")`, "receipts match Picture and text & Picture only");
    await page.evaluate(`(${chip2}.scrollIntoView({ block: "center" }), true)`);
    await page.sleep(200);
    await shot("claude-sent-receipts");

    // Follow-up text turn resumes session without repeating the images
    const followUpPrompt = `Follow-up ${tag} on those pictures`;
    await setDraft(page, followUpPrompt);
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await page.press("Enter");
    await until(
      `(() => {
        const tail = [...document.querySelectorAll('[data-message-id]')].slice(-2);
        return tail.length === 2 && tail[0].innerText.includes(${JSON.stringify(followUpPrompt)}) && tail[1].innerText.includes("Resumed session qa-claude-sess-1 with 0 pictures re-sent.");
      })()`,
      "resumed turn completed without repeating pictures"
    );
    const afterResume = readCalls(claudeFakeLog);
    assert.equal(afterResume.length, beforeCalls + 2, "resume turn recorded one more invocation");
    assert.equal(afterResume[beforeCalls + 1].hasResume, true, "--resume passed on follow-up turn");
    assert.equal(afterResume[beforeCalls + 1].imageCount, 0, "no pictures re-sent on resumed turn");
  });
}
