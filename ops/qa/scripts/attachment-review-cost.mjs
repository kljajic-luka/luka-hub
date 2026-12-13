/**
 * Review what the agent sees, added-token estimates, heavy-send confirmation, and 25 MB phone stop (PR 10 / ADR 0064).
 *
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route / --guards \
 *     --script ops/qa/scripts/attachment-review-cost.mjs \
 *     --agy-replay ops/qa/fixtures/agy-interrupted-stream.jsonl \
 *     --out /tmp/pr10-shots
 */
import { clearTiles, openSampleThread, setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';

export default async function ({ page, width, theme, route, base, assert, control, shot }) {
  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  assert.equal(policy?.attachments, true, "run with HUB_ATTACHMENTS_TEST_ONLY=on");
  const tag = `${width}-${theme}`;

  const until = async (expression, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("review-failed");
        assert.fail(`${what}\n${await page.evaluate(`document.querySelector("main")?.innerText.slice(-700) ?? ""`)}`);
      }
      await page.sleep(80);
    }
  };

  const pasteFiles = (files) =>
    page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      const dt = new DataTransfer();
      for (const f of ${JSON.stringify(files)}) {
        const text = f.repeat ? f.line.repeat(Math.ceil(f.bytes / f.line.length)).slice(0, f.bytes) : f.text;
        dt.items.add(new File([text], f.name, { type: f.mime || "text/plain" }));
      }
      t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      return true;
    })()`);

  const readyCount = (n) =>
    until(`document.querySelectorAll('[data-attachment-tile][data-tile-state="ready"]').length === ${n}`, `${n} tiles ready`);

  await openSampleThread(page, width);
  await clearTiles(page);
  await setDraft(page, "");

  // 1. Tile viewer: "What the agent sees" vs "Original", cut marker, Name only + reason, and live reorder recompute.
  const names = [`one-${tag}.txt`, `two-${tag}.txt`, `three-${tag}.txt`, `tail-${tag}.txt`];
  await control(`${tag}: viewer shows real prepared payload, cut marker, Name only reason, and recomputes on reorder`, async () => {
    await pasteFiles([
      { name: names[0], repeat: true, line: "alpha-line-with-clean-words\n", bytes: 46 * 1024 },
      { name: names[1], repeat: true, line: "beta-line-with-clean-words\n", bytes: 46 * 1024 },
      { name: names[2], repeat: true, line: "gamma-line-with-clean-words\n", bytes: 46 * 1024 },
      { name: names[3], text: "tail note stays inline when moved first\n" }
    ]);
    await readyCount(4);

    // Wait for preview & added-token estimate hint (single row).
    await until(`Boolean(document.querySelector('[data-attachment-cost-hint]'))`, "added-token estimate hint appears");
    const hintText = await page.evaluate(`document.querySelector('[data-attachment-cost-hint]').innerText`);
    assert.match(hintText, /est\./, "estimate is marked as an estimate");
    assert.equal(
      await page.evaluate(`document.querySelector('[data-attachment-tile]:nth-child(3)').innerText.includes('First part sent')`),
      true,
      "tile uses receiptDeliveryLabel 'First part sent' before Send"
    );
    assert.equal(
      await page.evaluate(`document.querySelector('[data-attachment-tile]:nth-child(4)').innerText.includes('Name only')`),
      true,
      "fourth tile uses receiptDeliveryLabel 'Name only' before Send"
    );

    // Open third tile: shows cut banner + line-numbered inline extract + Original tab.
    await page.click(`[data-attachment-tile]:nth-child(3) [data-tile-trigger]`);
    await page.waitFor("[data-attachment-viewer]", 5_000);
    await until(`Boolean(document.querySelector('[data-agent-sees-truncated]'))`, "cut banner visible in What agent sees");
    const preText = await page.evaluate(`document.querySelector('[data-agent-sees-payload]')?.textContent ?? ""`);
    assert.match(preText, /^\s*1 \| gamma-line-with-clean-words/, "shows real line-numbered extract");
    await page.sleep(250);
    await shot("viewer-agent-sees");

    await page.click('[data-viewer-tab="original"]');
    await until(`Boolean(document.querySelector('[data-original-panel] pre'))`, "Original tab loads original file contents");
    await page.press("Escape");
    await until(`!document.querySelector('[data-attachment-viewer]')`, "viewer closes on Escape");

    // Open fourth tile: "Name only" with reason, then Move earlier x3 -> becomes inline "Text sent"!
    await page.click(`[data-attachment-tile]:nth-child(4) [data-tile-trigger]`);
    await page.waitFor("[data-attachment-viewer]", 5_000);
    await until(`Boolean(document.querySelector('[data-agent-sees-metadata-only]'))`, "fourth tile shows Name only");
    const reasonText = await page.evaluate(`document.querySelector('[data-agent-sees-metadata-only]').innerText`);
    assert.match(reasonText, /Name only/, "shows Name only heading");
    assert.match(reasonText, /text limit/i, "explains why only name was sent");

    for (let i = 0; i < 3; i += 1) {
      await page.evaluate(`([...document.querySelectorAll('[data-attachment-viewer] button')].find((b) => b.textContent.includes('Move earlier'))?.click(), true)`);
      await page.sleep(150);
    }
    await until(`(document.querySelector('[data-agent-sees-payload]')?.textContent ?? "").includes("tail note stays inline")`, "reordering recomputes What agent sees live");
    await page.press("Escape");
    await until(`!document.querySelector('[data-attachment-viewer]')`, "viewer closes");
  });

  // 2. Engine switch recomputes viewer & hint.
  await control(`${tag}: switching engine recomputes What the agent sees`, async () => {
    await page.click('button[aria-label*="Open agent status"]');
    await page.waitFor('[role="dialog"] button, .menu button', 5_000);
    await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.innerText.includes('Claude Code'));
      btn?.click();
      return true;
    })()`);
    await page.sleep(250);
    await page.press("Escape");
    await page.click(`[data-attachment-tile]:nth-child(1) [data-tile-trigger]`);
    await page.waitFor("[data-attachment-viewer]", 5_000);
    await until(`(document.querySelector('[data-viewer-tab="agent"]')?.innerText ?? "").includes("Claude")`, "viewer label updates to Claude");
    await page.press("Escape");
    await until(`!document.querySelector('[data-attachment-viewer]')`, "viewer closes");

    // Switch back to Antigravity for the replay send below.
    await page.click('button[aria-label*="Open agent status"]');
    await page.waitFor('[role="dialog"] button, .menu button', 5_000);
    await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.innerText.includes('Antigravity'));
      btn?.click();
      return true;
    })()`);
    await page.sleep(250);
    await page.press("Escape");
    await clearTiles(page);
  });

  // 3. Heavy send dialog (> 10,000 added tokens): Cancel keeps draft, Confirm sends and receipts match.
  const heavyName = `heavy-${tag}.txt`;
  await control(`${tag}: heavy send asks once, cancel keeps draft, confirm sends`, async () => {
    await pasteFiles([
      { name: heavyName, repeat: true, line: "heavy-payload-readable-line\n", bytes: 44 * 1024 }
    ]);
    await readyCount(1);
    await until(`Boolean(document.querySelector('[data-attachment-cost-hint="heavy"]'))`, "heavy hint shows");

    await setDraft(page, "check heavy");
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await page.press("Enter");
    await page.waitFor("[data-heavy-send-dialog]", 5_000);
    const choices = await page.evaluate(`document.querySelectorAll('[data-heavy-send-dialog] button:not([aria-label="Cancel heavy send"])').length`);
    assert.ok(choices <= 3 && choices >= 2, `at most 3 choices (got ${choices})`);
    await page.sleep(250);
    await shot("heavy-send-dialog");

    await page.click("[data-heavy-send-cancel]");
    await until(`!document.querySelector('[data-heavy-send-dialog]')`, "heavy dialog closes on Cancel");
    assert.equal(await page.evaluate(`document.querySelectorAll('[data-attachment-tile]').length`), 1, "Cancel keeps tile");

    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await page.press("Enter");
    await page.waitFor("[data-heavy-send-dialog]", 5_000);
    await page.click("[data-heavy-send-confirm]");
    await until(`!document.querySelector('[data-heavy-send-dialog]')`, "heavy dialog closes on Confirm");
    await until(
      `document.querySelector('main').innerText.includes(${JSON.stringify(`I got 1 file: ${heavyName}`)})`,
      "confirmed heavy send reaches agent",
      20_000
    );
    await clearTiles(page);
  });

  // 4. Phone 25 MB upload stop (at 390 and 320 px): zero upload requests before confirmation, Cancel leaves 0 stored files.
  if (width <= 390) {
    await control(`${tag}: phone batch over 25 MB asks before any byte leaves device`, async () => {
      const storageBefore = await page.evaluate(`fetch("/api/attachments/storage").then((r) => r.json())`);
      await page.evaluate(`(() => {
        window.__qaUploadCalls = 0;
        window.__qaOrigFetch = window.fetch;
        window.fetch = (...args) => {
          if (String(args[0]).includes("/api/attachments/uploads")) window.__qaUploadCalls += 1;
          return window.__qaOrigFetch(...args);
        };
        const t = document.querySelector(${JSON.stringify(COMPOSER)});
        t.focus();
        const dt = new DataTransfer();
        const big = new Uint8Array(26 * 1024 * 1024);
        dt.items.add(new File([big], "mobile-over-25mb.bin", { type: "application/octet-stream" }));
        t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
        return true;
      })()`);

      try {
        await page.waitFor("[data-mobile-upload-dialog]", 5_000);
        await page.sleep(250);
        const callsBefore = await page.evaluate(`window.__qaUploadCalls`);
        assert.equal(callsBefore, 0, "zero upload requests before confirmation");
        await shot("mobile-25mb-stop");

        await page.click("[data-mobile-upload-cancel]");
        await until(`!document.querySelector('[data-mobile-upload-dialog]')`, "mobile 25 MB dialog closes");
        assert.equal(await page.evaluate(`window.__qaUploadCalls`), 0, "zero upload requests after cancel");
        assert.equal(await page.evaluate(`document.querySelectorAll('[data-attachment-tile]').length`), 0, "zero tiles after cancel");
        const storageAfter = await page.evaluate(`fetch("/api/attachments/storage").then((r) => r.json())`);
        assert.equal(storageAfter.usedBytes, storageBefore.usedBytes, "no stored bytes added after cancel");
      } finally {
        await page.evaluate(`(() => { if (window.__qaOrigFetch) { window.fetch = window.__qaOrigFetch; delete window.__qaOrigFetch; } return true; })()`);
      }
    });
  }

  // 5. Cold-thread hint + attachment cost hint sit in one single row without two stacked warnings (when --guards seeded).
  const hasColdThread = await page.evaluate(`fetch("/api/threads").then((r) => r.json()).then((d) => d.threads.some((t) => t.title.includes("Weekly summary card")))`);
  if (hasColdThread) {
    await control(`${tag}: cold-thread hint and attachment cost hint share one single bar`, async () => {
      await page.goto(`${base}${route}`);
      if (width < 900) {
        await page.click('button[aria-label="Open projects and threads"]');
        await page.sleep(300);
      }
      await page.clickText("Weekly summary card");
      await until(`Boolean(document.querySelector('[data-cold-hint]'))`, "cold-thread hint present");
      await clearTiles(page);
      await pasteFiles([
        { name: `cold-${tag}.txt`, repeat: true, line: "cold-plus-attachment-line\n", bytes: 6 * 1024 }
      ]);
      await readyCount(1);
      await until(`Boolean(document.querySelector('[data-attachment-cost-hint]'))`, "attachment cost hint appears");
      assert.equal(await page.evaluate(`document.querySelectorAll('[data-send-hint-bar]').length`), 1, "only one hint bar row");
      assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-send-hint-bar] [data-cold-hint]') && document.querySelector('[data-send-hint-bar] [data-attachment-cost-hint]'))`), true, "both hints sit inside one bar");
      await page.sleep(200);
      await shot("single-hint-bar");
      await clearTiles(page);
    });
  }
}
