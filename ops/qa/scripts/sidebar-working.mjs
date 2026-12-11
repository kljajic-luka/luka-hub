/**
 * Every thread state in the sidebar rows (ADR 0038; rows v2 in ADR 0048 B1), visual check.
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/sidebar-working.mjs --route /
 *   npm run craft:gallery -- --slice b1-sidebar-rows --route / --script ops/qa/scripts/sidebar-working.mjs
 *
 * The QA hub seeds a plan wait, a question, an error and a finished run (`ops/qa/fixtures.mjs`)
 * but runs no agent, so this swaps a synthetic running run into the activity poll's answer
 * (the browser's fetch only; the hub is untouched). It checks each state's glyph, the live
 * row's timer, and the tooltip's detail. Phones end with the drawer open.
 */
export default async function ({ page, width, assert, control }) {
  const desktop = width >= 1024;
  const threadId = await page.evaluate(
    `fetch("/api/threads").then((r) => r.json()).then((d) => (d.threads.find((t) => /onboarding copy/i.test(t.title)) || {}).id)`
  );
  assert.ok(threadId, "seeded onboarding-copy thread");
  await page.evaluate(`(() => {
    const orig = window.fetch;
    const started = new Date(Date.now() - 102000).toISOString();
    window.fetch = async (url, init) => {
      const res = await orig(url, init);
      if (!String(url).includes("/api/runs/active")) return res;
      const body = await res.clone().json();
      body.runs = [{
        id: "qa-run", threadId: ${JSON.stringify(threadId)}, workspaceId: "qa-rhythm", agent: "antigravity",
        status: "running", startedAt: started, lastSeq: 9,
        latestStep: { kind: "tool", title: "Bash" },
        todos: [
          { content: "Read the streak helper", status: "completed" },
          { content: "Handle skipped days", status: "completed" },
          { content: "Add the home card", status: "completed" },
          { content: "Run the tests", activeForm: "Running tests", status: "in_progress" }
        ]
      }];
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    return true;
  })()`);
  if (!desktop) await page.click('button[aria-label="Open projects and threads"]');
  const scope = desktop ? "aside" : '[role="dialog"]';
  await control("each state has its glyph; the live row shows its timer and its step in the tooltip", async () => {
    await page.waitFor(`${scope} [data-state="working"] .status-spinner`, 15_000);
    const rows = await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"][data-state]`)})].map((r) => ({
      state: r.dataset.state,
      glyph: r.querySelector(".status-spinner, .status-dot-needs, .status-dot-done, .status-error")?.className || "",
      text: r.innerText,
      title: r.querySelector("button[title]")?.title || "",
      height: Math.round(r.getBoundingClientRect().height)
    }))`);
    const of = (state) => rows.find((r) => r.state === state);
    assert.match(of("working")?.glyph ?? "", /status-spinner/);
    assert.match(of("needs-you")?.glyph ?? "", /status-dot-needs/);
    assert.match(of("done-unreviewed")?.glyph ?? "", /status-dot-done/);
    assert.match(of("error")?.glyph ?? "", /status-error/);
    assert.match(of("working").title, /Running tests/);
    assert.match(of("working").title, /Plan 3\/4/);
    assert.match(of("working").text, /1m 4\ds/);
    assert.ok(rows.some((r) => r.state === "needs-you" && /Plan waiting for your approval/.test(r.title)), "plan wait is Needs you");
    for (const r of rows) assert.equal(r.height, desktop ? 28 : 44, `${r.state} row height`);
  });

  await control("Needs you and Running counts match the hub's status store (B2)", async () => {
    const counts = await page.evaluate(`(() => {
      const head = (label) => [...document.querySelectorAll(${JSON.stringify(`${scope} h3 button`)})].find((b) => b.innerText.trim().startsWith(label));
      const n = (label) => { const b = head(label); return b ? Number((b.innerText.match(/(\\d+)\\s*$/) || [])[1]) : 0; };
      return { needs: n("Needs you"), running: n("Running") };
    })()`);
    const hub = await page.evaluate(`fetch("/api/needs-you").then((r) => r.json())`);
    assert.equal(counts.needs, hub.count, "Needs you count equals /api/needs-you");
    assert.equal(counts.needs, 2, "the seeded question and plan wait");
    assert.equal(counts.running, 1, "the faked live run");
  });
  if (desktop) {
    await control("⌘⌥A visits waiting threads oldest first, then wraps", async () => {
      const current = () => page.evaluate(`(document.querySelector('aside [aria-current="page"]') || {}).innerText || ""`);
      const visited = [];
      for (let i = 0; i < 3; i += 1) {
        await page.press("Alt+Meta+a");
        await page.sleep(700);
        visited.push((await current()).trim());
      }
      assert.match(visited[0], /Lesson plan for week two/);
      assert.match(visited[1], /Metronome click sound/);
      assert.match(visited[2], /Lesson plan for week two/);
    });
  }
}
