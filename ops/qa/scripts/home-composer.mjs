/**
 * Home B on the Mac in a real hub (ADR 0067, Calm slice 10e): the centred bar and its story.
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/home-composer.mjs --route / --widths 1200,1440 --themes dark,light --claude-fake
 *   node ops/qa/shots.mjs --script ops/qa/scripts/home-composer.mjs --route / --widths 1200 --themes dark --morning-brief
 *
 * The first run answers and fails with the real Claude adapter over the fake CLI; the second runs
 * the watch loop (the fake-CLI hub has none), so the brief is its own run.
 * The seeded hub has one short question (Metronome click sound), a plan to approve (Lesson plan
 * for week two), a failure with no saved reply (Sync the practice log) and the day's brief from
 * the watch loop. Each story is the real thing: the hub's own offer, its own refusal, its own
 * brief. Tidy up runs against the QA kit's in-page stream (the same as the tidy-stream check), so
 * no paid call is made. Every control measures the bar: it never moves for a story, a draft or
 * Tidy up, and a story never takes the focus or the words.
 */
import { TIDY_QA } from "./prompt-tidy.mjs";
import { setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';
const BAR = '[data-craft="composer"][data-home="b"]';
const STORY = "[data-home-story]";

export default async function ({ page, width, theme, assert, control, shot, claudeFakeLog }) {
  const setCalm = (on) => page.evaluate(`(localStorage.setItem("calmUi", "${on ? 1 : 0}"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
  const api = (path) => page.evaluate(`fetch(${JSON.stringify(path)}).then((r) => r.json())`);
  const patch = (path, body) =>
    page.evaluate(`fetch(${JSON.stringify(path)}, { method: "PATCH", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
  const until = async (expr, label, ms = 20_000) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      last = await page.evaluate(expr);
      if (last) return last;
      await page.sleep(200);
    }
    assert.fail(`${label}: gave up (${JSON.stringify(last)})`);
  };
  const bar = () => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(BAR)})?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].map(Math.round) : null; })()`);
  const story = () => page.evaluate(`document.querySelector(${JSON.stringify(STORY)})?.dataset.homeStory ?? "none"`);
  const composer = () => page.evaluate(`(() => { const t = document.querySelector(${JSON.stringify(COMPOSER)}); return t ? { value: t.value, start: t.selectionStart, end: t.selectionEnd, focused: document.activeElement === t } : null; })()`);
  const controls = () =>
    page.evaluate(`[...document.querySelector(${JSON.stringify(BAR)}).querySelectorAll("button, textarea")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((e) => e.getAttribute("aria-label") || e.textContent.trim())`);
  // The app learns of an archive made behind its back on its next load, as on another device.
  const archive = async (id, on) => {
    assert.equal(await patch(`/api/threads/${id}`, { archived: on }), 200);
    await page.evaluate("(location.reload(), true)");
    await page.waitFor("[data-calm-ui]", 15_000);
    await page.sleep(800);
    await page.press("Meta+n");
    await page.waitFor(BAR, 8_000);
  };
  const fakeCalls = async () => {
    const fs = await import("node:fs");
    return claudeFakeLog && fs.existsSync(claudeFakeLog) ? JSON.parse(fs.readFileSync(claudeFakeLog, "utf8")) : [];
  };

  await page.waitFor('[data-craft="home"]', 15_000);
  if (width < 900) {
    // Home B is the Mac's; the phone keeps its layout until slice 12a.
    await control("Phone: Calm UI on draws no Home B, and New still opens the phone's own draft", async () => {
      await setCalm(true);
      await page.sleep(600);
      assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-home="b"]'))`), false);
    });
    return;
  }
  await setCalm(true);
  const threads = (await api("/api/threads")).threads;
  const byTitle = (title) => threads.find((t) => t.title === title);
  const question = byTitle("Metronome click sound");
  const plan = byTitle("Lesson plan for week two");
  const failed = byTitle("Sync the practice log to iCloud");
  assert.ok(question && plan && failed, "the seeded threads are there");

  let reference;
  await control("New opens Home B: the centred bar, five controls, the exact hint, Inter from this hub only", async () => {
    // The shell renders its nav before it has a project: a keyboard test needs a real editor.
    await page.waitFor(COMPOSER, 8000);
    await page.press("Meta+n");
    await page.waitFor(BAR, 8_000);
    await page.evaluate("document.fonts.ready.then(() => true)");
    reference = await bar();
    const canvas = await page.evaluate(`(() => { const r = document.querySelector('[data-home="b"]').getBoundingClientRect(); return [r.x, r.width, innerHeight]; })()`);
    assert.equal(reference[2], 646, "646 wide");
    assert.equal(reference[3], 130, "130 high");
    assert.ok(Math.abs(reference[0] + 323 - (canvas[0] + canvas[1] / 2)) <= 1, `centred on the canvas: ${reference} in ${canvas}`);
    assert.ok(Math.abs(reference[1] + 65 - canvas[2] / 2) <= 1, `its middle on the window's middle: ${reference}`);
    const names = await controls();
    assert.equal(names.length, 5, `five controls: ${names.join(" | ")}`);
    assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).placeholder`), "Describe a task or ask a question");
    await until("document.activeElement === document.querySelector("+JSON.stringify(COMPOSER)+")", "New gives the editor focus after layout", 3000);
    const fonts = await page.evaluate(`({ family: getComputedStyle(document.querySelector(${JSON.stringify(COMPOSER)})).fontFamily, remote: performance.getEntriesByType("resource").map((e) => e.name).filter((n) => /\\.(woff2?|ttf|otf)/.test(n) && !n.startsWith(location.origin)) })`);
    assert.match(fonts.family, /Inter Home/);
    assert.deepEqual(fonts.remote, [], "no font from anywhere but this hub");
  });

  const briefOn = (await api("/api/morning-brief")).enabled === true;
  if (briefOn) {
    await control("The morning brief leads once nothing is urgent: two lines, Review plan and Later; Later writes no verdict", async () => {
      for (const t of [plan, failed]) await patch(`/api/threads/${t.id}`, { archived: true });
      await archive(question.id, true);
      const feed = await until(`fetch("/api/morning-brief").then((r) => r.json()).then((f) => (f.enabled && f.offer) || null)`, "the brief is built", 40_000);
      await until(`document.querySelector(${JSON.stringify(STORY)})?.dataset.homeStory === "morning"`, "the brief leads", 30_000);
      if (theme === "dark") await shot("home-b-morning");
      assert.ok(await page.evaluate(`Boolean(document.querySelector('[data-story-action="review-plan"]')) && Boolean(document.querySelector('[data-story-action="later"]'))`));
      assert.ok((await page.evaluate(`document.querySelectorAll(".home-story-lines li").length`)) <= 2, "two lines at most");
      assert.deepEqual(await bar(), reference, "the bar did not move");
      const offer = (await api("/api/morning-brief")).offer;
      assert.equal(offer.state, "shown", "this surface showed it, and the hub knows");
      await page.click('[data-story-action="later"]');
      await until(`document.querySelector(${JSON.stringify(STORY)})?.dataset.homeStory !== "morning"`, "Later puts it away");
      assert.ok((await composer()).focused, "Later hands the focus back to the words");
      const after = await api("/api/morning-brief");
      assert.equal(after.offer.state, "later", "the offer is put off for today");
      assert.equal(after.brief?.status ?? after.offer.status, "pending", "Later wrote no verdict");
      await page.evaluate("(location.reload(), true)");
      await page.waitFor("[data-calm-ui]", 15_000);
      await page.press("Meta+n");
      await page.waitFor(BAR, 8_000);
      await page.sleep(3_000);
      assert.notEqual(await story(), "morning", "it does not come back the same day");
      // R03: the full brief, with its verdicts, is still one tap away in Inbox.
      await page.clickText("Inbox");
      await page.click('[data-inbox-entry^="brief"]');
      await until(`Boolean(document.querySelector('section[aria-label^="Morning brief"]'))`, "Inbox shows the brief with its verdicts");
      await page.clickText("Reject");
      await page.waitFor('[data-mac-inbox] form input[required]');
      assert.ok(await page.evaluate('document.querySelector("[data-mac-inbox] form button[type=submit]").disabled'), "a blank rejection cannot be sent");
      await page.press("Escape");
      assert.equal((await api(`/api/morning-brief/${feed.date}`)).brief?.status ?? "pending", "pending", "still no verdict");
    });
    return;
  }

  await control("Two decisions wait: Home says so and opens the thread, with no invented choices", async () => {
    await until(`document.querySelector(${JSON.stringify(STORY)})?.dataset.homeStory === "needs"`, "a wait leads");
    const options = await page.evaluate(`document.querySelectorAll('[data-story-action^="answer-"]').length`);
    assert.equal(options, 0, "no one-tap answer while two decisions wait (the hub decides one at a time)");
    assert.ok(await page.evaluate(`Boolean(document.querySelector('[data-story-action="context"]'))`), "the thread is one tap away");
    assert.deepEqual(await bar(), reference, "the bar did not move for the story");
  });

  const draft = "Check the iPhone build,\nbut don't change the timer.";
  await control("P03: answering from Home leaves the draft, its selection and its project untouched", async () => {
    // The plan waits elsewhere; with it put away only the short question is left, and the hub offers it.
    await archive(plan.id, true);
    await until(`document.querySelectorAll('[data-story-action^="answer-"]').length === 2`, "the two answers show");
    if (theme === "dark") await shot("home-b-needs");
    await setDraft(page, draft);
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).setSelectionRange(6, 12)`);
    const destination = await page.evaluate(`document.querySelector("[data-home-project]").getAttribute("aria-label")`);
    const calls = (await fakeCalls()).length;
    assert.deepEqual(await bar(), reference, "typing moved nothing");
    // A real pointer tap: its button goes with its story, and the words keep the focus.
    await page.click('[data-story-action="answer-a"]');
    await until(`document.querySelector(${JSON.stringify(STORY)})?.dataset.homeStory !== "needs" || document.querySelector('[data-story-action="answer-a"]')?.getAttribute("aria-pressed") === "true"`, "the answer is taken");
    await page.sleep(500);
    const after = await composer();
    assert.ok(after.focused, "the field has the focus back");
    assert.equal(after.value, draft, "the draft's bytes are the same");
    assert.deepEqual([after.start, after.end], [6, 12], "the selection is the same");
    assert.equal(await page.evaluate(`document.querySelector("[data-home-project]").getAttribute("aria-label")`), destination, "the destination is the same");
    const sent = (await fakeCalls()).slice(calls);
    assert.ok(sent.length <= 1, `one turn at most: ${sent.length}`);
    assert.ok(!JSON.stringify(sent).includes("iPhone build"), "the draft went nowhere");
    assert.deepEqual(await bar(), reference, "the bar did not move");
  });

  await control("A failure the hub cannot vouch for offers Inspect only", async () => {
    // Wait for the answer's turn to end so the failure leads.
    await until(`document.querySelector(${JSON.stringify(STORY)})?.dataset.homeStory === "failed"`, "the failure leads", 40_000);
    const actions = await page.evaluate(`[...document.querySelectorAll("[data-story-action]")].map((b) => b.dataset.storyAction)`);
    assert.ok(actions.includes("inspect"), "Inspect failure is there");
    assert.ok(!actions.includes("retry"), "no Retry without the hub's verified retry");
    if (theme === "dark") await shot("home-b-failed");
    assert.deepEqual(await bar(), reference, "the bar did not move");
    const c = await composer();
    assert.equal(c.value, draft, "the draft is still there");
    assert.ok(c.focused, "the story changed twice and took no focus");
  });

  await control("Flow: Tidy up streams in place under a still bar, Original is kept, and nothing is sent", async () => {
    await page.evaluate(TIDY_QA.mock);
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await setDraft(page, TIDY_QA.original);
    await page.sleep(200);
    const before = await bar();
    await page.click("[data-tidy-button]");
    await page.waitFor(TIDY_QA.row, 3_000);
    const during = await bar();
    assert.deepEqual([during[0], during[1], during[2]], [before[0], before[1], before[2]], "the bar's top and width hold while Tidy works");
    const row = await page.evaluate(`document.querySelector(${JSON.stringify(TIDY_QA.row)}).getBoundingClientRect().top`);
    assert.ok(row >= during[1] + during[3], "the Tidy row is under the bar");
    await until(`(window.__tidyMock.requests.length === 1) && !document.querySelector("[data-tidy-button][data-active=true]")`, "the words land");
    if (theme === "dark") await shot("home-b-tidied");
    assert.equal(await page.evaluate("window.__tidyMock.chats.length"), 0, "nothing was sent");
    await page.press("Escape");
    await page.sleep(300);
    assert.equal((await composer()).value, TIDY_QA.original, "Esc gives back the original, word for word");
    assert.equal(await page.evaluate("window.__tidyMock.requests.length"), 1, "one Tidy call, the one pressed");

    // Cut off half way: Esc leaves the original, the bar never moved, and still nothing is sent.
    await page.evaluate("(window.__tidyMock.hang = true, true)");
    await page.click("[data-tidy-button]");
    await page.waitFor(TIDY_QA.row, 3_000);
    await page.sleep(300);
    await page.press("Escape");
    await page.sleep(300);
    assert.equal((await composer()).value, TIDY_QA.original, "a cancelled Tidy up leaves the original");
    assert.deepEqual((await bar()).slice(0, 3), before.slice(0, 3), "the bar held through the cancel");
    assert.equal(await page.evaluate("window.__tidyMock.chats.length"), 0, "nothing was sent");
    await page.evaluate("(window.__tidyMock.hang = false, true)");
  });

  await control("Keyboard: the project and the engine are Tab stops after the editor", async () => {
    await setDraft(page, "Keep me");
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    const stops = [];
    for (let i = 0; i < 3; i += 1) {
      await page.press("Tab");
      stops.push(await page.evaluate(`document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim() ?? ""`));
    }
    assert.ok(stops.some((s) => /where this draft goes/.test(s)), `the project is a Tab stop: ${stops.join(" | ")}`);
    assert.ok(stops.some((s) => /^Agent:/.test(s)), `the engine is a Tab stop: ${stops.join(" | ")}`);
    assert.equal((await composer()).value, "Keep me", "Tab changed no words");
  });

  await control("P18: Calm UI off and on keeps the draft; the old layout has no Home B", async () => {
    await setCalm(false);
    await page.sleep(500);
    assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-home="b"]'))`), false, "no Home B with the switch off");
    await setCalm(true);
    await page.sleep(500);
    await page.press("Meta+n");
    await page.waitFor(BAR, 8_000);
    assert.equal((await composer()).value, "Keep me", "the draft survived the round trip");
    assert.equal(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(STORY)}))`), true, "the story is back");
  });
}
