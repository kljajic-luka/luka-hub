/**
 * The dock's width and strip (ADR 0079 decision 8), on the Calm sample with a question waiting:
 *
 *   node ops/qa/shots.mjs --route / --calm-fixture active --script ops/qa/scripts/dock-width.mjs --widths 1440 --themes dark
 *
 * Controls:
 *   - a first visit opens the dock at 350 px; a drag stops at 270 and 460 and is remembered
 *   - a double-click on the divider resets to 350; ← and → move it 8 px
 *   - collapsed, the strip is 48 px with Expand, New and Reply; hovering it never widens it
 *   - Reply on the strip opens the panel just beside it, the thread on screen kept
 *   - motion: a preview waits 340 to 380 ms, panels settle 4 px in 150 to 165 ms, a fold turns
 *     in about 190 ms, hover answers in about 120 ms; with Reduce Motion the panel just appears
 *   - a project opened by hand folds in once (dock-actions.mjs checks the way back from history)
 */
export default async function ({ page, width, theme, assert, control, shot }) {
  if (width < 900 || theme !== "dark") return;
  const until = async (what, js, ms = 8000) => {
    const by = Date.now() + ms;
    for (;;) {
      const v = await page.evaluate(js);
      if (v) return v;
      assert.ok(Date.now() < by, `waited for ${what}`);
      await page.sleep(80);
    }
  };
  const dock = () => page.evaluate(`Math.round(document.querySelector("aside").getBoundingClientRect().width)`);
  const handle = () => page.evaluate(`(() => { const b = document.querySelector('[data-craft="sidebar-resize"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  await page.waitFor('aside [data-project-toggle="qa-rhythm"]', 10_000);
  await page.sleep(600);

  await control("a first visit opens the dock at 350 px; drags stop at 270 and 460, remembered", async () => {
    assert.equal(await dock(), 350);
    for (const [dx, want] of [[-400, 270], [600, 460]]) {
      const h = await handle();
      await page.drag(h, { x: Math.max(1, h.x + dx), y: h.y });
      await page.sleep(500);
      assert.equal(await dock(), want);
      assert.equal(await page.evaluate(`localStorage.getItem("luka_hub_sidebar_width")`), String(want));
    }
  });

  await control("double-click resets to 350; arrows move 8 px", async () => {
    await page.evaluate(`(() => { document.querySelector('[data-craft="sidebar-resize"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); return true; })()`);
    await page.sleep(500);
    assert.equal(await dock(), 350);
    await page.evaluate(`(() => { document.querySelector('[data-craft="sidebar-resize"]').focus(); return true; })()`);
    await page.press("ArrowLeft");
    await page.sleep(400);
    assert.equal(await dock(), 342);
    await page.press("ArrowRight");
    await page.press("ArrowRight");
    await page.sleep(400);
    assert.equal(await dock(), 358);
    assert.equal(await page.evaluate(`document.querySelector('[data-craft="sidebar-resize"]').getAttribute("aria-valuenow")`), "358");
  });

  await control("motion tokens: preview delay, settle, fold and hover", async () => {
    const t = await page.evaluate(`(() => { const s = getComputedStyle(document.documentElement); const ms = (n) => { const v = s.getPropertyValue(n).trim(); return v.endsWith("ms") ? parseFloat(v) : v.endsWith("s") ? parseFloat(v) * 1000 : parseFloat(v); }; return { intent: ms("--delay-intent"), settle: ms("--dur-settle"), shift: ms("--settle-shift"), fold: ms("--dur-fold"), hover: ms("--dur-hover") }; })()`);
    assert.ok(t.intent >= 340 && t.intent <= 380, JSON.stringify(t));
    assert.ok(t.settle >= 150 && t.settle <= 165, JSON.stringify(t));
    assert.ok(t.shift >= 4 && t.shift <= 5, JSON.stringify(t));
    assert.ok(Math.abs(t.fold - 190) <= 10, JSON.stringify(t));
    assert.ok(Math.abs(t.hover - 120) <= 10, JSON.stringify(t));
  });

  await control("a project opened by hand folds in, once", async () => {
    const toggle = `document.querySelector('aside [data-project-toggle="qa-rhythm"]')`;
    const running = `document.querySelector('aside [data-calm-project="qa-rhythm"]').getAnimations({ subtree: true }).filter((a) => a.animationName === "dock-fold-in").length`;
    if (await page.evaluate(`${toggle}.getAttribute("aria-expanded") === "true"`)) {
      await page.evaluate(`(() => { ${toggle}.click(); return true; })()`);
      await until("folded", `${toggle}.getAttribute("aria-expanded") === "false"`);
    }
    await page.evaluate(`(() => { ${toggle}.click(); return true; })()`);
    await until("open", `${toggle}.getAttribute("aria-expanded") === "true"`);
    assert.equal(await page.evaluate(running), 1, "the opened rows fold in");
    await page.sleep(400);
    assert.equal(await page.evaluate(`document.querySelectorAll("aside .dock-fold-in").length`), 0, "the class leaves when the fold ends");
  });

  await control("collapsed: a 48 px strip with Expand, New and Reply that hover never widens", async () => {
    await page.press("Meta+b");
    await until("the strip", `Math.round(document.querySelector("aside").getBoundingClientRect().width) === 48`, 4000);
    const strip = await page.evaluate(`[...document.querySelectorAll("aside button")].filter((b) => b.getBoundingClientRect().width > 2).map((b) => b.getAttribute("aria-label"))`);
    assert.ok(strip.includes("Expand sidebar (⌘B)"), JSON.stringify(strip));
    assert.ok(strip.includes("New thread"), JSON.stringify(strip));
    assert.ok(strip.some((l) => /^Reply to Practice streaks on the home screen in Rhythm$/.test(l ?? "")), JSON.stringify(strip));
    await page.hover(24, 300);
    await page.sleep(500);
    assert.equal(await dock(), 48);
    await shot?.("strip");
  });

  await control("Reply on the strip opens the panel beside it, the thread on screen kept", async () => {
    const before = await page.evaluate(`document.title`);
    const r = await page.evaluate(`(() => { const b = document.querySelector("[data-rail-reply]").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await page.mouseDown(r.x, r.y);
    await page.mouseUp(r.x, r.y);
    await until("the panel", `Boolean(document.querySelector("[data-reply-panel] [data-option]"))`);
    await page.sleep(300);
    const left = await page.evaluate(`Math.round(document.querySelector("[data-reply-panel]").getBoundingClientRect().left)`);
    assert.equal(left, 58);
    assert.equal(await page.evaluate(`document.title`), before);
    await shot?.("strip-reply");
    await page.press("Escape");
    await until("closed", `!document.querySelector("[data-reply-panel]")`);
  });

  await control("Reduce Motion: the panel appears without its settle", async () => {
    await page.setMedia({ theme, reducedMotion: true });
    await page.sleep(200);
    const r = await page.evaluate(`(() => { const b = document.querySelector("[data-rail-reply]").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await page.mouseDown(r.x, r.y);
    await page.mouseUp(r.x, r.y);
    await until("the panel", `Boolean(document.querySelector("[data-reply-panel]"))`);
    const anim = await page.evaluate(`document.querySelector("[data-reply-panel]").getAnimations().length`);
    assert.equal(anim, 0);
    await page.press("Escape");
    await page.setMedia({ theme, reducedMotion: false });
  });
}
