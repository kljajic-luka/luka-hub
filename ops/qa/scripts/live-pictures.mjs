/* global console */
import fs from "node:fs";
import path from "node:path";

/**
 * A picture is in the browser within 2 s of being written, and half of one never is (ADR 0082).
 *
 *   HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake \
 *     --script ops/qa/scripts/live-pictures.mjs --widths 1440 --themes dark
 *
 * The fake Claude writes three pictures six times each: in halves, without the end, with a gap,
 * as a slow stream and moved in when done. The page notes when each picture it draws has loaded,
 * and the bytes it got. Every one of them must be a picture the fake had finished.
 */
const FIELD = 'textarea[aria-label="Message"]';
const ROUNDS = 6;

export default async function livePictures({ page, base, width, theme, assert, control, shot, claudeFakeLog }) {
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
  await page.evaluate(`(() => {
    window.__drawn = [];
    const note = (event) => {
      const img = event.target;
      if (!img.matches?.("img") || !/\\/api\\/outputs\\/.*\\/content/.test(img.src)) return;
      const seen = { url: img.src, at: Date.now(), ok: event.type === "load", width: img.naturalWidth };
      window.__drawn.push(seen);
      fetch(img.src).then((res) => res.arrayBuffer()).then((body) => crypto.subtle.digest("SHA-256", body)).then((sum) => {
        seen.sha = [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, "0")).join("");
      });
    };
    document.addEventListener("load", note, true);
    document.addEventListener("error", note, true);
    return true;
  })()`);
  await page.type(FIELD, `qa-live-pictures ${ROUNDS}`);
  await page.press("Enter");
  const log = path.join(path.dirname(claudeFakeLog), "live-pictures.json");
  const written = () => (fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : []);
  for (let i = 0; i < 900 && written().length < ROUNDS * 3; i += 1) {
    await page.sleep(100);
    if (i === 100) await shot("during");
  }
  await page.sleep(2000);
  const running = await page.evaluate(`window.__drawn.length`);
  await page.sleep(3500);
  const drawn = await page.evaluate(`window.__drawn`);
  const waits = written().map((file) => {
    const hit = drawn.find((seen) => seen.sha === file.sha);
    return { ...file, ms: hit ? hit.at - file.at : null };
  });
  const sorted = waits.flatMap((file) => (file.ms === null ? [] : [file.ms])).sort((a, b) => a - b);
  console.log(`live pictures: ${waits.length} written, ${drawn.length} drawn, write to picture median ${sorted[sorted.length >> 1]} ms, slowest ${sorted.at(-1)} ms`);
  for (const way of new Set(waits.map((file) => file.way))) {
    console.log(`  ${way}: ${waits.filter((file) => file.way === way).map((file) => file.ms).join(", ")} ms`);
  }

  await control(`${width}-${theme}: no picture was drawn before it was whole`, async () => {
    const whole = new Set(written().map((file) => file.sha));
    assert.deepEqual(drawn.filter((seen) => !seen.ok || seen.width !== 1440 || !whole.has(seen.sha)), []);
  });
  await control(`${width}-${theme}: every picture was there within 2 s, while the run worked`, async () => {
    assert.equal(waits.length, ROUNDS * 3);
    assert.deepEqual(waits.filter((file) => file.ms === null || file.ms > 2000), []);
    assert.equal(running, drawn.length, "the end of the run drew them again");
  });
  await shot("done");
}
