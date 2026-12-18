/**
 * The dock's rows, project + and folds in a real hub (ADR 0079 decisions 1, 2 and 6).
 *
 *   node ops/qa/shots.mjs --script ops/qa/scripts/dock-rows.mjs --route / --widths 1440 --themes dark --calm-fixture active
 *
 * + on a folded project opens its own draft and makes nothing; Esc goes back to the thread, its
 * place and the +; each project keeps its own unsent words; a second New keeps the way back. A
 * pause on a row shows its full title, a pass over it does not, and keyboard focus does too. A
 * question in a folded project names itself on the project's row and never opens it.
 */
const COMPOSER = 'textarea[aria-label="Message"]';

export default async function ({ page, width, base, assert, control }) {
  if (width < 1024) return;
  const api = (path) => page.evaluate(`fetch(${JSON.stringify(path)}).then((r) => r.json())`);
  const threadCount = async () => (await api("/api/threads")).threads.length;
  const until = async (expression, what, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(expression))) {
      assert.ok(Date.now() < end, what);
      await page.sleep(80);
    }
  };
  const centre = (selector) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const focused = () => page.evaluate(`document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName`);
  /** The open thread's row is the current page. */
  const isOpen = (name) => `document.querySelector('aside [data-full-title=${JSON.stringify(name)}]')?.getAttribute("aria-current") === "page"`;
  const PROJECT = { "Tap tempo": "qa-rhythm", "Practice streaks on the home screen": "qa-rhythm", "Session notes": "qa-studio", "Arrange a rehearsal": "qa-studio" };
  const openRow = async (name) => {
    const toggle = `aside [data-project-toggle="${PROJECT[name]}"]`;
    if (await page.evaluate(`document.querySelector(${JSON.stringify(toggle)}).getAttribute("aria-expanded") === "false"`)) {
      await page.evaluate(`document.querySelector(${JSON.stringify(toggle)}).click()`);
      await until(`Boolean(document.querySelector('aside [data-full-title=${JSON.stringify(name)}]'))`, `${name} shows`);
    }
    await page.evaluate(`[...document.querySelectorAll('aside [data-full-title]')].find((b) => b.dataset.fullTitle === ${JSON.stringify(name)}).click()`);
    await until(isOpen(name), `${name} opens`);
  };
  const projectLabel = (id) => page.evaluate(`document.querySelector('aside [data-project-toggle="${id}"]').getAttribute("aria-label")`);

  await page.goto(`${base}/`);
  await page.evaluate(`(localStorage.removeItem("luka_hub_sidebar_open_projects"), localStorage.removeItem("luka-hub-composer-drafts-v1"), true)`);
  await page.goto(`${base}/`);
  await page.waitFor('aside [data-project-toggle="qa-studio"]', 15_000);
  await openRow("Tap tempo");

  await control("a question in a folded project names itself on its row and never opens it", async () => {
    await openRow("Tap tempo");
    assert.equal(await projectLabel("qa-studio"), "Open Studio");
    await page.evaluate(`(localStorage.removeItem("luka_hub_sidebar_open_projects"), true)`);
    // Open a Studio thread with nothing chosen: Rhythm, which waits on Luka, stays as it is.
    await page.evaluate(`document.querySelector('aside [data-project-toggle="qa-studio"]').click()`);
    await until(`Boolean(document.querySelector('aside [data-full-title="Session notes"]'))`, "Studio opens on a click");
    await openRow("Session notes");
    await page.evaluate(`document.querySelector('aside [data-project-toggle="qa-rhythm"]').click()`);
    await until(`document.querySelector('aside [data-project-toggle="qa-rhythm"]').getAttribute("aria-label").startsWith("Open Rhythm")`, "Rhythm folds");
    assert.match(await projectLabel("qa-rhythm"), /^Open Rhythm, Needs you/);
    await page.sleep(2500);
    assert.match(await projectLabel("qa-rhythm"), /^Open Rhythm, Needs you/, "a poll did not open it");
    await page.evaluate(`document.querySelector('aside [data-project-toggle="qa-rhythm"]').click()`);
    await until(`Boolean(document.querySelector('aside [data-full-title="Tap tempo"]'))`, "Rhythm opens again");
    await openRow("Tap tempo");
  });

  await control("+ on a folded project opens its own draft, names it and makes nothing", async () => {
    await page.evaluate(`document.querySelector('aside [data-project-toggle="qa-studio"]').click()`);
    await until(`document.querySelector('aside [data-project-toggle="qa-studio"]').getAttribute("aria-expanded") === "false"`, "Studio folds");
    const before = await threadCount();
    await page.click('aside [aria-label="New thread in Studio"]');
    await until(`document.activeElement?.matches(${JSON.stringify(COMPOSER)})`, "the message box takes the focus");
    assert.ok(await page.evaluate(`Boolean(document.querySelector('aside [data-draft-row="qa-studio"]'))`), "the draft row names Studio");
    assert.equal(await page.evaluate(`document.querySelector('aside [data-project-toggle="qa-studio"]').getAttribute("aria-expanded")`), "false", "Studio stays folded");
    assert.equal(await page.evaluate(`document.querySelector('aside [data-project-toggle="qa-rhythm"]').getAttribute("aria-expanded")`), "true", "Rhythm stays open");
    assert.equal(await threadCount(), before, "no thread is made before a send");
    await page.type(COMPOSER, "Plan the rehearsal");
  });

  await control("Esc goes back to the thread and gives the + its focus back", async () => {
    await page.press("Escape");
    await until(isOpen("Tap tempo"), "back in Tap tempo");
    await page.sleep(200);
    assert.equal(await focused(), "New thread in Studio");
    assert.ok(!(await page.evaluate(`Boolean(document.querySelector('aside [data-draft-row]'))`)), "the draft row goes");
  });

  await control("each project keeps its own unsent words, and a second New keeps the way back", async () => {
    await page.click('aside [aria-label="New thread in Studio"]');
    await until(`document.querySelector(${JSON.stringify(COMPOSER)})?.value === "Plan the rehearsal"`, "Studio's words come back");
    await page.click('aside [aria-label="New thread in Rhythm"]');
    await until(`document.querySelector(${JSON.stringify(COMPOSER)})?.value === "" && Boolean(document.querySelector('aside [data-draft-row="qa-rhythm"]'))`, "Rhythm's own draft is empty");
    await page.press("Escape");
    await until(isOpen("Tap tempo"), "still back to Tap tempo");
  });

  await control("a menu open in a draft takes Esc first", async () => {
    await page.click('aside [aria-label="New thread in Rhythm"]');
    await until(`Boolean(document.querySelector('aside [data-draft-row="qa-rhythm"]'))`, "draft open");
    await page.evaluate(`document.querySelector('aside [data-project-row="qa-rhythm"]').dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))`);
    await page.click('aside [aria-label="Actions for project Rhythm"]');
    await until(`Boolean(document.querySelector('[role="menu"]'))`, "menu opens");
    await page.press("Escape");
    await page.sleep(250);
    assert.ok(await page.evaluate(`Boolean(document.querySelector('aside [data-draft-row="qa-rhythm"]'))`), "Esc closed the menu, not the draft");
    await page.press("Escape");
    await until(isOpen("Tap tempo"), "a second Esc goes back");
  });

  await control("a pause on a row shows its full title; a pass over it does not", async () => {
    const row = await centre('aside [data-full-title="Session notes"]').catch(() => null)
      ?? (await page.evaluate(`document.querySelector('aside [data-project-toggle="qa-studio"]').click()`), await page.sleep(300), await centre('aside [data-full-title="Session notes"]'));
    const away = await centre("main");
    await page.hover(away.x, away.y);
    await page.hover(row.x, row.y);
    await page.sleep(150);
    await page.hover(away.x, away.y);
    await page.sleep(500);
    assert.ok(!(await page.evaluate(`Boolean(document.querySelector("[data-thread-peek]"))`)), "a pass shows nothing");
    await page.hover(row.x, row.y);
    await until(`Boolean(document.querySelector("[data-thread-peek]"))`, "a pause shows the preview", 2000);
    assert.match(await page.evaluate(`document.querySelector("[data-thread-peek]").innerText`), /Session notes/);
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector("[data-thread-peek]")).pointerEvents`), "none");
    await page.hover(away.x, away.y);
    await until(`!document.querySelector("[data-thread-peek]")`, "leaving hides it", 2000);
  });

  await control("keyboard focus on a row shows its preview", async () => {
    await page.evaluate(`document.querySelector('aside [data-full-title="Tap tempo"]').focus()`);
    // The waiting thread is first in Rhythm, so it is one row up.
    await page.press("ArrowUp");
    await until(`document.activeElement?.dataset.fullTitle === "Practice streaks on the home screen"`, "the arrow moves the focus");
    await until(`document.querySelector("[data-thread-peek]")?.innerText.includes("Allow a rest day?")`, "focus shows the preview with the question", 2000);
    await page.press("Escape");
  });
}
