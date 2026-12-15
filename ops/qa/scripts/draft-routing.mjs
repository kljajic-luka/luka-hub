/**
 * Draft routing and the first send in a real hub (ADR 0067, Calm slice 10b).
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/draft-routing.mjs --route / --widths 1440,390 --themes dark --calm-fixture idle
 *
 * With Calm UI on: opening a project shows its threads and makes nothing; New opens the
 * project's own draft and makes nothing; a draft moves only when asked, keeps its words and
 * selection, and never lands on another draft; the first send makes one thread and one message
 * through a double press, a lost answer from either request, and a reload in between. With Calm
 * UI off again, New thread brings the project's draft along. Lost answers are made in this browser
 * only (the request reaches the hub, its answer is thrown away); the hub is untouched.
 */
import { openSampleThread, setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';
const HOME_SUFFIX = ":__hub__";

export default async function ({ page, width, base, assert, control }) {
  const setCalm = (on) => page.evaluate(`(localStorage.setItem("calmUi", "${on ? 1 : 0}"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
  const api = (path) => page.evaluate(`fetch(${JSON.stringify(path)}).then((r) => r.json())`);
  const threadIds = async () => (await api("/api/threads")).threads.map((t) => t.id);
  const drafts = () => page.evaluate(`JSON.parse(localStorage.getItem("luka-hub-composer-drafts-v1") || "{}")`);
  const composer = () => page.evaluate(`(() => {
    const t = document.querySelector(${JSON.stringify(COMPOSER)});
    return t ? { value: t.value, start: t.selectionStart, end: t.selectionEnd } : null;
  })()`);
  const toast = () => page.evaluate(`document.querySelector('[role="status"][aria-atomic="true"]')?.innerText ?? ""`);
  const until = async (expression, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(expression))) {
      assert.ok(Date.now() < end, what);
      await page.sleep(100);
    }
  };
  const userMessages = async (threadId) => (await api(`/api/threads/${threadId}`)).messages.filter((m) => m.role === "user");
  /** Runs a palette command by its words. */
  const palette = async (words) => {
    await page.press("Meta+k");
    await page.waitFor('input[placeholder="Search threads, companies and actions"]', 5000);
    await page.type('input[placeholder="Search threads, companies and actions"]', words);
    await page.sleep(250);
    await page.press("Enter");
    await page.sleep(400);
  };
  /** The next request to `path` reaches the hub, but its answer never comes back here. */
  const loseAnswer = (path, method = "POST", times = 1) => page.evaluate(`(() => {
    const orig = window.__qaFetch ?? window.fetch;
    window.__qaFetch = orig;
    window.__qaLose = (window.__qaLose ?? []).concat({ path: ${JSON.stringify(path)}, method: ${JSON.stringify(method)}, left: ${times} });
    window.fetch = async (url, init) => {
      const u = String(url instanceof Request ? url.url : url);
      const m = (init?.method ?? "GET").toUpperCase();
      const rule = window.__qaLose.find((r) => r.left > 0 && r.method === m && (u.endsWith(r.path) || (r.path.endsWith("*") && u.includes(r.path.slice(0, -1)))));
      if (!rule) return orig(url, init);
      rule.left -= 1;
      const res = await orig(url, init);
      await res.text().catch(() => "");
      throw new TypeError("Failed to fetch");
    };
    return true;
  })()`);
  const answerAgain = () => page.evaluate(`(window.__qaLose = [], true)`);
  /** ⌘N, then wait for the new draft: no messages above the field. */
  const newDraft = async () => {
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)})?.blur(), true`);
    await page.press("Meta+n");
    await until(`!document.querySelector("article[data-message-id]") && Boolean(document.querySelector(${JSON.stringify(COMPOSER)}))`, "the new draft opens");
    await page.sleep(300);
  };
  /** From the sample thread, New in Rhythm, with these words in the draft. */
  const rhythmDraft = async (words) => {
    await openSampleThread(page, width);
    await newDraft();
    if (words !== undefined) {
      await setDraft(page, words);
      await page.sleep(500);
    }
  };
  /** After a lost answer: reload the page and come back to Rhythm's draft. */
  const reloadToDraft = async () => {
    await page.goto(base + "/");
    await page.waitFor("aside", 15_000);
    await page.sleep(1500);
    await rhythmDraft();
  };
  const send = async () => {
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await page.press("Enter");
  };

  await page.waitFor("aside, button[aria-label=\"Open projects and threads\"]", 15_000);
  await setCalm(true);
  await page.sleep(800);
  const { workspaces } = await api("/api/workspaces");
  const rhythm = workspaces.find((w) => w.id === "qa-rhythm") ?? workspaces.find((w) => w.kind === "repo");
  const other = workspaces.find((w) => w.id !== rhythm.id && w.kind === "repo");
  assert.ok(rhythm && other, "two projects to route between: run with --calm-fixture idle");

  if (width < 900) {
    await control("phone: opening a project shows it and makes nothing; New makes nothing", async () => {
      const before = await threadIds();
      await page.evaluate(`(window.__lukaDeepLink("lukahub://workspace/${rhythm.id}"), true)`);
      await page.sleep(600);
      assert.equal((await threadIds()).length, before.length, "no thread from opening a project");
      assert.ok(await page.evaluate(`Boolean(document.querySelector('[role="dialog"] [data-calm-project="${rhythm.id}"], [role="dialog"] [data-project-id="${rhythm.id}"]'))`), "the drawer shows the project");
      assert.equal(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(COMPOSER)}))`), false, "no thread was opened");
    });
    await setCalm(false);
    return;
  }

  await openSampleThread(page, width);
  const sampleTitle = await page.evaluate(`document.querySelector(".thread-header-vt")?.innerText ?? ""`);

  await control("Browse: opening a project from a link shows its threads and opens or makes nothing", async () => {
    const before = await threadIds();
    await page.evaluate(`(window.__lukaDeepLink("lukahub://workspace/${other.id}"), true)`);
    await page.sleep(600);
    assert.deepEqual((await threadIds()).sort(), before.sort(), "no new thread");
    assert.equal(await page.evaluate(`document.querySelector(".thread-header-vt")?.innerText ?? ""`), sampleTitle, "still in the same thread");
    assert.ok(await page.evaluate(`(() => {
      const group = document.querySelector('aside [data-calm-project="${other.id}"], aside [data-project-id="${other.id}"]');
      return Boolean(group && group.querySelector('[aria-expanded="true"]'));
    })()`), `the project is in view: ${other.id} ${await page.evaluate(`[...document.querySelectorAll("aside [data-calm-project]")].map((g) => g.dataset.calmProject + ":" + g.querySelector("[aria-expanded]")?.getAttribute("aria-expanded")).join(",")`)}`);
  });

  const twoLines = "Run the Inbox checks.\nThen the sidebar names — ä ö ü, 3 files.";
  await control("New: the project's own draft opens, and no thread is made for visiting", async () => {
    const before = await threadIds();
    await page.press("Meta+n");
    await page.waitFor(COMPOSER, 5000);
    await page.sleep(400);
    assert.equal((await composer()).value, "", "an empty draft");
    assert.deepEqual((await threadIds()).sort(), before.sort(), "no thread for visiting");
    await setDraft(page, twoLines);
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).setSelectionRange(4, 9)`);
    await page.sleep(600);
    const saved = await drafts();
    assert.equal(saved[`${rhythm.id}${HOME_SUFFIX}`], twoLines, "kept under this project's key, byte for byte");
    assert.equal(saved["__hub__"], undefined, "not in the shared legacy key");
  });

  await control("Leaving and coming back: the same words, nothing made", async () => {
    const before = await threadIds();
    await openSampleThread(page, width);
    assert.notEqual((await composer()).value, twoLines, "the thread has its own draft");
    await newDraft();
    assert.equal((await composer()).value, twoLines, "the project's draft is back, byte for byte");
    assert.deepEqual((await threadIds()).sort(), before.sort());
  });

  await control("Move: words and selection move whole, and the old project keeps nothing", async () => {
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).setSelectionRange(4, 9)`);
    await palette(`Move this draft to ${other.name}`);
    await until(`document.querySelector('[role="status"][aria-atomic="true"]')?.innerText.includes("Draft moved")`, "the move is confirmed");
    const now = await composer();
    assert.equal(now.value, twoLines, "same words");
    assert.deepEqual([now.start, now.end], [4, 9], "same selection");
    const saved = await drafts();
    assert.equal(saved[`${other.id}${HOME_SUFFIX}`], twoLines);
    assert.equal(saved[`${rhythm.id}${HOME_SUFFIX}`], undefined, "one copy only");
  });

  await control("Move onto a project that has a draft: both are kept, and it says why", async () => {
    await rhythmDraft("A second draft for Rhythm");
    await palette(`Move this draft to ${other.name}`);
    await page.sleep(300);
    assert.match(await toast(), /already has an unsent draft/);
    const saved = await drafts();
    assert.equal(saved[`${other.id}${HOME_SUFFIX}`], twoLines, "theirs untouched");
    assert.equal(saved[`${rhythm.id}${HOME_SUFFIX}`], "A second draft for Rhythm", "mine untouched");
    assert.equal((await composer()).value, "A second draft for Rhythm");
  });

  await control("First send with a lost answer to the new thread: one thread, one message, no second thread on retry", async () => {
    const before = await threadIds();
    await loseAnswer("/api/threads");
    await send();
    await page.sleep(1500);
    const afterLost = await threadIds();
    assert.equal(afterLost.length, before.length + 1, "the hub made the thread");
    assert.equal((await composer())?.value, "A second draft for Rhythm", "the words stay while the outcome is unknown");
    await answerAgain();
    await send();
    await until(`!document.querySelector(${JSON.stringify(COMPOSER)}) || document.querySelector(${JSON.stringify(COMPOSER)}).value === ""`, "the draft clears once the hub has it");
    await page.sleep(1500);
    const after = await threadIds();
    assert.equal(after.length, before.length + 1, "the retry used the same thread");
    const made = after.find((id) => !before.includes(id));
    const sent = await userMessages(made);
    assert.equal(sent.length, 1, "one message");
    assert.equal(sent[0].content, "A second draft for Rhythm");
    assert.equal((await drafts())[`${rhythm.id}${HOME_SUFFIX}`], undefined, "the sent draft is gone");
  });

  await control("Double press and Enter: one thread, one message", async () => {
    await rhythmDraft("Pressed three times");
    const before = await threadIds();
    await page.evaluate(`(() => {
      const b = document.querySelector('button[aria-label="Send message"]');
      b.click(); b.click();
      document.querySelector(${JSON.stringify(COMPOSER)}).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      return true;
    })()`);
    await page.sleep(2500);
    const after = await threadIds();
    assert.equal(after.length, before.length + 1, "one thread");
    const made = after.find((id) => !before.includes(id));
    assert.equal((await userMessages(made)).length, 1, "one message");
  });

  await control("Lost answer to the send itself: the hub is asked, the message counts once", async () => {
    await rhythmDraft("The answer to this one gets lost");
    const before = await threadIds();
    // The send and the check after it both lose their answers: the outcome is unknown.
    await loseAnswer("/api/chat/stream");
    await loseAnswer("/api/threads/*", "GET", 4);
    await send();
    await page.sleep(2500);
    const made = (await threadIds()).find((id) => !before.includes(id));
    assert.ok(made, "the thread was made");
    assert.equal((await userMessages(made)).length, 1, "the hub has it once");
    await answerAgain();
    // The same words again: the same send id, so the hub gives back the first turn.
    if ((await composer())?.value === "The answer to this one gets lost") await send();
    await page.sleep(2500);
    assert.equal((await userMessages(made)).length, 1, "still once after the retry");
    assert.equal((await threadIds()).length, before.length + 1, "no second thread");
  });

  await control("Reload between a lost answer and the retry: the same reservation, no second thread", async () => {
    await rhythmDraft("Sent across a reload");
    const before = await threadIds();
    await loseAnswer("/api/threads");
    await send();
    await page.sleep(1500);
    assert.equal((await threadIds()).length, before.length + 1, `the hub made the thread (${await toast()} | ${JSON.stringify(await composer())} | ${await page.evaluate(`localStorage.getItem("luka-hub-pending-sends-v1")`)})`);
    await reloadToDraft();
    assert.equal((await composer()).value, "Sent across a reload", "the words survived the reload");
    await send();
    await page.sleep(2500);
    const after = await threadIds();
    assert.equal(after.length, before.length + 1, "the retry after the reload used the same thread");
    const made = after.find((id) => !before.includes(id));
    assert.equal((await userMessages(made)).length, 1);
    assert.equal(await page.evaluate(`localStorage.getItem("luka-hub-pending-sends-v1")`), null, "nothing left pending");
  });

  await control("A draft from before Calm UI asks for its project before it can go", async () => {
    await openSampleThread(page, width);
    // As an older page left it. Written after this page's own save on the way out.
    await page.evaluate(`(() => {
      const plant = () => {
        const d = JSON.parse(localStorage.getItem("luka-hub-composer-drafts-v1") || "{}");
        d["__hub__"] = "Written before projects had drafts";
        localStorage.setItem("luka-hub-composer-drafts-v1", JSON.stringify(d));
      };
      plant();
      for (const type of ["pagehide", "beforeunload"]) window.addEventListener(type, plant);
      document.addEventListener("visibilitychange", plant);
      return true;
    })()`);
    await reloadToDraft();
    assert.equal((await composer()).value, "Written before projects had drafts", "shown where no project draft is");
    const before = await threadIds();
    await send();
    await page.waitFor("[data-draft-destination-dialog]", 5000);
    assert.equal((await threadIds()).length, before.length, "nothing sent before he names the project");
    await page.click("[data-draft-destination-confirm]");
    await page.sleep(500);
    const saved = await drafts();
    assert.equal(saved["__hub__"], undefined, "the legacy key is let go");
    assert.equal(saved[`${rhythm.id}${HOME_SUFFIX}`], "Written before projects had drafts", "bound to the project he named");
  });

  await control("Calm UI off again: New thread takes the project's draft along, nothing is lost", async () => {
    const draftBefore = (await drafts())[`${rhythm.id}${HOME_SUFFIX}`];
    await setCalm(false);
    await page.sleep(500);
    await openSampleThread(page, width);
    const before = await threadIds();
    await newDraft();
    await page.sleep(1000);
    const after = await threadIds();
    assert.equal(after.length, before.length + 1, "the old New makes a thread, as before");
    assert.equal((await composer()).value, draftBefore, "with the project's draft in it");
    assert.equal((await drafts())[`${rhythm.id}${HOME_SUFFIX}`], undefined, "one copy only");
  });
}
