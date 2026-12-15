/**
 * Home's one state in a real hub (ADR 0067, Calm slice 10a). Nothing on Home changes yet: this
 * proves the projection behind the switch against the seeded hub, and that the switch changes
 * nothing visible.
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/home-state.mjs --route / --widths 1440,390 --themes dark --auto-runs
 *
 * The QA hub seeds a plan wait, a question, an error and a finished run (`ops/qa/fixtures.mjs`).
 * Freshness is exercised by failing the activity poll in this browser only; the hub is untouched.
 */
const STATE = `(document.querySelector('[data-craft="home"]') || {}).dataset?.homeState ?? null`;
const parse = (summary) => Object.fromEntries(String(summary).split(";").map((pair) => pair.split("=")));
/** What Home shows: its words and its controls, nothing the sidebar or title bar adds. */
const HOME = `(() => {
  const home = document.querySelector('[data-craft="home"]');
  if (!home) return null;
  const controls = [...home.querySelectorAll('button, a[href], input, textarea, select, [role="tab"]')]
    .filter((el) => el.getClientRects().length > 0)
    .map((el) => (el.getAttribute("aria-label") || el.innerText || "").replace(/\\s+/g, " ").trim());
  // Relative times tick; drop digits so a minute passing is not a change.
  const text = home.innerText.replace(/\\d+/g, "#");
  return { controls, text };
})()`;

export default async function ({ page, assert, control }) {
  const setCalm = (on) => page.evaluate(`(localStorage.setItem("calmUi", "${on ? 1 : 0}"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
  const waitState = async (test, label, ms = 15_000) => {
    const until = Date.now() + ms;
    let last = null;
    while (Date.now() < until) {
      last = await page.evaluate(STATE);
      if (last && test(parse(last))) return parse(last);
      await page.sleep(250);
    }
    assert.fail(`${label}: last state ${last}`);
  };

  await page.waitFor('[data-craft="home"]', 15_000);
  await setCalm(false);
  await page.sleep(4000);
  const before = await page.evaluate(HOME);
  assert.ok(before, "Home is open");

  await control("with Calm UI off there is no Home state: the old Home is untouched", async () => {
    assert.equal(await page.evaluate(STATE), null);
  });

  let summary;
  await control("with Calm UI on, Home's state matches the hub: two waits lead, nothing is clear", async () => {
    await setCalm(true);
    summary = await waitState((s) => s.checking === "none", "sources current");
    const hub = await page.evaluate(`fetch("/api/needs-you").then((r) => r.json())`);
    assert.equal(Number(summary.needsYou), hub.count, "needs you equals /api/needs-you");
    assert.equal(Number(summary.needsYou), 2, "the seeded question and plan wait");
    assert.equal(summary.primary, "wait", "the oldest decision leads");
    assert.equal(summary.headline, "busy");
    // The seeded error is urgent too: the old lists left it out.
    assert.ok(Number(summary.urgent) >= 3, `urgent counts the waits and the failure (${summary.urgent})`);
  });

  await control("the switch changes nothing visible on Home", async () => {
    const on = await page.evaluate(HOME);
    assert.deepEqual(on.controls, before.controls, "same Home controls, same order");
    assert.equal(on.text, before.text, "same Home words");
  });

  await control("a failing activity poll is never clear and recovers once it answers", async () => {
    await page.evaluate(`(() => {
      const orig = window.fetch;
      window.__qaHomeFail = true;
      window.fetch = async (url, init) => {
        if (window.__qaHomeFail && String(url).includes("/api/runs/active")) return new Response("down", { status: 503 });
        return orig(url, init);
      };
      return true;
    })()`);
    const stale = await waitState((s) => s.checking.includes("activity"), "stale after a failed poll");
    assert.notEqual(stale.headline, "clear");
    assert.equal(stale.needsYou, summary.needsYou, "the waits stay while the poll is down");
    await page.evaluate(`(window.__qaHomeFail = false, true)`);
    const back = await waitState((s) => s.checking === "none", "current after the next answer");
    assert.equal(back.needsYou, summary.needsYou);
  });

  await control("off again: no state, and Home as it was", async () => {
    await setCalm(false);
    await page.sleep(500);
    assert.equal(await page.evaluate(STATE), null);
    const after = await page.evaluate(HOME);
    assert.deepEqual(after.controls, before.controls);
    assert.equal(after.text, before.text);
  });
}
