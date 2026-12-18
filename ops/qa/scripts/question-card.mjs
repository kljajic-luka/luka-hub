/* global process */
import fs from "node:fs";

/**
 * Question card acceptance and gallery (ADR 0048 C5, report slice 14).
 *
 *   node ops/qa/shots.mjs --route / --script ops/qa/scripts/question-card.mjs --agy-replay /tmp/questions.jsonl
 *   npm run craft:gallery -- --slice c5-cards --route / --script ops/qa/scripts/question-card.mjs --agy-replay /tmp/questions.jsonl --record
 *
 * The Antigravity replay answers with two decisions in a `hub-questions` block. The shot is
 * the pending card. In dark the card is answered with the keyboard alone, and these controls
 * run:
 *   - the card takes focus when it appears (1440 only: a touch screen keeps its focus)
 *   - 1 picks the first option and stays (ADR 0079: no auto-advance), ⏎ moves on, 3 moves to
 *     the typed answer, ⏎ reviews, a separate ⏎ sends
 *   - the second question replaces the first, leaving the first line anchored
 *   - it settles into "Answered · 11:40" with each question above its answer, and the turn
 *     that carried the answers draws no bubble
 *   - Esc and any letter go to the composer
 * At 390 every option row is at least 44 px tall.
 */
export function writeFixture(file) {
  const conv = "conv-questions";
  const questions = {
    questions: [
      {
        id: "q1",
        question: "Which day boundary should a streak use?",
        options: [
          { label: "Device time zone", recommended: true, reason: "A night feed at 23:50 counts for the day Luka lived it." },
          { label: "UTC", reason: "Simplest to store, but a late practice can land on tomorrow." },
          { label: "The baby's home time zone", reason: "Stable while travelling; needs a setting." }
        ]
      },
      {
        id: "q2",
        question: "What should the home screen show?",
        multiSelect: true,
        options: [
          { label: "Current streak", recommended: true },
          { label: "Best streak" }
        ]
      }
    ]
  };
  const text = [
    "Two decisions before I write the streak helper.",
    "",
    "```hub-questions",
    JSON.stringify(questions),
    "```"
  ].join("\n");
  fs.writeFileSync(file, [
    { replay: { everyTurn: true } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: text } },
    { event: "result", result: { conversation_id: conv, status: "SUCCESS", response: text, duration_seconds: 2, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
}

if (import.meta.url === `file://${process.argv[1]}`) writeFixture(process.argv[2]);

const CARD = '[data-question-card="true"]';

export default async function ({ page, width, theme, assert, control, record, agyReplay }) {
  if (agyReplay) writeFixture(agyReplay);
  const desktop = width >= 900;

  if (!desktop) await page.click('button[aria-label="Open projects and threads"]');
  const scope = desktop ? "aside" : '[role="dialog"]';
  await page.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
  await page.evaluate(`(() => { document.querySelector(${JSON.stringify(`${scope} button[aria-label="Open Rhythm"]`)})?.click(); return true; })()`);
  await page.sleep(300);
  await page.evaluate(`(() => {
    [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})]
      .find((b) => b.textContent.includes("Practice streaks on the home screen")).click();
    return true;
  })()`);
  await page.waitFor('textarea[aria-label="Message"]', 10_000);
  await page.waitFor("article[data-message-id]", 10_000);
  const idleBy = Date.now() + 20_000;
  while (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]'))`)) {
    assert.ok(Date.now() < idleBy, "the previous shot's run finished");
    await page.sleep(200);
  }

  // Watch the new card from its first paint: every height it takes until it is answered.
  await page.evaluate(`(() => {
    const known = new Set([...document.querySelectorAll(${JSON.stringify(CARD)})]);
    const log = (window.__qaCard = { heights: [], focusedOnAppear: null, card: null });
    // Until it is answered: the answered record may reuse the same element.
    const ro = new ResizeObserver(() => {
      if (log.card?.isConnected && log.card.matches(${JSON.stringify(CARD)})) log.heights.push(log.card.getBoundingClientRect().height);
    });
    const mo = new MutationObserver(() => {
      if (log.card) return;
      const card = [...document.querySelectorAll(${JSON.stringify(CARD)})].find((c) => !known.has(c));
      if (!card) return;
      log.card = card;
      log.heights.push(card.getBoundingClientRect().height);
      ro.observe(card);
      requestAnimationFrame(() => { log.focusedOnAppear = card.contains(document.activeElement); });
      mo.disconnect();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    log.stop = () => { ro.disconnect(); mo.disconnect(); };
    return true;
  })()`);
  await page.type('textarea[aria-label="Message"]', "Count streak days for the home screen");
  await page.press("Enter");
  const cardBy = Date.now() + 15_000;
  while (!(await page.evaluate(`Boolean(window.__qaCard.card)`))) {
    assert.ok(Date.now() < cardBy, "the question card appeared");
    await page.sleep(100);
  }
  await page.sleep(600);
  if (!desktop) {
    await control("390: every card control is at least 44 px tall", async () => {
      const short = await page.evaluate(`[...window.__qaCard.card.querySelectorAll("button, label")]
        .map((el) => Math.round(el.getBoundingClientRect().height)).filter((h) => h < 44)`);
      assert.deepEqual(short, []);
    });
    return;
  }
  if (theme !== "dark") return;

  await control("1440: the card takes the keyboard when it appears", async () => {
    assert.equal(await page.evaluate("window.__qaCard.focusedOnAppear"), true);
  });

  const answer = async () => {
    const state = () => page.evaluate(`(() => {
      const card = window.__qaCard.card;
      return { top: card.getBoundingClientRect().top, groups: card.querySelectorAll("[data-question-index]").length,
        index: card.querySelector("[data-question-index]")?.dataset.questionIndex, review: !!card.querySelector("[data-review]") };
    })()`);
    const first = await state();
    assert.equal(first.groups, 1);
    await page.press("1");
    await page.sleep(100);
    const picked = await state();
    assert.equal(picked.index, "0", "a pick does not move on by itself");
    assert.equal(await page.evaluate(`window.__qaCard.card.querySelector('button[data-option="1"]')?.getAttribute("aria-pressed")`), "true");
    await page.press("Enter");
    await page.sleep(100);
    const second = await state();
    assert.equal(second.index, "1");
    assert.ok(Math.abs(second.top - first.top) < 1, `question heading moved from ${first.top} to ${second.top}`);
    await page.press("3");
    for (const ch of "Widget") await page.press(ch);
    await page.sleep(300);
    await page.press("Enter");
    await page.sleep(200);
    assert.ok((await state()).review, "custom text advances to review without sending");
    await page.press("Enter");
    await page.sleep(400);
  };
  // The recording is the keyboard-only answer; the controls read what it left behind.
  await Promise.all([
    record("answer", { seconds: 4.5, fps: 8, selector: 'main[aria-label="Conversation"]' }),
    page.sleep(600).then(answer)
  ]);

  const result = await page.evaluate(`(() => {
    const log = window.__qaCard;
    log.stop();
    const pending = log.card.isConnected && log.card.matches(${JSON.stringify(CARD)});
    const records = [...document.querySelectorAll('[data-craft="question-record"]')];
    const record = records.at(-1);
    return { heights: log.heights, pending, record: record?.textContent ?? null,
      pairs: [...(record?.querySelectorAll("[data-answer]") ?? [])].map((p) => [...p.querySelectorAll("p")].map((l) => l.textContent)),
      bubbles: [...document.querySelectorAll("[data-user-prompt]")].map((b) => b.textContent).filter((t) => t.includes("->")) };
  })()`);
  await control("keyboard only: 1, ⏎, 3, typing, review and send", async () => {
    assert.equal(result.pending, false, "the card was answered");
    assert.match(result.record ?? "", /^Answered\s*· \d{1,2}:\d{2}/);
    assert.deepEqual(result.pairs, [
      ["Which day boundary should a streak use?", "Device time zoneRecommended"],
      ["What should the home screen show?", "Widget"]
    ]);
    assert.deepEqual(result.bubbles, [], "the answers show in the record, not as a bubble");
  });
  // The follow-up turn asks again: Esc and a letter both go to the composer.
  const againBy = Date.now() + 15_000;
  while (!(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(CARD)}))`))) {
    assert.ok(Date.now() < againBy, "the follow-up card appeared");
    await page.sleep(200);
  }
  await page.sleep(600);
  await control("Esc and a typed letter go to the composer", async () => {
    await page.evaluate(`(() => { document.querySelector(${JSON.stringify(`${CARD} button[data-option]`)}).focus(); return true; })()`);
    await page.press("Escape");
    assert.equal(await page.evaluate(`document.activeElement?.getAttribute("aria-label")`), "Message");
    await page.evaluate(`(() => { document.querySelector(${JSON.stringify(`${CARD} button[data-option]`)}).focus(); return true; })()`);
    await page.press("k");
    const state = await page.evaluate(`({ label: document.activeElement?.getAttribute("aria-label"), value: document.activeElement?.value })`);
    assert.deepEqual(state, { label: "Message", value: "k" });
    await page.evaluate(`(() => { document.activeElement.select(); document.execCommand("delete"); return true; })()`);
  });
}
