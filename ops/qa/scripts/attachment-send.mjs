/**
 * Sending files and reopening them (PR 8 / ADR 0064).
 *
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route / --script ops/qa/scripts/attachment-send.mjs \
 *     --agy-replay ops/qa/fixtures/agy-interrupted-stream.jsonl
 *
 * In the "Practice streaks" thread (Antigravity, replayed): two files go without a word, the
 * agent's process gets both in order, the tiles leave, the receipts stay after a reload, and
 * the hub's original opens again. The shot is the open viewer.
 */
import { openSampleThread } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';

export default async function ({ page, width, theme, route, base, assert, control }) {
  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  assert.equal(policy?.attachments, true, "run with HUB_ATTACHMENTS_TEST_ONLY=on");

  if (width === 1440 && theme === "light") {
    // Claude cannot run here, so the turn fails. The message, its file and its thread must not.
    await control("a file alone starts one thread, named after it, and takes the draft along", async () => {
      await page.waitFor('aside button[aria-label="Open Global Brain"]', 10_000);
      const threads = `fetch("/api/threads").then((r) => r.json()).then((d) => d.threads.map((t) => t.title))`;
      const before = await page.evaluate(threads);
      await page.evaluate(`([...document.querySelectorAll("aside button")].find((b) => b.textContent.includes("Global Brain")).click(), true)`);
      await page.waitFor(COMPOSER, 10_000);
      await page.sleep(400);
      await page.evaluate(`(() => {
        const t = document.querySelector(${JSON.stringify(COMPOSER)});
        t.focus();
        const dt = new DataTransfer();
        dt.items.add(new File(["alpha\\n"], "early.txt", { type: "text/plain" }));
        t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
        return true;
      })()`);
      await page.waitFor('[data-attachment-tile][data-tile-state="ready"]', 10_000);
      await page.press("Enter");
      await page.waitFor("[data-sent-attachment]", 10_000);
      await page.sleep(1500);
      assert.equal(await page.evaluate(`document.querySelectorAll("[data-attachment-tile]").length`), 0);
      assert.deepEqual((await page.evaluate(threads)).sort(), [...before, "early.txt"].sort());
    });
  }
  await openSampleThread(page, width);

  const tag = `${width}-${theme}`;
  const names = [`z-${tag}.ts`, `a-${tag}.md`];
  const until = async (expression, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(expression))) {
      assert.ok(Date.now() < end, what);
      await page.sleep(100);
    }
  };
  const last = `[...document.querySelectorAll("[data-sent-attachments]")].pop()`;

  await control(`${tag}: two files go without a word, in order, and the tiles leave`, async () => {
    await page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      const dt = new DataTransfer();
      dt.items.add(new File(["export const streak = 3;\\nexport const best = 12;\\n"], ${JSON.stringify(names[0])}, { type: "text/plain" }));
      dt.items.add(new File(["# Notes\\n\\nKeep it calm.\\n"], ${JSON.stringify(names[1])}, { type: "text/markdown" }));
      t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      return true;
    })()`);
    await until(`document.querySelectorAll('[data-attachment-tile][data-tile-state="ready"]').length === 2`, "both files are ready");
    assert.equal(await page.evaluate(`document.querySelector('button[aria-label="Send message"]').disabled`), false, "Send works without words");
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await page.press("Enter");
    await until(`(${last})?.textContent.includes(${JSON.stringify(names[0])}) && document.querySelectorAll("[data-attachment-tile]").length === 0`, "receipts in, tiles out");
    await until(`document.querySelector('main').innerText.includes(${JSON.stringify(`I got 2 files: ${names[0]} (inline_text), ${names[1]} (inline_text).`)})`, "the agent's process got both files in order");
  });

  await control(`${tag}: after a reload the draft is empty and the original opens`, async () => {
    await page.goto(`${base}${route}`);
    await openSampleThread(page, width);
    await until(`(${last})?.querySelectorAll("[data-sent-attachment]").length === 2`, "receipts are saved with the message");
    await page.sleep(400);
    assert.equal(await page.evaluate(`document.querySelectorAll("[data-attachment-tile]").length`), 0, "sent files do not come back as a draft");
    assert.match(await page.evaluate(`(${last}).innerText`), /Text sent/, "the receipt says what the agent got");
    await page.evaluate(`(() => { const chip = (${last}).querySelector("[data-sent-attachment]"); chip.scrollIntoView({ block: "center" }); chip.focus(); chip.click(); return true; })()`);
    await page.waitFor("[data-sent-attachment-viewer] pre", 10_000);
    assert.match(await page.evaluate(`document.querySelector("[data-sent-attachment-viewer] pre").textContent`), /^export const streak = 3;\nexport const best = 12;\n$/);
    assert.equal(await page.evaluate(`document.querySelector("[data-sent-attachment-viewer] a[download]").getAttribute("href").startsWith("blob:")`), true);
    await page.press("Escape");
    await until(`!document.querySelector("[data-sent-attachment-viewer]")`, "Escape closes the viewer");
    assert.equal(await page.evaluate(`document.activeElement?.hasAttribute("data-sent-attachment")`), true, "focus returns to the file");
    await page.evaluate(`((${last}).querySelector("[data-sent-attachment]").click(), true)`);
    await page.waitFor("[data-sent-attachment-viewer] pre", 10_000);
    await page.sleep(350);
  });
}
