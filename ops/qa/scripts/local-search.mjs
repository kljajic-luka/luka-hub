/**
 * Local search in the seeded QA hub (ADR 0075 F29 and S06, audit 05 session 07). The audit typed
 * "headphones", a word only the Metronome thread's messages say, and got "No matching threads or
 * actions"; the empty search opened on review chains, with folder paths and developer commands.
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/local-search.mjs --widths 390,1280 --themes light,dark
 *
 * Checks recent work first, no developer commands or paths in the empty list, a message match with
 * its snippet, the jump to the marked passage, the open thread's actions first, synonyms, a title
 * match not repeated as a passage, the 400 ms pending line and a failed message search. Fetch is
 * slowed or failed in this browser only; the hub is untouched.
 */
const LIST = `(() => {
  const box = document.querySelector('[role="listbox"]');
  if (!box) return null;
  return {
    groups: [...box.querySelectorAll('[role="group"]')].map((g) => ({
      name: g.getAttribute("aria-label"),
      items: [...g.querySelectorAll('[role="option"]')].map((o) => ({ id: o.dataset.command, text: o.innerText.replace(/\\s+/g, " ").trim(), active: o.getAttribute("aria-selected") === "true" }))
    })),
    status: [...box.querySelectorAll('[role="status"]')].map((s) => s.innerText.trim()).join(" | ") || null
  };
})()`;

export default async function ({ page, width, theme, assert, shot }) {
  const openPalette = async () => {
    await page.evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", metaKey: true, bubbles: true }))`);
    await page.waitFor('[role="listbox"]', 5_000);
    await page.sleep(350);
  };
  const setQuery = async (text) => {
    await page.evaluate(`(() => {
      const input = document.querySelector('input[role="combobox"]');
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(text)});
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
  };
  const until = async (test, label, ms = 6_000) => {
    const end = Date.now() + ms;
    let last = null;
    while (Date.now() < end) {
      last = await page.evaluate(LIST);
      if (last && test(last)) return last;
      await page.sleep(80);
    }
    assert.fail(`${label}: ${JSON.stringify(last)}`);
  };
  const ids = (list) => list.groups.flatMap((g) => g.items.map((i) => i.id));
  const close = async () => {
    await page.press("Escape");
    await page.sleep(300);
  };

  await page.waitFor('[data-craft="home"]', 15_000).catch(() => undefined);
  await page.sleep(1200);

  // Empty: recent work first; no review chains, personas, ADR drafts, effect counters or paths.
  await openPalette();
  const empty = await until((l) => l.groups.length > 0, "empty list");
  assert.equal(empty.groups[0].name, "Recent", "an empty search starts with recent work");
  assert.ok(empty.groups[0].items.length >= 2, "recent threads listed");
  assert.ok(!empty.groups.some((g) => g.name === "Review chains"), "no review chains in the empty list");
  for (const dev of ["cap-adr", "cap-state", "annoying-effect", "sync-brain", "grok-safe-pack", "toggle-calm-ui"]) {
    assert.ok(!ids(empty).includes(dev), `${dev} kept out of the empty list`);
  }
  assert.ok(!ids(empty).some((id) => id.startsWith("persona-") || id.startsWith("chain-")), "no personas or chains");
  assert.ok(!JSON.stringify(empty).match(/\/var\/|\/tmp\/|~\//), "no folder paths");
  const placeholder = await page.evaluate(`document.querySelector('input[role="combobox"]').placeholder`);
  assert.equal(placeholder, "Search threads, messages and actions");
  await shot?.("empty-home");

  // A word only a message says.
  await setQuery("headphones");
  const found = await until((l) => ids(l).some((id) => id?.startsWith("passage-")), "message match");
  const passage = found.groups.find((g) => g.name === "In messages").items[0];
  assert.match(passage.text, /Metronome click sound/);
  assert.match(passage.text, /headphones/);
  assert.ok(passage.active, "the only result is selected, ready for Return");
  await shot?.("headphones");

  // Return opens the thread at the passage and marks it; the next tap clears the mark.
  await page.press("Enter");
  await page.waitFor("[data-search-hit]", 8_000);
  const mark = await page.evaluate(`(() => {
    const el = document.querySelector("[data-search-hit]");
    const r = el.getBoundingClientRect();
    return { text: el.textContent, inView: r.top >= 0 && r.bottom <= innerHeight, message: Boolean(el.closest("[data-message-id]")) };
  })()`);
  assert.match(mark.text, /headphones/i);
  assert.ok(mark.message && mark.inView, "marked passage is inside its message and on screen");
  await page.sleep(300);
  await shot?.("jumped");
  await page.evaluate(`window.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })), true`);
  assert.equal(await page.evaluate(`Boolean(document.querySelector("[data-search-hit]"))`), false, "a tap clears the mark");

  // In a thread its actions lead, under its name.
  await openPalette();
  const inThread = await until((l) => l.groups.length > 0, "thread list");
  assert.match(inThread.groups[0].name, /^In Metronome click sound/);
  assert.ok(!inThread.groups.find((g) => g.name === "Recent").items.some((i) => i.text.includes("Metronome click sound")), "Recent leaves out the open thread");
  await shot?.("empty-thread");

  // Words people use.
  await setQuery("diff");
  const diff = await until((l) => ids(l).length > 0, "diff");
  assert.equal(ids(diff)[0], "diff-drawer", "diff finds Review changes");
  // A title match is not repeated as a passage.
  await setQuery("metronome");
  const metro = await until((l) => l.groups.some((g) => g.name === "Threads"), "metronome");
  await page.sleep(500);
  const after = await page.evaluate(LIST);
  const metroThread = metro.groups.find((g) => g.name === "Threads").items.find((i) => i.text.includes("Metronome click sound"));
  assert.ok(metroThread, "title match");
  assert.ok(!(after.groups.find((g) => g.name === "In messages")?.items ?? []).some((i) => i.text.includes("Metronome click sound")), "not twice");
  await close();

  // Slow and failed message search, in this browser only.
  await page.evaluate(`(() => {
    const real = window.fetch;
    window.__realFetch = real;
    window.fetch = (input, init) => String(input).includes("/api/search/messages")
      ? (window.__searchFails ? Promise.reject(new TypeError("offline")) : new Promise((r) => setTimeout(r, 1500)).then(() => real(input, init)))
      : real(input, init);
    return true;
  })()`);
  await openPalette();
  await setQuery("headphones");
  await until((l) => (l.status ?? "").includes("Searching messages"), "pending line at 400 ms", 1_400);
  await until((l) => ids(l).some((id) => id?.startsWith("passage-")) && !l.status, "late passages appended", 4_000);
  // Late passages land below the selection and never move it.
  await setQuery("the");
  const early = await until((l) => ids(l).length >= 3, "titles and actions first");
  await page.press("ArrowDown");
  await page.press("ArrowDown");
  const picked = (await page.evaluate(LIST)).groups.flatMap((g) => g.items).find((i) => i.active);
  assert.equal(picked.id, ids(early)[2], "ArrowDown twice selects the third row");
  const late = await until((l) => ids(l).some((id) => id?.startsWith("passage-")), "late passages", 4_000);
  assert.equal(late.groups.flatMap((g) => g.items).find((i) => i.active).id, picked.id, "selection kept");
  assert.equal(late.groups.at(-1).name, "In messages", "passages appended last");
  await page.evaluate(`(window.__searchFails = true, true)`);
  await setQuery("rimshot zebra");
  const failed = await until((l) => (l.status ?? "").includes("couldn"), "failed message search");
  assert.match(failed.status, /Titles and actions still work/);
  await shot?.("failed");
  await page.evaluate(`(window.fetch = window.__realFetch, window.__searchFails = false, true)`);
  await page.clickText("Try again");
  await until((l) => !l.status || l.status.includes("No matching"), "retry clears the failure");
  await close();

  if (width < 700) {
    // Phone landscape: the sheet keeps its search field and results.
    await page.setViewport({ width: 844, height: 390, mobile: true, scale: 2 });
    await page.sleep(400);
    await openPalette();
    await setQuery("headphones");
    await until((l) => ids(l).some((id) => id?.startsWith("passage-")), "landscape match");
    await shot?.("headphones-landscape");
    await close();
  }
  void theme;
}
