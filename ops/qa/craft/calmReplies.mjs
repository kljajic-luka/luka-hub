import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { focusStopInPage } from "./browser.mjs";
import { accessibilityIssues, settleSurface } from "./calm.mjs";
import { bootHub } from "../hub.mjs";
import { openSampleThread, setDraft } from "../openThread.mjs";

// ADR 0066 slice 06: finished replies with Calm UI on. The model and the duration are plain
// text, the newest reply shows Copy and Reply options, an older one shows them on hover or
// focus, and every action the reply had is a row of Reply options: a menu on the Mac, a sheet
// with 44 pt targets on a phone. Edited files and Review changes stay where they were.

const conv = "conv-calm-replies";
const REPLY = "Done. The streak now counts days in the device's time zone.";
const lines = [
  { replay: { everyTurn: true } },
  { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
  { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } },
  { replay: { sleep: 700 } },
  { event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: REPLY } },
  // The prose is on screen for a while before the turn ends, so its place can be compared.
  { replay: { sleep: 2600 } },
  { event: "result", result: { conversation_id: conv, status: "SUCCESS", response: REPLY, duration_seconds: 18, num_turns: 1, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } }
];

const RUNNING = `Boolean(document.querySelector('button[aria-label^="Stop"]'))`;
/** Finished replies, oldest first. */
const REPLIES = `[...document.querySelectorAll("article[data-message-id]")].filter((a) => a.querySelector("[data-run-footer]"))`;
const setCalm = (page, on) => page.evaluate(`(localStorage.setItem("calmUi", "${on ? 1 : 0}"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
const hover = (page, x, y) => page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
const labels = (list) => list.map((l) => l.trim().toLowerCase()).sort();

async function until(page, expression, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(expression)) return;
    await page.sleep(50);
  }
  assert.fail(`timed out: ${what}`);
}

/** What the reply's two original menus and its footer offer, with Calm UI off. */
async function legacyActions(page) {
  const open = async (label) => {
    await page.evaluate(`(() => { ${REPLIES}.at(-1).querySelector('button[aria-label="${label}"]').click(); return true; })()`);
    await page.waitFor(".menu .menu-item", 5000);
    await page.sleep(150);
    const rows = await page.evaluate(`[...document.querySelectorAll(".menu .menu-item")].map((b) => (b.querySelector("span.flex-1") ?? b).textContent.trim())`);
    await page.press("Escape");
    await until(page, `!document.querySelector(".menu")`, 3000, `the "${label}" menu closed`);
    return rows;
  };
  const targets = await open("Hand off to another agent");
  const more = await open("More actions");
  const footer = await page.evaluate(`[...${REPLIES}.at(-1).querySelectorAll("[data-run-footer] button")].map((b) => b.textContent.trim()).filter((t) => t === "Save what we learned")`);
  return { targets, more: [...more, ...footer] };
}

/** The same, read from Reply options. Leaves it closed. `scope` is the menu or the sheet. */
async function calmActions(page, scope) {
  const rows = `[...document.querySelectorAll('${scope} [data-menu-item]')].map((b) => ({ id: b.dataset.menuItem, label: (b.querySelector(".truncate") ?? b).textContent.trim(), height: Math.round(b.getBoundingClientRect().height), disabled: b.disabled }))`;
  await page.evaluate(`(() => { ${REPLIES}.at(-1).querySelector("[data-reply-more]").click(); return true; })()`);
  await page.waitFor(`${scope} [data-menu-item="handoff"]`, 5000);
  await page.sleep(350);
  const root = await page.evaluate(rows);
  await page.evaluate(`(document.querySelector('${scope} [data-menu-item="handoff"]').click(), true)`);
  await page.waitFor(`${scope} [data-menu-item^="handoff-"]`, 5000);
  await page.sleep(150);
  const targets = (await page.evaluate(rows)).filter((r) => r.id.startsWith("handoff-"));
  return { root, targets };
}

export async function replies(browser, scratch, out) {
  fs.mkdirSync(scratch, { recursive: true });
  if (out) fs.mkdirSync(out, { recursive: true });
  const shot = async (page, name) => { if (out) await page.screenshot(path.join(out, `replies-${name}.png`)); };
  const notes = [];
  const agyReplay = path.join(scratch, "replay.jsonl");
  fs.writeFileSync(agyReplay, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");

  // ---- Mac, 1440 x 900 ----
  let hub = await bootHub(path.join(scratch, "mac"), { agyReplay });
  try {
    const page = await browser.page();
    await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
    await page.setMedia({ theme: "dark", reducedMotion: false });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.goto(hub.base);
    await page.waitFor("#root > *", 15_000);
    await openSampleThread(page, 1440);
    await until(page, `!${RUNNING}`, 15_000, "the sample thread is idle");
    await page.sleep(600);

    // Nothing is lost: the calm rows are the original menus' rows.
    const legacy = await legacyActions(page);
    const legacyProse = await page.evaluate(`${REPLIES}.at(-1).querySelector(".md").innerText`);
    await setCalm(page, true);
    await page.waitFor("[data-reply-actions]", 10_000);
    await settleSurface(page);
    const calm = await calmActions(page, '[role="menu"][aria-label="Reply options"]');
    assert.deepEqual(labels(calm.targets.map((r) => r.label)), labels(legacy.targets), "Hand off offers the same agents and personas");
    assert.deepEqual(labels(calm.root.filter((r) => r.id !== "handoff").map((r) => r.label)), labels(legacy.more), "Reply options holds every action of the old More menu and footer");
    assert.equal(calm.root[0].id, "handoff", "Hand off is the first row");
    await shot(page, "handoff-menu");
    // Back is a row too, and Esc closes and returns the focus to the button.
    assert.equal(await page.evaluate(`document.activeElement?.dataset.menuItem ?? null`), "back", "the focus moves to the first row of the Hand off list");
    await page.press("Enter");
    await until(page, `document.querySelector('[data-reply-menu]')?.dataset.replyMenu === "root"`, 3000, "Back returns to the first list");
    await page.sleep(100);
    assert.equal(await page.evaluate(`document.activeElement?.dataset.menuItem ?? null`), "handoff", "the focus is on the first row again");
    await page.press("Escape");
    await until(page, `!document.querySelector('[role="menu"]')`, 3000, "Esc closes Reply options");
    assert.equal(await page.evaluate(`document.activeElement?.hasAttribute("data-reply-more") ?? false`), true, "Esc gives the focus back to Reply options");
    await page.evaluate(`(document.activeElement?.blur?.(), true)`);
    notes.push(`Reply options: ${calm.root.map((r) => r.label).join(", ")}. Hand off to: ${calm.targets.map((r) => r.label).join(", ")}`);

    // The newest reply at rest: plain metadata, two actions, the edited file and its review.
    const rest = await page.evaluate(`(() => {
      const a = ${REPLIES}.at(-1);
      const foot = a.querySelector("[data-run-footer]");
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height, mid: r.top + r.height / 2 }; };
      const copy = a.querySelector("[data-reply-copy]"), more = a.querySelector("[data-reply-more]"), stamp = a.querySelector("[data-finished-stamp]");
      const prose = a.querySelector(".md");
      return {
        text: stamp.textContent, stampTag: stamp.tagName, stampInButton: Boolean(stamp.closest("button")),
        actions: [...a.querySelectorAll("[data-reply-actions] button")].map((b) => b.getAttribute("aria-label")),
        opacity: getComputedStyle(a.querySelector("[data-reply-actions]")).opacity,
        chip: Boolean([...a.querySelectorAll("button")].find((b) => b.textContent.includes("streaks.ts"))),
        review: Boolean([...foot.querySelectorAll("button")].find((b) => b.textContent.trim() === "Review changes")),
        handoff: Boolean(a.querySelector('button[aria-label="Hand off to another agent"]')),
        modelChip: [...a.querySelectorAll("span.rounded-full")].some((s) => s.textContent.trim() === "Gemini 4 Hydrogen"),
        prose: prose.innerText, foot: box(foot), copy: box(copy), more: box(more), stamp: box(stamp),
        gapAbove: foot.getBoundingClientRect().top - prose.getBoundingClientRect().bottom, column: a.getBoundingClientRect().right
      };
    })()`);
    assert.match(rest.text, /^Gemini 4 Hydrogen·3m 4s·.+·1 file/, "the footer reads model, duration, time, files");
    assert.equal(rest.stampInButton, false, "the metadata is plain text, not a control");
    assert.deepEqual(rest.actions, ["Copy reply", "Reply options"], "two actions on the newest reply");
    assert.equal(rest.opacity, "1", "the newest reply shows its actions at rest");
    assert.equal(rest.chip, true, "the edited file's chip is still on the reply");
    assert.equal(rest.review, true, "Review changes is still on the reply");
    assert.equal(rest.handoff, false, "Hand off is no longer a button on the reply");
    assert.equal(rest.modelChip, false, "the model is no longer a chip");
    assert.equal(rest.prose, legacyProse, "the prose is the same, none of it folded");
    assert.ok(rest.foot.height >= 34 && rest.foot.height <= 36, `the footer row is ${rest.foot.height} px (mock 34)`);
    assert.equal(rest.copy.width, 29, "Copy is 29 px");
    assert.equal(rest.more.width, 29, "Reply options is 29 px");
    assert.equal(Math.round(rest.more.left - rest.copy.right), 7, "7 px between the two");
    assert.ok(Math.abs(rest.copy.mid - rest.stamp.mid) <= 1 && Math.abs(rest.more.mid - rest.stamp.mid) <= 1, "the actions sit on the metadata's line");
    assert.equal(Math.round(rest.column - rest.more.right), 4, "Reply options ends 4 px inside the column");
    const idleIssues = await accessibilityIssues(page);
    assert.deepEqual(idleIssues, [], "no accessibility findings on the calm reply");
    await shot(page, "latest");
    notes.push(`newest reply: "${rest.text}", actions ${rest.actions.join(" + ")}, 29 px each, 7 px apart, footer ${rest.foot.height} px`);

    // A second turn. Its prose keeps its place when the footer and the actions arrive, and
    // text selected in the older reply while it streams stays selected.
    await setDraft(page, "Count practice days in the device's time zone.");
    await page.press("Enter");
    await until(page, RUNNING, 10_000, "the second run started");
    const STREAMING = `[...document.querySelectorAll("article[data-message-id]")].find((a) => !a.querySelector("[data-run-footer]") && a.querySelector(".md")?.innerText.includes("Done."))`;
    await until(page, `Boolean(${STREAMING})`, 10_000, "the second reply's prose is on screen");
    await page.evaluate(`(() => {
      document.activeElement?.blur?.();
      const p = ${REPLIES}[0].querySelector(".md p");
      const range = document.createRange();
      range.selectNodeContents(p);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(range);
      window.__calmPicked = s.toString();
      const a = ${STREAMING};
      window.__calmProse = { id: a.dataset.messageId, top: a.querySelector(".md").getBoundingClientRect().top };
      return true;
    })()`);
    await until(page, `!${RUNNING}`, 20_000, "the second run finished");
    await until(page, `${REPLIES}.length >= 2`, 10_000, "the second reply has its footer");
    await page.sleep(700);
    const after = await page.evaluate(`(() => {
      const a = document.querySelector('article[data-message-id="' + window.__calmProse.id + '"]') ?? ${REPLIES}.at(-1);
      return { picked: window.__calmPicked, selection: getSelection().toString(), moved: Math.abs(a.querySelector(".md").getBoundingClientRect().top - window.__calmProse.top), speaker: Boolean(a.querySelector(".md").previousElementSibling?.querySelector("svg, img")) };
    })()`);
    assert.ok(after.picked.length > 10, "text was selected in the older reply");
    assert.equal(after.selection, after.picked, "the selection survived the stream and its finish");
    assert.ok(after.moved <= 0.5, `the new reply's prose moved ${after.moved} px when the turn finished`);
    notes.push(`a finishing turn moved its prose ${after.moved} px; ${after.picked.length} selected characters stayed selected`);

    // The older reply: nothing at rest, both actions on hover, and the selection is untouched.
    assert.equal(await page.evaluate(`matchMedia("(hover: hover) and (pointer: fine)").matches`), true, "this Chrome reports a mouse (craft.mjs passes MOUSE_ARGS; a CI runner has none)");
    const older = `${REPLIES}[0]`;
    await page.evaluate(`(() => { ${older}.scrollIntoView({ block: "start" }); return true; })()`);
    await page.sleep(400);
    await hover(page, 720, 890);
    await page.sleep(350);
    const hidden = await page.evaluate(`(() => { const el = ${older}.querySelector("[data-reply-actions]"); const cs = getComputedStyle(el); return { opacity: cs.opacity, display: cs.display, visibility: cs.visibility, buttons: el.querySelectorAll("button").length, latest: getComputedStyle(${REPLIES}.at(-1).querySelector("[data-reply-actions]")).opacity, review: Boolean([...${older}.querySelectorAll("[data-run-footer] button")].find((b) => b.textContent.trim() === "Review changes")), chip: Boolean([...${older}.querySelectorAll("button")].find((b) => b.textContent.includes("streaks.ts"))) }; })()`);
    assert.equal(hidden.opacity, "0", "an older reply shows no actions at rest");
    assert.notEqual(hidden.display, "none", "the hidden actions are not display: none");
    assert.notEqual(hidden.visibility, "hidden", "the hidden actions are not visibility: hidden");
    assert.equal(hidden.buttons, 2, "both actions stay in the page");
    assert.equal(hidden.latest, "1", "the newest reply still shows its two");
    assert.equal(hidden.review && hidden.chip, true, "the older reply keeps its edited file and Review changes");
    await shot(page, "older-rest");
    const at = await page.evaluate(`(() => { const r = ${older}.querySelector(".md").getBoundingClientRect(); return { x: r.left + 240, y: r.top + 12 }; })()`);
    await hover(page, at.x, at.y);
    await page.sleep(350);
    assert.equal(await page.evaluate(`getComputedStyle(${older}.querySelector("[data-reply-actions]")).opacity`), "1", "hover shows the older reply's actions");
    assert.equal(await page.evaluate(`getSelection().toString()`), after.picked, "hovering a reply keeps the selection");
    await shot(page, "older-hover");
    await hover(page, 720, 890);
    await page.sleep(350);

    // Keys: Tab from the older reply's Review changes lands on Copy, then Reply options, each ringed.
    await page.evaluate(`(() => { [...${older}.querySelectorAll("[data-run-footer] button")].find((b) => b.textContent.trim() === "Review changes").focus(); return true; })()`);
    for (const want of ["Copy reply", "Reply options"]) {
      await page.press("Tab");
      await page.sleep(300);
      const stop = await page.evaluate(`(${focusStopInPage.toString()})()`);
      const on = await page.evaluate(`({ label: document.activeElement?.getAttribute("aria-label"), inOlder: ${older}.contains(document.activeElement), opacity: getComputedStyle(${older}.querySelector("[data-reply-actions]")).opacity })`);
      assert.equal(on.label, want, `Tab reaches ${want} on the older reply`);
      assert.equal(on.inOlder, true, `${want} is the older reply's`);
      assert.equal(on.opacity, "1", `focus shows the older reply's actions (${want})`);
      assert.ok(stop?.visible && !stop.offscreen && !stop.hiddenBy, `${want} is in view and not covered`);
      assert.ok(stop.outline && stop.width >= 2, `${want} has a 2 px focus ring`);
      assert.ok(stop.ringVsAround === null || stop.ringVsAround >= 3, `${want}'s ring is ${stop.ringVsAround}:1`);
    }
    await shot(page, "older-focus");
    // Return opens the older reply's menu; it stays shown while the menu has the focus.
    await page.press("Enter");
    await page.waitFor('[role="menu"][aria-label="Reply options"] [data-menu-item="handoff"]', 5000);
    await page.sleep(250);
    assert.equal(await page.evaluate(`getComputedStyle(${older}.querySelector("[data-reply-actions]")).opacity`), "1", "the actions stay while their menu is open");
    await page.press("ArrowDown");
    assert.equal(await page.evaluate(`document.activeElement?.dataset.menuItem ?? null`), "idea", "↓ moves through the rows");
    await page.press("Escape");
    await until(page, `!document.querySelector('[role="menu"]')`, 3000, "Esc closes the older reply's menu");
    assert.equal(await page.evaluate(`${older}.contains(document.activeElement) && document.activeElement.hasAttribute("data-reply-more")`), true, "the focus is back on the older reply's button");
    await page.evaluate(`(document.activeElement?.blur?.(), true)`);
    notes.push("older reply: opacity 0 at rest, never display none; hover and Tab show Copy and Reply options with a 2 px ring; Return, ↓ and Esc work the menu");

    // Copy says so.
    await page.cdp("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] }).catch(() => undefined);
    await page.evaluate(`(() => { ${REPLIES}.at(-1).querySelector("[data-reply-copy]").click(); return true; })()`);
    await until(page, `${REPLIES}.at(-1).querySelector("[data-reply-copy]").getAttribute("aria-label") === "Copied"`, 3000, "Copy reply answers Copied");

    // ⇧⌘H opens the newest reply's options on the Hand off list; a pick hands the reply off.
    await page.press("Meta+Shift+h");
    await page.waitFor('[role="menu"][aria-label="Reply options"] [data-menu-item^="handoff-"]', 5000);
    assert.equal(await page.evaluate(`${REPLIES}.at(-1).querySelector("[data-reply-more]").getAttribute("aria-expanded")`), "true", "⇧⌘H opened the newest reply's options");
    const before = await page.evaluate(`document.querySelectorAll("article[data-message-id]").length`);
    await page.evaluate(`(document.querySelector('[data-menu-item="handoff-antigravity"]').click(), true)`);
    await until(page, `!document.querySelector('[role="menu"]')`, 3000, "a pick closes the menu");
    await until(page, `${RUNNING} || document.querySelectorAll("article[data-message-id]").length > ${before}`, 10_000, "Hand off to Antigravity started a turn");
    await until(page, `!${RUNNING}`, 25_000, "the handed-off turn finished");
    notes.push("⇧⌘H opened Hand off on the newest reply; picking Antigravity started the turn");

    // Light theme: the same two actions and no findings.
    await page.setMedia({ theme: "light", reducedMotion: false });
    await page.sleep(500);
    assert.deepEqual(await accessibilityIssues(page), [], "no accessibility findings in light");
    await shot(page, "light");

    // Off again: the original reply is back at once.
    await setCalm(page, false);
    await until(page, `!document.querySelector("[data-reply-actions]") && Boolean(${REPLIES}.at(-1).querySelector('button[aria-label="Hand off to another agent"]'))`, 5000, "Calm UI off restores the original reply actions");
    await page.close();
  } finally {
    hub.child.kill("SIGKILL");
  }

  // ---- iPhone, 390 x 844 ----
  hub = await bootHub(path.join(scratch, "phone"), { agyReplay });
  try {
    const page = await browser.page();
    await page.setViewport({ width: 390, height: 844, mobile: true, scale: 1 });
    await page.setMedia({ theme: "dark", reducedMotion: false });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.goto(hub.base);
    await page.waitFor("#root > *", 15_000);
    await openSampleThread(page, 390);
    await until(page, `!${RUNNING}`, 15_000, "the sample thread is idle on the phone");
    await page.sleep(600);
    const legacy = await legacyActions(page);
    await setCalm(page, true);
    await page.waitFor("[data-reply-actions]", 10_000);
    await page.sleep(500);

    const targets = await page.evaluate(`(() => {
      const a = ${REPLIES}.at(-1);
      const box = (el) => { const r = el.getBoundingClientRect(); return { label: el.getAttribute("aria-label") || el.textContent.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      return { actions: [...a.querySelectorAll("[data-reply-actions] button")].map(box), review: [...a.querySelectorAll("[data-run-footer] button")].filter((b) => b.textContent.trim() === "Review changes").map(box),
        text: a.querySelector("[data-finished-stamp]").textContent, chip: Boolean([...a.querySelectorAll("button")].find((b) => b.textContent.includes("streaks.ts"))), opacity: getComputedStyle(a.querySelector("[data-reply-actions]")).opacity, width: innerWidth };
    })()`);
    assert.deepEqual(targets.actions.map((b) => b.label), ["Copy reply", "Reply options"], "two actions on the phone's reply");
    for (const b of targets.actions) {
      assert.ok(b.width >= 44 && b.height >= 44, `${b.label} is ${b.width} x ${b.height} pt (44 needed)`);
      assert.ok(b.left >= 0 && b.right <= targets.width, `${b.label} is on the screen`);
    }
    const [copy, more] = targets.actions;
    assert.ok(copy.right <= more.left, "Copy and Reply options do not overlap");
    for (const r of targets.review) assert.ok(r.right <= copy.left || r.bottom <= copy.top || r.top >= copy.bottom, "Review changes does not overlap Copy");
    assert.equal(targets.review.length, 1, "Review changes is still on the phone's reply");
    assert.equal(targets.chip, true, "the edited file's chip is still on the phone's reply");
    assert.equal(targets.opacity, "1", "the phone shows the actions without hover");
    assert.match(targets.text, /^Gemini 4 Hydrogen·3m 4s·/, "the phone's footer reads model and duration");
    await shot(page, "phone");

    const calm = await calmActions(page, '[role="dialog"][data-reply-sheet]');
    assert.deepEqual(labels(calm.targets.map((r) => r.label)), labels(legacy.targets), "the phone's sheet hands off to the same agents and personas");
    assert.deepEqual(labels(calm.root.filter((r) => r.id !== "handoff").map((r) => r.label)), labels(legacy.more), "the phone's sheet holds every action of the old More menu");
    for (const row of [...calm.root, ...calm.targets]) assert.ok(row.height >= 44, `the sheet's "${row.label}" row is ${row.height} pt`);
    const sheet = await page.evaluate(`(() => { const d = document.querySelector('[role="dialog"][data-reply-sheet]'); const done = [...d.querySelectorAll("button")].find((b) => b.textContent.trim() === "Done").getBoundingClientRect(); const back = d.querySelector('button[aria-label="Back to reply options"]').getBoundingClientRect(); return { title: d.querySelector("h2").textContent, done: [done.width, done.height], back: [back.width, back.height] }; })()`);
    assert.equal(sheet.title, "Hand off to", "the sheet names the Hand off list");
    assert.ok(Math.min(...sheet.done, ...sheet.back) >= 44, "Done and Back are 44 pt");
    assert.deepEqual(await accessibilityIssues(page), [], "no accessibility findings with the Hand off sheet open");
    await shot(page, "phone-handoff");
    await page.evaluate(`(document.querySelector('[role="dialog"][data-reply-sheet] button[aria-label="Back to reply options"]').click(), true)`);
    await until(page, `document.querySelector('[role="dialog"][data-reply-sheet]')?.dataset.replySheet === "root"`, 3000, "Back returns to Reply options");
    await page.sleep(200);
    assert.equal(await page.evaluate(`document.querySelector('[role="dialog"][data-reply-sheet] h2').textContent`), "Reply options", "the sheet is titled Reply options");
    assert.deepEqual(await accessibilityIssues(page), [], "no accessibility findings with Reply options open");
    await shot(page, "phone-sheet");
    await page.evaluate(`([...document.querySelectorAll('[role="dialog"][data-reply-sheet] button')].find((b) => b.textContent.trim() === "Done").click(), true)`);
    await until(page, `!document.querySelector('[role="dialog"][data-reply-sheet]')`, 4000, "Done closes the sheet");
    assert.equal(await page.evaluate(`document.activeElement?.hasAttribute("data-reply-more") ?? false`), true, "Done gives the focus back to Reply options");
    notes.push(`iPhone 390: Copy ${copy.width} x ${copy.height} pt, Reply options ${more.width} x ${more.height} pt; the sheet's rows are ${Math.min(...calm.root.map((r) => r.height))} pt or more and match the Mac's`);
    await setCalm(page, false);
    await page.close();
  } finally {
    hub.child.kill("SIGKILL");
  }
  return notes;
}
