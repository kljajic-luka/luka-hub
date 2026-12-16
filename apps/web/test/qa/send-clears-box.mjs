const COMPOSER = 'textarea[aria-label="Message"]';
const NEW_THREAD = 'section[aria-label="Projects"] button[aria-label="New thread"]';
const OPEN_SIDEBAR = 'button[aria-label="Open projects and threads"]';
const PROMPT = "Please tidy the retry copy on the billing page";

export default async function ({ page, width, assert, control }) {
  // A slow hub: the chat stream answers only after 6 seconds, as on a phone with a weak signal.
  await page.evaluate(`(() => {
    if (window.__slowChatInstalled) return;
    window.__slowChatInstalled = true;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/api/chat/stream")) await new Promise((resolve) => setTimeout(resolve, 6000));
      return origFetch(input, init);
    };
  })()`);

  if (width < 900) await page.click(OPEN_SIDEBAR);
  await page.click(NEW_THREAD);
  await page.type(COMPOSER, PROMPT);

  await control("The words are in the box before Send", async () => {
    assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).value`), PROMPT);
  });

  if (width < 900) await page.click('button[aria-label="Send message"]');
  else await page.press("Enter");
  await page.sleep(800);

  await control("The sent message shows in the thread at once", async () => {
    assert.ok(await page.evaluate(`document.body.innerText.includes(${JSON.stringify(PROMPT)})`), "the sent words are in the thread");
  });

  const left = await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)})?.value ?? ""`);
  assert.equal(left, "", "the box is empty as soon as Send is tapped, before the hub confirms the run");
}
