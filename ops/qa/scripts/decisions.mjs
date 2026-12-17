/* global fetch */
import fs from "node:fs";
import process from "node:process";

/**
 * Decisions inside a thread (build order session 13: ADR 0075 F34, ADR 0073 F72 A, S02).
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/decisions.mjs --widths 1440,390 --themes light --agy-replay /tmp/decisions.jsonl
 *   DECISIONS_BAR=web node ops/qa/shots.mjs --script ops/qa/scripts/decisions.mjs --widths 390 --themes light --agy-replay /tmp/decisions.jsonl
 *
 * One theme per run: the phone part answers the sample question, so a second run on the same hub
 * finds it answered.
 *
 * The plan (any width): goal, first step and Review plan; Markdown drawn, not shown as signs;
 * the thread's status says Needs you; Review plan opens and closes in place with the keyboard
 * focus on the same button; a held ⏎ on the waiting card approves nothing; reviewing sends
 * nothing and the hub still waits on the plan.
 *
 * A question on a phone (390): "Write my own answer" borrows the message bar. By default the page
 * talks to a stand-in for the iPhone app's native bar, message for message (the same protocol
 * as `apps/ios/LukaHub/Composer/ComposerModel.swift`), on the phone's default layout. With
 * DECISIONS_BAR=web it is the page's own bar on a Calm phone, as in a phone browser. Checks: the bar holds the answer under its own key while the thread's draft stays; a
 * failed send keeps the answer and says why; Cancel gives back the draft and puts focus on the
 * card's row; another device answering takes the bar back; a late send from the old screen
 * sends nothing; the hub has exactly one answer. Fetch is failed in this browser only.
 */
const PLAN = "Lesson plan for week two";
const QUESTION = "Metronome click sound";
const DRAFT = "Half a thought about the release";
const ANSWER = "Try a softer woodblock";

export function writeFixture(file) {
  const conv = "conv-decisions";
  const text = "Woodblock it is. The click is softer now.";
  fs.writeFileSync(file, [
    { replay: { everyTurn: true } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: text } },
    { event: "result", result: { conversation_id: conv, status: "SUCCESS", response: text, duration_seconds: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
}

/** A stand-in for the iPhone app's bar: what the page posted, and the bar's own messages. */
const FAKE_APP = `
  window.__lukaNativeComposer = 2;
  window.sent = [];
  window.webkit = { messageHandlers: { lukaApp: { postMessage: (m) => window.sent.push(JSON.parse(JSON.stringify(m))) } } };
  window.bar = {
    state() { return window.sent.filter((m) => m.cmd === "composer").at(-1)?.state ?? null; },
    type(text) { const s = window.bar.state(); window.__lukaComposer({ type: "text", key: s.key, text }); return s.key; },
    submit(text) { const s = window.bar.state(); window.__lukaComposer({ type: "submit", key: s.key, text }); return s.key; },
    submitAs(key, text) { window.__lukaComposer({ type: "submit", key, text }); }
  };`;

export default async function ({ page, width, base, assert, shot, agyReplay }) {
  if (agyReplay) writeFixture(agyReplay);
  const phone = width < 900;
  const api = async (path, init) => {
    const res = await fetch(`${base}${path}`, init);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const { body: listed } = await api("/api/threads");
  const idOf = (title) => listed.threads.find((t) => t.title === title)?.id;
  const messagesOf = async (id) => (await api(`/api/threads/${id}`)).body.messages;
  const until = async (expr, label, ms = 8_000) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      last = await page.evaluate(expr);
      if (last) return last;
      await page.sleep(100);
    }
    assert.fail(`${label} (last: ${JSON.stringify(last)})`);
  };
  const native = process.env.DECISIONS_BAR !== "web";

  // ---- The plan (F34, S02) ------------------------------------------------------------
  const planId = idOf(PLAN);
  assert.ok(planId, "the sample plan thread exists");
  await page.goto(`${base}/?thread=${planId}`);
  await page.waitFor('[data-craft="kickoff-plan"]', 15_000);
  await page.sleep(800);
  const card = `(() => { const c = document.querySelector('[data-craft="kickoff-plan"]'); return c && {
    text: c.innerText,
    folded: c.querySelector("[inert]")?.innerText ?? "",
    reachable: c.innerText.replace(c.querySelector("[inert]")?.innerText ?? "", ""),
    bold: [...c.querySelectorAll("strong")].map((b) => b.textContent),
    expanded: c.querySelector("[data-plan-review]")?.getAttribute("aria-expanded"),
    label: c.querySelector("[data-plan-review]")?.textContent.trim(),
    approveReachable: Boolean(c.querySelector("[data-plan-approve]") && !c.querySelector("[data-plan-approve]").closest("[inert]")),
    eyebrow: c.querySelector("p")?.textContent.trim(),
    top: Math.round(c.getBoundingClientRect().top)
  }; })()`;
  let plan = await page.evaluate(card);
  assert.equal(plan.eyebrow, "Waiting for your approval");
  assert.ok(plan.text.includes("Week two of the beginner lessons"), plan.text);
  assert.ok(!plan.text.includes("**"), "Markdown signs show as text");
  assert.deepEqual(plan.bold, ["beginner", "first"]);
  assert.equal(plan.expanded, "false");
  assert.equal(plan.approveReachable, false, "the approval waits inside Review plan");
  assert.ok(!plan.reachable.includes("Saved to") && plan.folded.includes("Saved to STATE.md"), "the saved location is part of the whole plan");
  assert.ok(plan.reachable.includes("Review plan") && plan.reachable.includes("Write Monday"), plan.reachable);
  // S02: the thread says Needs you for the plan, as Home and the sidebar do.
  await until(`document.body.innerText.includes("Needs you")`, "the thread says Needs you for a waiting plan");
  await shot("plan-collapsed");

  const before = (await messagesOf(planId)).length;
  // Review plan with the keyboard: Enter opens, Space closes, focus stays on the same button.
  await page.evaluate(`document.querySelector("[data-plan-review]").focus()`);
  const sameFocus = `document.activeElement === document.querySelector("[data-plan-review]")`;
  await page.press("Enter");
  await page.sleep(400);
  plan = await page.evaluate(card);
  assert.equal(plan.expanded, "true");
  assert.equal(plan.label, "Hide plan");
  assert.equal(plan.approveReachable, true);
  assert.ok(plan.text.includes("Saved to STATE.md"), plan.text);
  assert.ok(plan.text.includes("Friday: recap"), plan.text);
  assert.ok(await page.evaluate(sameFocus), "focus left Review plan when it opened");
  assert.equal(plan.eyebrow, "Waiting for your approval", "reviewing approved the plan");
  await shot("plan-reviewed");
  await page.press("Space");
  await page.sleep(400);
  assert.equal((await page.evaluate(card)).expanded, "false");
  assert.ok(await page.evaluate(sameFocus), "focus left Review plan when it closed");

  // A held ⏎ (the press that opened the thread from Home's "Review plan") never approves.
  await page.evaluate(`document.querySelector('[data-craft="kickoff-plan"]').focus()`);
  for (let i = 0; i < 3; i += 1) {
    await page.cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, autoRepeat: true });
  }
  await page.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await page.sleep(1_200);
  assert.equal((await messagesOf(planId)).length, before, "reviewing or a held ⏎ sent a turn");
  const { body: needs } = await api("/api/needs-you");
  const waits = (needs?.items ?? needs ?? []).find?.((i) => i.threadId === planId);
  assert.equal(waits?.wait, "plan", `the hub no longer waits on the plan: ${JSON.stringify(needs)}`);
  assert.equal((await page.evaluate(card)).eyebrow, "Waiting for your approval");

  if (!phone) return;

  // ---- A question answered in the bar (F72 A, M12) ------------------------------------
  const questionId = idOf(QUESTION);
  await page.addInitScript(native ? FAKE_APP : `localStorage.setItem("calmUi", "1");`);
  await page.goto(`${base}/?thread=${questionId}`);
  await page.waitFor('[data-question-card="true"]', 15_000);
  if (!native) await page.waitFor("[data-phone-edge]", 10_000);
  await page.sleep(800);
  const cardId = (await messagesOf(questionId)).findLast((m) => m.metadata?.questions)?.id;
  assert.ok(cardId, "the sample question card");

  const field = 'textarea[aria-label="Message"]';
  const answerField = "textarea[aria-label^='Your answer to']";
  const barText = native ? `window.bar.state() && window.sent.filter((m) => m.cmd === "composerText" && m.key === window.bar.state().key).at(-1)?.text` : null;
  const write = async (text) => {
    if (native) return page.evaluate(`window.bar.type(${JSON.stringify(text)})`);
    const target = (await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(answerField)}))`)) ? answerField : field;
    await page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(target)});
      t.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ${JSON.stringify(text)});
      t.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
  };
  const barKey = native ? `window.bar.state()?.key` : `document.querySelector(${JSON.stringify(answerField)}) ? "answer" : "draft"`;

  // The thread's own draft, with a caret in the middle (the web bar restores it).
  await write(DRAFT);
  await page.sleep(300);
  if (!native) await page.evaluate(`document.querySelector(${JSON.stringify(field)}).setSelectionRange(5, 11)`);
  const draftKey = await page.evaluate(barKey);

  // Borrow the bar.
  const own = `[data-own-answer="q1"]`;
  await page.waitFor(own);
  assert.equal(await page.evaluate(`document.querySelectorAll('[data-question-card="true"] input').length`), 0, "no field inside the card on a phone");
  await page.evaluate(`document.querySelector(${JSON.stringify(own)}).click()`);
  await page.sleep(400);
  if (native) {
    const state = await page.evaluate(`window.bar.state()`);
    assert.equal(state.key, `answer:${cardId}:q1`);
    assert.equal(state.placeholder, "Your answer");
    assert.ok(state.label.startsWith("Your answer to Use the woodblock"), state.label);
    assert.equal(state.voice, "off");
    assert.equal(state.hasAttachments, false);
    assert.deepEqual(state.menu, []);
    assert.ok(await page.evaluate(`window.sent.some((m) => m.cmd === "composerFocus")`), "the bar takes the caret");
  } else {
    assert.ok(await page.evaluate(`document.activeElement?.matches(${JSON.stringify(answerField)})`), "the page's bar takes the caret");
  }
  await until(`document.querySelector("[data-answer-edge]")?.innerText.includes("Answer")`, "the edge names the question");
  await write(ANSWER);
  await page.sleep(300);
  await until(`document.querySelector(${JSON.stringify(own)})?.innerText.includes(${JSON.stringify(ANSWER)})`, "the card shows the typed answer");
  await shot("answer-in-bar");

  // A failed send: nothing went, the answer stays, the edge says why.
  await page.evaluate(`(() => {
    const real = window.fetch;
    window.__failNext = true;
    window.fetch = (input, init) => {
      const url = String(input?.url ?? input);
      if (window.__failNext && url.includes("/api/chat/stream")) { window.__failNext = false; return Promise.reject(new TypeError("Load failed")); }
      return real(input, init);
    };
    return true;
  })()`);
  if (native) await page.evaluate(`window.bar.submit(${JSON.stringify(ANSWER)})`);
  else await page.evaluate(`document.querySelector("[data-answer-field]").requestSubmit()`);
  await until(`document.querySelector("[data-answer-edge] [role=alert]")?.innerText.includes("Not sent")`, "a failed send says Not sent");
  assert.ok(await page.evaluate(`document.querySelector(${JSON.stringify(own)}).innerText.includes(${JSON.stringify(ANSWER)})`));
  assert.equal(await page.evaluate(barKey), native ? `answer:${cardId}:q1` : "answer", "the bar still holds the answer");
  assert.equal((await messagesOf(questionId)).filter((m) => m.metadata?.questionReplyTo === cardId).length, 0, "the failed send sent nothing");
  await shot("answer-failed");

  // Cancel: the draft comes back exactly, focus goes to the card's row.
  await page.evaluate(`document.querySelector('[data-answer-edge] button').click()`);
  await page.sleep(500);
  assert.equal(await page.evaluate(barKey), draftKey, "Cancel gave the bar back");
  if (native) {
    assert.equal(await page.evaluate(barText), DRAFT, "the native bar got the draft back");
    assert.ok(await page.evaluate(`window.sent.some((m) => m.cmd === "composerBlur")`), "Cancel takes the keyboard away");
  } else {
    assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(field)}).value`), DRAFT);
    assert.deepEqual(await page.evaluate(`(() => { const t = document.querySelector(${JSON.stringify(field)}); return [t.selectionStart, t.selectionEnd]; })()`), [5, 11], "the caret is where it was");
  }
  assert.ok(await page.evaluate(`document.activeElement?.matches(${JSON.stringify(own)})`), "focus is back on the card's row");
  await shot("answer-cancelled");

  // Borrow again, then another device answers: the bar goes back, and the old screen's late send sends nothing.
  await page.evaluate(`document.querySelector(${JSON.stringify(own)}).click()`);
  await page.sleep(400);
  const lentKey = await page.evaluate(barKey);
  const other = await api("/api/chat/stream", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ threadId: questionId, agent: "antigravity", switchAgent: true, prompt: 'My choice for "Use the woodblock or the rimshot for the click?": Woodblock', questionReply: { messageId: cardId, answers: { q1: "Woodblock" } } })
  }).catch((err) => ({ status: 0, body: String(err) }));
  assert.ok(other.status === 200 || other.status === 0, `the other device's answer: ${JSON.stringify(other)}`);
  // The page learns it the way it learns any turn from elsewhere: a refresh when it comes back.
  await page.evaluate(`(document.dispatchEvent(new Event("visibilitychange")), window.dispatchEvent(new Event("focus")), true)`);
  await until(`!document.querySelector("[data-answer-edge]") && !document.querySelector(${JSON.stringify(own)})`, "another device's answer takes the bar back", 20_000);
  assert.equal(await page.evaluate(barKey), draftKey);
  if (native) {
    assert.equal(await page.evaluate(barText), DRAFT);
    await page.evaluate(`window.bar.submitAs(${JSON.stringify(lentKey)}, "Late answer from the old screen")`);
    await page.sleep(1_000);
  } else {
    assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(field)}).value`), DRAFT);
  }
  const replies = (await messagesOf(questionId)).filter((m) => m.metadata?.questionReplyTo === cardId);
  assert.equal(replies.length, 1, `one answer reached the hub: ${JSON.stringify(replies.map((r) => r.content))}`);
  assert.ok(!replies[0].content.includes(ANSWER) && !replies[0].content.includes("Late answer"), replies[0].content);
  assert.ok(!(await messagesOf(questionId)).some((m) => m.content.includes("Late answer")), "the old screen's late send reached the hub");
  await shot("answer-elsewhere");
}
