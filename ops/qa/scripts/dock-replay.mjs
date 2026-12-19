/* global console, fetch, TextDecoder */
/**
 * The dock's main outcome, replayed end to end (ADR 0079): with Studio's long thread on screen,
 * scrolled up, an unsent draft in its message bar and another Studio thread running, Luka answers
 * Rhythm's question from the folded project's Reply with a pick and a dictated correction, sends
 * once and keeps reading in the same place. Then the same through the other ways in and out.
 *
 * The dictation is real: the hub's own local whisper.cpp hears a synthetic voice that the fake
 * microphone plays, never a person's. One width and theme per run, since the replay answers the
 * sample's questions:
 *
 *   say -o /tmp/answer.aiff "Only after a full week in Rhythm, and keep the reminder quiet."
 *   afconvert -f WAVE -d LEI16@48000 -c 1 /tmp/answer.aiff /tmp/answer.wav
 *   node ops/qa/shots.mjs --route / --calm-fixture replay --agy-replay ops/qa/fixtures/agy-long-turn.jsonl \
 *     --whisper --fake-audio /tmp/answer.wav --script ops/qa/scripts/dock-replay.mjs --widths 1440 --themes dark
 *
 * Also run with --themes light, --widths 1000 (a narrow Mac window), --reduced-motion, and
 * --widths 390 (the phone, which has no dock: its Home opens the thread and its card).
 *
 * Controls (desktop):
 *   - every dock control has its role and name in the accessibility tree
 *   - folded Reply: a pick plus a dictated correction, sent once; the thread on screen, its scroll
 *     and its draft stay, the other project's run keeps going, Reply leaves; one stored answer
 *     with the pick and the note, one continuation for that thread
 *   - after a reload the thread's receipt shows exactly the pick and the note
 *   - started in the thread's card, finished through the row's Reply: the pick and note carry
 *   - keyboard only: Reply, the chooser, the panel, Esc back to Reply, Find older and Esc back
 *   - the microphone fails (no permission, then the transcriber): the error shows, typed words
 *     stay, nothing is sent
 *   - the collapsed strip (⌘B, 48 px): its Reply opens the panel beside it and sends one answer
 *   - motion: the panel settles, or with Reduce Motion appears at once; a narrow window turns it
 *     into a sheet
 *   - an answer that never reached the hub: the thread, read again, still waits, so the panel keeps
 *     the card and the picks with one calm line that nothing was stored, no network error text
 *   - a lost acknowledgement: the hub stored the answer and the page never heard; the page finds
 *     it by its send id. When every read of the thread is lost too, the panel says it is checking,
 *     holds Send back and offers Retry, with no error toast; Retry finds the panel's own send id and
 *     closes as sent. The same request again gets the first turn back, a new send id is refused;
 *     one answer and one continuation each time
 *
 * Control (phone): no dock Reply; Home opens the oldest question's thread, whose card takes a pick
 * and a note in the phone's own message bar, once.
 */
const PANEL = "[data-reply-panel]";
const CARD = 'main [data-question-card="true"]';
const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const rowSel = (title) => `aside button[data-full-title=${JSON.stringify(title)}]`;
/** The conversation's scroller: the tallest scrolling box outside the dock and the panel. */
const SCROLLER = `[...document.querySelectorAll("main, main *, body > div *")].filter((e) => !e.closest("aside, [data-reply-panel], [role=menu]") && e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.scrollHeight - a.scrollHeight)[0]`;
const STREAKS = "Practice streaks on the home screen";
const NOTES = "Session notes";
const REHEARSAL = "Arrange a rehearsal";
const MIC_SETUP = "Mic setup for the live room";
const ROOM = "Room booking for Friday";
const SETLIST = "Setlist order";
const LOAD_IN = "Load-in time";

/**
 * Every answer the page sends is counted, and a test may hook one request. The hub's own calls in
 * the script go around both.
 */
const FETCH_HOOK = `(() => {
  if (window.__qaFetch) return;
  window.__qaFetch = window.fetch.bind(window);
  window.__qaSends = [];
  window.fetch = (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/chat/stream") && typeof init?.body === "string") {
      try { const b = JSON.parse(init.body); if (b.questionReply) window.__qaSends.push(b.threadId); } catch {}
    }
    const hook = window.__qaHook;
    return hook ? hook(url, input, init) : window.__qaFetch(input, init);
  };
})()`;

export default async function ({ page, width, assert, control, shot, base }) {
  const until = async (what, js, ms = 15_000) => {
    const by = Date.now() + ms;
    for (;;) {
      const v = await page.evaluate(js);
      if (v) return v;
      assert.ok(Date.now() < by, `waited for ${what}`);
      await page.sleep(120);
    }
  };
  const center = (js) => page.evaluate(`(() => { const el = ${js}; if (!el) return null; el.scrollIntoView?.({ block: "nearest" }); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  const press = async (js, what = js) => {
    const r = await center(js);
    assert.ok(r, `${what} is there`);
    await page.mouseDown(r.x, r.y);
    await page.mouseUp(r.x, r.y);
  };
  const tap = (sel) => press(q(sel), sel);
  const api = (path, init) => page.evaluate(`(window.__qaFetch ?? fetch)(${JSON.stringify(path)}, ${JSON.stringify(init ?? {})}).then((r) => r.json())`);

  await page.addInitScript(FETCH_HOOK);
  await page.evaluate(FETCH_HOOK);
  const list = await api("/api/threads");
  const ids = Object.fromEntries((list.threads ?? list).map((t) => [t.title, t.id]));
  /** The question card of a thread as the hub stores it, its replies and the turns after them. */
  const stored = (title) => page.evaluate(`(async () => {
    const data = await (await window.__qaFetch("/api/threads/" + ${JSON.stringify(ids[title])})).json();
    const card = data.messages.find((m) => m.role === "assistant" && m.metadata?.questions?.length);
    const replies = data.messages.filter((m) => m.role === "user" && m.metadata?.questionReplyTo === card.id);
    const at = data.messages.indexOf(replies[0]);
    return { answers: card.metadata.questionAnswers ?? null, notes: card.metadata.questionAnswerNotes ?? null, replies: replies.map((m) => m.content), replyIds: replies.map((m) => m.id),
      after: at < 0 ? 0 : data.messages.slice(at + 1).filter((m) => m.role === "assistant").length, running: data.activeRun?.status === "running" };
  })()`);
  const mic = (scope = PANEL) => page.evaluate(`(() => { const b = document.querySelector('${scope} [data-question-mic]'); return b ? { phase: b.dataset.questionMic, disabled: b.disabled, title: b.title, error: document.querySelector('${scope} [data-mic-error]')?.textContent ?? null } : null; })()`);
  /** Starts the panel's or card's microphone: a press while it gets ready (on hover) is ignored. */
  const record = async (scope) => {
    const sel = `${scope} [data-question-mic]`;
    for (let i = 0; i < 3; i += 1) {
      await until(`the microphone ready (${JSON.stringify(await mic(scope))})`, `(() => { const b = ${q(sel)}; return b && !b.disabled && b.dataset.questionMic === "idle"; })()`, 10_000);
      await tap(sel);
      const by = Date.now() + 6000;
      while (Date.now() < by) {
        if ((await mic(scope))?.phase === "recording") return;
        await page.sleep(120);
      }
    }
    assert.fail(`the microphone never recorded: ${JSON.stringify(await mic(scope))}`);
  };
  const sends = (title) => page.evaluate(`window.__qaSends.filter((id) => id === ${JSON.stringify(ids[title])}).length`);
  const waiting = async () => (await api("/api/runs/active")).needsReplyThreadIds ?? [];

  /** Waits for the turn an answer started to end, then reads the thread once more. */
  const settled = async (title) => {
    const by = Date.now() + 30_000;
    let s = await stored(title);
    while ((s.after < 1 || s.running) && Date.now() < by) {
      await page.sleep(250);
      s = await stored(title);
    }
    await page.sleep(1500);
    return stored(title);
  };

  const fresh = await stored(STREAKS);
  assert.equal(fresh.answers, null, "one width and theme per run: this hub's sample questions are already answered");

  if (width < 900) return phone();

  /** What Luka reads: the thread on screen, how far up he scrolled, his unsent words. */
  const reading = () => page.evaluate(`(() => {
    const scroller = ${SCROLLER};
    return { thread: document.querySelector('[data-craft="title-menu"]')?.textContent.trim() ?? null, top: Math.round(scroller?.scrollTop ?? -1),
      draft: document.querySelector('textarea[aria-label="Message"]')?.value ?? null };
  })()`);
  const openProject = async (id, open) => {
    const toggle = `document.querySelector('aside [data-project-toggle="${id}"]')`;
    if ((await page.evaluate(`${toggle}.getAttribute("aria-expanded") === "true"`)) !== open) {
      await press(toggle, `${id} toggle`);
      await until(`${id} ${open ? "open" : "folded"}`, `${toggle}.getAttribute("aria-expanded") === "${open}"`);
      await page.sleep(250);
    }
  };
  const openThread = async (title) => {
    await tap(rowSel(title));
    await until(title, `${q('[data-craft="title-menu"]')}?.textContent.includes(${JSON.stringify(title)})`);
    await page.sleep(500);
  };
  const runAlive = async (runId) => (await api("/api/runs/active")).runs.some((r) => r.id === runId && r.status === "running");
  const panelOpen = (title) => until("the panel", `Boolean(document.querySelector('${PANEL}[data-reply-panel="${ids[title]}"] [data-option]'))`);
  const panelGone = () => until("the panel closed", `!document.querySelector(${JSON.stringify(PANEL)})`, 20_000);
  const pressed = (scope) => page.evaluate(`[...document.querySelectorAll('${scope} button[data-option][aria-pressed="true"]')].map((b) => b.dataset.option)`);
  const field = (scope) => page.evaluate(`document.querySelector('${scope} textarea[data-own-answer]')?.value ?? null`);

  // The other project's run: an Antigravity turn that keeps going for minutes.
  const runId = await page.evaluate(`(async () => {
    const r = await window.__qaFetch("/api/chat/stream", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: ${JSON.stringify(ids[REHEARSAL])}, workspaceId: "qa-studio", agent: "antigravity", prompt: "Find a rehearsal slot this week." }) });
    const reader = r.body.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    return /"runId":"([^"]+)"/.exec(new TextDecoder().decode(value))?.[1] ?? null;
  })()`);
  assert.ok(runId, "the rehearsal run started");

  await page.waitFor('aside [data-project-toggle="qa-studio"]', 10_000);
  await openProject("qa-studio", true);
  await openProject("qa-rhythm", false);
  await openThread(NOTES);
  await until("the long conversation", `document.body.innerText.includes("Notes from take 12")`);
  const scrollUp = async () => {
    const box = await page.evaluate(`(() => { const s = ${SCROLLER}; const b = s.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 3, max: s.scrollHeight - s.clientHeight }; })()`);
    for (let i = 0; i < 3; i += 1) {
      await page.wheel(box.x, box.y, -500);
      await page.sleep(150);
    }
    await page.sleep(700);
    const { top } = await reading();
    assert.ok(top > 0 && top < box.max - 400, `scrolled up into the conversation (${top} of ${box.max})`);
  };
  await scrollUp();
  await page.type('textarea[aria-label="Message"]', "Unsent words for Studio, still being written");
  await until("the rehearsal running in the dock", `${q(rowSel(REHEARSAL))}?.closest('[data-craft="sidebar-row"]')?.dataset.state === "working"`);
  const before = await reading();
  await shot?.("replay-reading");

  await control("dock controls have their roles and names in the accessibility tree", async () => {
    await page.cdp("Accessibility.enable", {});
    const tree = async () => (await page.cdp("Accessibility.getFullAXTree", {})).nodes
      .filter((n) => !n.ignored)
      .map((n) => ({ role: n.role?.value, name: n.name?.value ?? "", props: Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value?.value])) }));
    const has = (nodes, role, name, props = {}) => {
      const hit = nodes.find((n) => n.role === role && (name instanceof RegExp ? name.test(n.name) : n.name === name));
      assert.ok(hit, `${role} "${name}" in the tree`);
      for (const [k, v] of Object.entries(props)) assert.equal(hit.props[k], v, `${role} "${name}" ${k} in ${JSON.stringify(hit.props)}`);
    };
    const dock = await tree();
    has(dock, "button", `Reply to ${STREAKS} in Rhythm`, { hasPopup: "dialog" });
    has(dock, "button", `Reply to ${ROOM}`, { hasPopup: "dialog" });
    has(dock, "button", "New thread in Rhythm");
    has(dock, "button", "New thread in Studio");
    has(dock, "button", /^Open Rhythm\b/, { expanded: false });
    has(dock, "button", /^Close Studio\b/, { expanded: true });
    has(dock, "button", /Find older · 1 in Studio/);
    has(dock, "button", new RegExp(`${REHEARSAL}`));
    has(dock, "separator", /./);
    await tap('[data-project-reply="qa-rhythm"]');
    await panelOpen(STREAKS);
    const open = await tree();
    has(open, "dialog", `Reply to ${STREAKS} in Rhythm`);
    has(open, "button", /^No\b/, { pressed: "false" });
    has(open, "button", "Dictate");
    has(open, "textbox", /./);
    await page.press("Escape");
    await panelGone();
    assert.deepEqual(await reading(), before);
  });

  let note = "";
  await control("folded Reply: a pick and a dictated correction, sent once, the reading kept", async () => {
    assert.equal(await page.evaluate(`${q('[data-project-reply="qa-rhythm"]')}?.dataset.replyCount ?? "one"`), "one", "one question goes straight in");
    await tap('[data-project-reply="qa-rhythm"]');
    await panelOpen(STREAKS);
    await tap(`${PANEL} button[data-option="1"]`);
    await record(PANEL);
    await page.sleep(4500);
    await tap(`${PANEL} [data-question-mic]`);
    await until("the words", `${q(`${PANEL} [data-question-mic]`)}?.dataset.questionMic === "idle" && ${q(`${PANEL} textarea[data-own-answer]`)}.value.length > 0`, 120_000);
    note = (await field(PANEL)).trim();
    console.log(`    dictated: "${note.slice(0, 120)}"`);
    assert.match(note, /full week/i);
    assert.match(note, /rhythm/i, "the project name came through");
    assert.deepEqual(await pressed(PANEL), ["1"], "the pick stays while dictating");
    assert.equal(await page.evaluate(`${q("[data-mic-error]")}?.textContent ?? null`), null);
    await shot?.("replay-dictated");
    await tap(`${PANEL} [data-submit]`);
    await panelGone();
    await until("Reply gone from Rhythm", `!document.querySelector('[data-project-reply="qa-rhythm"]')`, 20_000);
    assert.deepEqual(await reading(), before, "the thread on screen, its scroll and its draft stay");
    assert.equal(await runAlive(runId), true, "Studio's run keeps going");
    const s = await settled(STREAKS);
    assert.deepEqual(s.answers, { rest: "No" });
    assert.deepEqual(s.notes, { rest: note });
    assert.deepEqual(s.replies, [`My choice for "Allow a rest day?": No\nNote: ${note}`]);
    assert.equal(s.after, 1, "one continuation started");
    assert.equal(await sends(STREAKS), 1, "the page sent once");
    assert.equal((await waiting()).includes(ids[STREAKS]), false, "the Inbox no longer waits on it");
  });

  await control("after a reload the receipt shows exactly the pick and the note", async () => {
    await page.goto(base);
    await page.waitFor('aside [data-project-toggle="qa-rhythm"]', 15_000);
    await page.sleep(500);
    assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-project-reply="qa-rhythm"]'))`), false, "no stale Reply");
    await openProject("qa-rhythm", true);
    await openThread(STREAKS);
    await until("the receipt", `Boolean(document.querySelector('[data-craft="question-record"][data-answered] [data-answer]'))`);
    const r = await page.evaluate(`(() => { const rec = document.querySelectorAll('[data-craft="question-record"][data-answered]');
      const a = rec[0].querySelector("[data-answer]"); return { records: rec.length, answer: a.querySelectorAll("p")[1].firstChild.textContent.trim(),
      note: a.querySelector("[data-answer-note]")?.innerText ?? null, bubbles: [...document.querySelectorAll("[data-user-prompt]")].filter((b) => b.textContent.includes("My choice")).length }; })()`);
    assert.deepEqual(r, { records: 1, answer: "No", note: `Note · ${note}`, bubbles: 0 });
    await shot?.("replay-receipt");
    await openProject("qa-rhythm", false);
    await openThread(NOTES);
    assert.equal((await reading()).draft, before.draft, "the unsent draft outlived the reload");
  });

  await control("started in the thread's card, finished through Reply: the pick and the note carry", async () => {
    await openThread(MIC_SETUP);
    await until("the card", `Boolean(document.querySelector('${CARD} [data-option]'))`);
    await tap(`${CARD} button[data-option="2"]`);
    await page.type(`${CARD} textarea[data-own-answer]`, "Tape the cable down");
    await openThread(NOTES);
    await scrollUp();
    const here = await reading();
    await tap(`[data-row-reply="${ids[MIC_SETUP]}"]`);
    await panelOpen(MIC_SETUP);
    assert.deepEqual(await pressed(PANEL), ["2"], "the pick made in the card");
    assert.equal(await field(PANEL), "Tape the cable down", "the note written in the card");
    await tap(`${PANEL} [data-submit]`);
    await panelGone();
    assert.deepEqual(await reading(), here);
    const s = await settled(MIC_SETUP);
    assert.deepEqual(s.answers, { q1: "Beta 57A" });
    assert.deepEqual(s.notes, { q1: "Tape the cable down" });
    assert.equal(s.replies.length, 1);
    assert.equal(s.after, 1, "one continuation started");
  });

  await control("keyboard only: Reply, the chooser, the panel, Find older, and Esc back each time", async () => {
    const focused = () => page.evaluate(`(() => { const a = document.activeElement; return a ? (a.getAttribute("aria-label") ?? a.dataset.projectToggle ?? a.textContent.trim()).slice(0, 80) : null; })()`);
    const tabTo = async (sel, what, max = 40) => {
      for (let i = 0; i < max; i += 1) {
        if (await page.evaluate(`document.activeElement?.matches(${JSON.stringify(sel)}) === true`)) return;
        await page.press("Tab");
      }
      assert.fail(`Tab never reached ${what} (at ${await focused()})`);
    };
    // The keyboard starts on Studio's row in the dock.
    await page.evaluate(`(() => { document.querySelector('aside [data-project-toggle="qa-studio"]').focus(); return true; })()`);
    await page.press("Enter");
    await until("Studio folded", `${q('aside [data-project-toggle="qa-studio"]')}.getAttribute("aria-expanded") === "false"`);
    await tabTo('[data-project-reply="qa-studio"]', "Studio's Reply");
    assert.equal(await page.evaluate(`${q('[data-project-reply="qa-studio"]')}.dataset.replyCount`), "3");
    await page.press("Enter");
    await until("the chooser", `document.querySelectorAll('[role="menu"] [data-reply-thread]').length === 3`);
    const order = await page.evaluate(`[...document.querySelectorAll('[role="menu"] [data-reply-thread]')].map((m) => m.dataset.replyThread)`);
    const inbox = (await waiting()).filter((id) => order.includes(id));
    assert.deepEqual([...order].sort(), [...inbox].sort(), "the chooser lists what the Inbox waits on");
    for (let i = 0; i < 4 && !(await page.evaluate(`document.activeElement?.dataset.replyThread === ${JSON.stringify(ids[LOAD_IN])}`)); i += 1) await page.press("ArrowDown");
    assert.equal(await page.evaluate(`document.activeElement?.dataset.replyThread`), ids[LOAD_IN], "arrows reach Load-in time");
    await page.press("Enter");
    await panelOpen(LOAD_IN);
    await until("the focus in the panel", `document.querySelector(${JSON.stringify(PANEL)}).contains(document.activeElement)`);
    await page.press("2");
    assert.deepEqual(await pressed(PANEL), ["2"], "a number picks");
    await tabTo(`${PANEL} textarea[data-own-answer]`, "the note field", 8);
    await page.cdp("Input.insertText", { text: "Typed from the keyboard" });
    await page.press("Escape");
    await panelGone();
    assert.equal(await page.evaluate(`document.activeElement?.matches('[data-project-reply="qa-studio"]') === true`), true, `the focus is back on Reply (at ${await focused()})`);
    assert.equal((await stored(LOAD_IN)).answers, null, "Esc sends nothing");
    // History: Find older from the keyboard, and Esc back to it.
    await page.evaluate(`(() => { document.querySelector('aside [data-project-toggle="qa-studio"]').focus(); return true; })()`);
    await page.press("Enter");
    await until("Studio open", `${q('aside [data-project-toggle="qa-studio"]')}.getAttribute("aria-expanded") === "true"`);
    await tabTo("aside [data-find-older]", "Find older");
    await page.press("Enter");
    await until("the history search focused", `document.activeElement?.getAttribute("aria-label")?.startsWith("Search Studio") === true`);
    await page.cdp("Input.insertText", { text: "tambourine" });
    await until("the archived thread found by its words", `document.querySelector("aside").innerText.includes("Old setlist ideas")`);
    await page.press("Escape");
    await until("back to the dock", `document.activeElement?.matches("aside [data-find-older]") === true`, 5000);
    assert.match((await reading()).thread ?? "", new RegExp(NOTES), "the thread on screen stayed");
  });

  await control("the microphone fails: the error shows, typed words stay, nothing is sent", async () => {
    const here = await reading();
    await tap(`[data-row-reply="${ids[ROOM]}"]`);
    await panelOpen(ROOM);
    await page.type(`${PANEL} textarea[data-own-answer]`, "Bring the spare pedal");
    await page.evaluate(`(() => { window.__qaGum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError")); return true; })()`);
    await tap(`${PANEL} [data-question-mic]`);
    const denied = await until("the microphone error", `${q(`${PANEL} [data-mic-error]`)}?.textContent`, 8000);
    console.log(`    no microphone: "${denied}"`);
    assert.equal(await field(PANEL), "Bring the spare pedal");
    await page.evaluate(`(() => { navigator.mediaDevices.getUserMedia = window.__qaGum; return true; })()`);
    // The transcriber fails after a real recording.
    await page.evaluate(`(() => { window.__qaHook = (url, input, init) => new URL(url, location.href).pathname === "/api/transcribe"
      ? Promise.resolve(new Response(JSON.stringify({ error: "The local transcriber stopped" }), { status: 503, headers: { "content-type": "application/json" } }))
      : window.__qaFetch(input, init); return true; })()`);
    await record(PANEL);
    await page.sleep(2000);
    await tap(`${PANEL} [data-question-mic]`);
    const failed = await until("the transcriber error", `${q(`${PANEL} [data-question-mic]`)}?.dataset.questionMic === "idle" && ${q(`${PANEL} [data-mic-error]`)}?.textContent`, 30_000);
    console.log(`    no transcriber: "${failed}"`);
    await page.evaluate(`(() => { window.__qaHook = null; return true; })()`);
    assert.equal(await field(PANEL), "Bring the spare pedal", "the typed words stay");
    assert.ok(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(PANEL)}))`), "the panel stays open");
    assert.equal(await page.evaluate(`document.activeElement?.matches('${PANEL} textarea[data-own-answer]') === true`), true,
      `the field has the keyboard back (at ${await page.evaluate(`document.activeElement?.outerHTML.slice(0, 80)`)})`);
    await shot?.("replay-mic-error");
    assert.equal((await stored(ROOM)).answers, null, "nothing was sent");
    assert.equal(await sends(ROOM), 0);
    await page.press("Escape");
    await panelGone();
    assert.deepEqual(await reading(), here);
  });

  await control("motion: the panel settles, or with Reduce Motion appears at once; a narrow window makes it a sheet", async () => {
    const reduced = await page.evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
    await tap(`[data-row-reply="${ids[SETLIST]}"]`);
    await until("the panel", `Boolean(document.querySelector(${JSON.stringify(PANEL)}))`);
    const anim = await page.evaluate(`document.querySelector(${JSON.stringify(PANEL)}).getAnimations().map((a) => a.animationName ?? a.constructor.name)`);
    if (reduced) assert.deepEqual(anim, [], "no settle under Reduce Motion");
    else assert.ok(anim.length >= 1, "the panel settles in");
    await panelOpen(SETLIST);
    await page.setViewport({ width: 800, height: 900, mobile: false, scale: 1 });
    await page.sleep(600);
    const sheet = await page.evaluate(`(() => { const b = document.querySelector(${JSON.stringify(PANEL)})?.getBoundingClientRect(); return b ? { left: Math.round(b.left), right: Math.round(b.right - innerWidth), bottom: Math.round(b.bottom - innerHeight) } : null; })()`);
    assert.deepEqual(sheet, { left: 0, right: 0, bottom: 0 }, "a sheet across the bottom");
    await shot?.("replay-sheet");
    await page.press("Escape");
    await panelGone();
    await page.setViewport({ width, height: 900, mobile: false, scale: 1 });
    await page.sleep(800);
    await page.waitFor('aside [data-project-toggle="qa-studio"]', 10_000);
  });

  await control("the strip: ⌘B, Reply beside the 48 px strip sends one answer", async () => {
    await page.evaluate(`(() => { document.querySelector("main textarea[aria-label='Message']")?.blur(); return true; })()`);
    await page.press("Meta+b");
    await until("the strip", `Math.round(document.querySelector("aside").getBoundingClientRect().width) === 48`, 5000);
    const here = await reading();
    assert.equal(await page.evaluate(`${q("[data-rail-reply]")}?.dataset.replyCount`), "3");
    await tap("[data-rail-reply]");
    await until("the chooser", `Boolean(document.querySelector('[data-reply-thread="${ids[ROOM]}"]'))`);
    await tap(`[data-reply-thread="${ids[ROOM]}"]`);
    await panelOpen(ROOM);
    assert.equal(await page.evaluate(`Math.round(document.querySelector(${JSON.stringify(PANEL)}).getBoundingClientRect().left)`), 58, "beside the strip");
    assert.equal(await field(PANEL), "Bring the spare pedal", "the words typed before the microphone failed");
    // The chooser fades out over the panel: a press in that moment lands on the menu.
    await until("the chooser gone", `!document.querySelector('[role="menu"]')`, 3000);
    await tap(`${PANEL} button[data-option="1"]`);
    await shot?.("replay-strip");
    await tap(`${PANEL} [data-submit]`);
    await panelGone();
    assert.deepEqual(await reading(), here);
    const s = await settled(ROOM);
    assert.deepEqual(s.answers, { q2: "Big room" });
    assert.deepEqual(s.notes, { q2: "Bring the spare pedal" });
    assert.equal(s.replies.length, 1);
    assert.equal(s.after, 1, "one continuation started");
    const left = await until("the strip counts what is left", `${q("[data-rail-reply]")}?.dataset.replyCount === "2" && "2"`, 8000)
      .catch(async () => page.evaluate(`JSON.stringify({ count: ${q("[data-rail-reply]")}?.dataset.replyCount, label: ${q("[data-rail-reply]")}?.getAttribute("aria-label") })`));
    console.log(`    strip after the answer: ${left}`);
    assert.equal(left, "2", "the strip counts what is left");
    await page.press("Meta+b");
    await until("the dock back", `document.querySelector("aside").getBoundingClientRect().width > 200`, 5000);
    await page.sleep(400);
  });

  /**
   * The answer's request reaches the hub, which stores it; the page never hears back. With
   * `alsoLoseChecks`, every read of a thread fails too, until the hook goes.
   */
  const loseAck = (alsoLoseChecks) => page.evaluate(`(() => { let lost = false; const check = ${alsoLoseChecks};
    window.__qaHook = async (url, input, init) => {
      if (!lost && url.includes("/api/chat/stream") && init?.body?.includes("questionReply")) {
        lost = true;
        window.__qaLostBody = init.body;
        const r = await window.__qaFetch(input, init);
        const reader = r.body.getReader();
        await reader.read();
        await reader.cancel();
        throw new TypeError("Failed to fetch");
      }
      if (lost && check && init?.method === undefined && /\\/api\\/threads\\/[^/?]+$/.test(new URL(url, location.href).pathname)) {
        throw new TypeError("Failed to fetch");
      }
      return window.__qaFetch(input, init);
    }; return true; })()`);

  await control("a lost acknowledgement: the page finds the stored answer; one answer", async () => {
    const here = await reading();
    await loseAck(false);
    await tap(`[data-row-reply="${ids[SETLIST]}"]`);
    await panelOpen(SETLIST);
    await tap(`${PANEL} button[data-option="1"]`);
    await tap(`${PANEL} [data-submit]`);
    await panelGone();
    await page.evaluate(`(() => { window.__qaHook = null; return true; })()`);
    assert.deepEqual(await reading(), here);
    const s = await settled(SETLIST);
    assert.deepEqual(s.answers, { q3: "Fast" });
    assert.equal(s.replies.length, 1);
    assert.equal(s.after, 1, "one continuation started");
  });

  await control("an answer that never reached the hub: one calm line in the panel, no network error, nothing stored", async () => {
    const before = await sends(LOAD_IN);
    await page.evaluate(`(() => { let lost = false;
      window.__qaHook = async (url, input, init) => {
        if (!lost && url.includes("/api/chat/stream") && init?.body?.includes("questionReply")) {
          lost = true;
          throw new TypeError("Failed to fetch");
        }
        return window.__qaFetch(input, init);
      }; return true; })()`);
    await tap(`[data-row-reply="${ids[LOAD_IN]}"]`);
    await panelOpen(LOAD_IN);
    await tap(`${PANEL} [data-submit]`);
    const back = await until("the panel's card back with its note", `(() => { const p = document.querySelector(${JSON.stringify(PANEL)});
      return p?.querySelector('[data-reply-note="missing"]') && p.querySelector("[data-submit]") ? p.innerText.replace(/\\s+/g, " ").trim() : null; })()`, 20_000);
    await page.evaluate(`(() => { window.__qaHook = null; return true; })()`);
    console.log(`    after the lost send: ${back}`);
    assert.match(back, /Nothing was stored, so you can send it again/);
    assert.equal(back.split("Nothing was stored").length - 1, 1, "one calm line");
    assert.doesNotMatch(back, /Failed to fetch/);
    assert.equal(await page.evaluate(`Boolean(document.querySelector('${PANEL} [role="alert"]'))`), false, "no error line in the panel");
    assert.deepEqual(await pressed(PANEL), ["2"], "the pick is still there");
    assert.equal((await stored(LOAD_IN)).replies.length, 0, "nothing stored");
    assert.equal(await sends(LOAD_IN) - before, 1, "sent once");
    await shot?.("replay-not-stored");
    // Closed with the draft kept, for the next control.
    await page.evaluate(`(() => { document.querySelector('${PANEL} [data-submit]').focus(); return true; })()`);
    await page.press("Escape");
    await panelGone();
  });

  await control("a lost acknowledgement and lost checks: Checking, then Retry finds its own answer and says sent; no second send", async () => {
    const here = await reading();
    // Every toast and every line the panel shows while this runs, in order.
    await page.evaluate(`(() => {
      window.__qaSeen = { toasts: [], notes: [] };
      const note = () => {
        const t = document.querySelector(".anim-toast")?.textContent.trim();
        if (t && window.__qaSeen.toasts.at(-1) !== t) window.__qaSeen.toasts.push(t);
        const n = document.querySelector("[data-reply-panel] [data-reply-note]")?.dataset.replyNote;
        if (n && window.__qaSeen.notes.at(-1) !== n) window.__qaSeen.notes.push(n);
      };
      window.__qaSeenObserver?.disconnect();
      window.__qaSeenObserver = new MutationObserver(note);
      window.__qaSeenObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
      return true;
    })()`);
    await loseAck(true);
    await tap(`[data-row-reply="${ids[LOAD_IN]}"]`);
    await panelOpen(LOAD_IN);
    assert.deepEqual(await pressed(PANEL), ["2"], "the keyboard's pick is still there");
    assert.equal(await field(PANEL), "Typed from the keyboard");
    await tap(`${PANEL} [data-submit]`);
    // The page cannot read the thread: it says so calmly, holds Send back and offers Retry.
    const first = await until("the panel's outcome", `(() => { const p = document.querySelector(${JSON.stringify(PANEL)}); if (!p) return "closed";
      return p.querySelector("[data-retry-check]") ? p.innerText.replace(/\\s+/g, " ").trim() : null; })()`, 20_000);
    console.log(`    after the lost send: ${first}`);
    assert.notEqual(first, "closed", "the panel waits for the check");
    assert.match(first, /check whether your answer arrived/);
    assert.doesNotMatch(first, /Failed to fetch|somewhere else/);
    assert.equal(await page.evaluate(`Boolean(document.querySelector('${PANEL} [data-submit], ${PANEL} [data-option]'))`), false, "no Send left to press twice");
    assert.equal(await page.evaluate(`document.activeElement?.matches("${PANEL} [data-retry-check]") ?? false`), true, "Retry has the keyboard");
    await shot?.("replay-lost-ack");
    // The hub answers again: Retry reads the thread and finds the answer by this panel's send id.
    await page.evaluate(`(() => { window.__qaHook = null; return true; })()`);
    await tap(`${PANEL} [data-retry-check]`);
    await panelGone();
    await until("the focus back in the dock", `Boolean(document.activeElement?.closest("aside"))`, 3000);
    const seen = await page.evaluate(`(() => { window.__qaSeenObserver?.disconnect(); return window.__qaSeen; })()`);
    console.log(`    seen: ${JSON.stringify(seen)}`);
    // A check that fails at once may never paint its "checking" line; Retry's own read shows it.
    assert.ok(seen.notes.includes("failed") && seen.notes.includes("checking"), `checked, then Retry: ${JSON.stringify(seen.notes)}`);
    assert.ok(seen.toasts.includes(`Answer sent to ${LOAD_IN}`), `announced as sent: ${JSON.stringify(seen.toasts)}`);
    assert.ok(!seen.toasts.some((t) => /Failed to fetch|went wrong/i.test(t)), `no error toast: ${JSON.stringify(seen.toasts)}`);
    assert.deepEqual(await reading(), here);
    // The same request again, with its send id and with a new one.
    const body = await page.evaluate("window.__qaLostBody");
    const post = async (b) => {
      const r = await fetch(`${base}/api/chat/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: b });
      if (!r.ok) return { status: r.status };
      // The first event names the turn; the stream may follow a live run, so stop there.
      const reader = r.body.getReader();
      let text = "";
      for (let part = await reader.read(); !part.done && !/event: run\ndata: .*\n/.test(text); part = await reader.read()) {
        text += new TextDecoder().decode(part.value);
      }
      await reader.cancel();
      const run = JSON.parse(/event: run\ndata: (.*)/.exec(text)?.[1] ?? "{}");
      return { status: r.status, userMessageId: run.userMessageId ?? null };
    };
    const retries = { same: await post(body), fresh: await post(JSON.stringify({ ...JSON.parse(body), clientSendId: `qa-retry-${Date.now()}` })) };
    console.log(`    retried requests: ${JSON.stringify(retries)}`);
    const s = await settled(LOAD_IN);
    assert.deepEqual(s.answers, { q4: "Six" });
    assert.deepEqual(s.notes, { q4: "Typed from the keyboard" });
    assert.equal(s.replies.length, 1, "one stored answer");
    assert.equal(s.after, 1, "one continuation started");
    // The same send id gets the first turn back (ADR 0079 decision 3); a new one is refused, since
    // the card is no longer pending. The page itself finds a stored answer by its id, as above.
    assert.deepEqual(retries.same, { status: 200, userMessageId: s.replyIds[0] }, "a resent answer gets its first turn back");
    assert.deepEqual(retries.fresh, { status: 409 }, "another send for the answered card is refused, not stored again");
    const since = Date.now();
    const stale = await until("no Reply left in the dock", `!document.querySelector("[data-row-reply], [data-project-reply]")`, 10_000)
      .catch(() => page.evaluate(`[...document.querySelectorAll("[data-row-reply], [data-project-reply]")].map((b) => b.getAttribute("aria-label"))`));
    console.log(`    the dock's last Reply left ${Date.now() - since} ms after the panel closed`);
    assert.equal(stale, true, `no Reply left in the dock: ${JSON.stringify(stale)}`);
  });

  await control("Studio's run went on the whole time", async () => {
    assert.equal(await runAlive(runId), true);
    await api(`/api/runs/${runId}/cancel`, { method: "POST" });
  });

  /** The phone has no dock: Home names the oldest question, its thread has the card. */
  async function phone() {
    await control("phone: Home opens the waiting thread, its card takes a pick and a note, once", async () => {
      assert.equal(await page.evaluate(`Boolean(document.querySelector("[data-project-reply], [data-row-reply], [data-rail-reply]"))`), false, "no dock Reply on the phone");
      await until("the question on Home", `document.body.innerText.includes("Which microphone goes on the snare?")`);
      await page.clickText("Which microphone goes on the snare?");
      await until("the card", `Boolean(document.querySelector('[data-question-card="true"] [data-option]'))`);
      await tap('[data-question-card="true"] button[data-option="2"]');
      // The phone's note borrows its own message bar (ADR 0075).
      await tap('[data-question-card="true"] button[data-own-answer]');
      await until("the message bar holds the note", `document.body.innerText.includes("In the message bar")`);
      await until("the bar takes the keyboard", `document.activeElement?.tagName === "TEXTAREA"`);
      await page.cdp("Input.insertText", { text: "Tape the cable down" });
      await until("the note beside the pick", `${q('[data-question-card="true"] button[data-own-answer]')}?.textContent.includes("Tape the cable down")`);
      await shot?.("replay-phone-card");
      await tap('[data-question-card="true"] [data-submit]');
      await until("the receipt", `Boolean(document.querySelector('[data-craft="question-record"][data-answered] [data-answer-note]'))`);
      const s = await settled(MIC_SETUP);
      assert.deepEqual(s.answers, { q1: "Beta 57A" });
      assert.deepEqual(s.notes, { q1: "Tape the cable down" });
      assert.equal(s.replies.length, 1);
      assert.equal(s.after, 1, "one continuation started");
      await shot?.("replay-phone-receipt");
    });
  }
}
