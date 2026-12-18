/* global process */
import fs from "node:fs";

/**
 * A large question card (ADR 0079 decision 4): eight questions, 2 to 50 options, long
 * unbroken words, a filter, a pasted note with line breaks and a question left blank.
 *
 *   node ops/qa/shots.mjs --route / --script ops/qa/scripts/question-stress.mjs --agy-replay /tmp/stress.jsonl --widths 1440,390 --themes dark
 *
 * Controls (1440 dark, the 390 shot checks overflow and touch heights):
 *   - nothing in the card is wider than the card, at any question
 *   - 12 and 50 options get a filter; a pick the filter hides is counted, kept and sent
 *   - the field and Next stay on screen while a long list scrolls
 *   - a blank question is never filled silently: the review says so and Next unanswered goes there
 *   - Send writes one answer: the receipt shows three pairs, then Show all 8, with the note's
 *     line breaks, and the page does not jump when it opens
 */
const many = (n, word) => Array.from({ length: n }, (_, i) => ({ label: `${word} ${String(i + 1).padStart(2, "0")}` }));
const LONG = "Donaudampfschifffahrtsgesellschaftskapitänswitwenrentenversicherungsbescheid";
export const QUESTIONS = [
  { id: "s1", question: "Which tempo should the first lesson use?", options: [{ label: "72 bpm", recommended: true, reason: "Slow enough to hear every subdivision." }, { label: "96 bpm" }, { label: "120 bpm" }] },
  { id: "s2", question: "Which practice pattern goes first?", options: many(12, "Pattern") },
  { id: "s3", question: "Which sample should the click use?", options: many(50, "Sample") },
  { id: "s4", question: `Should the label read ${LONG}?`, options: [{ label: LONG, reason: `A very long unbroken word: ${LONG}${LONG}` }, { label: "Kratko i jasno", recommended: true, reason: "Šta god da izaberete, oznaka mora da stane u jedan red na telefonu." }] },
  { id: "s5", question: "Which reminders should go out?", multiSelect: true, options: [{ label: "Morning", recommended: true }, { label: "Evening" }, { label: "Before a lesson" }] },
  { id: "s6", question: "What should the rest day be called?", options: [{ label: "Rest day", recommended: true }, { label: "Break" }] },
  { id: "s7", question: "Who sees the streak?", options: [{ label: "Only me" }, { label: "My teacher" }] },
  { id: "s8", question: "When should the summary arrive?", options: [{ label: "Sunday evening", recommended: true }, { label: "Monday morning" }] }
];

export function writeFixture(file) {
  const conv = "conv-question-stress";
  const text = ["Eight decisions before the practice plan.", "", "```hub-questions", JSON.stringify({ questions: QUESTIONS }), "```"].join("\n");
  fs.writeFileSync(file, [
    { replay: { everyTurn: true } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: text } },
    { event: "result", result: { conversation_id: conv, status: "SUCCESS", response: text, duration_seconds: 2, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
}

if (import.meta.url === `file://${process.argv[1]}`) writeFixture(process.argv[2]);

const CARD = '[data-question-card="true"]';
const NOTE = "Softer at night,\nlouder by day.\n\n  Keep the indent.";

export default async function ({ page, width, theme, assert, control, agyReplay }) {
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
  const before = await page.evaluate(`document.querySelectorAll(${JSON.stringify(CARD)}).length`);
  await page.type('textarea[aria-label="Message"]', "Plan the first practice week");
  await page.press("Enter");
  const by = Date.now() + 15_000;
  while (!(await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(CARD)})].some((c) => c.querySelector('[data-question-id="s1"]'))`))) {
    assert.ok(Date.now() < by, `the eight-question card appeared (${before} cards before)`);
    await page.sleep(100);
  }
  await page.sleep(500);
  const card = `[...document.querySelectorAll(${JSON.stringify(CARD)})].at(-1)`;
  const go = (i) => page.evaluate(`(() => { ${card}.querySelector("[data-answer-count]").click(); return true; })()`)
    .then(() => page.sleep(150))
    .then(() => page.evaluate(`(() => { ${card}.querySelectorAll("[data-jump]")[${i}].click(); return true; })()`))
    .then(() => page.sleep(150));
  const overflow = () => page.evaluate(`(() => {
    const c = ${card}; const r = c.getBoundingClientRect();
    return [...c.querySelectorAll("*")].filter((el) => !el.closest("[hidden]") && el.getClientRects().length)
      .map((el) => ({ el, b: el.getBoundingClientRect() }))
      .filter(({ b }) => b.right > r.right + 1 || b.left < r.left - 1)
      .map(({ el, b }) => el.tagName + "." + (el.className || "").toString().slice(0, 40) + " " + Math.round(b.left) + "-" + Math.round(b.right) + " in " + Math.round(r.left) + "-" + Math.round(r.right));
  })()`);

  for (let i = 0; i < 8; i++) {
    await go(i);
    await control(`${width}: question ${i + 1} fits the card`, async () => assert.deepEqual(await overflow(), []));
  }
  if (!desktop) {
    await control("390: every option is at least 44 px tall", async () => {
      await go(2);
      const short = await page.evaluate(`[...${card}.querySelectorAll("button[data-option]:not([hidden])")].map((b) => Math.round(b.getBoundingClientRect().height)).filter((h) => h < 44)`);
      assert.deepEqual(short, []);
    });
    return;
  }
  if (theme !== "dark") return;

  await control("12 and 50 options get a filter, 3 do not", async () => {
    const filters = [];
    for (const i of [0, 1, 2]) {
      await go(i);
      filters.push(await page.evaluate(`Boolean(${card}.querySelector('input[type="search"]'))`));
    }
    assert.deepEqual(filters, [false, true, true]);
  });

  await control("a pick the filter hides is counted and kept", async () => {
    await go(2);
    await page.evaluate(`(() => { [...${card}.querySelectorAll("button[data-option]")].find((b) => b.textContent.includes("Sample 41")).click(); return true; })()`);
    await page.sleep(100);
    await page.type(`${CARD} input[type="search"]`, "Sample 0");
    await page.sleep(150);
    const state = await page.evaluate(`({
      shown: ${card}.querySelectorAll("button[data-option]:not([hidden])").length,
      text: ${card}.textContent,
      picked: ${card}.querySelector('button[data-option="41"]')?.getAttribute("aria-pressed")
    })`);
    assert.equal(state.shown, 9);
    assert.match(state.text, /1 (selected|picked) option (is )?hidden|hidden by the filter/i);
    assert.equal(state.picked, "true");
  });

  await control("the field and Next stay on screen while 50 options scroll", async () => {
    await go(2);
    const r = await page.evaluate(`(() => {
      const list = ${card}.querySelector("button[data-option]").parentElement;
      list.scrollTop = list.scrollHeight;
      const vh = innerHeight;
      const f = ${card}.querySelector("[data-own-answer]").getBoundingClientRect();
      const s = ${card}.querySelector("[data-submit]");
      s.scrollIntoView({ block: "nearest" });
      const sb = s.getBoundingClientRect();
      return { scrolls: list.scrollHeight > list.clientHeight, listH: Math.round(list.clientHeight), fieldVisible: f.top >= 0 && f.bottom <= vh, submitVisible: sb.top >= 0 && sb.bottom <= vh, gap: Math.round(sb.top - f.bottom) };
    })()`);
    assert.equal(r.scrolls, true, "the long list scrolls inside the card");
    assert.ok(r.listH <= 420, `list height ${r.listH}`);
    assert.equal(r.submitVisible, true);
    assert.ok(r.gap < 120, `field to Next ${r.gap} px`);
  });

  // Answer all but question 7, with a pasted note on question 6.
  const pick = (i, label) => go(i).then(() => page.evaluate(`(() => { [...${card}.querySelectorAll("button[data-option]")].find((b) => b.textContent.includes(${JSON.stringify(label)})).click(); return true; })()`));
  await pick(0, "72 bpm");
  await pick(1, "Pattern 12");
  await pick(3, "Kratko i jasno");
  await pick(4, "Morning");
  await pick(4, "Before a lesson");
  await pick(5, "Rest day");
  await page.evaluate(`(() => {
    const f = ${card}.querySelector("[data-own-answer]"); f.focus();
    const dt = new DataTransfer(); dt.setData("text/plain", ${JSON.stringify(NOTE)});
    if (f.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }))) document.execCommand("insertText", false, ${JSON.stringify(NOTE)});
    return true;
  })()`);
  await pick(7, "Monday morning");
  await page.sleep(200);

  await control("a blank question is named, not filled", async () => {
    await page.evaluate(`(() => { ${card}.querySelector("[data-answer-count]").click(); return true; })()`);
    await page.sleep(150);
    const r = await page.evaluate(`({ count: ${card}.querySelector("[data-answer-count]").textContent, missing: [...${card}.querySelectorAll("[data-jump]")].filter((b) => /Add an answer/.test(b.textContent)).length, submit: ${card}.querySelector("[data-submit]").textContent })`);
    assert.match(r.count, /7 of 8 answered/);
    assert.equal(r.missing, 1);
    assert.match(r.submit, /Next unanswered/);
    await page.evaluate(`(() => { ${card}.querySelector("[data-submit]").click(); return true; })()`);
    await page.sleep(150);
    assert.equal(await page.evaluate(`${card}.querySelector("[data-question-index]")?.dataset.questionId`), "s7");
  });

  await page.evaluate(`(() => { [...${card}.querySelectorAll("button[data-option]")].find((b) => b.textContent.includes("My teacher")).click(); return true; })()`);
  await page.sleep(100);
  await page.evaluate(`(() => { ${card}.querySelector("[data-submit]").click(); return true; })()`);
  await page.sleep(150);
  await control("the review lists all eight with the note's line breaks", async () => {
    const r = await page.evaluate(`({ rows: ${card}.querySelectorAll("[data-jump]").length, text: [...${card}.querySelectorAll("[data-jump]")][5].innerText, submit: ${card}.querySelector("[data-submit]").textContent })`);
    assert.equal(r.rows, 8);
    assert.ok(r.text.includes("Softer at night,\nlouder by day."), r.text);
    assert.match(r.submit, /Send answers/);
  });
  await page.evaluate(`(() => { ${card}.querySelector("[data-submit]").click(); return true; })()`);
  const sentBy = Date.now() + 10_000;
  while (!(await page.evaluate(`[...document.querySelectorAll('[data-craft="question-record"][data-answered]')].some((r) => r.textContent.includes("Show all 8"))`))) {
    assert.ok(Date.now() < sentBy, "the receipt appeared");
    await page.sleep(100);
  }
  // The replay answers the answers with the same card again: let that turn finish first.
  const idleBy = Date.now() + 15_000;
  while (await page.evaluate(`Boolean(document.querySelector('button[aria-label^="Stop"]')) || document.querySelectorAll(${JSON.stringify(CARD)}).length === 0`)) {
    assert.ok(Date.now() < idleBy, "the follow-up turn finished");
    await page.sleep(200);
  }
  await page.sleep(800);
  await control("the receipt shows three, then all eight without a jump", async () => {
    const rec = `[...document.querySelectorAll('[data-craft="question-record"][data-answered]')].find((r) => /Show (all 8|fewer)/.test(r.textContent))`;
    const button = `[...${rec}.querySelectorAll("button")].find((b) => /Show all 8/.test(b.textContent))`;
    // Read back up to the receipt with the wheel, as a person would: that unpins the thread.
    const where = () => page.evaluate(`(() => { const el = ${rec} && ${button}; if (!el) return { missing: document.querySelectorAll('[data-craft="question-record"]').length + " records, " + [...document.querySelectorAll('[data-craft="question-record"]')].map((r) => r.textContent.slice(0, 40)).join(" | ") }; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, vh: innerHeight }; })()`);
    for (let i = 0; i < 30; i++) {
      const b = await where();
      assert.equal(b.missing, undefined, `step ${i}`);
      if (b.y > 160 && b.y < b.vh - 260) break;
      await page.wheel(720, 400, b.y < 160 ? -240 : 240);
      await page.sleep(120);
    }
    await page.sleep(300);
    const before = await page.evaluate(`(() => { const rec = ${rec}; return { shown: [...rec.querySelectorAll("[data-answer]")].filter((p) => !p.closest("[inert]")).length, top: rec.getBoundingClientRect().top }; })()`);
    const b = await where();
    await page.mouseDown(b.x, b.y);
    await page.mouseUp(b.x, b.y);
    await page.sleep(450);
    const after = await page.evaluate(`(() => { const rec = ${rec}; return { shown: [...rec.querySelectorAll("[data-answer]")].filter((p) => !p.closest("[inert]")).length, top: rec.getBoundingClientRect().top,
      expanded: [...rec.querySelectorAll("button")].find((b) => /Show (all|fewer)/.test(b.textContent))?.getAttribute("aria-expanded"),
      note: [...rec.querySelectorAll("[data-answer-note]")].map((n) => n.innerText).join("|") }; })()`);
    assert.equal(before.shown, 3);
    assert.equal(after.shown, 8);
    assert.equal(after.expanded, "true");
    assert.ok(Math.abs(after.top - before.top) <= 1, `the receipt moved ${Math.round(after.top - before.top)} px`);
    assert.ok(after.note.includes("Softer at night,\nlouder by day.\n\n  Keep the indent."), after.note);
  });
  await control("one stored answer carries every pick, the hidden one too", async () => {
    const stored = await page.evaluate(`(async () => {
      const id = new URLSearchParams(location.search).get("thread") ?? document.querySelector("[data-thread-id]")?.dataset.threadId;
      const list = await (await fetch("/api/threads")).json();
      const th = (list.threads ?? list).find((t) => t.id === id || t.title.includes("Practice streaks"));
      const data = await (await fetch("/api/threads/" + th.id)).json();
      const cards = data.messages.filter((m) => m.metadata?.questionAnswers?.s3);
      const users = data.messages.filter((m) => m.role === "user" && m.content.includes("Sample 41"));
      return { cards: cards.length, answers: cards.at(-1)?.metadata.questionAnswers, notes: cards.at(-1)?.metadata.questionAnswerNotes, users: users.length };
    })()`);
    assert.equal(stored.cards, 1);
    assert.equal(stored.users, 1);
    assert.deepEqual(stored.answers, { s1: "72 bpm", s2: "Pattern 12", s3: "Sample 41", s4: "Kratko i jasno", s5: ["Morning", "Before a lesson"], s6: "Rest day", s7: "My teacher", s8: "Monday morning" });
    assert.deepEqual(stored.notes, { s6: NOTE });
  });
}
