/* global console */
import fs from "node:fs";
import path from "node:path";

/**
 * A picture is in the browser within 2 s of being written, and half of one never is (ADR 0082).
 *
 *   HUB_FILES_IN_REPLY=on CLAUDE_QA_REAL_IMAGES=on node ops/qa/shots.mjs --claude-fake \
 *     --script ops/qa/scripts/live-pictures.mjs --widths 1440 --themes dark
 *
 * The fake Claude writes three pictures three times each: in halves, without the end, with a gap,
 * as a slow stream and moved in when done, and a design of 22 MB at the end. The page notes when
 * each picture it draws has loaded, and the bytes it got. An original must be one the fake had
 * finished, and a tile ends on a small copy of at most 150 KB (slice 03).
 */
const FIELD = 'textarea[aria-label="Message"]';
const ROUNDS = 3;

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
      const [, id, what, version] = (img.matches?.("img") && /\\/api\\/outputs\\/([^/]+)\\/(content|still)\\?v=(\\d+)/.exec(img.src)) || [];
      if (!id) return;
      const seen = { id, what, version: Number(version), at: Date.now(), ok: event.type === "load", width: img.naturalWidth };
      window.__drawn.push(seen);
      fetch(img.src).then((res) => res.arrayBuffer()).then((body) => {
        seen.bytes = body.byteLength;
        return crypto.subtle.digest("SHA-256", body);
      }).then((sum) => {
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
  for (let i = 0; i < 900 && written().length < ROUNDS * 3 + 1; i += 1) {
    await page.sleep(100);
    if (i === 100) await shot("during");
  }
  await page.sleep(3000);
  const running = await page.evaluate(`window.__drawn.length`);
  await page.sleep(3500);
  const drawn = await page.evaluate(`window.__drawn`);
  const names = await page.evaluate(`fetch("/api/outputs").then((res) => res.json()).then(({ outputs }) => Object.fromEntries(outputs.map((o) => [o.id, o.relPath])))`);
  const all = written();
  const waits = all.map((file, i) => {
    const version = all.slice(0, i + 1).filter((other) => other.name === file.name).length;
    const hits = drawn.filter((seen) => names[seen.id] === file.name && seen.version === version);
    const still = hits.find((seen) => seen.what === "still");
    return { ...file, ms: hits[0] ? hits[0].at - file.at : null, still: still ? { ms: still.at - file.at, bytes: still.bytes, ok: still.ok } : null };
  });
  const sorted = waits.flatMap((file) => (file.ms === null ? [] : [file.ms])).sort((a, b) => a - b);
  console.log(`live pictures: ${waits.length} written, ${drawn.length} drawn, write to picture median ${sorted[sorted.length >> 1]} ms, slowest ${sorted.at(-1)} ms`);
  for (const way of new Set(waits.map((file) => file.way))) {
    console.log(`  ${way}: ${waits.filter((file) => file.way === way).map((file) => file.ms).join(", ")} ms`);
  }

  const last = waits.at(-1);
  console.log(`  small copies: ${waits.map((file) => (file.still ? `${file.still.ms} ms ${Math.round(file.still.bytes / 1024)} KB` : "none")).join(", ")}`);

  await control(`${width}-${theme}: no picture was drawn before it was whole`, async () => {
    const whole = new Set(written().map((file) => file.sha));
    assert.deepEqual(drawn.filter((seen) => !seen.ok || (seen.what === "content" && (seen.width !== 1440 || !whole.has(seen.sha)))), []);
  });
  await control(`${width}-${theme}: every picture was there within 2 s, while the run worked`, async () => {
    assert.equal(waits.length, ROUNDS * 3 + 1);
    assert.deepEqual(waits.slice(0, -1).filter((file) => file.ms === null || file.ms > 2000), []);
    // The finished reply has tiles of its own (slice 04). They show what the browser already has.
    const key = ({ id, what, version }) => `${id} ${what} ${version}`;
    const had = new Set(drawn.slice(0, running).map(key));
    assert.deepEqual(drawn.slice(running).filter((seen) => names[seen.id] !== "lagoon.html" && !had.has(key(seen))), [], "the end of the run loaded them again");
  });
  await control(`${width}-${theme}: a tile ends on a small copy, and the design has a poster`, async () => {
    assert.ok(last.name === "lagoon.html" && last.size > 22_000_000 && last.still?.ok, "the design has no poster");
    for (const name of new Set(waits.map((file) => file.name))) {
      const { still } = waits.filter((file) => file.name === name).at(-1);
      assert.ok(still?.ok && still.bytes > 0 && still.bytes <= 150 * 1024, `${name}: ${JSON.stringify(still)}`);
    }
  });
  await shot("done");
}
