const COMPOSER = 'textarea[aria-label="Message"]';
const NEW_THREAD = 'section[aria-label="Projects"] button[aria-label="New thread"]';
const OPEN_SIDEBAR = 'button[aria-label="Open projects and threads"]';
const ACTIVE_ROW = '[data-craft="sidebar-row"] button[aria-current="page"][aria-keyshortcuts="F2"]';

async function startThread(page, width, prompt) {
  if (width < 900) await page.click(OPEN_SIDEBAR);
  await page.click(NEW_THREAD);
  await page.type(COMPOSER, prompt);
  if (width < 900) await page.click('button[aria-label="Send message"]');
  else await page.press("Enter");
  if (width < 900) await page.click(OPEN_SIDEBAR);

  const threadId = await page.evaluate('document.querySelector("[data-review-thread]")?.dataset.reviewThread');
  const stored = await page.evaluate(`fetch("/api/threads/" + ${JSON.stringify(threadId)})
    .then(response => response.json()).then(data => data.thread?.title)`);
  const sidebar = await page.evaluate(`document.querySelector(${JSON.stringify(ACTIVE_ROW)})?.querySelector("span.truncate")?.textContent.trim()`);
  return { sidebar, stored };
}

export default async function ({ page, width, assert, control }) {
  await control("A short first message names the thread as written", async () => {
    const title = "Check the routing rules";
    assert.deepEqual(await startThread(page, width, title), { sidebar: title, stored: title });
  });
  if (width < 900) await page.press("Escape");

  const prompt = "## Goal\nWhen I choose between anti-gravity and Codex, show the current account.";
  const title = "Goal When I choose between anti-gravity and…";
  assert.deepEqual(
    await startThread(page, width, prompt),
    { sidebar: title, stored: title },
    "The sidebar and saved title drop the heading marks and end at a whole word with one ellipsis"
  );
}
