/**
 * Follow-ups, retries and resends keep their files (PR 9 / ADR 0064).
 *
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route / --script ops/qa/scripts/attachment-queue.mjs \
 *     --agy-replay ops/qa/fixtures/agy-interrupted-stream.jsonl
 *
 * In the "Practice streaks" thread (Antigravity, replayed): files queue while a reply streams,
 * come back after a reload, go back into the composer in front of newer words, change order,
 * go out once with two devices open, and stay with a retry and an Edit and resend. The final
 * shot is the composer with two follow-ups waiting; `queue-…` shots show the steps before it.
 */
import { clearTiles, openSampleThread, setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';
const CHIPS = "[data-queued-chip]";

export default async function ({ page, width, theme, route, base, assert, control, openDevice, shot }) {
  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  assert.equal(policy?.attachments, true, "run with HUB_ATTACHMENTS_TEST_ONLY=on");
  const tag = `${width}-${theme}`;

  const until = async (p, expression, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (!(await p.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("queue-failed");
        assert.fail(`${what}\n${await p.evaluate(`document.querySelector("main").innerText.slice(-700)`)}`);
      }
      await p.sleep(60);
    }
  };
  const paste = (p, files) => p.evaluate(`(() => {
    const t = document.querySelector(${JSON.stringify(COMPOSER)});
    t.focus();
    const dt = new DataTransfer();
    for (const [name, text] of ${JSON.stringify(files)}) dt.items.add(new File([text], name, { type: "text/plain" }));
    t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    return true;
  })()`);
  const tileNames = `[...document.querySelectorAll("[data-attachment-tile]")].map((t) => /[\\w-]+\\.\\w+/.exec(t.getAttribute("aria-label") ?? t.innerText)?.[0] ?? "")`;
  const ready = (p, n) => until(p, `document.querySelectorAll('[data-attachment-tile][data-tile-state="ready"]').length === ${n}`, `${n} files are ready`);
  const enter = async (p) => {
    await p.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await p.press("Enter");
  };
  const chips = (p) => p.evaluate(`[...document.querySelectorAll(${JSON.stringify(CHIPS)})].map((c) => c.innerText.replace(/\\s+/g, " "))`);
  const value = (p) => p.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).value`);
  const said = (p, text) => until(p, `document.querySelector("main").innerText.includes(${JSON.stringify(text)})`, `the thread says: ${text}`, 25_000);
  const idle = () => until(page, `fetch("/api/runs/active").then((r) => r.json()).then((d) => d.runs.length === 0)`, "no run is left", 30_000);
  /** A turn that runs for a while, so what follows waits. */
  const longTurn = async (seconds, name) => {
    await paste(page, [[name, "long"]]);
    await ready(page, 1);
    await setDraft(page, `[wait ${seconds}s] go on`);
    await enter(page);
    await until(page, `Boolean(document.querySelector('button[aria-label^="Stop"]')) && !document.querySelector("[data-attachment-tile]")`, "the long turn runs");
  };
  const messagesWith = (name) => page.evaluate(`fetch("/api/threads").then((r) => r.json())
    .then((d) => fetch("/api/threads/" + d.threads.find((t) => t.title.includes("Practice streaks")).id)).then((r) => r.json())
    .then((d) => d.messages.filter((m) => m.role === "user" && (m.metadata?.attachments ?? []).some((f) => f.filename === ${JSON.stringify(name)})).length)`);

  // Every shot shares one hub: what an earlier one left waiting goes first.
  await page.evaluate(`fetch("/api/runs/active").then((r) => r.json()).then((d) => Promise.all((d.followUps ?? []).map((f) =>
    fetch("/api/threads/" + f.threadId + "/follow-ups/" + f.id, { method: "DELETE" })))).then(() => true)`);
  await idle();
  await page.goto(`${base}${route}`);
  await openSampleThread(page, width);
  await clearTiles(page);
  await setDraft(page, "");

  const [z, a, only] = [`z-${tag}.ts`, `a-${tag}.md`, `only-${tag}.txt`];

  await control(`${tag}: follow-ups with files queue at once while a reply streams`, async () => {
    await longTurn(14, `long-${tag}.txt`);
    await paste(page, [[z, "const z = 1;"], [a, "# a"]]);
    await ready(page, 2);
    await setDraft(page, "look at both");
    const took = await page.evaluate(`new Promise((resolve) => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      const from = performance.now();
      const look = () => document.querySelector(${JSON.stringify(CHIPS)}) && t.value === "" && !document.querySelector("[data-attachment-tile]")
        ? resolve(performance.now() - from) : performance.now() - from > 3000 ? resolve(-1) : requestAnimationFrame(look);
      t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      requestAnimationFrame(look);
    })`);
    assert.ok(took >= 0 && took < 200, `the chip is there and the composer is free within 200 ms (${Math.round(took)} ms)`);
    await paste(page, [[only, "x"]]);
    await ready(page, 1);
    await enter(page);
    await until(page, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 2`, "a file alone queues too");
    const [first, second] = await chips(page);
    assert.match(first, new RegExp(`Queued #1.*look at both.*${z}, ${a}`));
    assert.match(second, new RegExp(`Queued #2.*${only}`));
    await page.sleep(400);
    await shot("queue-two");
  });

  await control(`${tag}: a reload brings them back, in order`, async () => {
    await page.goto(`${base}${route}`);
    await openSampleThread(page, width);
    await until(page, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 2`, "both follow-ups are back");
    const [first, second] = await chips(page);
    assert.match(first, new RegExp(`look at both.*${z}, ${a}`));
    assert.match(second, new RegExp(only));
  });

  await control(`${tag}: take back keeps newer words, then the files change order`, async () => {
    await setDraft(page, "newer words");
    await page.click(`${CHIPS} button[aria-label="Edit queued message"]`);
    await ready(page, 2);
    assert.equal(await value(page), "look at both\nnewer words");
    await until(page, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 1`, "its chip left the queue");
    assert.deepEqual(await page.evaluate(tileNames), [z, a]);
    await page.evaluate(`(() => {
      const b = document.querySelector("[data-attachment-tile] button, button[data-attachment-tile]");
      b.focus();
      b.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true }));
      return true;
    })()`);
    await until(page, `(${tileNames})[0] === ${JSON.stringify(a)}`, "the order changed");
    await page.sleep(300);
    await shot("queue-taken-back");
    await enter(page);
    await until(page, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 2`, "it waits again");
  });

  let phone;
  await control(`${tag}: with two devices open each follow-up goes out once`, async () => {
    phone = await openDevice();
    await openSampleThread(phone, width);
    await until(phone, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 2`, "the other device shows the queue");
    await said(page, `I got 1 file: ${only} (inline_text).`);
    await said(page, `I got 2 files: ${a} (inline_text), ${z} (inline_text).`);
    await idle();
    assert.deepEqual([await messagesWith(only), await messagesWith(z)], [1, 1]);
    await until(page, `!document.querySelector(${JSON.stringify(CHIPS)})`, "nothing waits here");
    await until(phone, `!document.querySelector(${JSON.stringify(CHIPS)})`, "nothing waits on the other device");
  });

  await control(`${tag}: one draft on two devices becomes one message, and the other one is told`, async () => {
    const both = `both-${tag}.txt`;
    await paste(page, [[both, "b"]]);
    await ready(page, 1);
    await setDraft(page, "from either device");
    await page.sleep(1300);
    await phone.evaluate(`(window.dispatchEvent(new Event("focus")), true)`);
    await ready(phone, 1);
    assert.equal(await value(phone), "from either device", "the words come along with the files");
    await Promise.all([enter(page), enter(phone)]);
    await said(page, `I got 1 file: ${both} (inline_text).`);
    for (const p of [page, phone]) {
      await until(p, `document.querySelector(${JSON.stringify(COMPOSER)}).value === "" && !document.querySelector("[data-attachment-tile]")`, "the composer let go of it");
      assert.equal(await p.evaluate(`document.body.innerText.includes("You have unsent") || Boolean(document.querySelector('main [role="alert"]'))`), false, "no error is shown");
    }
    await idle();
    assert.equal(await messagesWith(both), 1);
    await phone.close();
    // Whoever came second got a 409: that is the hub saying no, not a fault of the page.
    const refused = page.httpErrors.filter((e) => e.status === 409);
    assert.ok(refused.length <= 1 && refused.every((e) => /\/api\/(chat\/stream|attachments\/drafts)/.test(e.url)), JSON.stringify(refused));
    for (const e of refused) page.httpErrors.splice(page.httpErrors.indexOf(e), 1);
  });

  await control(`${tag}: a follow-up goes out while this window is in the background`, async () => {
    const away = `away-${tag}.txt`;
    await longTurn(4, `busy-${tag}.txt`);
    await paste(page, [[away, "w"]]);
    await ready(page, 1);
    await enter(page);
    await until(page, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 1`, "it waits");
    await page.sleep(400);
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: false });
    const blank = await openDevice("about:blank", { hideFirst: true });
    assert.equal(await page.evaluate("document.hidden"), true, "this window is hidden");
    await said(page, `I got 1 file: ${away} (inline_text).`);
    await blank.close();
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await idle();
    assert.equal(await messagesWith(away), 1);
  });

  await control(`${tag}: a retry and Edit and resend take the files along`, async () => {
    const again = `again-${tag}.txt`;
    await paste(page, [[again, "r"]]);
    await ready(page, 1);
    await setDraft(page, `[fail-once ${tag}] read it`);
    await enter(page);
    await until(page, `[...document.querySelectorAll("main button")].some((b) => b.textContent.trim() === "Retry" && !b.disabled)`, "the turn failed");
    await page.evaluate(`([...document.querySelectorAll("main button")].filter((b) => b.textContent.trim() === "Retry" && !b.disabled).pop().click(), true)`);
    await said(page, `I got 1 file: ${again} (inline_text).`);
    await idle();
    assert.equal(await messagesWith(again), 2, "the retry is a second message with the same file");
    await page.evaluate(`([...document.querySelectorAll('button[aria-label="Edit and resend"]')].pop().click(), true)`);
    await ready(page, 1);
    assert.match(await value(page), /read it$/);
    assert.deepEqual(await page.evaluate(tileNames), [again]);
    await clearTiles(page);
    await setDraft(page, "");
  });

  // The last look: two follow-ups behind a running turn, a third file in the composer.
  await longTurn(8, `last-${tag}.txt`);
  await paste(page, [["screenshot-notes.md", "n"], ["crash.log", "c"], ["streak.ts", "s"]]);
  await ready(page, 3);
  await setDraft(page, "Check these against the streak rules");
  await enter(page);
  await until(page, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 1`, "queued");
  await paste(page, [["release-plan.txt", "p"]]);
  await ready(page, 1);
  await enter(page);
  await until(page, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 2`, "queued");
  await page.sleep(500);
}
