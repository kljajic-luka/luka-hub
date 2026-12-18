/* global console, URL */
/**
 * Dictating into a question (ADR 0079 decision 4), through the real recorder and the hub's own
 * local transcriber. The fake microphone plays a synthetic voice, never a person's:
 *
 *   say -o /tmp/answer.aiff "Only on weekdays in Rhythm, and keep the reminder quiet."
 *   afconvert -f WAVE -d LEI16@48000 -c 1 /tmp/answer.aiff /tmp/answer.wav   (a plain PCM WAV)
 *   node ops/qa/shots.mjs --route / --calm-fixture active --whisper --fake-audio /tmp/answer.wav \
 *     --script ops/qa/scripts/question-dictation.mjs --widths 1440 --themes dark
 *
 * Controls:
 *   - a pick stays picked while dictating; Send waits while the microphone records or transcribes
 *   - Stop keeps the words: they land after what was typed, in the question that was recording,
 *     and nothing is sent until Send
 *   - Cancel throws the recording away: the field and the hub's saved recordings are unchanged
 *   - the message bar's microphone does not take the recorder from a question; Esc stops and keeps
 *   - Send writes one answer whose note holds the dictated words, shown in the receipt
 *   - the words match the spoken sentence, the project name included; the time from Stop to an
 *     editable field is reported; every request went to the hub itself
 */
const CARD = '[data-question-card="true"]';
const MIC = `${CARD} [data-question-mic]`;
const FIELD = `${CARD} textarea[data-own-answer]`;
const WORDS = /week ?days/i;
const SPOKEN = "Only on weekdays in Rhythm, and keep the reminder quiet.";
const words = (t) => t.toLowerCase().replace(/week days/g, "weekdays").replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);

export default async function ({ page, width, theme, assert, control, shot, base }) {
  if (width < 900 || theme !== "dark") return;
  const until = async (what, js, ms = 15_000) => {
    const by = Date.now() + ms;
    for (;;) {
      const v = await page.evaluate(js);
      if (v) return v;
      assert.ok(Date.now() < by, `waited for ${what}`);
      await page.sleep(150);
    }
  };
  const phase = () => page.evaluate(`document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic ?? null`);
  const recordings = () => page.evaluate(`fetch("/api/voice/recordings").then((r) => r.json()).then((d) => (d.recordings ?? []).length)`);
  const click = async (sel) => {
    const r = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: "center" }); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    assert.ok(r, `${sel} is there`);
    await page.mouseDown(r.x, r.y);
    await page.mouseUp(r.x, r.y);
  };

  await until("the transcriber", `fetch("/api/transcribe/status").then((r) => r.json()).then((s) => s.available === true)`);
  await page.waitFor('aside [data-project-toggle="qa-rhythm"]', 10_000);
  if (!(await page.evaluate(`Boolean([...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes("Practice streaks")))`))) {
    await page.evaluate(`(() => { document.querySelector('aside [data-project-toggle="qa-rhythm"]').click(); return true; })()`);
    await page.sleep(300);
  }
  await page.evaluate(`(() => { [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes("Practice streaks")).click(); return true; })()`);
  await until("the question card", `Boolean(document.querySelector(${JSON.stringify(MIC)}))`);
  await page.sleep(400);

  await control("a pick stays while dictating; Send waits; Stop keeps the words after the typed ones", async () => {
    await click(`${CARD} button[data-option="1"]`);
    await page.type(FIELD, "Typed first.");
    await click(MIC);
    await until("recording", `document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic === "recording"`);
    const during = await page.evaluate(`({ send: document.querySelector('${CARD} [data-submit]').disabled, picked: document.querySelector('${CARD} button[data-option="1"]').getAttribute("aria-pressed"), elapsed: Boolean(document.querySelector('${CARD} [data-mic-elapsed]')) })`);
    assert.deepEqual(during, { send: true, picked: "true", elapsed: true });
    await shot?.("dictating");
    await page.sleep(4500);
    await click(MIC);
    const stoppedAt = Date.now();
    await until("transcribing", `document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic !== "recording"`);
    const mid = await page.evaluate(`({ phase: document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic, send: document.querySelector('${CARD} [data-submit]').disabled, error: document.querySelector("[data-mic-error]")?.textContent ?? null, text: document.querySelector(${JSON.stringify(FIELD)}).value })`);
    assert.ok(mid.phase === "transcribing" ? mid.send : mid.phase === "idle", `Send waits for the words: ${JSON.stringify(mid)}`);
    await until("the words", `document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic === "idle"`, 120_000);
    const latency = Date.now() - stoppedAt;
    const focusBy = Date.now() + 1500;
    while (!(await page.evaluate(`document.activeElement?.matches(${JSON.stringify(FIELD)}) === true`)) && Date.now() < focusBy) await page.sleep(50);
    const after = await page.evaluate(`({ text: document.querySelector(${JSON.stringify(FIELD)}).value, picked: document.querySelector('${CARD} button[data-option="1"]').getAttribute("aria-pressed"),
      focus: document.activeElement?.matches(${JSON.stringify(FIELD)}), sent: Boolean(document.querySelector('[data-craft="question-record"][data-answered]')), error: document.querySelector("[data-mic-error]")?.textContent ?? null })`);
    assert.equal(after.error, null);
    assert.ok(after.text.startsWith("Typed first. "), after.text);
    assert.match(after.text, WORDS);
    assert.equal(after.picked, "true");
    assert.equal(after.focus, true, `the field takes the keyboard to edit (focus on ${await page.evaluate("document.activeElement?.outerHTML.slice(0, 120)")})`);
    assert.equal(after.sent, false, "nothing was sent");
    // The fake microphone loops the sentence: the words heard must be the spoken ones, in order.
    const heard = words(after.text.slice("Typed first. ".length));
    const spoken = words(SPOKEN);
    const at = heard.indexOf(spoken[0]);
    const window = heard.slice(Math.max(0, at), Math.max(0, at) + spoken.length);
    const same = window.filter((w, i) => w === spoken[i]).length;
    console.log(`    dictation: stop to editable ${latency} ms; ${same}/${spoken.length} words in order: "${after.text.slice(13, 120)}"`);
    assert.ok(same >= spoken.length - 1, `heard ${JSON.stringify(heard)}`);
    assert.ok(heard.includes("rhythm"), "the project name came through");
  });

  const kept = await page.evaluate(`document.querySelector(${JSON.stringify(FIELD)}).value`);
  await control("Cancel throws the recording away", async () => {
    const before = await recordings();
    await click(MIC);
    await until("recording", `document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic === "recording"`);
    await page.sleep(1500);
    await click(`${CARD} [data-mic-cancel]`);
    await until("idle", `document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic === "idle"`);
    await page.sleep(1500);
    assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(FIELD)}).value`), kept);
    assert.equal(await recordings(), before, "no recording reached the hub");
  });

  await control("the message bar does not take the recorder; Esc stops and keeps", async () => {
    await click(MIC);
    await until("recording", `document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic === "recording"`);
    await click('[data-craft="composer"] button[aria-label="Dictate"]');
    await until("the bar's message", `document.body.innerText.includes("Already recording in the question card")`, 5000);
    assert.equal(await phase(), "recording", "the question keeps recording");
    await page.sleep(2500);
    await page.evaluate(`(() => { document.querySelector(${JSON.stringify(MIC)}).focus(); return true; })()`);
    await page.press("Escape");
    await until("stopped", `document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic !== "recording"`, 5000);
    assert.ok(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(CARD)}))`), "the card stays");
    await until("the words", `document.querySelector(${JSON.stringify(MIC)})?.dataset.questionMic === "idle"`, 120_000);
    const text = await page.evaluate(`document.querySelector(${JSON.stringify(FIELD)}).value`);
    assert.ok(text.startsWith(kept), text);
    assert.ok(text.length > kept.length, "the second recording added words");
  });

  await control("Send writes one answer with the dictated note", async () => {
    const note = await page.evaluate(`document.querySelector(${JSON.stringify(FIELD)}).value.trim()`);
    await click(`${CARD} [data-submit]`);
    await until("the receipt", `Boolean(document.querySelector('[data-craft="question-record"][data-answered] [data-answer-note]'))`);
    const receipt = await page.evaluate(`document.querySelector('[data-craft="question-record"][data-answered] [data-answer-note]').innerText`);
    assert.ok(receipt.includes(note), `${receipt} / ${note}`);
    const stored = await page.evaluate(`(async () => {
      const list = await (await fetch("/api/threads")).json();
      const th = (list.threads ?? list).find((t) => t.title.includes("Practice streaks"));
      const data = await (await fetch("/api/threads/" + th.id)).json();
      const card = data.messages.find((m) => m.metadata?.questionAnswerNotes);
      return { notes: card?.metadata.questionAnswerNotes, answers: card?.metadata.questionAnswers, sent: data.messages.filter((m) => m.role === "user" && m.content.startsWith("My choice for")).length };
    })()`);
    assert.equal(stored.sent, 1);
    assert.match(Object.values(stored.notes ?? {})[0] ?? "", WORDS);
    assert.equal(Object.values(stored.notes ?? {})[0], note);
  });

  await control("every request went to the hub itself", async () => {
    const hosts = await page.evaluate(`[...new Set(performance.getEntriesByType("resource").map((e) => new URL(e.name, location.href).host))]`);
    assert.deepEqual(hosts.filter((h) => h !== new URL(base).host), []);
  });
}
