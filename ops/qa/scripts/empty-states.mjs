/**
 * First-run and empty states (ADR 0048 B5, report slice 9).
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/empty-states.mjs --route /
 *   npm run craft:gallery -- --slice b5-empty-states --route / --script ops/qa/scripts/empty-states.mjs
 *
 * The QA hub's Scratch project has no threads. Opening it shows the learning cue with Start a
 * thread and Try a sample task; the sample opens a new thread with the task in the message box,
 * unsent, under "What should the agent do?" and three example prompts. The shot is that thread.
 */
export default async function ({ page, width, assert, control }) {
  const desktop = width >= 900;
  // Each width and theme reuses one throwaway hub: empty Scratch again, then reload.
  await page.evaluate(`fetch("/api/threads").then((r) => r.json()).then((d) => Promise.all(d.threads.filter((t) => t.workspaceId === "scratch").map((t) => fetch("/api/threads/" + t.id, { method: "DELETE" })))).then(() => { location.reload(); return true; })`);
  await page.sleep(500);
  await page.waitFor("[data-craft=\"sidebar\"], button[aria-label=\"Open projects and threads\"]", 15_000);
  if (!desktop) await page.click('button[aria-label="Open projects and threads"]');
  const scope = desktop ? "aside" : '[role="dialog"]';

  await control("an empty project teaches what a thread is and offers two ways in", async () => {
    await page.click(`${scope} button[aria-label="Open Scratch"]`);
    await page.waitFor(`${scope} [data-craft="empty-project"]`);
    const text = await page.evaluate(`document.querySelector(${JSON.stringify(`${scope} [data-craft="empty-project"]`)}).innerText`);
    assert.match(text, /Threads are tasks you give an agent\. Start one with ⌘N\./);
    assert.match(text, /Start a thread/);
    assert.match(text, /Try a sample task/);
  });

  await control("Try a sample task opens a thread with the task ready to send", async () => {
    await page.clickText("Try a sample task");
    await page.waitFor('textarea[aria-label="Message"]', 10_000);
    await page.sleep(300);
    const draft = await page.evaluate(`document.querySelector('textarea[aria-label="Message"]').value`);
    assert.match(draft, /brainstorm/i);
    const empty = await page.evaluate(`document.body.innerText`);
    assert.match(empty, /What should the agent do\?/);
    const examples = await page.evaluate(`document.querySelectorAll('ul[aria-label="Example tasks"] button').length`);
    assert.equal(examples, 3);
  });

  await control("an example prompt fills the message box", async () => {
    await page.evaluate(`document.querySelector('ul[aria-label="Example tasks"] button').click(); true`);
    await page.sleep(200);
    const draft = await page.evaluate(`document.querySelector('textarea[aria-label="Message"]').value`);
    assert.equal(draft, "Help me name a new project.");
  });
}
