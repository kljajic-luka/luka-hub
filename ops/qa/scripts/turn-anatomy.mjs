import { FORTY_TOOL_PROSE, fortyToolMetadata } from "../fixtures/turnFixtures.mjs";

/**
 * Turn anatomy and density (ADR 0048 C1, report slice 10), visual check.
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/turn-anatomy.mjs --route /
 *   npm run craft:gallery -- --slice c1-turn-anatomy --route / --script ops/qa/scripts/turn-anatomy.mjs
 *
 * The QA hub runs no agent, so this swaps a finished 40-tool turn into the "Practice streaks"
 * thread's answer (the browser's fetch only; the hub is untouched), the same turn in the before
 * and after builds. It checks that at most three folded rows sit above the reply, that no
 * paragraph is hidden in any density, and that ⌃O cycles Summary / Normal / Verbose.
 * The shot is the turn in Normal.
 */
export default async function ({ page, width, assert, control }) {
  const desktop = width >= 900;
  const threadId = await page.evaluate(
    `fetch("/api/threads").then((r) => r.json()).then((d) => (d.threads.find((t) => /practice streaks/i.test(t.title)) || {}).id)`
  );
  assert.ok(threadId, "seeded practice-streaks thread");
  const now = Date.now();
  const user = { id: "qa-u40", threadId, role: "user", content: "CI misses the cache on every run. Can you find out why?", createdAt: new Date(now - 300_000).toISOString() };
  const reply = { id: "qa-a40", threadId, role: "assistant", agent: "claude", content: FORTY_TOOL_PROSE.join("\n\n"), createdAt: new Date(now - 48_000).toISOString(), metadata: fortyToolMetadata() };
  await page.evaluate(`(() => {
    const orig = window.fetch;
    const turn = ${JSON.stringify([user, reply])};
    window.fetch = async (url, init) => {
      const res = await orig(url, init);
      if (!/\\/api\\/threads\\/${threadId}(\\?|$)/.test(String(url))) return res;
      const body = await res.clone().json();
      body.messages = turn;
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    try { localStorage.removeItem("luka-hub.density.v1"); } catch {}
    return true;
  })()`);
  if (!desktop) await page.click('button[aria-label="Open projects and threads"]');
  const scope = desktop ? "aside" : '[role="dialog"]';
  await page.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
  await page.evaluate(`(() => { document.querySelector(${JSON.stringify(`${scope} button[aria-label="Open Rhythm"]`)})?.click(); return true; })()`);
  await page.sleep(300);
  await page.evaluate(`(() => {
    const row = [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})]
      .find((b) => b.textContent.includes("Practice streaks on the home screen"));
    row.click();
    return true;
  })()`);
  await page.waitFor('[data-message-id="qa-a40"]', 10_000);
  await page.sleep(400);

  await control("sent controls paint and hit inside the settled prompt", async () => {
    const targets = await page.evaluate(`(() => {
      const row = document.querySelector('[data-message-id="qa-u40"]');
      const bounds = row.getBoundingClientRect();
      return [...row.querySelectorAll("button")].map(button => {
        const { left, top, width, height, bottom, right } = button.getBoundingClientRect();
        const hits = [[2, 2], [width - 2, 2], [width / 2, height / 2], [2, height - 2], [width - 2, height - 2]]
          .every(([x, y]) => button.contains(document.elementFromPoint(left + x, top + y)));
        return { left, right, width, height, hits, inside: bottom <= bounds.bottom && right <= bounds.right };
      });
    })()`);
    assert.equal(targets.length, 2);
    for (const b of targets) {
      assert.ok(b.inside && b.hits);
      if (!desktop) assert.ok(b.width >= 44 && b.height >= 44);
    }
    if (!desktop) assert.ok(targets[1].left - targets[0].right >= 8);
  });

  const rowsAbove = `(() => {
    const turn = document.querySelector('[data-message-id="qa-a40"]');
    const prose = turn.querySelector(".md p");
    return [...turn.querySelectorAll("[data-turn-row]")]
      .filter((r) => r.getBoundingClientRect().height > 0 && (r.compareDocumentPosition(prose) & Node.DOCUMENT_POSITION_FOLLOWING))
      .map((r) => r.dataset.turnRow);
  })()`;
  const prose = `document.querySelector('[data-message-id="qa-a40"] .md').innerText`;

  // The new anatomy only exists in the after build; the before shot is the old panel.
  const hasAnatomy = await page.evaluate(`Boolean(document.querySelector("[data-turn-activity]"))`);
  if (!hasAnatomy) return;

  await control("a 40-tool turn shows at most 3 folded rows above the reply (Normal)", async () => {
    const rows = await page.evaluate(rowsAbove);
    assert.ok(rows.length <= 3, `rows above the reply: ${rows.join(", ")}`);
    assert.deepEqual(rows, ["thought", "activity", "edits"]);
    const text = await page.evaluate(`document.querySelector('[data-message-id="qa-a40"]').innerText`);
    assert.match(text, /Thought for 12s/);
    assert.match(text, /Explored 16 files, 16 searches · Ran 6 commands · Edited 2 files/);
    assert.match(text, /Worked for 4m 12s/);
  });

  await control("no assistant paragraph is hidden in any density; ⌃O cycles", async () => {
    const label = () => page.evaluate(`(document.querySelector('button[aria-label^="Transcript density"]') || {}).ariaLabel || ""`);
    const seen = [];
    for (let i = 0; i < 3; i += 1) {
      const text = await page.evaluate(prose);
      for (const p of FORTY_TOOL_PROSE) assert.ok(text.includes(p), `${await label()}: missing "${p}"`);
      seen.push(await label());
      if (desktop) await page.press("Control+o");
      else break;
      await page.sleep(250);
    }
    if (desktop) {
      assert.deepEqual(seen, ["Transcript density: Normal", "Transcript density: Verbose", "Transcript density: Summary"]);
      assert.equal(await label(), "Transcript density: Normal", "three presses come back to Normal");
    }
  });
}
