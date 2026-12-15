/* global Buffer */
/**
 * Native picture delivery to Antigravity (PR 15 / ADR 0064): verifies Antigravity selection,
 * "Picture and text" and "Picture only" tiles & spoken labels, honest "Picture cost unknown"
 * without a fake Claude number, delivery mode toggles, unverified Codex fallback,
 * cross-engine secret consent isolation (approving for Claude does not unlock Antigravity),
 * reversing tile order before Send, scoped `--add-dir` neutral 0600 staged files in 0700 dir
 * delivered over stdin (`--input-format stream-json`), staging dir cleanup after turn, sent
 * receipts, and `--conversation` resume without re-staging pictures across 1440 / 390 / 320 px
 * and light / dark themes.
 *
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route / \
 *     --script ops/qa/scripts/attachment-antigravity-images.mjs --agy-fake --out /tmp/pr15-agy-shots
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

export default async function ({ page, width, theme, assert, control, agyFakeLog, shot }) {
  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  assert.equal(policy?.attachments, true, "run with HUB_ATTACHMENTS_TEST_ONLY=on");
  assert.ok(agyFakeLog, "run with --agy-fake");
  const tag = `${width}-${theme}`;

  const until = async (expression, what, ms = 25_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("agy-images-failed");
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
  await switchEngine("Antigravity");

  const cardName = `card-${tag}.png`;
  const secretName = `secret-${tag}.png`;
  const photoName = `photo-${tag}.png`;

  await control(`${tag}: verified Antigravity shows Picture and text, unknown picture cost, mode toggles, and unverified Codex fallback`, async () => {
    await attach([[cardName, "image/png", cardPng]]);
    await until(`${tileText(1)}.includes("Picture and text")`, "tile shows Picture and text for Antigravity");
    assert.match(
      await page.evaluate(`${tile(1)}.querySelector('[data-tile-trigger]').getAttribute('aria-label')`),
      /Picture and text/,
      "tile spoken label says Picture and text"
    );

    await open(1);
    await until(`${viewerText}.includes("Copy sent to Antigravity")`, "viewer heading says Copy sent to Antigravity");
    await until(`Boolean(document.querySelector('[data-prepared-picture] img[data-ready]'))`, "prepared picture decodes in Chrome");
    assert.match(await page.evaluate(viewerText), /Antigravity gets this picture and the text below\./);
    assert.match(
      await page.evaluate(`document.querySelector('[data-agent-sees-tokens]')?.innerText ?? ""`),
      /picture cost unknown/i,
      "Antigravity token line honestly states picture cost is unknown"
    );
    assert.match(
      await page.evaluate(viewerText),
      /Picture token cost is not known for this model\./,
      "Antigravity viewer footer says picture token cost is not known"
    );
    const fullSizeBtn = await page.evaluate(`document.querySelector('[data-picture-size="original"]')?.innerText ?? ""`);
    assert.equal(fullSizeBtn.includes("~"), false, "Antigravity size button does not show a fake Claude token number");
    await noSideways("agy-native-viewer");
    await page.sleep(200);
    await shot("agy-viewer-native");

    await page.click('[data-picture-mode="vision"]');
    await until(`${viewerText}.includes("Picture only")`, "mode=vision switches Antigravity delivery to Picture only");
    await page.click('[data-picture-mode="ocr"]');
    await until(`${viewerText}.includes("Text only")`, "mode=ocr switches Antigravity delivery to Text only");
    await page.click('[data-picture-mode="auto"]');
    await until(`${viewerText}.includes("Picture and text")`, "mode=auto restores Picture and text");
    await close();

    // Switching to unverified Codex immediately falls back to Text only with the true reason.
    await switchEngine("Codex");
    await until(`${tileText(1)}.includes("Text only")`, "switching to unverified Codex shows Text only");
    await open(1);
    await until(
      `${viewerText}.includes("Pictures for Codex need a verified live check")`,
      "Codex footer explains that a verified live check is needed"
    );
    await close();

    await switchEngine("Antigravity");
    await until(`${tileText(1)}.includes("Picture and text")`, "switching back to Antigravity restores Picture and text");
  });

  await control(`${tag}: masked secret approval for Claude does not unlock Antigravity`, async () => {
    await attach([[secretName, "image/png", secretPng]]);
    await until(`${tileText(2)}.includes("Text only")`, "masked screenshot defaults to Text only on Antigravity");

    // Approve for Claude first, then switch back to Antigravity and verify it is STILL held back.
    await switchEngine("Claude Code");
    await open(2);
    await until(`Boolean(document.querySelector('[data-approve-picture-secret]'))`, "Claude shows secret-hold button");
    await page.click('[data-approve-picture-secret]');
    await until(`${viewerText}.includes("Picture and text")`, "approving unlocks Picture and text for Claude");
    await close();

    await switchEngine("Antigravity");
    await until(`${tileText(2)}.includes("Text only")`, "Claude approval does NOT unlock Antigravity");
    await open(2);
    await until(`Boolean(document.querySelector('[data-approve-picture-secret]'))`, "Antigravity still shows secret-hold 3-choice card");
    await until(
      `document.querySelectorAll('[data-picture-secret-hold] button').length === 3`,
      "Antigravity secret-hold card has 3 choices"
    );
    await noSideways("agy-secret-hold-viewer");
    await page.sleep(200);
    await shot("agy-secret-hold");

    await page.click('[data-remove-secret-picture]');
    await until(`!document.querySelector(${JSON.stringify(VIEWER)}) && document.querySelectorAll('[data-attachment-tile]').length === 1`, "Remove drops held picture");
  });

  await control(`${tag}: reverses picture order, sends 2 staged pictures via --add-dir over stdin, cleans staging dir, and resumes without re-staging`, async () => {
    await attach([[photoName, "image/png", photoPng]]);
    await until(`${tileText(2)}.includes("Picture only")`, "no-text photo shows Picture only on Antigravity");

    // Reverse tile order: move tile 2 (photoName) to position 1 via the viewer's Move earlier button.
    await open(2);
    const moved = await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll(${JSON.stringify(VIEWER)} + ' button')].find((b) => b.innerText.includes("Move earlier"));
      btn?.click();
      return Boolean(btn);
    })()`);
    assert.ok(moved, "Move earlier button found in viewer");
    await close();
    await until(
      `${tileText(1)}.includes(${JSON.stringify(photoName)}) && ${tileText(2)}.includes(${JSON.stringify(cardName)})`,
      "tiles reversed to photoName then cardName"
    );

    const beforeCalls = readCalls(agyFakeLog).length;
    await setDraft(page, `Compare ${photoName} and ${cardName}`);
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await page.press("Enter");

    await until(
      `(() => {
        const tail = [...document.querySelectorAll('[data-message-id]')].slice(-2);
        return tail.length === 2 && tail[0].innerText.includes(${JSON.stringify(photoName)}) && tail[1].innerText.includes("I saw 2 pictures (picture-01.png image/png, picture-02.png image/png) via Antigravity scoped --add-dir.");
      })()`,
      "fake Antigravity received both staged PNG pictures via --add-dir"
    );
    const afterFirst = readCalls(agyFakeLog);
    assert.equal(afterFirst.length, beforeCalls + 1, "first turn recorded one Antigravity call");
    const firstCall = afterFirst[beforeCalls];
    assert.equal(firstCall.usedStdin, true, "turn prompt sent over stdin (--input-format stream-json)");
    assert.equal(firstCall.stagingDirs.length, 1, "exactly one per-turn staging dir passed via --add-dir");
    assert.deepEqual(
      firstCall.stagedFiles.map((f) => [f.basename, f.mimeType, f.mode, f.dirMode]),
      [
        ["picture-01.png", "image/png", 0o600, 0o700],
        ["picture-02.png", "image/png", 0o600, 0o700]
      ],
      "neutral ordered 0600 files inside 0700 staging dir"
    );
    // The adapter deletes the folder in `finally`, just after the reply reaches the page.
    for (let i = 0; i < 50 && fs.existsSync(firstCall.stagingDirs[0]); i += 1) await page.sleep(100);
    assert.equal(fs.existsSync(firstCall.stagingDirs[0]), false, "per-turn staging dir cleaned up after turn");
    const photoPos = firstCall.text.indexOf(photoName);
    const cardPos = firstCall.text.indexOf(cardName);
    assert.ok(photoPos >= 0 && cardPos > photoPos, "reversed attachment order preserved in prompt");

    const chip1 = `[...document.querySelectorAll('[data-sent-attachment]')].find((b) => b.innerText.includes(${JSON.stringify(photoName)}))`;
    const chip2 = `[...document.querySelectorAll('[data-sent-attachment]')].find((b) => b.innerText.includes(${JSON.stringify(cardName)}))`;
    await until(`${chip1}?.innerText.includes("Picture only") && ${chip2}?.innerText.includes("Picture and text")`, "receipts match Picture only & Picture and text");
    await page.evaluate(`(${chip2}.scrollIntoView({ block: "center" }), true)`);
    await page.sleep(200);
    await shot("agy-sent-receipts");

    // Follow-up text turn resumes conversation without re-staging pictures
    const followUpPrompt = `Follow-up ${tag} on those Antigravity pictures`;
    await setDraft(page, followUpPrompt);
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await page.press("Enter");
    await until(
      `(() => {
        const tail = [...document.querySelectorAll('[data-message-id]')].slice(-2);
        return tail.length === 2 && tail[0].innerText.includes(${JSON.stringify(followUpPrompt)}) && tail[1].innerText.includes("Resumed Antigravity conversation") && tail[1].innerText.includes("with 0 pictures re-staged.");
      })()`,
      "resumed Antigravity turn completed without re-staging pictures"
    );
    const afterResume = readCalls(agyFakeLog);
    assert.equal(afterResume.length, beforeCalls + 2, "resume turn recorded one more Antigravity call");
    assert.equal(afterResume[beforeCalls + 1].resumed, true, "--conversation used on follow-up turn");
    assert.deepEqual(afterResume[beforeCalls + 1].stagingDirs, [], "no picture staging --add-dir passed on resumed turn");
    assert.equal(afterResume[beforeCalls + 1].stagedFiles.length, 0, "no pictures re-staged on resumed turn");
  });
}
