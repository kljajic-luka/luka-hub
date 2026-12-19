/* global process, console */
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
 *
 * In dark, at 1440 and at 390 (the phone answers in the card too), a lost send (ADR 0079
 * decision 3), the same way as Reply in dock-replay.mjs:
 *   - the answer never reaches the hub: the thread, read again, still waits, so the card keeps
 *     the picks with a calm word that nothing was stored, no error; the next Send stores one
 *     answer and the card settles into its receipt
 *   - the hub stores the answer, its reply is lost and every read of the thread fails too: the
 *     card says it is checking, then holds the options and Send back and offers Retry, with no
 *     error toast, no "Failed to fetch" in the card and no second error line above it; Retry
 *     finds the card's own send id and the card settles into its receipt. One answer, one
 *     continuation, one send each time
 *   - the same, but Luka leaves the thread while the check is held and comes back while the hub
 *     is still out of reach: the card comes back checking, then held with Retry, and never shows
 *     an option or Send in between; no second error line; Retry settles it into its receipt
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

/**
 * Every answer the page sends is counted, and a test may hook one request. The script's own reads
 * of the hub go around both.
 */
const FETCH_HOOK = `(() => {
  if (window.__qaFetch) return true;
  window.__qaFetch = window.fetch.bind(window);
  window.__qaSends = 0;
  window.fetch = (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/chat/stream") && typeof init?.body === "string" && init.body.includes("questionReply")) window.__qaSends += 1;
    const hook = window.__qaHook;
    return hook ? hook(url, input, init) : window.__qaFetch(input, init);
  };
  return true;
})()`;

/**
 * The next answer is lost on its way. `stored`: the hub gets it and stores it, and only its reply
 * is lost; otherwise it never reaches the hub. `failReads`: every read of a thread fails as well,
 * until the hook goes.
 */
const loseAnswer = ({ stored, failReads }) => `(() => { let lost = false;
  window.__qaHook = async (url, input, init) => {
    if (!lost && url.includes("/api/chat/stream") && init?.body?.includes("questionReply")) {
      lost = true;
      if (${stored}) {
        const r = await window.__qaFetch(input, init);
        const reader = r.body.getReader();
        await reader.read();
        await reader.cancel();
      }
      throw new TypeError("Failed to fetch");
    }
    if (lost && ${failReads} && init?.method === undefined && /\\/api\\/threads\\/[^/?]+$/.test(new URL(url, location.href).pathname)) {
      throw new TypeError("Failed to fetch");
    }
    return window.__qaFetch(input, init);
  }; return true; })()`;

export default async function ({ page, width, theme, assert, control, record, shot, agyReplay }) {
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
    if (theme === "dark") await lostSend();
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
  await lostSend();

  /** The card in the thread after a send the hub never acknowledged (ADR 0079 decision 3). */
  async function lostSend() {
    const until = async (what, js, ms = 15_000) => {
      const by = Date.now() + ms;
      for (;;) {
        const v = await page.evaluate(js);
        if (v) return v;
        assert.ok(Date.now() < by, `waited for ${what}`);
        await page.sleep(120);
      }
    };
    await page.evaluate(FETCH_HOOK);
    const threads = await page.evaluate(`window.__qaFetch("/api/threads").then((r) => r.json())`);
    const threadId = (threads.threads ?? threads).find((t) => t.title === "Practice streaks on the home screen")?.id;
    assert.ok(threadId, "the streaks thread");
    /** The waiting card's message: the last one in the thread, once its turn has ended. */
    const pending = async () => {
      await until("the turn ended", `!document.querySelector('button[aria-label^="Stop"], button[aria-label="Sending message"]')`, 20_000);
      return until("a waiting card", `document.querySelector(${JSON.stringify(`${CARD} [data-option]`)})?.closest("article[data-message-id]")?.dataset.messageId ?? null`, 20_000);
    };
    /** The card's message as the hub stores it, and the answers and turns that followed it. */
    const stored = (messageId) => page.evaluate(`(async () => {
      const data = await (await window.__qaFetch("/api/threads/${threadId}")).json();
      const card = data.messages.find((m) => m.id === ${JSON.stringify(messageId)});
      const replies = data.messages.filter((m) => m.role === "user" && m.metadata?.questionReplyTo === card.id);
      const at = data.messages.indexOf(replies[0]);
      return { answers: card.metadata.questionAnswers ?? null, replies: replies.length, sendIds: replies.map((m) => m.metadata?.clientSendId ?? null),
        after: at < 0 ? 0 : data.messages.slice(at + 1).filter((m) => m.role === "assistant").length };
    })()`);
    const settled = async (messageId) => {
      const by = Date.now() + 30_000;
      let s = await stored(messageId);
      while (s.after < 1 && Date.now() < by) {
        await page.sleep(250);
        s = await stored(messageId);
      }
      return s;
    };
    const inCard = (messageId, sel) => `article[data-message-id=${JSON.stringify(messageId)}] ${sel}`;
    const receipt = (messageId) => until("the receipt", `Boolean(document.querySelector(${JSON.stringify(inCard(messageId, '[data-craft="question-record"][data-answered]'))}))
      && !document.querySelector(${JSON.stringify(inCard(messageId, CARD))})`, 20_000);
    /** Picks the first option of each question, then reviews and sends. */
    const answerFirst = async (messageId) => {
      const n = await page.evaluate(`document.querySelectorAll(${JSON.stringify(inCard(messageId, `${CARD} [data-question-index]`))}).length || 1`);
      const batch = await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(inCard(messageId, `${CARD} [data-answer-count]`))}))`);
      for (let i = 0; i < (batch ? 2 : n); i += 1) {
        if (await page.evaluate(`document.querySelector(${JSON.stringify(inCard(messageId, `${CARD} button[data-option="1"]`))})?.getAttribute("aria-pressed") !== "true"`)) {
          await page.click(inCard(messageId, `${CARD} button[data-option="1"]`));
        }
        if (batch) await page.click(inCard(messageId, `${CARD} [data-submit]`));
      }
      await page.click(inCard(messageId, `${CARD} [data-submit]`));
    };
    const toasts = () => page.evaluate(`[...document.querySelectorAll(".anim-toast")].map((t) => t.textContent.trim())`);

    await control(`${width}: a lost send that never arrived: the picks stay with a calm word, the next Send stores one answer`, async () => {
      const messageId = await pending();
      const sends = await page.evaluate("window.__qaSends");
      await page.evaluate(loseAnswer({ stored: false, failReads: false }));
      await answerFirst(messageId);
      const back = await until("the card back with its note", `(() => { const c = document.querySelector(${JSON.stringify(inCard(messageId, CARD))});
        return c?.querySelector('[data-reply-note="missing"]') && c.querySelector("[data-submit]") ? c.innerText.replace(/\\s+/g, " ").trim() : null; })()`, 20_000);
      await page.evaluate(`(() => { window.__qaHook = null; return true; })()`);
      console.log(`    after the lost send: ${back}`);
      assert.match(back, /Nothing was stored, so you can send it again/);
      assert.doesNotMatch(back, /Failed to fetch/);
      assert.equal(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(inCard(messageId, `${CARD} [role="alert"]`))}))`), false, "no error in the card");
      // Back on the review it was sent from, with both picks.
      assert.match(back, /Review answers.*Device time zone.*Current streak/, "the picks are still there");
      assert.doesNotMatch(back, /Add an answer/);
      assert.deepEqual((await stored(messageId)).replies, 0, "nothing stored");
      await shot?.("card-not-stored");
      await page.click(inCard(messageId, `${CARD} [data-submit]`));
      await receipt(messageId);
      const s = await settled(messageId);
      assert.equal(s.replies, 1, "one stored answer");
      assert.equal(s.after, 1, "one continuation");
      assert.equal(await page.evaluate("window.__qaSends") - sends, 2, "the lost send and the one that arrived");
      assert.ok(!(await toasts()).some((t) => /Failed to fetch|went wrong/i.test(t)), `no error toast: ${JSON.stringify(await toasts())}`);
    });

    await control(`${width}: a lost acknowledgement and lost checks: Checking, then Retry finds the card's own answer; no second send`, async () => {
      const messageId = await pending();
      const sends = await page.evaluate("window.__qaSends");
      await page.evaluate(`(() => {
        window.__qaSeen = { toasts: [], notes: [], raw: false };
        const note = () => {
          const t = document.querySelector(".anim-toast")?.textContent.trim();
          if (t && window.__qaSeen.toasts.at(-1) !== t) window.__qaSeen.toasts.push(t);
          const card = document.querySelector('article[data-message-id=${JSON.stringify(messageId)}] [data-question-card="true"]');
          const n = card?.querySelector("[data-reply-note]")?.dataset.replyNote;
          if (n && window.__qaSeen.notes.at(-1) !== n) window.__qaSeen.notes.push(n);
          if (card && /Failed to fetch/.test(card.textContent)) window.__qaSeen.raw = true;
        };
        window.__qaSeenObserver?.disconnect();
        window.__qaSeenObserver = new MutationObserver(note);
        window.__qaSeenObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        return true;
      })()`);
      await page.evaluate(loseAnswer({ stored: true, failReads: true }));
      await answerFirst(messageId);
      const held = await until("the card's outcome", `(() => { const c = document.querySelector(${JSON.stringify(inCard(messageId, CARD))}); if (!c) return "gone";
        return c.querySelector("[data-retry-check]") ? c.innerText.replace(/\\s+/g, " ").trim() : null; })()`, 20_000);
      console.log(`    after the lost send: ${held}`);
      assert.notEqual(held, "gone", "the card waits for the check");
      assert.match(held, /check whether your answer arrived\. It is not sent again\./);
      assert.doesNotMatch(held, /Failed to fetch/);
      assert.equal(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(inCard(messageId, `${CARD} [data-submit], ${CARD} [data-option]`))}))`), false, "no Send left to press twice");
      assert.equal(await page.evaluate(`document.activeElement?.matches("[data-retry-check]") ?? false`), true, `Retry has the keyboard (at ${await page.evaluate("document.activeElement?.outerHTML.slice(0, 80)")})`);
      // One calm line: the thread's own "Couldn't refresh" alert stays away while the card says it.
      assert.equal(await page.evaluate(`document.querySelector('[role="alert"]')?.textContent.trim() ?? null`), null, "no second, raw error line");
      await shot?.("card-lost-ack");
      // The hub answers again: Retry reads the thread and finds the answer by the card's send id.
      await page.evaluate(`(() => { window.__qaHook = null; return true; })()`);
      await page.click(inCard(messageId, `${CARD} [data-retry-check]`));
      await receipt(messageId);
      const seen = await page.evaluate(`(() => { window.__qaSeenObserver?.disconnect(); return window.__qaSeen; })()`);
      console.log(`    seen: ${JSON.stringify(seen)}`);
      assert.ok(seen.notes.includes("failed") && seen.notes.includes("checking"), `checked, then Retry: ${JSON.stringify(seen.notes)}`);
      assert.equal(seen.raw, false, "no raw network error in the card");
      assert.ok(!seen.toasts.some((t) => /Failed to fetch|went wrong/i.test(t)), `no error toast: ${JSON.stringify(seen.toasts)}`);
      const s = await settled(messageId);
      assert.equal(s.replies, 1, "one stored answer");
      assert.match(s.sendIds[0] ?? "", /^card-/, "stored with the card's own send id");
      assert.equal(s.after, 1, "one continuation");
      assert.equal(await page.evaluate("window.__qaSends") - sends, 1, "sent once");
      await shot?.("card-lost-ack-receipt");
    });

    /** Opens a Rhythm thread from the dock, or on the phone from its drawer. */
    const openThread = async (title) => {
      if (!desktop) {
        // The phone's thread goes back (to Home or to Projects); Home opens Projects.
        await until("Projects on the phone", `(() => {
          if (document.querySelector('[role="dialog"] [data-craft="sidebar-row"]')) return true;
          document.querySelector('button[aria-label="Open projects and threads"], header button[aria-label^="Back"]')?.click();
          return false;
        })()`, 10_000);
      }
      const done = await page.evaluate(`(() => {
        const b = [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})].find((x) => x.textContent.includes(${JSON.stringify(title)}));
        b?.click(); return Boolean(b);
      })()`);
      assert.ok(done, `the row ${title}`);
    };

    await control(`${width}: leave the thread while the check is held, come back with the hub still out of reach: Checking, then Retry, never a second Send`, async () => {
      const messageId = await pending();
      const sends = await page.evaluate("window.__qaSends");
      await page.evaluate(loseAnswer({ stored: true, failReads: true }));
      await answerFirst(messageId);
      await until("the card held with Retry", `Boolean(document.querySelector(${JSON.stringify(inCard(messageId, `${CARD} [data-retry-check]`))}))`, 20_000);
      // Away to another thread: the card leaves the page.
      await openThread("Metronome click sound");
      await until("the card gone with its thread", `!document.querySelector(${JSON.stringify(`article[data-message-id=${JSON.stringify(messageId)}]`)})`, 10_000);
      // From here on, everything the card shows until Retry is pressed.
      await page.evaluate(`(() => {
        window.__qaBack = { notes: [], send: false, raw: false, alert: false };
        const note = () => {
          const card = document.querySelector('article[data-message-id=${JSON.stringify(messageId)}] [data-question-card="true"]');
          if (!card) return;
          const n = card.querySelector("[data-reply-note]")?.dataset.replyNote;
          if (n && window.__qaBack.notes.at(-1) !== n) window.__qaBack.notes.push(n);
          if (card.querySelector("[data-submit], [data-option]")) window.__qaBack.send = true;
          if (/Failed to fetch/.test(card.textContent)) window.__qaBack.raw = true;
          if (document.querySelector('[role="alert"]')) window.__qaBack.alert = true;
        };
        window.__qaBackObserver?.disconnect();
        window.__qaBackObserver = new MutationObserver(note);
        window.__qaBackObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        return true;
      })()`);
      await openThread("Practice streaks on the home screen");
      const back = await until("the card back, held", `(() => { const c = document.querySelector(${JSON.stringify(inCard(messageId, CARD))});
        return c?.querySelector("[data-retry-check]") ? c.innerText.replace(/\\s+/g, " ").trim() : null; })()`, 20_000);
      await page.sleep(600);
      const seen = await page.evaluate(`(() => { window.__qaBackObserver?.disconnect(); return window.__qaBack; })()`);
      console.log(`    back in the thread: ${back}`);
      console.log(`    seen since coming back: ${JSON.stringify(seen)}`);
      assert.match(back, /check whether your answer arrived\. It is not sent again\./);
      assert.equal(seen.send, false, "no option or Send shown after coming back");
      assert.ok(seen.notes[0] === "checking" || seen.notes[0] === "failed", `came back checking or held: ${JSON.stringify(seen.notes)}`);
      assert.ok(seen.notes.includes("checking"), `it read the thread again on the way back: ${JSON.stringify(seen.notes)}`);
      assert.equal(seen.raw, false, "no raw network error in the card");
      assert.equal(seen.alert, false, "no second, raw error line");
      const twice = await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(`${inCard(messageId, `${CARD} [data-submit]`)}, ${inCard(messageId, `${CARD} [data-option]`)}`)})].map((e) => e.outerHTML.slice(0, 120))`);
      assert.deepEqual(twice, [], "no Send left to press twice");
      // One calm line, the card's, even once the thread's own refresh has failed too.
      assert.equal(await page.evaluate(`document.querySelector('[role="alert"]')?.textContent.trim() ?? null`), null, "no second, raw error line");
      await page.evaluate(`(() => { document.querySelector(${JSON.stringify(inCard(messageId, CARD))}).scrollIntoView({ block: "center" }); return true; })()`);
      await page.sleep(300);
      await shot?.("card-held-after-return");
      await page.evaluate(`(() => { window.__qaHook = null; return true; })()`);
      await page.click(inCard(messageId, `${CARD} [data-retry-check]`));
      await receipt(messageId);
      const s = await settled(messageId);
      assert.equal(s.replies, 1, "one stored answer");
      assert.match(s.sendIds[0] ?? "", /^card-/, "stored with the card's own send id");
      assert.equal(s.after, 1, "one continuation");
      assert.equal(await page.evaluate("window.__qaSends") - sends, 1, "sent once");
    });
  }
}
