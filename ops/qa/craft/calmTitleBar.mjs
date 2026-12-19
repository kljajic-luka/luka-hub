import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { accessibilityIssues, settleSurface } from "./calm.mjs";
import { ENGINES_READY, clickDrawn, labelsIn, shots, textOf, withCalmPage, withHub } from "./calmPage.mjs";
import { titleBarSpot } from "./calmNative.mjs";
import { setDraft } from "../openThread.mjs";
import { waitInPage } from "../wait.mjs";

// ADR 0066 slice 04: the calm Mac title bar. Three controls at rest; what left the bar is in the
// title menu; a diff and a usage warning still show when there is one, and never stop a send.

const hours = (n) => new Date(Date.now() + n * 3_600_000).toISOString();
const usage = (five, week, over = {}) => ({
  observedAt: hours(0), status: "allowed", usingOverage: false,
  windows: [{ window: "5h", usedFraction: five, resetsAt: hours(3) }, { window: "week", usedFraction: week, resetsAt: hours(72) }],
  ...over
});
/** [name, reading, the signal the pill must carry (null: no pill)] */
const USAGE = [
  ["five-79", usage(0.79, 0.35), null],
  ["five-80", usage(0.8, 0.35), "warn"],
  ["week-79", usage(0.22, 0.79), null],
  ["week-80", usage(0.22, 0.8), "warn"],
  ["exhausted", usage(1, 0.61, { status: "rejected" }), "exhausted"],
  ["stale", { ...usage(0.2, 0.3), observedAt: hours(-25), windows: [{ window: "5h", usedFraction: 0.2, resetsAt: hours(-20) }, { window: "week", usedFraction: 0.3, resetsAt: hours(72) }] }, "stale"]
];

const READY = ['[data-craft="title-menu"]', "header [data-usage-anchor], header [data-usage-pill]"];
const MENU = '[role="menu"][aria-label="Thread menu"]';
const item = (name) => `${MENU} [data-menu-item="${name}"]`;

/** This check's own words for the shared actions. */
const on = (page) => ({
  click: (selector) => clickDrawn(page, selector),
  header: () => labelsIn(page, "header"),
  text: (selector) => textOf(page, selector),
  openMenu: async () => {
    if (!(await page.evaluate(`Boolean(document.querySelector('${MENU}'))`))) await clickDrawn(page, '[data-craft="title-menu"]');
    await page.waitFor(MENU);
    await page.sleep(180);
  }
});

export async function titleBar(browser, scratch, out) {
  fs.mkdirSync(scratch, { recursive: true });
  const shot = shots(out, "title-bar");
  const notes = [];

  // ---- at rest, and every moved action ----
  await withHub(path.join(scratch, "idle"), { calmFixture: "idle" }, async (hub) => {
    for (const theme of ["dark", "light"]) {
      await withCalmPage(browser, hub.base, { name: theme, shot, theme, ready: READY }, async (page) => {
        const { click, header, openMenu, text } = on(page);
        const title = "Rhythm / Practice streaks on the home screen. Thread menu";
        // ADR 0075 F18: no idle update button; a ready update is news in the Inbox.
        assert.deepEqual(await header(), [title, "Show inspector"], `${theme}: the title bar at rest`);
        assert.deepEqual(await accessibilityIssues(page), [], `${theme}: at rest`);
        await shot(page, `idle-${theme}`);
        // Empty title bar between the two controls still moves the window (utils/windowDrag.ts).
        const drag = await page.evaluate(`(${titleBarSpot})(document)`);
        assert(drag.free && drag.width > 600, `${theme}: drag region ${JSON.stringify(drag)}`);

        await openMenu();
        const rows = await page.evaluate(`[...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].map((el) => el.dataset.menuItem)`);
        assert.deepEqual(rows, ["rename", "pin", "changes", "density"], `${theme}: menu rows`);
        assert.deepEqual(await accessibilityIssues(page), [], `${theme}: menu open`);
        await shot(page, `menu-${theme}`);
        if (theme === "light") return;

        // Keyboard: arrows and End move, a letter jumps, Esc gives the focus back.
        const focused = () => page.evaluate("document.activeElement?.dataset.menuItem ?? document.activeElement?.dataset.craft ?? document.activeElement?.tagName");
        assert.equal(await focused(), "rename");
        await page.press("ArrowDown");
        assert.equal(await focused(), "pin");
        await page.press("End");
        assert.equal(await focused(), "density");
        await page.press("ArrowDown");
        assert.equal(await focused(), "rename");
        await page.press("c");
        assert.equal(await focused(), "changes");
        await page.press("Escape");
        await page.sleep(250);
        assert.equal(await focused(), "title-menu", "Esc returns to the title");

        // Enter on the title opens it too.
        await page.press("Enter");
        await page.waitFor(item("density"));
        // Transcript density: the row cycles and stays open; ⌃O is the same command.
        assert.match(await text(item("density")), /Normal/);
        await click(item("density"));
        assert.match(await text(item("density")), /Verbose/);
        assert(await page.evaluate(`Boolean(document.querySelector('[role="menu"]'))`), "a setting keeps the menu open");
        await page.press("Escape");
        await page.sleep(200);
        await page.press("Control+o");
        await openMenu();
        assert.match(await text(item("density")), /Summary/, "⌃O cycles the same setting");
        await click(item("density"));
        assert.match(await text(item("density")), /Normal/);

        // Rename: Esc keeps the name, Enter saves it, the sidebar follows.
        await click(item("rename"));
        await page.waitFor('[data-craft="title-rename"]');
        assert.equal(await page.evaluate(`(() => { const f = document.querySelector('[data-craft="title-rename"]'); return document.activeElement === f && f.selectionEnd - f.selectionStart === f.value.length; })()`), true, "the name is selected");
        await page.type('[data-craft="title-rename"]', "Never saved");
        await page.press("Escape");
        await page.waitFor('[data-craft="title-menu"]');
        assert.match(await text('[data-craft="title-menu"]'), /Practice streaks on the home screen/);
        await openMenu();
        await click(item("rename"));
        await page.waitFor('[data-craft="title-rename"]');
        await page.evaluate(`(() => { const f = document.querySelector('[data-craft="title-rename"]'); f.select(); document.execCommand("insertText", false, "Streak rules"); return true; })()`);
        await shot(page, "rename-dark");
        await page.press("Enter");
        await page.waitFor('[data-craft="title-menu"]');
        await page.sleep(400);
        assert.match(await text('[data-craft="title-menu"]'), /Streak rules/);
        assert(await page.evaluate(`[...document.querySelectorAll('aside [data-craft="sidebar-row"]')].some((r) => r.innerText.includes("Streak rules"))`), "the sidebar shows the new name");
        assert.equal(await focused(), "title-menu", "focus is back on the title");

        // Pin and unpin.
        await openMenu();
        assert.match(await text(item("pin")), /^Pin thread/);
        await click(item("pin"));
        await page.sleep(400);
        await openMenu();
        assert.match(await text(item("pin")), /^Unpin thread/);
        await click(item("pin"));
        await page.sleep(300);

        // Global rows left the title menu. Search them in the real palette, then send
        // Return to its selected row, rather than invoking the command callback in a probe.
        const search = async (value, target) => {
          await page.press("Meta+k");
          await page.waitFor('[role="combobox"]');
          await page.type('[role="combobox"]', value);
          await page.waitFor(`[data-command="${target}"][aria-selected="true"]`);
          await page.press("Enter");
        };
        await search(">usage", "usage");
        await page.waitFor('[aria-label="Usage across accounts"]');
        assert.match(await text('[aria-label="Usage across accounts"]'), /22%/);
        await shot(page, "usage-on-demand-dark");
        await page.press("Escape");
        await page.sleep(250);
        await search(">this got in my way", "friction");
        await page.waitFor('.glance-card textarea[aria-label="What should be fixed?"]');
        assert.equal(await page.evaluate("document.activeElement?.getAttribute('aria-label')"), "What should be fixed?");
        await page.press("Escape");
        await page.sleep(250);
        await search(">auto-runs", "auto-runs");
        await page.waitFor(".glance-card");
        await page.press("Escape");
        await page.sleep(300);

        // The inspector button under a real click, and its shortcut.
        await click('header button[aria-pressed][aria-label="Show inspector"]');
        await page.waitFor('[data-craft="inspector-shell"][data-open="true"]');
        await page.sleep(500);
        assert.deepEqual((await header()).slice(0, 1), ["Rhythm / Streak rules. Thread menu"]);
        await page.press("Alt+Meta+i");
        await page.waitFor('[data-craft="inspector-shell"][data-open="false"]');

        // Put the name back by keyboard alone: Enter opens the menu, Enter picks Rename.
        await page.evaluate(`(document.querySelector('[data-craft="title-menu"]').focus(), true)`);
        await page.press("Enter");
        await page.waitFor(item("rename"));
        await page.sleep(150);
        await page.press("Enter");
        await page.waitFor('[data-craft="title-rename"]');
        await page.evaluate(`(() => { const f = document.querySelector('[data-craft="title-rename"]'); f.select(); document.execCommand("insertText", false, "Practice streaks on the home screen"); return true; })()`);
        await page.press("Enter");
        await page.waitFor('[data-craft="title-menu"]');
        await page.sleep(400);
        assert.match(await text('[data-craft="title-menu"]'), /Practice streaks on the home screen/);

        // A wide window has no legacy title bar to go back to since slice 20b (ADR 0071).
        notes.push(`rest ${JSON.stringify(await header())}`);
      });
    }
  });

  // ---- usage: 79 and 80% of each window, out of usage, an old reading ----
  for (const [name, reading, want] of USAGE) {
    await withHub(path.join(scratch, name), { calmFixture: "idle", claudeUsage: reading }, (hub) => withCalmPage(browser, hub.base, { name: `usage-${name}`, shot, ready: READY, init: ENGINES_READY }, async (page) => {
      const { click, header } = on(page);
      const got = await page.evaluate(`(() => { const p = document.querySelector("header [data-usage-pill]"); return p ? p.dataset.usageSignal ?? "shown" : null; })()`);
      assert.equal(got, want, `usage ${name}`);
      assert.equal((await header()).length, want ? 3 : 2, `usage ${name}: title bar controls`);
      if (want) {
        await shot(page, `usage-${name}-dark`);
        await click("header [data-usage-pill]");
        await page.waitFor('[aria-label="Usage across accounts"]');
        await page.press("Escape");
        await page.sleep(200);
      }
      // A warning is not a gate: the message still goes out.
      const sent = await page.evaluate(`document.querySelectorAll('[data-message-id]').length`);
      await setDraft(page, "Does a rest day break the streak?");
      assert.equal(await page.evaluate(`document.querySelector('button[aria-label="Send"], button[aria-label="Send message"], form button[type="submit"]')?.disabled ?? false`), false, `usage ${name}: send is enabled`);
      await page.press("Enter");
      assert(await waitInPage(page, `document.querySelectorAll('[data-message-id]').length > ${sent}`, 6000), `usage ${name}: the message was not sent`);
      notes.push(`usage ${name}: ${want ?? "quiet"}, sent`);
    }));
  }

  // ---- ADR 0075 F30 and F45 on the phone: the title alone, the 80% warning by the engine, and
  // the usage glance per engine with an obvious way out and the full tables on demand ----
  const PHONE_USAGE = [["five-82", usage(0.82, 0.35), "82% used"], ["stale", USAGE[5][1], null], ["no-reading", null, null]];
  for (const [name, reading, notice] of PHONE_USAGE) {
    await withHub(path.join(scratch, `phone-${name}`), { calmFixture: "idle", ...(reading ? { claudeUsage: reading } : {}) }, (hub) =>
      withCalmPage(browser, hub.base, { name: `phone-usage-${name}`, shot, width: 390, scale: 2, theme: "light", ready: ['[data-craft="title-menu"]'] }, async (page) => {
        const { text } = on(page);
        await page.sleep(800);
        const title = `${await page.evaluate(`document.querySelector('[data-craft="title-menu"]').getAttribute("aria-label")`)} ${await text('[data-craft="title-menu"]')}`;
        assert.doesNotMatch(title, /usage|% used|unknown|stale/i, `phone ${name}: the title stands alone (${title})`);
        const engine = await page.evaluate(`document.querySelector("[data-engine-usage]")?.textContent ?? null`);
        assert.equal(engine, notice ? `· ${notice}` : null, `phone ${name}: beside the engine`);
        await shot(page, `phone-usage-${name}`);
        await page.press("Meta+k");
        await page.waitFor('[role="combobox"]');
        await page.type('[role="combobox"]', ">usage");
        await page.waitFor('[data-command="usage"][aria-selected="true"]');
        await page.press("Enter");
        await page.waitFor('[aria-label="Usage across accounts"] [data-usage-glance]');
        await page.sleep(300);
        const glance = await page.evaluate(`[...document.querySelectorAll("[data-usage-engine]")].map((row) => row.innerText.replace(/\\s+/g, " "))`);
        assert(glance.length >= 2, `phone ${name}: one row per engine (${JSON.stringify(glance)})`);
        for (const row of glance) assert.match(row, /(% left|Out of usage|No reading|Reset since reading).*(resets in|Reset unknown|Check again)/, `phone ${name}: allowance and reset in "${row}"`);
        if (name === "stale") assert(glance.some((row) => /Last reading/.test(row)), `phone ${name}: an old reading says so`);
        // The touch target: the button or its 44 pt hit area (.hit-44::after), whichever is larger.
        const close = await page.evaluate(`(() => {
          const el = document.querySelector("[data-usage-close]");
          const r = el.getBoundingClientRect();
          const after = getComputedStyle(el, "::after");
          return { w: Math.max(r.width, parseFloat(after.width) || 0), h: Math.max(r.height, parseFloat(after.height) || 0) };
        })()`);
        assert(close.w >= 44 && close.h >= 44, `phone ${name}: Close is ${JSON.stringify(close)}`);
        assert.equal(await page.evaluate(`document.querySelectorAll('[aria-label="Usage across accounts"] [role="meter"]').length`), 0, `phone ${name}: the tables wait behind Details`);
        await shot(page, `phone-usage-${name}-glance`);
        await clickDrawn(page, "[data-usage-details]");
        await page.sleep(250);
        assert(await page.evaluate(`document.querySelector("[data-usage-details]").getAttribute("aria-expanded") === "true"`), `phone ${name}: Details opens`);
        await shot(page, `phone-usage-${name}-details`);
        await clickDrawn(page, "[data-usage-close]");
        assert(await waitInPage(page, `!document.querySelector('[aria-label="Usage across accounts"]')`, 3000), `phone ${name}: Close closes`);
        notes.push(`phone usage ${name}: title alone, engine ${notice ?? "quiet"}, ${glance.length} engines, closes`);
      }));
  }

  // ---- changes: dirty shows the badge, a failed refresh says Stale, a click opens the review ----
  await withHub(path.join(scratch, "active"), { calmFixture: "active" }, (hub) =>
    withCalmPage(browser, hub.base, { name: "changes", shot, ready: READY }, async (page) => {
      const { click, header } = on(page);
      await page.waitFor('[data-review-badge][title*="1 changed file (+2 −0)"]');
      await page.waitFor('header [data-usage-pill][data-usage-signal="warn"]');
      await settleSurface(page);
      const labels = await header();
      // At Mac window insets the old midpoint can hit Changes. Keep a real
      // 70 px gap, then cover it to prove the test still detects obstruction.
      const drag = await page.evaluate(`(() => {
        const probe = ${titleBarSpot};
        const row = document.querySelector(".titlebar-row");
        const normal = probe(document);
        const width = row.style.width;
        const cover = document.createElement("button");
        try {
          row.style.width = (row.getBoundingClientRect().width - normal.width + 70) + "px";
          const narrow = probe(document);
          cover.style.cssText = "position:fixed;inset:0;z-index:9999";
          row.append(cover);
          return { normal, narrow, covered: probe(document) };
        } finally {
          cover.remove();
          row.style.width = width;
        }
      })()`);
      assert(drag.normal.free && drag.narrow.free && !drag.covered.free, `active drag region ${JSON.stringify(drag)}`);
      assert.equal(labels.length, 4, `dirty at 95%: ${JSON.stringify(labels)}`);
      assert.deepEqual(await accessibilityIssues(page), [], "dirty at 95%");
      await shot(page, "dirty-warn-dark");
      await page.cdp("Network.enable");
      await page.cdp("Network.setBlockedURLs", { urls: ["*/api/git/changes?*"] });
      await page.evaluate(`(window.dispatchEvent(new Event("online")), true)`);
      const stale = await page.waitFor('[data-review-badge][data-state="stale"]', 15_000).then(() => true, () => false);
      if (stale) {
        assert.match(await page.evaluate(`document.querySelector("[data-review-badge]").innerText`), /Stale/);
        await shot(page, "stale-dark");
      }
      notes.push(`changes: dirty${stale ? ", stale" : ", stale not reproduced"}`);
      assert(stale, "a failed refresh did not mark the badge Stale");
      await page.cdp("Network.setBlockedURLs", { urls: [] });
      await click("[data-review-badge]");
      await page.waitFor('[data-craft="changes-review"]');
      // ⇧⌘D opens the same review from the keyboard.
      await page.press("Alt+Meta+i");
      await page.waitFor('[data-craft="inspector-shell"][data-open="false"]');
      await page.press("Meta+Shift+d");
      await page.waitFor('[data-craft="changes-review"]');
    }));
  return notes;
}
