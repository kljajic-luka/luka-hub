/**
 * Working rows in the status-first sidebar (ADR 0038, PR 2), visual check.
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/sidebar-working.mjs --route /
 *
 * The QA hub has no agent that writes a plan, so this swaps a synthetic running run into
 * the activity poll's answer (the browser's fetch only; the hub is untouched) and checks
 * the row shows its live step, plan progress, agent and timer. Phones end with the drawer open.
 */
export default async function ({ page, width, assert, control }) {
  const desktop = width >= 1024;
  const threadId = await page.evaluate(
    `fetch("/api/threads").then((r) => r.json()).then((d) => (d.threads.find((t) => /practice streaks/i.test(t.title)) || {}).id)`
  );
  assert.ok(threadId, "seeded practice-streaks thread");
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
  await control("a live run shows its step, plan progress, agent and timer", async () => {
    await page.waitFor(`${scope} [role="group"] svg.animate-spin`, 15_000);
    const text = await page.evaluate(`document.querySelector(${JSON.stringify(scope)}).innerText`);
    assert.match(text, /WORKING/i);
    assert.match(text, /Running tests/);
    assert.match(text, /3\/4/);
    assert.match(text, /AG/);
    assert.match(text, /1m 4\d s|1m 4\ds/);
  });
}
