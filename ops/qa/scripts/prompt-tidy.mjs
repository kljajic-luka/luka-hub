/**
 * Tidy up on any prompt (ADR 0038, PR 3).
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/prompt-tidy.mjs --route /
 *
 * The QA hub's Claude CLI is /usr/bin/false, so the first check is a real failure from
 * the server. The rest answers `/api/prompt/tidy` in the page (questions, then a result
 * with a warning, and a request that waits to be cancelled), so the states are
 * repeatable. TIDY_QA_END=questions|error|working picks the state left for the
 * screenshot and the audit; the default ends on the result.
 */
/* global process */
const COMPOSER = 'textarea[aria-label="Message"]';
// The thread may have its own question card, so every click on the Tidy up card is scoped.
const TIDY_CARD = 'section[aria-label="Tidy up questions"]';
const ORIGINAL = "um so the metronome click should be louder on the phone, like 20 percent, and keep the woodblock";
const TIDIED =
  "Make the metronome click about 20 percent louder on the phone. Keep the woodblock sound.\n\nDone when the click is clearly louder on the phone and the woodblock still plays.";

const MOCK = `(() => {
  if (window.__tidyMock) return true;
  window.__tidyMock = true;
  const orig = window.fetch;
  window.fetch = (url, init) => {
    if (typeof url !== "string" || !url.includes("/api/prompt/tidy")) return orig(url, init);
    const body = JSON.parse(init.body);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
    return new Promise((resolve, reject) => {
      const signal = init.signal;
      const abort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
      if (signal) signal.addEventListener("abort", abort, { once: true });
      if (window.__tidyHang) return;
      setTimeout(() => {
        if (signal && signal.aborted) return;
        if (!body.answers && !body.skipQuestions) {
          resolve(json({ status: "questions", agent: "claude", agentName: "Claude Sonnet 5.5", durationMs: 1200, questions: [
            { id: "q1", question: "Louder on the phone only, or everywhere?", options: [
              { label: "Phone only", reason: "you said on the phone", recommended: true },
              { label: "Everywhere" }
            ] }
          ] }));
        } else {
          resolve(json({ status: "done", agent: "claude", agentName: "Claude Sonnet 5.5", modelLabel: "Sonnet 5.5", durationMs: 4200,
            text: ${JSON.stringify(TIDIED)},
            warnings: ["Mentions src/audio/click.ts, which isn't in your text or the project. Check it before sending."] }));
        }
      }, window.__tidyDelay || 900);
    });
  };
  return true;
})()`;

export default async function ({ page, base, assert, control }) {
  const end = process.env.TIDY_QA_END ?? "done";
  await page.goto(`${base}/`);
  await page.waitFor("#root > *", 15_000);
  await page.evaluate(`(() => { sessionStorage.removeItem("luka-hub-composer-drafts-v1"); return true; })()`);
  await page.clickText("Metronome click sound");
  await page.waitFor(COMPOSER, 10_000);

  const value = () => page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).value`);
  const setComposer = async (text) => {
    await page.evaluate(`(() => { const t = document.querySelector(${JSON.stringify(COMPOSER)}); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; set.call(t, ""); t.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    if (text) await page.type(COMPOSER, text);
  };
  const shortcut = () =>
    page.evaluate(`(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyU", key: "U", metaKey: true, shiftKey: true, bubbles: true })); return true; })()`);
  const bodyText = () => page.evaluate("document.body.innerText");
  const waitText = async (re, ms = 8000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (re.test(await bodyText())) return;
      await page.sleep(100);
    }
    assert.match(await bodyText(), re);
  };

  await setComposer("");
  await control("the Tidy up button is there and asks for text first", async () => {
    const state = await page.evaluate(`(() => { const b = document.querySelector('button[aria-label="Tidy up this prompt"]'); return b && { disabled: b.getAttribute("aria-disabled"), keys: b.getAttribute("aria-keyshortcuts") }; })()`);
    assert.deepEqual(state, { disabled: "true", keys: "Meta+Shift+U Control+Shift+U" });
    await page.click('button[aria-label="Tidy up this prompt"]');
    await waitText(/Write or dictate something first/);
  });

  await setComposer(ORIGINAL);
  await control("a real failure keeps the text and says why", async () => {
    await page.click('button[aria-label="Tidy up this prompt"]');
    await waitText(/Couldn't tidy: .+\. Your text is unchanged\./, 15_000);
    assert.equal(await value(), ORIGINAL);
    // The 503 is this check's own expected answer, not a page error: take it off the list.
    const idx = page.httpErrors.findIndex((h) => h.url.endsWith("/api/prompt/tidy") && h.status === 503);
    assert.ok(idx >= 0, "the failure should come from the server");
    page.httpErrors.splice(idx, 1);
  });
  if (end === "error") return;

  await page.evaluate(MOCK);
  await control("the shortcut starts it and Cancel leaves the text alone", async () => {
    await page.evaluate("window.__tidyHang = true");
    await shortcut();
    await waitText(/Reading the rules/);
    assert.ok(await page.evaluate(`Boolean(document.querySelector('button[aria-label="Tidy up is working"]'))`));
    if (end === "working") return;
    await page.clickText("Cancel");
    await waitText(/Tidy up cancelled\. Your text is unchanged\./);
    assert.equal(await value(), ORIGINAL);
    await page.evaluate("window.__tidyHang = false");
  });
  if (end === "working") return;

  await control("an unclear point comes back as a tap-to-answer question", async () => {
    await page.clickText("Tidy again");
    await waitText(/One thing before Tidy up writes it/);
    const text = await bodyText();
    assert.match(text, /Louder on the phone only, or everywhere\?/);
    assert.match(text, /Recommended/);
    assert.match(text, /Skip questions/);
    assert.equal(await value(), ORIGINAL);
  });
  if (end === "questions") return;

  await control("answers produce the tidied prompt, the writer and the warning", async () => {
    await page.click(`${TIDY_CARD} button[title^="Fill unanswered"]`);
    await page.click(`${TIDY_CARD} button.btn-primary`);
    await waitText(/Tidied by Claude Sonnet 5\.5/);
    assert.equal(await value(), TIDIED);
    assert.match(await bodyText(), /src\/audio\/click\.ts, which isn't in your text/);
  });

  await control("original and tidied are one tap apart and edits survive the switch", async () => {
    await page.click('[aria-label="Which version is in the box"] button:first-child');
    assert.equal(await value(), ORIGINAL);
    await page.click('[aria-label="Which version is in the box"] button:last-child');
    assert.equal(await value(), TIDIED);
    await page.type(COMPOSER, " Thanks.");
    await page.click('[aria-label="Which version is in the box"] button:first-child');
    await page.click('[aria-label="Which version is in the box"] button:last-child');
    assert.ok((await value()).endsWith("Thanks."), "the edit to the tidied text should survive");
  });

  await control("Undo restores the exact original", async () => {
    await page.clickText("Undo");
    assert.equal(await value(), ORIGINAL);
    assert.doesNotMatch(await bodyText(), /Tidied by/);
  });

  await control("answers tidy what is in the box now, and a late result never overwrites typing", async () => {
    // Words typed while the questions are up go into the tidied prompt's request.
    await page.click('button[aria-label="Tidy up this prompt"]');
    await waitText(/One thing before Tidy up writes it/);
    await page.type(COMPOSER, " Also blink the beat.");
    const sent = await page.evaluate(`(() => { const orig = window.fetch; window.__tidyBodies = []; window.fetch = (url, init) => { if (String(url).includes("/api/prompt/tidy")) window.__tidyBodies.push(JSON.parse(init.body)); return orig(url, init); }; return true; })()`);
    assert.ok(sent);
    await page.click(`${TIDY_CARD} button.btn-ghost:not([title])`);
    await waitText(/Tidied by Claude Sonnet 5\.5/);
    const bodies = await page.evaluate("window.__tidyBodies");
    assert.match(bodies[0].text, /Also blink the beat\.$/);
    await page.clickText("Undo");
    assert.match(await value(), /Also blink the beat\.$/);
    // A result that lands after more typing waits behind the toggle, with Tidy again.
    await page.evaluate("window.__tidyDelay = 2500");
    await page.click('button[aria-label="Tidy up this prompt"]');
    await waitText(/One thing before Tidy up writes it/);
    await page.click(`${TIDY_CARD} button.btn-ghost:not([title])`);
    await page.type(COMPOSER, " And count in.");
    await waitText(/You kept typing, so your text stays/);
    assert.match(await value(), /And count in\.$/);
    assert.match(await bodyText(), /Tidy again/);
    await page.clickText("Undo");
    await page.evaluate("window.__tidyDelay = 0");
    await setComposer(ORIGINAL);
  });

  await control("Skip questions still writes a prompt", async () => {
    await page.click('button[aria-label="Tidy up this prompt"]');
    await waitText(/Skip questions/);
    await page.click(`${TIDY_CARD} button.btn-ghost:not([title])`);
    await waitText(/Tidied by Claude Sonnet 5\.5/);
    assert.equal(await value(), TIDIED);
  });
}
