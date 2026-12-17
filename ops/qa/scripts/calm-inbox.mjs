// ADR 0067, 10f. Run via shots.mjs with --route / --widths 1200,1440,390 --themes dark,light.
export default async function ({ page, width, assert, control, shot }) {
  const queue = '[data-mac-inbox="queue"]';
  const row = "[data-inbox-entry]";
  const selected = () => page.evaluate(`document.querySelector('[data-inbox-entry][aria-current=true]')?.dataset.inboxEntry`);
  const active = () => page.evaluate("document.activeElement.dataset.inboxEntry");
  const text = () => page.evaluate('document.querySelector("[data-mac-inbox]")?.innerText');
  const toggle = (on) =>
    page.evaluate(`(localStorage.setItem("calmUi","${on ? 1 : 0}"),window.dispatchEvent(new Event("luka:calmUi")),true)`);
  const close = async () => {
    await page.press("Escape");
    await page.sleep(250);
    assert.equal(await text(), undefined);
  };
  const click = async (selector) => {
    await page.waitFor(selector, 5000);
    await page.evaluate(`(document.querySelector('${selector}').scrollIntoView({block:"nearest"}),true)`);
    await page.click(selector);
    await page.sleep(150);
  };
  const threads = () => page.evaluate('fetch("/api/threads").then(r=>r.json()).then(j=>j.threads)');
  await page.waitFor('[data-craft="home"]', 15000);
  await toggle(true);
  await page.sleep(500);
  // A phone-wide window draws the phone's Home (NavA), never the Mac queue.
  if (width < 900) {
    assert.equal(await page.evaluate(`!!document.querySelector('${queue}')`), false);
    // The kit's picture comes after this script: let Home settle first, never mid-load.
    await page.waitFor("[data-phone-home]", 15000);
    for (let i = 0; i < 100; i += 1) {
      const busy = await page.evaluate('[...document.querySelectorAll(".animate-spin")].some((e) => e.getClientRects().length) || /Loading/.test(document.body.innerText)');
      if (!busy) return;
      await page.sleep(200);
    }
    return assert.fail("phone Home did not settle");
  }
  const before = await threads();
  const question = before.find((t) => t.title === "Metronome click sound");
  const plan = before.find((t) => t.title === "Lesson plan for week two");
  const home = "[data-home-project]";
  await control("Launch, urgent work, preview, keyboard, memory and filters", async () => {
    await page.waitFor(home);
    // Delay the real watcher response. A later snapshot must leave the focused item alone.
    await page.evaluate(`(() => {
      const original = window.fetch;
      let release;
      const gate = new Promise(resolve => {release=resolve});
      window.releaseWatch = () => {release();window.fetch=original};
      window.fetch = async (...args) => {
        const result = await original(...args);
        if (String(args[0]).endsWith("/api/watch/status")) await gate;
        return result;
      };
      return true;
    })()`);
    await page.press("Meta+1");
    await page.waitFor(queue, 3000);
    await page.waitFor(row);
    await page.sleep(350);
    assert.match(await text(), /Needs you/);
    assert.match(await text(), /Failed/);
    assert.equal(await active(), await selected());
    await shot("inbox");
    const first = await selected();
    await page.press("j");
    assert.notEqual(await selected(), first);
    const second = await active();
    await page.evaluate("(window.releaseWatch(),true)");
    await page.sleep(250);
    assert.equal(await active(), second);
    assert.equal(await active(), await selected());
    await page.press("k");
    assert.equal(await selected(), first);
    await page.press("Tab");
    assert.ok(await page.evaluate('!!document.activeElement.closest("[aria-label=Preview]")'));
    for (const f of ["followUp", "reviews", "autoRuns", "all"]) {
      await click('[data-inbox-filter="' + f + '"]');
      assert.ok(await page.evaluate(`document.querySelector('[data-inbox-filter="${f}"]').ariaPressed==="true"`));
    }
    // ADR 0075 F24: the queue holds work and fresh reports; the tools are one row at its end.
    for (const id of ["ci", "health", "usage", "jobs", "digest", "tidy", "update"]) assert.equal(await page.evaluate(`!!document.querySelector('[data-inbox-entry="${id}"]')`), false, id);
    await click('[data-inbox-entry="tools"]');
    assert.equal(await selected(), "tools");
    await shot("tools");
    for (const id of ["ci", "health", "usage", "jobs", "digest", "tidy", "update"]) {
      await click('[data-tool="' + id + '"]');
      assert.ok(await page.evaluate('document.querySelector("[aria-label=Preview]").innerText.length>30'), id);
      await click("[data-tools-back]");
    }
    await close();
    await click('[aria-keyshortcuts="Meta+1"]');
    assert.equal(await selected(), "tools");
    await close();
    assert.equal(await page.evaluate('document.activeElement.getAttribute("aria-keyshortcuts")'), "Meta+1");
  });
  await control("Project chooser and file map leave the destination and thread count alone", async () => {
    const destination = await page.evaluate('document.querySelector("[data-home-project]").innerText');
    await click(home);
    await shot("actions");
    await click('[data-plus-row="projects"]');
    await click('[data-project-choice="' + question.workspaceId + '"]');
    await page.waitFor("[data-mac-inbox]");
    await page.sleep(200);
    assert.match(await text(), /File map/);
    await shot("projects");
    await click("[data-edit-map]");
    await page.waitFor("[data-mac-inbox] form");
    await shot("file-map");
    await close();
    assert.equal(await page.evaluate('document.querySelector("[data-home-project]").innerText'), destination);
    assert.equal((await threads()).length, before.length);
    for (const id of ["register", "start", "brain", "push", "pull", "sync"]) {
      await click(home);
      await click('[data-plus-row="' + id + '"]');
      await page.waitFor("[data-mac-inbox]");
      assert.ok((await text()).length > 15);
      if (id === "push") assert.doesNotMatch(await text(), /Confirm push/);
      await close();
    }
  });
  const opened = async (id) => {
    await page.waitFor('[data-review-thread="' + id + '"]', 12000);
    await page.sleep(350);
  };
  await control("Enter, New, ordinary restore, notification priority, missing target and rollback", async () => {
    await page.press("Meta+1");
    await click('[data-inbox-entry="thread:' + question.id + '"]');
    await page.press("Enter");
    await opened(question.id);
    await page.press("Meta+n");
    await page.waitFor(home);
    assert.match(await page.evaluate('document.querySelector("[data-home-project]").innerText'), /Rhythm/);
    await page.evaluate("(location.reload(),true)");
    await opened(question.id);
    await page.evaluate(`(location.search="?thread=${plan.id}",true)`);
    await opened(plan.id);
    await page.evaluate('(window.__lukaDeepLink("lukahub://thread/' + question.id + '"),true)');
    await opened(question.id);
    await page.evaluate('(location.search="?thread=missing-qa",true)');
    await page.waitFor(home, 15000);
    assert.match(await page.evaluate("document.body.innerText"), /thread is unavailable/);
    assert.equal((await threads()).length, before.length);
    await toggle(false);
    await page.waitFor('[data-craft="home"]');
    assert.equal(await page.evaluate('!!document.querySelector("[data-home=b]")'), false);
  });
}
