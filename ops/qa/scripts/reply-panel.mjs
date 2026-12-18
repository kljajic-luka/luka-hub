/**
 * Reply beside the dock (ADR 0079 decision 3), on the Calm sample with a question waiting in
 * Rhythm while Studio's thread is on screen with an unsent draft:
 *
 *   node ops/qa/shots.mjs --route / --calm-fixture active --script ops/qa/scripts/reply-panel.mjs --widths 1440 --themes dark
 *
 * Controls:
 *   - a folded project carries Reply before its +; the open thread, its scroll and the draft stay
 *   - the panel opens beside the dock at 460 px with 18 px corners, a 19 px question and a 42 px mic
 *   - Esc closes it and keeps the pick and the note; the focus goes back to Reply; Reply reopens them
 *   - Send (pressed twice) writes one answer with the note; Reply goes, the focus stays in the dock,
 *     and the thread shows the exact receipt with no answer bubble
 */
const PANEL = "[data-reply-panel]";
const REPLY = '[data-project-reply="qa-rhythm"]';

export default async function ({ page, width, theme, assert, control, shot }) {
  if (width < 900 || theme !== "dark") return;
  const until = async (what, js, ms = 15_000) => {
    const by = Date.now() + ms;
    for (;;) {
      const v = await page.evaluate(js);
      if (v) return v;
      assert.ok(Date.now() < by, `waited for ${what}`);
      await page.sleep(120);
    }
  };
  const click = async (sel) => {
    const r = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    assert.ok(r, `${sel} is there`);
    await page.mouseDown(r.x, r.y);
    await page.mouseUp(r.x, r.y);
  };
  const reading = () => page.evaluate(`(() => {
    const main = document.querySelector('main[aria-label="Conversation"]') ?? document.querySelector("main");
    const scroller = [...(main?.querySelectorAll("*") ?? [])].find((e) => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY));
    return { thread: document.querySelector('aside [aria-current="page"]')?.textContent ?? null, top: Math.round(scroller?.scrollTop ?? 0),
      draft: document.querySelector('textarea[aria-label="Message"]')?.value ?? null };
  })()`);

  await page.waitFor('aside [data-project-toggle="qa-studio"]', 10_000);
  await page.evaluate(`(() => { document.querySelector('aside [data-project-toggle="qa-studio"]').click(); return true; })()`);
  await page.sleep(300);
  await page.evaluate(`(() => { [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes("Session notes")).click(); return true; })()`);
  await until("Studio's thread", `document.querySelector('aside [aria-current="page"]')?.textContent.includes("Session notes")`);
  if (await page.evaluate(`document.querySelector('[data-project-toggle="qa-rhythm"]').getAttribute("aria-expanded") === "true"`)) {
    await click('[data-project-toggle="qa-rhythm"]');
  }
  await page.type('textarea[aria-label="Message"]', "Unsent words for Studio");
  const before = await reading();

  await control("a folded project carries Reply before +", async () => {
    await until("Reply", `Boolean(document.querySelector(${JSON.stringify(REPLY)}))`);
    const order = await page.evaluate(`(() => { const row = document.querySelector(${JSON.stringify(REPLY)}).parentElement; return [...row.children].map((c) => c.dataset.projectReply ? "reply" : c.dataset.projectNew ? "new" : c.dataset.projectToggle ? "toggle" : null).filter(Boolean); })()`);
    assert.deepEqual(order.slice(-2), ["reply", "new"]);
  });

  await click(REPLY);
  await until("the panel", `Boolean(document.querySelector('${PANEL} [data-option]'))`);
  await page.sleep(400);
  await shot?.("reply-open");
  await control("the panel sits beside the dock at the designed size", async () => {
    const g = await page.evaluate(`(() => {
      const p = document.querySelector(${JSON.stringify(PANEL)}); const b = p.getBoundingClientRect(); const dock = document.querySelector("aside").getBoundingClientRect();
      const q = p.querySelector("h3"); const mic = p.querySelector("[data-question-mic]");
      return { w: Math.round(b.width), left: Math.round(b.left - dock.right), inside: b.top >= 0 && b.bottom <= innerHeight && b.right <= innerWidth,
        radius: getComputedStyle(p).borderTopLeftRadius, question: getComputedStyle(q).fontSize, mic: Math.round(mic.getBoundingClientRect().width),
        focus: p.contains(document.activeElement) };
    })()`);
    assert.deepEqual(g, { w: 460, left: 10, inside: true, radius: "18px", question: "19px", mic: 42, focus: true });
    assert.deepEqual(await reading(), before, "the thread on screen, its scroll and its draft stay");
  });

  await control("Esc keeps the pick and the note; Reply reopens them", async () => {
    await page.press("1");
    await page.type(`${PANEL} textarea[data-own-answer]`, "Only after a full week");
    await page.press("Escape");
    await until("closed", `!document.querySelector(${JSON.stringify(PANEL)})`);
    await page.sleep(100);
    assert.equal(await page.evaluate(`document.activeElement?.matches(${JSON.stringify(REPLY)}) === true`), true, "the focus is back on Reply");
    await click(REPLY);
    await until("reopened", `Boolean(document.querySelector('${PANEL} [data-option]'))`);
    const kept = await page.evaluate(`({ picked: document.querySelector('${PANEL} button[data-option="1"]').getAttribute("aria-pressed"), note: document.querySelector('${PANEL} textarea[data-own-answer]').value })`);
    assert.deepEqual(kept, { picked: "true", note: "Only after a full week" });
    assert.deepEqual(await reading(), before);
  });

  await control("Send, pressed twice, writes one answer and leaves the reading alone", async () => {
    const r = await page.evaluate(`(() => { const b = document.querySelector('${PANEL} [data-submit]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await page.mouseDown(r.x, r.y);
    await page.mouseUp(r.x, r.y);
    await page.mouseDown(r.x, r.y);
    await page.mouseUp(r.x, r.y);
    await until("closed after sending", `!document.querySelector(${JSON.stringify(PANEL)})`);
    await until("Reply gone", `!document.querySelector(${JSON.stringify(REPLY)})`, 20_000);
    await page.sleep(300);
    const focus = await page.evaluate(`document.activeElement?.closest("[data-calm-sidebar]") ? (document.activeElement.dataset.projectToggle ?? document.activeElement.textContent) : document.activeElement?.tagName`);
    assert.equal(focus, "qa-rhythm", "the focus stays on Rhythm's row");
    assert.deepEqual(await reading(), before);
    const stored = await page.evaluate(`(async () => {
      const list = await (await fetch("/api/threads")).json();
      const th = (list.threads ?? list).find((t) => t.title.includes("Practice streaks"));
      const data = await (await fetch("/api/threads/" + th.id)).json();
      return { sent: data.messages.filter((m) => m.role === "user" && m.content.startsWith("My choice for")).map((m) => m.content),
        notes: data.messages.find((m) => m.metadata?.questionAnswerNotes)?.metadata.questionAnswerNotes };
    })()`);
    assert.deepEqual(stored.sent, ['My choice for "Allow a rest day?": No\nNote: Only after a full week']);
    assert.deepEqual(stored.notes, { rest: "Only after a full week" });
  });

  await control("the thread shows the exact receipt and no answer bubble", async () => {
    await click('[data-project-toggle="qa-rhythm"]');
    await page.sleep(300);
    await page.evaluate(`(() => { [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes("Practice streaks")).click(); return true; })()`);
    await until("the receipt", `Boolean(document.querySelector('[data-craft="question-record"][data-answered] [data-answer-note]'))`);
    const r = await page.evaluate(`({ note: document.querySelector('[data-answer-note]').innerText, bubbles: [...document.querySelectorAll("[data-user-prompt]")].filter((b) => b.textContent.includes("My choice")).length })`);
    assert.deepEqual(r, { note: "Note · Only after a full week", bubbles: 0 });
  });
}
