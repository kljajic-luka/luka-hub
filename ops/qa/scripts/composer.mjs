/* global process */
import { writeLongStream } from "../fixtures/longStream.mjs";

/**
 * Queue, steer, stop (ADR 0048 C6, report 5.5 and slice 15), for the gallery.
 *
 *   npm run craft:gallery -- --slice c6-composer --route / --script ops/qa/scripts/composer.mjs --agy-replay /tmp/composer.jsonl --record
 *
 * Sends a prompt that streams for a minute, types a follow-up while it runs and queues it
 * with ⏎. The shot shows the queued chip under a running agent. Control: every composer
 * control sits at the same x idle (with a draft) and running (with a draft). In dark the
 * recording shows ⏎ queueing, then ⌘⏎ steering: the run stops and the message goes at once.
 * The craft gate's `composer` check covers dictation and the Esc timing too.
 */
export function writeFixture(file) {
  writeLongStream(file, { seconds: 60, wordsPerSecond: 20 });
}

if (import.meta.url === `file://${process.argv[1]}`) writeFixture(process.argv[2]);

const COMPOSER = 'textarea[aria-label="Message"]';
const positions = `(() => {
  const form = document.querySelector('[data-craft="composer"]');
  const row = form?.querySelector("[data-composer-controls]") ?? form?.querySelector("textarea")?.nextElementSibling;
  return row ? [...row.querySelectorAll("button")].filter((b) => b.getClientRects().length).map((b) => ({ label: b.getAttribute("aria-label") || b.textContent.trim().slice(0, 20), x: Math.round(b.getBoundingClientRect().left) })) : [];
})()`;

async function setDraft(page, text) {
  await page.evaluate(`(() => {
    const t = document.querySelector(${JSON.stringify(COMPOSER)});
    t.focus();
    t.select();
    document.execCommand(${text ? `"insertText", false, ${JSON.stringify(text)}` : `"delete"`});
    return true;
  })()`);
}

export default async function ({ page, width, theme, assert, control, record, agyReplay }) {
  if (agyReplay) writeFixture(agyReplay);
  const desktop = width >= 900;
  if (!desktop) await page.click('button[aria-label="Open projects and threads"]');
  const scope = desktop ? "aside" : '[role="dialog"]';
  await page.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
  await page.evaluate(`(() => { document.querySelector(${JSON.stringify(`${scope} button[aria-label="Open Rhythm"]`)})?.click(); return true; })()`);
  await page.sleep(300);
  await page.evaluate(`(() => {
    [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})]
      .find((b) => b.textContent.includes("Practice streaks on the home screen")).click();
    return true;
  })()`);
  await page.waitFor(COMPOSER, 10_000);
  await page.waitFor("article[data-message-id]", 10_000);
  // A run left by the previous shot: stop it, so this one starts from idle.
  await page.evaluate(`(() => { document.querySelector('button[aria-label="Stop generation"]')?.click(); return true; })()`);
  const idleBy = Date.now() + 20_000;
  while (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'))`)) {
    assert.ok(Date.now() < idleBy, "the previous run stopped");
    await page.sleep(200);
  }

  await setDraft(page, "Also update the README");
  const idle = await page.evaluate(positions);
  await setDraft(page, "Explain the streak helper in detail");
  await page.press("Enter");
  await page.waitFor('button[aria-label="Stop generation"]', 10_000);
  await page.sleep(1200);
  await setDraft(page, "Also update the README");
  const running = await page.evaluate(positions);

  if (desktop) {
    await control("1440: every composer control keeps its x-position, idle and running", async () => {
      const moved = running.length !== idle.length
        ? [`${idle.length} controls idle, ${running.length} running: ${running.map((c) => c.label).join(", ")}`]
        : running.flatMap((c, i) => (c.x === idle[i].x ? [] : [`${c.label}: ${idle[i].x} → ${c.x}`]));
      assert.deepEqual(moved, []);
    });
  }

  if (desktop && theme === "dark") {
    const steer = (async () => {
      await page.sleep(700);
      await page.press("Enter");
      await page.sleep(1400);
      await setDraft(page, "Shorter, please");
      await page.sleep(900);
      await page.press("Meta+Enter");
    })();
    await Promise.all([record("queue-steer", { seconds: 6, fps: 8, selector: 'footer:has([data-craft="composer"])' }), steer]);
    await page.sleep(1500);
  } else {
    await page.press("Enter");
    await page.sleep(800);
  }
}
