import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { accessibilityIssues, settleSurface, visibleControls } from "./calm.mjs";
import { bootHub } from "../hub.mjs";
import { openSampleThread, setDraft } from "../openThread.mjs";

// ADR 0066 slice 04: the calm Mac title bar. Two controls at rest; what left the bar is in the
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

async function openCalm(browser, base, theme = "dark") {
  const page = await browser.page();
  await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
  await page.setMedia({ theme, reducedMotion: false });
  await page.addInitScript(`localStorage.clear(); sessionStorage.clear();
    localStorage.setItem("luka_hub_theme_v2","1");
    localStorage.setItem("luka_hub_theme", "${theme}");
    localStorage.setItem("luka_hub_sidebar_open_projects",'["qa-rhythm","qa-studio"]');
    localStorage.setItem("calmUi","1");`);
  await page.goto(base);
  await page.waitFor('[data-calm-ui="true"] [data-craft="home"]');
  await openSampleThread(page, 1440);
  await page.waitFor('[data-craft="title-menu"]');
  await page.waitFor('header [data-usage-anchor], header [data-usage-pill]');
  await page.sleep(500);
  await settleSurface(page);
  const centre = (selector) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  // A real press and release where the control is drawn: what is hit, not what is in the DOM.
  const click = async (selector) => {
    await page.waitFor(selector);
    const p = await centre(selector);
    await page.mouseDown(p.x, p.y);
    await page.mouseUp(p.x, p.y);
    await page.sleep(120);
  };
  const header = () => page.evaluate(`(${visibleControls})().filter((c) => c.region === "header").map((c) => c.label)`);
  const item = (name) => `[role="menu"][aria-label="Thread menu"] [data-menu-item="${name}"]`;
  const openMenu = async () => {
    if (!(await page.evaluate(`Boolean(document.querySelector('[role="menu"][aria-label="Thread menu"]'))`))) await click('[data-craft="title-menu"]');
    await page.waitFor('[role="menu"][aria-label="Thread menu"]');
    await page.sleep(180);
  };
  const text = (selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`);
  return { page, click, header, item, openMenu, text };
}

export async function titleBar(browser, scratch, out) {
  fs.mkdirSync(scratch, { recursive: true });
  if (out) fs.mkdirSync(out, { recursive: true });
  const shot = async (page, name) => { if (out) await page.screenshot(path.join(out, `title-bar-${name}.png`)); };
  const notes = [];

  // ---- at rest, and every moved action ----
  let hub = await bootHub(path.join(scratch, "idle"), { calmFixture: "idle" });
  try {
    for (const theme of ["dark", "light"]) {
      const { page, click, header, item, openMenu, text } = await openCalm(browser, hub.base, theme);
      try {
        const title = "Rhythm / Practice streaks on the home screen. Thread menu";
        assert.deepEqual(await header(), [title, "Show inspector"], `${theme}: the title bar at rest`);
        assert.deepEqual(await accessibilityIssues(page), [], `${theme}: at rest`);
        await shot(page, `idle-${theme}`);
        // Empty title bar between the two controls still moves the window (utils/windowDrag.ts).
        const drag = await page.evaluate(`(() => {
          const row = document.querySelector(".titlebar-row").getBoundingClientRect();
          const a = document.querySelector('[data-craft="title-menu"]').getBoundingClientRect();
          const el = document.elementFromPoint((a.right + row.right) / 2, row.top + row.height / 2);
          return { free: !el.closest('button, a[href], input, [role="menu"], [role="dialog"], [tabindex]:not([tabindex="-1"])'), width: Math.round(row.right - a.right) };
        })()`);
        assert(drag.free && drag.width > 600, `${theme}: drag region ${JSON.stringify(drag)}`);

        await openMenu();
        const rows = await page.evaluate(`[...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].map((el) => el.dataset.menuItem)`);
        assert.deepEqual(rows, ["rename", "pin", "density", "sound", "search", "usage", "auto-runs", "friction"], `${theme}: menu rows`);
        assert.deepEqual(await accessibilityIssues(page), [], `${theme}: menu open`);
        await shot(page, `menu-${theme}`);
        if (theme === "light") continue;

        // Keyboard: arrows and End move, a letter jumps, Esc gives the focus back.
        const focused = () => page.evaluate("document.activeElement?.dataset.menuItem ?? document.activeElement?.dataset.craft ?? document.activeElement?.tagName");
        assert.equal(await focused(), "rename");
        await page.press("ArrowDown");
        assert.equal(await focused(), "pin");
        await page.press("End");
        assert.equal(await focused(), "friction");
        await page.press("ArrowDown");
        assert.equal(await focused(), "rename");
        await page.press("s");
        assert.equal(await focused(), "sound");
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

        // Sounds.
        const sound = () => page.evaluate(`document.querySelector(${JSON.stringify(item("sound"))}).getAttribute("aria-checked")`);
        const before = await sound();
        await click(item("sound"));
        assert.notEqual(await sound(), before);
        await click(item("sound"));
        assert.equal(await sound(), before);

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

        // Search, usage and the flag each open what the old title bar opened. The flag and Auto-runs
        // open the one card (ADR 0065): the flag on its input.
        await openMenu();
        await click(item("search"));
        await page.waitFor('[role="combobox"]');
        await page.press("Escape");
        await page.sleep(250);
        await openMenu();
        await click(item("usage"));
        await page.waitFor('[aria-label="Usage across accounts"]');
        assert.match(await text('[aria-label="Usage across accounts"]'), /22%/);
        await shot(page, "usage-on-demand-dark");
        await page.press("Escape");
        await page.sleep(250);
        assert.equal(await focused(), "title-menu", "usage gives the focus back");
        await openMenu();
        await click(item("friction"));
        await page.waitFor('.glance-card textarea[aria-label="What should be fixed?"]');
        assert.equal(await page.evaluate("document.activeElement?.getAttribute('aria-label')"), "What should be fixed?", "the flag puts the caret in the card's input");
        await page.press("Escape");
        await page.sleep(250);
        assert.equal(await focused(), "title-menu", "the card gives the focus back");
        if (rows.includes("auto-runs")) {
          await openMenu();
          await click(item("auto-runs"));
          await page.waitFor(".glance-card");
          await shot(page, "auto-runs-on-demand-dark");
          await page.press("Escape");
          await page.sleep(300);
          assert.equal(await focused(), "title-menu", "the card gives the focus back");
        }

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

        // Calm off: the old bar is back, with the same thread.
        await page.evaluate(`(localStorage.setItem("calmUi", "0"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
        await page.waitFor('header button[aria-label^="Turn sounds"]');
        assert((await header()).length > 5, "the legacy title bar");
        notes.push(`rest ${JSON.stringify(await header())}`);
      } catch (err) {
        await shot(page, `failure-${theme}`);
        throw err;
      } finally {
        await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
        await page.close();
      }
    }
  } finally {
    hub.child.kill("SIGKILL");
  }

  // ---- usage: 79 and 80% of each window, out of usage, an old reading ----
  for (const [name, reading, want] of USAGE) {
    hub = await bootHub(path.join(scratch, name), { calmFixture: "idle", claudeUsage: reading });
    const { page, click, header, text } = await openCalm(browser, hub.base);
    try {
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
      const end = Date.now() + 6000;
      let now = sent;
      while (Date.now() < end && now <= sent) {
        await page.sleep(100);
        now = await page.evaluate(`document.querySelectorAll('[data-message-id]').length`);
      }
      assert(now > sent, `usage ${name}: the message was not sent`);
      notes.push(`usage ${name}: ${want ?? "quiet"}, sent`);
      void text;
    } catch (err) {
      await shot(page, `failure-usage-${name}`);
      throw err;
    } finally {
      await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
      await page.close();
      hub.child.kill("SIGKILL");
    }
  }

  // ---- changes: dirty shows the badge, a failed refresh says Stale, a click opens the review ----
  hub = await bootHub(path.join(scratch, "active"), { calmFixture: "active" });
  try {
    const { page, click, header } = await openCalm(browser, hub.base);
    try {
      await page.waitFor('[data-review-badge][title*="1 changed file (+2 −0)"]');
      await page.waitFor('header [data-usage-pill][data-usage-signal="warn"]');
      await settleSurface(page);
      const labels = await header();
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
    } catch (err) {
      await shot(page, "failure-changes");
      throw err;
    } finally {
      await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
      await page.close();
    }
  } finally {
    hub.child.kill("SIGKILL");
  }
  return notes;
}
