/**
 * The morning brief on Calm Home in a real hub (ADR 0067, Calm slice 10d).
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/morning-brief.mjs --route / --widths 1440 --themes dark --morning-brief
 *
 * The QA hub runs the watch loop with the brief due at once, no GitHub and no push. Nothing on
 * Home draws the offer yet (slice 10e does), so the app must read and list the brief but never
 * claim or present it. Then this drives the hub's routes as two devices would: one claim wins,
 * a lost answer is recorded once, Later writes no verdict, and a stale or late verdict lands
 * nowhere. The old card keeps working with Calm UI off.
 */
const STATE = `(document.querySelector('[data-craft="home"]') || {}).dataset?.homeState ?? null`;
const parse = (summary) => Object.fromEntries(String(summary).split(";").map((pair) => pair.split("=")));

export default async function ({ page, assert }) {
  const setCalm = (on) => page.evaluate(`(localStorage.setItem("calmUi", "${on ? 1 : 0}"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
  const reload = async () => {
    await page.evaluate("(location.reload(), true)");
    await page.sleep(1_500);
  };
  const api = (path) => page.evaluate(`fetch(${JSON.stringify(path)}).then((r) => r.json())`);
  const postJs = (path, body) =>
    `fetch(${JSON.stringify(path)}, { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }).then(async (r) => ({ status: r.status, body: await r.json() }))`;
  const post = (path, body) => page.evaluate(postJs(path, body));
  const race = (path, a, b) => page.evaluate(`Promise.all([${postJs(path, a)}, ${postJs(path, b)}])`);
  const until = async (fn, label, ms = 30_000) => {
    const end = Date.now() + ms;
    let last = null;
    while (Date.now() < end) {
      last = await fn();
      if (last) return last;
      await page.sleep(300);
    }
    assert.fail(`${label}: gave up`);
  };

  const briefOnHome = (value, label) =>
    until(async () => {
      const s = await page.evaluate(STATE);
      return s && parse(s).brief === value;
    }, label);

  // The watch loop builds today's brief on its first tick.
  const feed = await until(async () => {
    const f = await api("/api/morning-brief");
    return f.enabled && f.brief && f.offer ? f : null;
  }, "the brief is built");
  const date = feed.offer.date;
  assert.equal(feed.offer.state, "ready", "today's brief is offered and nobody has it");
  assert.ok(feed.offer.lines.length <= 2, `at most two action lines (got ${feed.offer.lines.length})`);

  // Calm UI off: the old card shows the pending brief, as before.
  await setCalm(false);
  await reload();
  await until(() => page.evaluate(`Boolean(document.querySelector('section[aria-label^="Morning brief"]'))`), "the old card shows the brief");

  // Calm UI on: Home lists it in Inbox, and with nothing drawn yet it is never claimed.
  await setCalm(true);
  await reload();
  await briefOnHome("inbox", "Home lists the brief");
  await page.sleep(2_000);
  assert.equal((await api("/api/morning-brief")).offer.state, "ready", "the app claimed nothing while no Home draws the offer");

  // Two devices wake together: one claim wins.
  const [a, b] = await race(`/api/morning-brief/${date}/offer`, { action: "claim", claimant: "qa-mac" }, { action: "claim", claimant: "qa-phone" });
  assert.deepEqual([a.status, b.status].sort(), [200, 409], "exactly one claim is granted");
  const win = a.status === 200 ? a : b;
  const shown = await post(`/api/morning-brief/${date}/offer`, { action: "present", token: win.body.token });
  assert.equal(shown.status, 200, "the winner records its presentation");
  // Its answer is lost; asked again with the same token, it is still one presentation.
  const again = await post(`/api/morning-brief/${date}/offer`, { action: "present", token: win.body.token });
  assert.equal(again.body.offer.presentedAt, shown.body.offer.presentedAt, "a repeated present records nothing new");
  const loser = await post(`/api/morning-brief/${date}/offer`, { action: "claim", claimant: a.status === 200 ? "qa-phone" : "qa-mac" });
  assert.equal(loser.body.code, "shown", "the other device may not interrupt the same morning");

  // Later ends the offer and writes no verdict.
  const later = await post(`/api/morning-brief/${date}/offer`, { action: "later" });
  assert.equal(later.body.offer.state, "later");
  const after = await api(`/api/morning-brief/${date}`);
  assert.equal(after.brief.status, "pending", "Later wrote no verdict");
  assert.equal(after.revision, 0, "Later added no verdict row");

  // Verdicts from Home: a reason is required, the version must be current, a late push lands nowhere.
  assert.equal((await post(`/api/morning-brief/${date}/verdict`, { verdict: "rejected", reason: " ", via: "home", expectedRevision: 0 })).status, 400);
  const rejected = await post(`/api/morning-brief/${date}/verdict`, { verdict: "rejected", reason: "QA: wrong order", via: "home", expectedRevision: 0 });
  assert.equal(rejected.status, 200);
  const stale = await post(`/api/morning-brief/${date}/verdict`, { verdict: "approved", via: "home", expectedRevision: 0 });
  assert.equal(stale.status, 409, "a verdict on an old version is refused");
  assert.equal(stale.body.brief.status, "rejected", "and answered with the one that won");
  assert.equal((await post(`/api/morning-brief/${date}/verdict`, { verdict: "approved", via: "push" })).status, 409, "a late push Approve lands nowhere");
  const final = await api(`/api/morning-brief/${date}`);
  assert.equal(final.brief.reason, "QA: wrong order", "the rejection reason is kept");

  // Home stops listing a decided brief once it reads again.
  await reload();
  await briefOnHome("none", "Home drops the decided brief");
}
