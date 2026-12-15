/**
 * Home's one-tap answer and retry in a real hub (ADR 0067 decision 3, Calm slice 10c).
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/home-actions.mjs --route / --widths 1440 --themes dark --claude-fake
 *
 * The seeded hub has one short question (Metronome click sound), a plan to approve (Lesson plan
 * for week two) and a failure with no saved reply (Sync the practice log). Nothing on Home shows
 * the choices yet (slice 10e draws them): this drives the hub's routes as two devices would, with
 * the real Claude adapter over the fake CLI, and reads Home's one state for the result. A draft
 * typed on Home must come through untouched. The hub is a disposable QA hub; nothing is paid.
 */
const COMPOSER = 'textarea[aria-label="Message"]';
const STATE = `(document.querySelector('[data-craft="home"]') || {}).dataset?.homeState ?? null`;
const parse = (summary) => Object.fromEntries(String(summary).split(";").map((pair) => pair.split("=")));

export default async function ({ page, assert, control, claudeFakeLog }) {
  const setCalm = (on) => page.evaluate(`(localStorage.setItem("calmUi", "${on ? 1 : 0}"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
  const api = (path) => page.evaluate(`fetch(${JSON.stringify(path)}).then((r) => r.json())`);
  const post = (path, body) =>
    page.evaluate(`fetch(${JSON.stringify(path)}, { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} })
      .then(async (r) => ({ status: r.status, body: await r.json() }))`);
  const race = (path, a, b) =>
    page.evaluate(`Promise.all([${[a, b].map((body) => `fetch(${JSON.stringify(path)}, { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }).then(async (r) => ({ status: r.status, body: await r.json() }))`).join(",")}])`);
  const waitState = async (test, label, ms = 20_000) => {
    const until = Date.now() + ms;
    let last = null;
    while (Date.now() < until) {
      last = await page.evaluate(STATE);
      if (last && test(parse(last))) return parse(last);
      await page.sleep(250);
    }
    assert.fail(`${label}: last state ${last}`);
  };
  const messages = async (threadId) => (await api(`/api/threads/${threadId}`)).messages;
  const composer = () => page.evaluate(`(() => {
    const t = document.querySelector(${JSON.stringify(COMPOSER)});
    return t ? { value: t.value, start: t.selectionStart, end: t.selectionEnd } : null;
  })()`);
  const fakeCalls = async () => {
    const fs = await import("node:fs");
    return claudeFakeLog && fs.existsSync(claudeFakeLog) ? JSON.parse(fs.readFileSync(claudeFakeLog, "utf8")) : [];
  };

  await page.waitFor('[data-craft="home"]', 15_000);
  await setCalm(true);
  const threads = (await api("/api/threads")).threads;
  const byTitle = (title) => threads.find((t) => t.title === title);
  const question = byTitle("Metronome click sound");
  const plan = byTitle("Lesson plan for week two");
  const failed = byTitle("Sync the practice log to iCloud");
  assert.ok(question && plan && failed, "the seeded threads are there");

  let home, offer, s, before, draftsBefore, base, winner, callsBefore;

  // 1. The hub offers the one short question, and refuses the plan and the unsaved failure.
  await control('The hub offers the one short question, and refuses the plan and the unsaved failure', async () => {
    home = (await api("/api/runs/active")).home;
    offer = home.answers.find((o) => o.threadId === question.id);
    assert.ok(offer, "the question is offered");
    assert.equal(offer.effect, "reply-only");
    assert.deepEqual(offer.options.map((o) => o.label), ["Woodblock", "Rimshot"]);
    assert.ok(home.refused.some((r) => r.threadId === plan.id && r.reason === "plan"), "the plan is never offered");
    assert.ok(home.refused.some((r) => r.threadId === failed.id && r.kind === "retry" && r.reason === "not-failed"), "a failure without its reply goes to Inspect");
  });

  // 2. Two decisions wait: Home shows the count, never choices for one of them.
  await control('Two decisions wait: Home shows the count, never choices for one of them', async () => {
    s = await waitState((x) => Number(x.needsYou) === 2, "two waits counted");
    assert.equal(s.inline, "none");
  });

  // 3. A draft, two lines and a selection, is what this device holds (Home's own composer comes in 10e).
  await control('A draft, two lines and a selection, is what this device holds', async () => {
    await page.evaluate(`document.activeElement?.blur?.(), true`);
    await page.press("Meta+n");
    await page.waitFor(COMPOSER, 10_000);
    await page.sleep(300);
    await page.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, "Inbox shortcuts\\nfor J and K");
      t.dispatchEvent(new Event("input", { bubbles: true }));
      t.setSelectionRange(6, 15);
      return true;
    })()`);
    await page.sleep(600);
    before = await composer();
    draftsBefore = await page.evaluate(`localStorage.getItem("luka-hub-composer-drafts-v1")`);
  });

  // 4. Unsafe and stale taps change nothing.
  await control('Unsafe and stale taps change nothing', async () => {
    const planMessage = (await messages(plan.id)).at(-1);
    const planTry = await post("/api/home/answer", { threadId: plan.id, workspaceId: plan.workspaceId, messageId: planMessage.id, questionId: "q1", optionId: "a", revision: "x", clientSendId: "qa-plan" });
    assert.equal(planTry.status, 409);
    assert.equal(planTry.body.reason, "plan");
    base = { threadId: question.id, workspaceId: question.workspaceId, messageId: offer.messageId, questionId: offer.questionId };
    const stale = await post("/api/home/answer", { ...base, optionId: "a", revision: "0000000000000000", clientSendId: "qa-stale" });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, "stale");
    assert.equal((await messages(question.id)).filter((m) => m.role === "user").length, 1);
    assert.equal((await messages(plan.id)).filter((m) => m.role === "user").length, 1);
  });

  // 5. Two devices tap at once: one answer, read-only, and the other is told.
  await control('Two devices tap at once: one answer, read-only, and the other is told', async () => {
    callsBefore = (await fakeCalls()).length;
    const [mac, phone] = await race("/api/home/answer", { ...base, optionId: "a", revision: offer.revision, clientSendId: "qa-mac" }, { ...base, optionId: "b", revision: offer.revision, clientSendId: "qa-phone" });
    const statuses = [mac.status, phone.status].sort();
    assert.deepEqual(statuses, [200, 409], `one wins: ${JSON.stringify([mac.body, phone.body])}`);
    winner = mac.status === 200 ? { label: "Woodblock", id: "qa-mac", body: { ...base, optionId: "a", revision: offer.revision, clientSendId: "qa-mac" } } : { label: "Rimshot", id: "qa-phone", body: { ...base, optionId: "b", revision: offer.revision, clientSendId: "qa-phone" } };
    const replies = (await messages(question.id)).filter((m) => m.role === "user" && m.metadata?.questionReplyTo === offer.messageId);
    assert.equal(replies.length, 1);
    assert.equal(replies[0].content, `My choice for "Use the woodblock or the rimshot for the click?": ${winner.label}`);

    // The real Claude adapter ran the answer in plan mode (read-only), although the thread is Edit.
    const until = Date.now() + 20_000;
    let call = null;
    while (Date.now() < until && !call) {
      // The answer is the only Claude turn since the race began.
    call = (await fakeCalls()).slice(callsBefore)[0] ?? null;
      if (!call) await page.sleep(250);
    }
    assert.ok(call, "the answer reached Claude");
    const mode = call.args[call.args.indexOf("--permission-mode") + 1];
    assert.equal(mode, "plan", `permission mode ${mode}`);
  });

  // 6. The same tap again (its answer lost): the first stands, nothing runs twice.
  await control('The same tap again (its answer lost): the first stands, nothing runs twice', async () => {
    const again = await post("/api/home/answer", winner.body);
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    await page.sleep(1500);
    assert.equal((await messages(question.id)).filter((m) => m.role === "user" && m.metadata?.questionReplyTo).length, 1);
    assert.equal((await fakeCalls()).slice(callsBefore).length, 1);
  });

  // 8. The draft, its selection and its project are exactly as they were.
  await control('The draft, its selection and its project are exactly as they were', async () => {
    const after = await composer();
    assert.deepEqual(after, before, `draft unchanged: ${JSON.stringify({ before, after })}`);
    assert.equal(await page.evaluate(`localStorage.getItem("luka-hub-composer-drafts-v1")`), draftsBefore);
  });

  // 7. Home settles from the hub's own events: one wait left (the plan), still no choices.
  await control("Home settles from the hub's own events: one wait left (the plan), still no choices", async () => {
    await page.evaluate(`[...document.querySelectorAll("button, a")].find((el) => el.textContent.trim() === "Inbox")?.click(), true`);
    await page.waitFor('[data-craft="home"]', 10_000);
    s = await waitState((x) => Number(x.needsYou) === 1, "the answered wait leaves Home");
    assert.equal(s.inline, "none");
    home = (await api("/api/runs/active")).home;
    assert.ok(!home.answers.some((o) => o.threadId === question.id), "no offer for an answered wait");
  });

  // 9. A failure the hub cannot vouch for goes to Inspect, and runs nothing.
  await control('A failure the hub cannot vouch for goes to Inspect, and runs nothing', async () => {
    const inspect = await post("/api/home/retry", { threadId: failed.id, workspaceId: failed.workspaceId, failedMessageId: "none", revision: "x" });
    assert.equal(inspect.status, 409);
    assert.equal(inspect.body.code, "inspect");
  });

  // 10. Calm UI off: Home has no one state and nothing here sends; the hub's routes stay additive.
  await control("Calm UI off: Home has no one state and nothing here sends; the hub's routes stay additive", async () => {
    await setCalm(false);
    await page.sleep(1500);
    assert.equal(await page.evaluate(STATE), null);
    await setCalm(true);
    await waitState((x) => Number(x.needsYou) === 1, "back on, the same state");
  });
}
