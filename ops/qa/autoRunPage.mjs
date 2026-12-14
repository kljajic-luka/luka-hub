/* global document, fetch, getComputedStyle */
import { BANNED_ON_CARD, cardLimitsInPage, glanceInitScript, glanceStates, stateWith } from "./autoRunCard.mjs";

/**
 * The job page (ADR 0065, slice 4) as the QA kit shows it: the states of the approved
 * pictures (`docs/ideas/2026-12-13-auto-runs-glance/job.png` and `jobs.png`) and every other
 * ending Luka can meet, fed to the app like the card's (`autoRunCard.mjs`), and the
 * measurement that puts the app's block next to the mockup's, row by row.
 */

const gemini = { engine: "antigravity", family: "Gemini", model: "Gemini 4 Hydrogen", effort: "high" };
const claude = { engine: "claude", family: "Claude", model: "Sonnet 5.5", effort: "high" };

/** The two drawings of the mockup, as pictures of the crop's size. */
const drawing = (tall) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="150"><g fill="#808086"><rect x="30" y="${tall ? 41 : 62}" width="200" height="${tall ? 68 : 26}" rx="8" opacity=".35"/><rect x="40" y="${tall ? 49 : 73}" width="162" height="4" rx="2"/><circle cx="214" cy="${tall ? 95 : 75}" r="6"/></g></svg>`
  )}`;

const DETAILS = [
  { label: "You wrote", value: "The input box stays tall after I clear it, on the phone and on the Mac. It must shrink back to one line." },
  { label: "Pull request", value: "#271", url: "https://github.com/kljajic-luka/luka-hub/pull/271" },
  { label: "Changes", value: "3 files, 48 lines", url: "https://github.com/kljajic-luka/luka-hub/pull/271/files" },
  { label: "Merged as", value: "feedc0d" },
  { label: "Proof", value: "The input box is one line tall again after it is cleared. Failed on aaaaaaa, passes on bbbbbbb." },
  { label: "Test", value: "apps/web/test/inputBox.test.ts" },
  { label: "Checks", value: "verify success" },
  { label: "Review", value: "Approved" },
  { label: "Ran on", value: "A1, Gemini 4 Hydrogen, high" },
  { label: "Usage", value: "1.2M in, 18K out, 64 tool calls" },
  { label: "Job", value: "F41" }
];
const ASK = "Ask or change something…";

/** Every page by name. The first four are the approved pictures; `mock` says where they are. */
export function pageStates(now = Date.now()) {
  const at = (min) => new Date(now - min * 60_000 - 5_000).toISOString();
  const took = (agent, min) => ({ agent, from: at(60 + min), to: at(60) });
  const base = { runId: "r1", jobId: 1, input: { mode: "follow-up", placeholder: ASK }, details: DETAILS };
  const needs = { by: { mark: "needs-you", word: "Needs you" }, input: { mode: "steer", placeholder: ASK } };
  return {
    merged: {
      mock: { view: "job" },
      page: {
        ...base,
        title: "The input box shrinks back when you clear it",
        by: { mark: "check", word: "Merged", ...took(gemini, 14) },
        pictures: { before: drawing(true), after: drawing(false), w: 260, h: 150, where: "on the phone, dark" },
        actions: [{ id: "undo", label: "Undo", confirm: "Undo it?" }]
      }
    },
    running: {
      mock: { view: "jobs", phone: 0 },
      page: {
        ...base,
        title: "Input box stays tall after clearing",
        by: { mark: "none", agent: gemini, from: at(6) },
        now: { text: "Checking it at phone and Mac size", step: 1, steps: ["Built", "Checking", "Merge"] },
        actions: [{ id: "stop", label: "Stop" }],
        input: { mode: "steer", placeholder: ASK }
      }
    },
    "needs-you": {
      mock: { view: "jobs", phone: 1 },
      page: {
        ...base,
        ...needs,
        title: "Gemini runs lose their finished work",
        text: "Gemini writes its report with a broken quote, and the runner throws the finished fix away. The fix is in the auto-runner itself, which a run may not change on its own.",
        actions: [{ id: "fix", label: "Fix it in a thread", primary: true }]
      }
    },
    "already-fixed": {
      mock: { view: "jobs", phone: 2 },
      page: {
        ...base,
        title: "Gemini runs keep their finished work",
        by: { mark: "check", word: "Already fixed in #248" },
        text: "The test for it failed before #248 and passes now, so nothing was changed.",
        actions: [{ id: "still-happens", label: "Still happens" }],
        input: { mode: "detail", placeholder: "What still happens?" }
      }
    },
    "nothing-to-see": {
      page: {
        ...base,
        title: "Search keeps the last filter",
        by: { mark: "check", word: "Merged", ...took(claude, 9) },
        tested: "Nothing changed on screen. Tested: the filter is still set after a reload.",
        actions: [{ id: "undo", label: "Undo", confirm: "Undo it?" }]
      }
    },
    decision: {
      page: {
        ...base,
        ...needs,
        title: "List jumps when you come back",
        text: "Should the list keep your place when you come back from a thread, or start at the top with the newest one?",
        actions: [{ id: "answer", label: "Answer", primary: true }],
        input: { mode: "steer", placeholder: "Your answer…" }
      }
    },
    "cant-reproduce": {
      page: {
        ...base,
        ...needs,
        title: "Sidebar flickers sometimes",
        text: "Two agents couldn't make it happen. Say where you saw it and what you did just before.",
        actions: [{ id: "add-detail", label: "Add detail", primary: true }],
        input: { mode: "detail", placeholder: "Where did you see it?" }
      }
    },
    "pr-open": {
      page: {
        ...base,
        ...needs,
        title: "Headers fit on small phones",
        text: "The review found a problem the agent could not fix.",
        pictures: { before: drawing(true), after: drawing(false), w: 260, h: 150, where: "on the phone, dark" },
        actions: [
          { id: "merge", label: "Merge", primary: true },
          { id: "close", label: "Close", confirm: "Close it?" }
        ]
      }
    },
    "in-a-thread": {
      page: { ...base, title: "Gemini runs lose their finished work", by: { mark: "none", word: "In a thread", ...took(gemini, 21) }, actions: [{ id: "open-thread", label: "Open the thread", threadId: "t2" }] }
    },
    "in-line": {
      page: { ...base, title: "Retry link does nothing", by: { mark: "spin", word: "In line" }, text: "The agent ran out of time. Another try starts by itself.", actions: [], input: { mode: "detail", placeholder: ASK } }
    }
  };
}

/** The run of a page, as the state stream carries it. */
export function runOf(page) {
  const running = Boolean(page.now);
  return { id: page.runId, slot: 1, status: running ? "running" : "merged", startedAt: page.by.from ?? new Date().toISOString(), agent: page.by.agent ?? gemini, end: null, threadId: "t1", day: "today", live: running, external: false, hasWorktree: false, canStop: running, canSteer: true, canDiscard: false, canRevert: false, needsYou: false, page };
}

/** The job's hidden thread, with a short conversation for Details. */
export function jobThread(workspaceId, title) {
  const at = new Date().toISOString();
  const thread = { id: "t1", workspaceId, title, activeAgent: "antigravity", mode: "edit", autoRunId: "r1", createdAt: at, updatedAt: at };
  const message = (id, role, content) => ({ id, threadId: "t1", role, agent: role === "user" ? undefined : "antigravity", content, createdAt: at, metadata: {} });
  return { thread, messages: [message("m1", "user", "The input box stays tall after I clear it."), message("m2", "assistant", "The box kept the height of the longest draft. It now takes its height from the text again.")] };
}

/** Any project of the scratch hub: the job's thread has to live somewhere. */
export async function anyWorkspace(base) {
  const list = await (await fetch(`${base}/api/workspaces`)).json();
  return (list.workspaces ?? list)[0].id;
}

/** Feeds a page to the app and opens it with a real press on the card. The viewport is already set. */
export async function openJobPage(page, { base, workspaceId, state }) {
  const glance = glanceStates()["two-jobs"];
  glance.running = [{ ...glance.running[0], threadId: "t1", title: "Open this job" }];
  glance.pill = { state: "building", label: "1 building", short: "1" };
  await page.addInitScript(glanceInitScript(stateWith(glance, [runOf(state.page)]), { t1: jobThread(workspaceId, state.page.title) }));
  await page.goto(`${base}/?autoRuns=1`);
  await page.waitFor(".glance-open", 15_000);
  await page.sleep(400);
  const at = await page.evaluate(`(() => { const r = document.querySelector(".glance-open").getBoundingClientRect(); return { x: r.left + 40, y: r.top + 20 }; })()`);
  await page.mouseDown(at.x, at.y);
  await page.mouseUp(at.x, at.y);
  await page.waitFor("[data-job-page]", 10_000);
  await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
  await page.sleep(700);
}

/**
 * What an open job page breaks: something banned in the result block (the one number allowed
 * is the fix in "Already fixed in #248"), colour that is not the amber of "Needs you", a page
 * that scrolls, more than one filled button, or a message box that says something else.
 */
export async function jobPageProblems(page, state) {
  const bad = [];
  const m = await page.evaluate(`(${cardLimitsInPage.toString()})("[data-job-page]")`);
  if (!m) return ["the job page did not open"];
  const text = state.page.by.word?.startsWith("Already fixed in #") ? m.text.replaceAll("#248", "") : m.text;
  for (const re of BANNED_ON_CARD) if (re.test(text)) bad.push(`banned in the result block: ${re} in "${m.text}"`);
  for (const c of m.coloured) bad.push(`colour that is not "needs you": ${c}`);
  if (m.amber !== (state.page.by.mark === "needs-you" ? 1 : 0)) bad.push(`${m.amber} amber dot(s)`);
  if (m.pageScrolls) bad.push("the page scrolls");
  const filled = await page.evaluate(`document.querySelectorAll("[data-job-page] .glance-btn:not([data-quiet])").length`);
  if (filled !== state.page.actions.filter((a) => a.primary).length) bad.push(`${filled} filled button(s)`);
  const placeholder = await page.evaluate(`document.querySelector('textarea[aria-label="Message"]')?.placeholder ?? null`);
  if (placeholder !== state.page.input.placeholder) bad.push(`the message box says "${placeholder}"`);
  if (await page.evaluate(`document.querySelectorAll("main [data-message-id]").length`)) bad.push("the conversation shows before Details is pressed");
  return bad;
}

/**
 * Runs in the page. The rows of a result block (the app's, or the mockup's `.thr`), each as
 * its box from the block's own left and top edge, with the type it is set in.
 */
export function blockRows(root, index = 0) {
  const block = document.querySelectorAll(root)[index];
  if (!block) return null;
  const from = block.getBoundingClientRect();
  // The mockup draws its phones smaller than life.
  const scale = from.width / block.offsetWidth;
  const pick = {
    title: ".job-title, h3",
    by: ".job-by, .by",
    text: ".job-text, p",
    bar: ".glance-seg, .seg",
    names: ".glance-names, .names",
    before: ".job-picture, figure",
    frame: ".job-picture-frame, .pic",
    caption: ".job-picture-name, figcaption",
    button: ".job-acts .glance-btn, .acts .btn",
    details: ".job-details-toggle, .acts .q"
  };
  const rows = {};
  for (const [name, sel] of Object.entries(pick)) {
    const el = block.querySelector(sel);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    const one = (n) => Math.round((n / scale) * 10) / 10;
    rows[name] = { x: one(r.left - from.left), y: one(r.top - from.top), w: one(r.width), h: one(r.height), font: st.fontSize, weight: st.fontWeight, line: st.lineHeight, color: st.color, bg: st.backgroundColor, radius: st.borderTopLeftRadius };
  }
  return { width: from.width, rows };
}
