/* global console */
/**
 * Row actions and project history in the dock (ADR 0079 decisions 5 and 7), on the default
 * sample: Rhythm with a pinned thread, an archived one and words that only its messages hold.
 *
 *   node ops/qa/shots.mjs --route / --script ops/qa/scripts/dock-actions.mjs --widths 1440 --themes dark,light
 *
 * In light and dark: "Find older · N" reads with one plain space after "·", the row's gap never in
 * the words, and its accessible name stays "Find older · N in Rhythm".
 *
 * Controls (dark):
 *   - hover shows Pin, Archive and More where the age was; the title truncates, the row keeps 34 px
 *   - on a waiting row they stand before Reply, clear of it
 *   - keyboard focus on a row shows them too
 *   - Archive with Undo: the pinned row comes back pinned, in the same place, above a newer pin
 *   - Archive from the keyboard moves the focus to the next row
 *   - Find older opens Rhythm's history focused; a word only in a message finds its thread with
 *     the passage; archived threads are there; fast typing settles on the last words; Esc goes back
 *     to the same list, folds and focus, with no fold replayed; a result opens its thread; ⌘K
 *     still searches everything
 */
const row = (title) => `[...document.querySelectorAll('aside [data-craft="sidebar-row"][data-state]')].find((r) => r.querySelector("[data-full-title]")?.dataset.fullTitle === ${JSON.stringify(title)})`;

export default async function ({ page, width, theme, assert, control, shot }) {
  if (width < 900) return;
  const until = async (what, js, ms = 10_000) => {
    const by = Date.now() + ms;
    for (;;) {
      const v = await page.evaluate(js);
      if (v) return v;
      assert.ok(Date.now() < by, `waited for ${what}`);
      await page.sleep(100);
    }
  };
  const center = (js) => page.evaluate(`(() => { const el = ${js}; if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  const click = async (js) => {
    const r = await center(js);
    assert.ok(r, `${js.slice(0, 80)} is there`);
    await page.mouseDown(r.x, r.y);
    await page.mouseUp(r.x, r.y);
  };

  await page.waitFor('aside [data-project-toggle="qa-rhythm"]', 10_000);
  if (await page.evaluate(`document.querySelector('[data-project-toggle="qa-rhythm"]').getAttribute("aria-expanded") !== "true"`)) {
    await click(`document.querySelector('[data-project-toggle="qa-rhythm"]')`);
  }
  await until("rows", `Boolean(${row("Metronome click sound")})`);

  await control(`${theme}: Find older reads with one plain space after "·"`, async () => {
    const g = await page.evaluate(`(() => {
      const b = document.querySelector('[data-calm-project="qa-rhythm"] [data-find-older]');
      const num = b.querySelector(".tabular-nums");
      const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let dot = null;
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.includes("·")) dot = n;
      const r = document.createRange();
      r.setStart(dot, dot.data.indexOf("·"));
      r.setEnd(dot, dot.data.indexOf("·") + 1);
      // One space in this row's own type: "· 0" less "·0", set where the words are.
      const probe = (text) => { const s = document.createElement("span"); s.style.cssText = "position:absolute;visibility:hidden;white-space:pre"; s.textContent = text;
        num.parentElement.append(s); const w = s.getBoundingClientRect().width; s.remove(); return w; };
      const box = b.getBoundingClientRect();
      return { gap: num.getBoundingClientRect().left - r.getBoundingClientRect().right, space: probe("· 0") - probe("·0"), name: b.getAttribute("aria-label"), text: b.textContent,
        rect: { x: Math.round(box.left), y: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) } };
    })()`);
    console.log(`    Find older: gap ${g.gap.toFixed(2)} px after "·", one space is ${g.space.toFixed(2)} px; ${JSON.stringify(g.rect)}`);
    assert.ok(Math.abs(g.gap - g.space) <= 1, `one space after "·": ${g.gap.toFixed(2)} px against ${g.space.toFixed(2)} px`);
    assert.match(g.text, /^Find older · \d+$/);
    assert.match(g.name ?? "", /^Find older · \d+ in Rhythm$/);
    await shot?.("find-older");
  });
  if (theme !== "dark") return;

  await control("hover shows Pin, Archive and More; the title gives up the room", async () => {
    const target = row("Lesson plan for week two");
    const before = await page.evaluate(`Math.round(${target}.getBoundingClientRect().height)`);
    const r = await center(target);
    await page.hover(r.x, r.y);
    await page.sleep(250);
    const g = await page.evaluate(`(() => {
      const row = ${target}; const actions = row.querySelector("[data-row-actions]"); const title = row.querySelector("[data-row-label]") ?? row.querySelector("[data-full-title] span:not(.sr-only)");
      return { h: Math.round(row.getBoundingClientRect().height), shown: getComputedStyle(actions).opacity, labels: [...actions.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")),
        clear: title.getBoundingClientRect().right <= actions.getBoundingClientRect().left + 1 };
    })()`);
    await shot?.("row-hover");
    assert.equal(g.h, before);
    assert.equal(g.shown, "1");
    assert.deepEqual(g.labels, ["Pin Lesson plan for week two", "Archive Lesson plan for week two", "Actions for thread Lesson plan for week two"]);
    assert.equal(g.clear, true, "the title ends before the actions");
    await page.hover(1200, 600);
  });

  await control("on a waiting row the actions stand clear of Reply", async () => {
    await until("a Reply row", `Boolean(document.querySelector('aside [data-calm-project="qa-rhythm"] [data-row-reply]'))`);
    const at = await center(`document.querySelector('aside [data-calm-project="qa-rhythm"] [data-row-reply]').closest('[data-craft="sidebar-row"]').querySelector("[data-full-title]")`);
    await page.hover(at.x, at.y);
    await page.sleep(250);
    const g = await page.evaluate(`(() => {
      const row = document.querySelector('aside [data-calm-project="qa-rhythm"] [data-row-reply]').closest('[data-craft="sidebar-row"]');
      const box = (el) => el.getBoundingClientRect();
      return { reply: box(row.querySelector("[data-row-reply]")).left, actions: box(row.querySelector("[data-row-actions]")).right, start: box(row.querySelector("[data-row-actions]")).left,
        title: box(row.querySelector("[data-row-label]")).right, shown: getComputedStyle(row.querySelector("[data-row-actions]")).opacity };
    })()`);
    assert.equal(g.shown, "1");
    assert.ok(g.actions <= g.reply, `actions end at ${g.actions}, Reply starts at ${g.reply}`);
    assert.ok(g.title <= g.start + 1, "the title ends before the actions");
    await page.hover(1200, 600);
  });

  await control("keyboard focus shows the actions too", async () => {
    await page.evaluate(`(() => { ${row("Lesson plan for week two")}.querySelector("[data-full-title]").focus(); return true; })()`);
    await page.press("Tab");
    const r = await page.evaluate(`({ label: document.activeElement?.getAttribute("aria-label"), shown: getComputedStyle(${row("Lesson plan for week two")}.querySelector("[data-row-actions]")).opacity })`);
    assert.deepEqual(r, { label: "Pin Lesson plan for week two", shown: "1" });
  });

  await control("Archive, then Undo: the pinned row comes back pinned, in its place", async () => {
    const order = () => page.evaluate(`[...document.querySelectorAll('aside [data-calm-project="qa-rhythm"] [data-full-title]')].map((b) => b.dataset.fullTitle)`);
    // A second, newer pin: Undo must put the first one back above it, not below.
    const pinToggle = async (title) => {
      const p = await center(row(title));
      await page.hover(p.x, p.y);
      await page.sleep(200);
      await click(`${row(title)}.querySelector("[data-row-pin]")`);
      // The list holds its order while the pointer or the focus is in it.
      await page.hover(1200, 600);
      await page.evaluate(`(() => { document.activeElement?.blur(); return true; })()`);
    };
    await pinToggle("Lesson plan for week two");
    await until("two pins", `(() => { const t = [...document.querySelectorAll('aside [data-calm-project="qa-rhythm"] [data-full-title]')].map((b) => b.dataset.fullTitle); return t[1] === "Lesson plan for week two"; })()`);
    const before = await order();
    assert.equal(before[0], "Release checklist");
    const r = await center(row("Release checklist"));
    await page.hover(r.x, r.y);
    await page.sleep(200);
    await click(`${row("Release checklist")}.querySelector("[data-row-archive]")`);
    await until("archived", `!${row("Release checklist")}`);
    await until("Undo", `Boolean(document.querySelector("[data-toast-action]"))`);
    await click(`document.querySelector("[data-toast-action]")`);
    await until("back", `Boolean(${row("Release checklist")})`);
    await page.sleep(800);
    assert.deepEqual(await order(), before);
    const pinned = await page.evaluate(`(async () => { const l = await (await fetch("/api/threads")).json(); const t = (l.threads ?? l).find((x) => x.title === "Release checklist"); return { pinned: Boolean(t.pinnedAt), archived: Boolean(t.archivedAt) }; })()`);
    assert.deepEqual(pinned, { pinned: true, archived: false });
    await pinToggle("Lesson plan for week two");
    await until("one pin again", `![...${row("Lesson plan for week two")}.querySelectorAll(".sr-only")].some((s) => s.textContent.includes("Pinned"))`);
    await page.hover(1200, 600);
  });

  await control("Archive from the keyboard leaves the focus on the next row", async () => {
    const titles = await page.evaluate(`[...document.querySelectorAll('aside [data-calm-project="qa-rhythm"] [data-full-title]')].map((b) => b.dataset.fullTitle)`);
    const at = titles.indexOf("Lesson plan for week two");
    await page.evaluate(`(() => { ${row("Lesson plan for week two")}.querySelector("[data-row-archive]").focus(); return true; })()`);
    await page.press("Enter");
    await until("archived", `!${row("Lesson plan for week two")}`);
    const focus = await page.evaluate(`document.activeElement?.dataset.fullTitle ?? document.activeElement?.outerHTML.slice(0, 80)`);
    assert.equal(focus, titles[at + 1]);
    await until("Undo", `Boolean(document.querySelector("[data-toast-action]"))`);
    await click(`document.querySelector("[data-toast-action]")`);
    await until("back", `Boolean(${row("Lesson plan for week two")})`);
    await page.evaluate(`(() => { document.activeElement?.blur(); return true; })()`);
  });

  const scrollTop = await page.evaluate(`document.querySelector("aside .thin-scroll")?.scrollTop ?? 0`);
  await control("Find older opens the project's history, focused, archived threads there", async () => {
    const label = await page.evaluate(`document.querySelector('[data-calm-project="qa-rhythm"] [data-find-older]')?.textContent`);
    assert.match(label ?? "", /^Find older · \d+$/);
    await click(`document.querySelector('[data-calm-project="qa-rhythm"] [data-find-older]')`);
    await until("history", `document.activeElement?.closest("[data-project-history]") !== null && document.activeElement?.type === "search"`);
    const r = await page.evaluate(`({ heading: document.querySelector("[data-project-history] h2").textContent, results: [...document.querySelectorAll("[data-history-result]")].map((b) => b.innerText.split("\\n")[0]) })`);
    assert.equal(r.heading, "Rhythm · History");
    assert.ok(r.results.includes("Old tempo experiments"), JSON.stringify(r.results));
  });

  await control("a word only in a message finds its thread, with the passage", async () => {
    await page.type('[data-project-history] input[type="search"]', "headphones");
    await until("a hit", `[...document.querySelectorAll("[data-history-result]")].some((b) => b.querySelector("[data-history-snippet] mark"))`);
    const hits = await page.evaluate(`[...document.querySelectorAll("[data-history-result]")].map((b) => ({ title: b.innerText.split("\\n")[0], mark: b.querySelector("mark")?.textContent }))`);
    assert.deepEqual(hits, [{ title: "Metronome click sound", mark: "headphones" }]);
    await shot?.("history-hit");
  });

  await control("fast typing settles on the last words; nothing found says so", async () => {
    await page.evaluate(`(() => { const f = document.querySelector('[data-project-history] input[type="search"]'); f.select(); return true; })()`);
    for (const ch of "zzqx") await page.press(ch);
    await until("empty", `document.querySelector("[data-project-history]").textContent.includes("No matches")`);
    await page.evaluate(`(() => { document.querySelector('[data-project-history] input[type="search"]').select(); return true; })()`);
    for (const ch of "tempo") await page.press(ch);
    try {
      await until("tempo", `[...document.querySelectorAll("[data-history-result]")].some((b) => b.innerText.startsWith("Old tempo experiments"))`);
    } catch (err) {
      const why = await page.evaluate(`({ value: document.querySelector('[data-project-history] input')?.value, active: document.activeElement?.outerHTML.slice(0, 80), text: document.querySelector("[data-project-history]")?.innerText.slice(0, 300) })`);
      throw new Error(`${err.message}: ${JSON.stringify(why)}`);
    }
    await page.sleep(400);
    const titles = await page.evaluate(`[...document.querySelectorAll("[data-history-result]")].map((b) => b.innerText.split("\\n")[0])`);
    assert.ok(titles.includes("Old tempo experiments"), JSON.stringify(titles));
    assert.ok(!(await page.evaluate(`document.querySelector("[data-project-history]").textContent.includes("No matches")`)));
  });

  await control("Esc goes back to the same list, folds and focus", async () => {
    await page.press("Escape");
    await until("list", `!document.querySelector("[data-project-history]")`);
    await page.sleep(100);
    const r = await page.evaluate(`({ focus: document.activeElement?.hasAttribute("data-find-older"), open: document.querySelector('[data-project-toggle="qa-rhythm"]').getAttribute("aria-expanded"), scroll: document.querySelector("aside .thin-scroll")?.scrollTop ?? 0 })`);
    assert.deepEqual(r, { focus: true, open: "true", scroll: scrollTop });
  });

  await control("back from the history, no fold replays", async () => {
    await click(`document.querySelector('[data-calm-project="qa-rhythm"] [data-find-older]')`);
    await until("history", `Boolean(document.querySelector("[data-project-history] input"))`);
    await page.sleep(300);
    // Esc, then two frames later: a hidden list shown again would restart its fold right there.
    const r = await page.evaluate(`new Promise((done) => {
      document.querySelector("[data-project-history] input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      requestAnimationFrame(() => requestAnimationFrame(() => done({ back: !document.querySelector("[data-project-history]"),
        folds: document.querySelector("aside").getAnimations({ subtree: true }).filter((a) => a.animationName === "dock-fold-in").length })));
    })`);
    assert.deepEqual(r, { back: true, folds: 0 });
  });

  await control("a result opens its thread; ⌘K still searches everything", async () => {
    await click(`document.querySelector('[data-calm-project="qa-rhythm"] [data-find-older]')`);
    await until("history", `Boolean(document.querySelector("[data-project-history] input"))`);
    await page.type('[data-project-history] input[type="search"]', "headphones");
    await until("hit", `Boolean(document.querySelector("[data-history-result] mark"))`);
    await click(`document.querySelector("[data-history-result]")`);
    await until("opened", `document.querySelector('aside [aria-current="page"]')?.closest("[data-craft='sidebar-row']")?.querySelector("[data-full-title]")?.dataset.fullTitle === "Metronome click sound"`);
    assert.equal(await page.evaluate(`Boolean(document.querySelector("[data-project-history]"))`), false);
    await page.press("Meta+k");
    await until("the palette", `Boolean(document.querySelector('input[aria-label="Search threads, messages and actions"]'))`, 5000);
    await page.press("Escape");
  });
}
