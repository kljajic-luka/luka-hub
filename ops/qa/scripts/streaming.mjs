/**
 * Streaming pipeline (ADR 0048 C2, report slice 11), visual check mid-stream.
 *
 *   node -e 'import("./ops/qa/fixtures/longStream.mjs").then((m) => m.writeMarkdownStream("/tmp/md-stream.jsonl", { seconds: 16 }))'
 *   npm run craft:gallery -- --slice c2-streaming --route / --script ops/qa/scripts/streaming.mjs --agy-replay /tmp/md-stream.jsonl --record
 *
 * Sends a prompt in the "Practice streaks" thread (Antigravity, so the QA hub replays the
 * fixture) and shoots while the Markdown answer is half written: the unfinished code fence is
 * already a code block, and partial words paint immediately. The before build's replay
 * has no pacing and replays once, so its shots are the finished answer.
 */
export default async function ({ page, width, theme, assert, control, record }) {
  const desktop = width >= 900;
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
  await page.waitFor('textarea[aria-label="Message"]', 10_000);
  await page.waitFor("article[data-message-id]", 10_000);
  // Shots share one QA hub: let the previous shot's run finish, or this prompt would queue.
  const idleBy = Date.now() + 40_000;
  while (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'))`)) {
    assert.ok(Date.now() < idleBy, "the previous shot's run finished");
    await page.sleep(200);
  }
  // The before build (react-markdown, main's replay) replays the fixture only on the first
  // turn; later shots there reuse that finished answer instead of sending again.
  const after = await page.evaluate(`Boolean(document.querySelector(".md-stream"))`);
  if (!after && (await page.evaluate(`[...document.querySelectorAll("article[data-message-id]")].some((el) => el.innerText.includes("restore-keys"))`))) {
    await page.evaluate(`(() => { [...document.querySelectorAll("article[data-message-id]")].filter((el) => el.innerText.includes("restore-keys")).pop().scrollIntoView({ block: "end" }); return true; })()`);
    return;
  }
  const before = await page.evaluate(`[...document.querySelectorAll("article[data-message-id]")].map((el) => el.dataset.messageId)`);
  await page.type('textarea[aria-label="Message"]', "Why does CI miss the cache on every run?");
  await page.press("Enter");

  const newTurn = `[...document.querySelectorAll("article[data-message-id]")].filter((el) => !${JSON.stringify(before)}.includes(el.dataset.messageId)).pop()`;
  if (theme === "dark") {
    // With --record: six seconds of the prose reveal, from the first words on.
    const startBy = Date.now() + 15_000;
    while (!(await page.evaluate(`((${newTurn})?.querySelector(".md")?.innerText || "").length > 0`)) && Date.now() < startBy) await page.sleep(50);
    await record("stream", { seconds: 6, fps: 12, selector: 'main[aria-label="Conversation"]' });
  }
  const end = Date.now() + 30_000;
  while (!(await page.evaluate(`Boolean((${newTurn})?.innerText.includes("restore-keys"))`))) {
    assert.ok(Date.now() < end, "the fixture answer reached the code block");
    await page.sleep(100);
  }

  // Only the after build streams through Streamdown, and only a paced replay is still running.
  const streaming = await page.evaluate(`(() => {
    const turn = ${newTurn};
    return Boolean(turn.querySelector(".md-stream")) && !turn.innerText.includes("Tests and lint pass after the change.");
  })()`);
  if (!streaming) return;
  await control("mid-stream: one Markdown root, the open code fence is a code block, no animated wrappers", async () => {
    const r = await page.evaluate(`(() => {
      const turn = ${newTurn};
      const roots = turn.querySelectorAll(".md-stream");
      const text = turn.innerText;
      return { wrappers: turn.querySelectorAll(".md-stream [data-streamdown-animation]").length, roots: roots.length, pre: Boolean(turn.querySelector(".md-stream pre")), fences: text.includes("\`\`\`"), tail: text.trimEnd().split(/\\s+/).pop() };
    })()`);
    assert.equal(r.roots, 1, "one .md-stream root");
    assert.ok(r.pre, "the unfinished fence renders as a code block");
    assert.ok(!r.fences, "no raw ``` in the visible text");
    assert.equal(r.wrappers, 0, "selection has no per-word boundaries");
  });
}
