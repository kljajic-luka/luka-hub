const COMPOSER = 'textarea[aria-label="Message"]';
const TIDY_BUTTON = "button[data-tidy-button]";
const TIDY_DONE_ROW = '[data-craft="tidy-row"][data-phase="done"]';

const LONG_PROMPT = [
  "Hey, so basically I was looking at the login flow earlier and noticed a weird thing.",
  "When a user signs in from a deep link, it sends them back to the home screen instead of the page they asked for.",
  "Could you please look through the auth middleware and the session callback?",
  "Make sure we preserve the original return URL safely without allowing open redirects.",
  "Also check whether the cookie expiry gets refreshed during that redirect.",
  "Let me know if any tests in the auth suite cover this case already.",
  "If not, please add a regression test for the deep-link redirect flow.",
  "Keep the diff focused on the redirect handling only."
].join("\n");

const TIDIED_PROMPT = "Fix the deep-link login redirect so users return to their requested URL safely (no open redirects), keep cookie refresh intact, and add a regression test.";

export default async function ({ page, assert, control }) {
  await page.waitFor(COMPOSER);

  // Stub only the tidy SSE endpoint so the test never invokes an external LLM.
  await page.evaluate(`(() => {
    if (window.__tidyMockInstalled) return;
    window.__tidyMockInstalled = true;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/api/prompt/tidy/stream")) {
        const sse = [
          "event: delta\\ndata: " + JSON.stringify({ text: ${JSON.stringify(TIDIED_PROMPT)} }) + "\\n\\n",
          "event: trailer\\ndata: " + JSON.stringify({ parsed: true, kind: "execute", ambition: "solid", refs: [], questions: [] }) + "\\n\\n",
          "event: done\\ndata: " + JSON.stringify({ status: "done", text: ${JSON.stringify(TIDIED_PROMPT)}, agentName: "Claude", totalMs: 80 }) + "\\n\\n"
        ].join("");
        return new Response(new Blob([sse], { type: "text/event-stream" }), {
          status: 200,
          headers: { "content-type": "text/event-stream" }
        });
      }
      return origFetch(input, init);
    };
  })()`);

  const emptyHeight = await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).getBoundingClientRect().height`);

  await control("Tidy up tightens a long prompt while holding the composer height", async () => {
    await page.type(COMPOSER, LONG_PROMPT);
    await page.sleep(100);
    const tallHeight = await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).getBoundingClientRect().height`);
    assert.ok(tallHeight > emptyHeight + 40, `expected long prompt to expand composer beyond ${emptyHeight}px, got ${tallHeight}px`);

    await page.click(TIDY_BUTTON);
    await page.waitFor(TIDY_DONE_ROW);
    await page.sleep(100);

    const tidiedValue = await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).value`);
    assert.equal(tidiedValue, TIDIED_PROMPT);

    const heldHeight = await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).getBoundingClientRect().height`);
    assert.ok(heldHeight >= tallHeight - 2, `expected composer to hold its pre-tidy height (${tallHeight}px) right after tightening, got ${heldHeight}px`);
  });

  // Delete the entire tidied prompt as a user would (select all + Backspace).
  await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(COMPOSER)});
    el.focus();
    el.select();
  })()`);
  await page.cdp("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Backspace",
    code: "Backspace",
    windowsVirtualKeyCode: 8,
    nativeVirtualKeyCode: 8
  });
  await page.cdp("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Backspace",
    code: "Backspace",
    windowsVirtualKeyCode: 8,
    nativeVirtualKeyCode: 8
  });
  await page.sleep(150);

  const afterDeleteValue = await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).value`);
  assert.equal(afterDeleteValue, "", "composer should be empty after deleting the whole prompt");

  const afterDeleteHeight = await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).getBoundingClientRect().height`);
  assert.ok(
    afterDeleteHeight <= emptyHeight + 2,
    `composer height after deleting tidied prompt should return to empty height (${emptyHeight}px), got ${afterDeleteHeight}px`
  );
}
