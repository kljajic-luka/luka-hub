#!/usr/bin/env node
/* global console, fetch, setTimeout */
/**
 * Recovery actions (iPhone audit 16; ADR 0075 F41, F42, F43, F47, S10, S11, S19). A throwaway hub
 * with fake engine commands first in PATH (Claude refuses to run: no personal config folder), a
 * replayed Antigravity, a counting proxy in front, and a phone-width Chromium page.
 *
 *   node ops/qa/scripts/recovery-actions.mjs --out /tmp/rec                 assert (the after)
 *   node ops/qa/scripts/recovery-actions.mjs --measure --web /path/to/dist  print what an older page does (a before)
 *   node ops/qa/scripts/recovery-actions.mjs --width 1440 --theme dark --reduced-motion
 *
 * Phases, each counting the chat sends that reach the hub:
 *   send      Send on a thread whose engine the hub calls unavailable: held, draft kept, why and who else.
 *   build     Start building on that engine: held with the reason; the thread keeps its mode and folder.
 *   edit      Send as new message on that engine: held in the editor, nothing reaches the hub.
 *   recovered The engine comes back while the hold shows: the hold lets go without a reload, and
 *             nothing is sent by itself.
 *   card      A real failed turn: one plain reason, one lead action, alternatives under More, named
 *             engines, sanitized Details, no Accounts panel.
 *   codex     Codex is the only ready engine: it is named, never pressed or preselected (AGENTS.md).
 *   refused   Hand off with an edited brief while the Mac is paused: nothing is sent, the panel and
 *             the brief stay, and the page says why.
 *   handoff   Hand off, tapped twice: one send, the picker follows only once the hub took it, and the
 *             old card turns into a record with no Retry (S11).
 *   race      A newer turn arrives from another device after the card was drawn: the tap sends nothing.
 *   relaunch  The hub dies right after a send, before it saved a reply, and starts again: the thread
 *             shows the failure card (F47); with the Mac paused its Retry sends nothing; its answer
 *             then lost on the way back, Retry starts one turn on a working engine.
 *   fixture   The sample thread that is Failed with no saved reply shows the same card.
 *   review    The diff review offers a ready engine and says why Claude is not on offer (S19).
 *   continue  An interrupted turn's Continue, tapped after another device's newer turn failed and
 *             before this page saw it: nothing is sent.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { cleanGitEnv, liveHub } from "../changes/live.mjs";
import { ensureBuild } from "../hub.mjs";
import { lossProxy, pauseHub, resumeHub } from "../lossProxy.mjs";

process.removeAllListeners("warning");

const ALL = ["send", "build", "edit", "recovered", "card", "codex", "refused", "handoff", "race", "relaunch", "fixture", "review", "continue"];

function parseArgs(argv) {
  const o = { out: null, web: null, measure: false, width: 390, theme: "light", reducedMotion: false, phases: ALL };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[(i += 1)];
    if (a === "--out") o.out = path.resolve(next());
    else if (a === "--web") o.web = path.resolve(next());
    else if (a === "--measure") o.measure = true;
    else if (a === "--width") o.width = Number(next());
    else if (a === "--theme") o.theme = next();
    else if (a === "--reduced-motion") o.reducedMotion = true;
    else if (a === "--phases") o.phases = next().split(",");
    else throw new Error(`Unknown option ${a}`);
  }
  return o;
}

/** Fake `claude`, `codex`, `agy` and `grok` first in PATH: nothing real can run, whatever the hub looks up. */
function fakeEngines(dir) {
  const bin = path.join(dir, "fakebin");
  fs.mkdirSync(bin, { recursive: true });
  for (const tool of ["claude", "codex", "agy", "grok"]) {
    fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\necho "${tool}: not logged in" >&2\nexit 1\n`, { mode: 0o755 });
  }
  process.env.PATH = `${bin}:${process.env.PATH}`;
}

/** Turn 1 of the replay streams for about 4 s and stops without a result (a failed run); later turns succeed. */
function failingStream(file) {
  const conv = "conv-recovery-1";
  const lines = [
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "Looking at the sync. " } },
    { replay: { sleep: 4000 } }
  ];
  fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
  return file;
}

const READ = `(() => {
  const text = document.body.innerText;
  const cards = [...document.querySelectorAll("[data-recovery-card]")];
  const live = cards.filter((c) => !c.hasAttribute("data-recovery-superseded"));
  const card = live.at(-1) ?? null;
  const btns = (root) => root ? [...root.querySelectorAll("button")].filter((b) => b.offsetParent !== null).map((b) => ({ text: b.innerText.trim(), primary: b.classList.contains("btn-primary"), action: b.getAttribute("data-recovery-action"), disabled: b.disabled, h: Math.round(b.getBoundingClientRect().height), w: Math.round(b.getBoundingClientRect().width) })) : [];
  const hold = document.querySelector("[data-engine-hold]");
  const field = document.querySelector('textarea[aria-label="Message"]');
  const send = document.querySelector('button[aria-label="Send message"]');
  const approve = document.querySelector("[data-plan-approve]");
  return {
    cards: cards.length,
    records: cards.filter((c) => c.hasAttribute("data-recovery-superseded")).length,
    recordButtons: cards.filter((c) => c.hasAttribute("data-recovery-superseded")).flatMap((c) => btns(c).map((b) => b.action ?? b.text)),
    held: Boolean(document.querySelector("[data-held-failure]")),
    headline: card?.querySelector(".font-semibold")?.innerText.trim() ?? null,
    summary: card?.querySelector("p")?.innerText.trim() ?? null,
    cardText: card?.innerText ?? null,
    buttons: btns(card),
    hold: hold ? hold.innerText.replace(/\\s+/g, " ").trim() : null,
    holdButtons: btns(hold),
    draft: field?.value ?? null,
    sendDisabled: send ? send.disabled : null,
    approve: approve ? { disabled: approve.disabled, line: approve.parentElement?.innerText.replace(/\\s+/g, " ").trim() } : null,
    accountsPanel: /Accounts panel/.test(text),
    otherAgent: /the other agent/i.test(text),
    homePath: /\\/Users\\/|\\/home\\//.test(text),
    review: document.querySelector("[data-review-diff]")?.innerText.replace(/\\s+/g, " ").trim() ?? null,
    toasts: [...document.querySelectorAll('[role="status"], [role="alert"], .toast, [data-sonner-toast]')].map((el) => el.innerText.trim()).filter(Boolean).slice(-6)
  };
})()`;

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const out = o.out ?? fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-recovery-"));
  fs.mkdirSync(out, { recursive: true });
  if (!o.web) console.log(`recovery: web build ${ensureBuild(out)}`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-recovery-hub-"));
  cleanGitEnv();
  fakeEngines(scratch);
  const replay = failingStream(path.join(scratch, "recovery-stream.jsonl"));
  const replayState = path.join(scratch, "agy-replay-state.json");
  let hub = await liveHub(scratch, { agyReplay: replay, freshConnections: true, ...(o.web ? { webDist: o.web } : {}) });
  const proxy = await lossProxy(hub.base);
  const { threads } = await (await fetch(`${hub.base}/api/threads`)).json();
  const byTitle = (title) => {
    const t = threads.find((x) => x.title === title);
    if (!t) throw new Error(`No sample thread "${title}"`);
    return t;
  };
  const claudeThread = byTitle("Onboarding copy for the first lesson");
  const agyThread = byTitle("Practice streaks on the home screen");
  const planThread = byTitle("Lesson plan for week two");
  const fixtureThread = byTitle("Sync the practice log to iCloud");
  const raceThread = byTitle("Release checklist");
  // Claude threads with no question open.
  const editThread = raceThread;
  const refusedThread = claudeThread;
  const report = { web: o.web ? "before" : "after", width: o.width, theme: o.theme, reducedMotion: o.reducedMotion, phases: {} };
  const failures = [];
  const check = (phase, ok, message) => {
    if (!ok) failures.push(`${phase}: ${message}`);
  };
  /** Sends straight to the hub, past the counting proxy: another device, or a setup step. */
  const direct = async (thread, agent, prompt) => {
    const res = await fetch(`${hub.base}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent, explicitTarget: true, prompt, threadId: thread.id, workspaceId: thread.workspaceId, mode: thread.mode })
    });
    return res.text();
  };
  const threadNow = async (id) => (await fetch(`${hub.base}/api/threads/${id}`)).json();
  const statusOf = async (id) => ((await (await fetch(`${hub.base}/api/runs/active`)).json()).threadStatuses ?? []).find((s) => s.threadId === id);
  const settle = async (id, ms = 20_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
      const runs = (await (await fetch(`${hub.base}/api/runs/active`)).json()).runs ?? [];
      if (!runs.some((r) => r.threadId === id)) return true;
    }
    return false;
  };
  const replayTurn = (n) => fs.writeFileSync(replayState, JSON.stringify({ count: n - 1 }));

  let chrome;
  try {
    const launched = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
    const browser = await connect(launched.wsUrl);
    const page = await browser.page();
    const mobile = o.width < 700;
    await page.setViewport({ width: o.width, height: mobile ? 844 : 900, mobile, scale: mobile ? 2 : 1 });
    await page.setMedia({ theme: o.theme, reducedMotion: o.reducedMotion });
    // The hub's engine list as the page reads it, with one engine marked down while
    // localStorage "qaDown" names it: an engine that comes back without the page reloading.
    await page.addInitScript(`(() => {
      const real = window.fetch.bind(window);
      window.__qaTelemetryReads = 0;
      // localStorage "qaFreeze": the page's reads answer from their last copy, as a page that has
      // not polled yet would. Cleared, reads go to the hub again.
      const copies = new Map();
      window.fetch = async (input, init) => {
        const url = String(input?.url ?? input);
        const get = !init?.method || init.method === "GET";
        if (get && url.includes("/api/") && localStorage.getItem("qaFreeze") && copies.has(url)) return copies.get(url).clone();
        const res = await real(input, init);
        if (get && url.includes("/api/") && res.ok && !(res.headers.get("content-type") ?? "").includes("event-stream")) copies.set(url, res.clone());
        if (!url.includes("/api/telemetry") || !res.ok) return res;
        window.__qaTelemetryReads += 1;
        const down = localStorage.getItem("qaDown");
        if (!down) return res;
        const body = await res.clone().json().catch(() => null);
        if (!body || !Array.isArray(body.agents)) return res;
        body.agents = body.agents.map((a) => (a.id === down ? { ...a, available: false, unavailableReason: "Installed agy CLI does not list -p/--print" } : a));
        return new Response(JSON.stringify(body), { status: res.status, headers: res.headers });
      };
    })()`);
    const read = () => page.evaluate(READ);
    const tag = `${o.width}-${o.theme}${o.reducedMotion ? "-reduced" : ""}`;
    const shot = (name) => page.screenshot(path.join(out, `${name}-${tag}.png`));
    const open = async (threadId) => {
      await page.goto(`${proxy.url}/?thread=${threadId}`);
      await page.waitFor('textarea[aria-label="Message"]', 20_000);
      await page.sleep(1800);
    };
    const until = async (expr, ms = 15_000) => {
      for (const end = Date.now() + ms; Date.now() < end; await page.sleep(200)) {
        if (await page.evaluate(`Boolean(${expr})`)) return true;
      }
      return false;
    };
    const click = (selector) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); return true; })()`);
    const clickText = (root, words) => page.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(`${root} button`)})].find((b) => b.innerText.trim() === ${JSON.stringify(words)}); if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); return true; })()`);
    const setDraft = (text) => page.evaluate(`(() => {
      const t = document.querySelector('textarea[aria-label="Message"]');
      t.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ${JSON.stringify(text)});
      t.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
    const pressEnter = () => page.evaluate(`(() => { const t = document.querySelector('textarea[aria-label="Message"]'); t.focus(); t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true })); return true; })()`);

    // --- send: the thread's engine cannot run (F42) ---
    if (o.phases.includes("send")) {
      await open(claudeThread.id);
      const words = "Draft the lesson two intro";
      await setDraft(words);
      await page.sleep(400);
      const posts = proxy.counts.chatPosts;
      const before = await read();
      await click('button[aria-label="Send message"]');
      await pressEnter();
      await page.sleep(1200);
      const after = await read();
      await shot("send-held");
      report.phases.send = { before: { hold: before.hold, holdButtons: before.holdButtons, sendDisabled: before.sendDisabled }, after: { draft: after.draft, hold: after.hold }, posts: proxy.counts.chatPosts - posts };
      check("send", proxy.counts.chatPosts - posts === 0, "a send reached the hub for an engine it calls unavailable");
      check("send", after.draft === words, `the draft was "${after.draft}"`);
      check("send", /Claude is not set up for your personal account on the Mac/.test(before.hold ?? ""), `hold line was "${before.hold}"`);
      check("send", before.holdButtons.some((b) => b.text === "Use Antigravity") && before.holdButtons.some((b) => b.text === "Use Codex"), `choices were ${JSON.stringify(before.holdButtons.map((b) => b.text))}`);
      check("send", before.sendDisabled === true, "Send was not held");
      check("send", before.holdButtons.every((b) => b.h >= (mobile ? 44 : 28)), `a hold button is under 44 pt: ${JSON.stringify(before.holdButtons)}`);
      await setDraft("");
    }

    // --- build: Start building on that engine (F42) ---
    if (o.phases.includes("build")) {
      const was = (await threadNow(planThread.id)).thread;
      await open(planThread.id);
      await clickText("[data-craft='kickoff-plan']", "Review plan");
      await page.sleep(600);
      const posts = proxy.counts.chatPosts;
      const before = await read();
      await click("[data-plan-approve]");
      await page.evaluate(`(() => { const c = document.querySelector("[data-craft='kickoff-plan']"); c?.focus(); c?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); return true; })()`);
      await page.sleep(1500);
      const now = (await threadNow(planThread.id)).thread;
      const chip = await page.evaluate(`document.querySelector("[data-calm-status] .calm-status-line")?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
      await shot("build-held");
      report.phases.build = { chip, approve: before.approve, hold: before.hold, posts: proxy.counts.chatPosts - posts, mode: [was.mode, now.mode], worktree: [Boolean(was.worktreePath), Boolean(now.worktreePath)] };
      check("build", proxy.counts.chatPosts - posts === 0, "Start building dispatched on an unavailable engine");
      check("build", before.approve?.disabled === true && /not set up/.test(before.approve?.line ?? ""), `the button was ${JSON.stringify(before.approve)}`);
      check("build", now.mode === was.mode && now.worktreePath === was.worktreePath, "the thread's mode or folder changed");
      check("build", chip === "Needs you · Plan waits: Claude cannot run", `the status says "${chip}"`);
    }

    // --- edit: Send as new message on an engine that cannot run (review item 2) ---
    if (o.phases.includes("edit")) {
      await open(editThread.id);
      const posts = proxy.counts.chatPosts;
      // On touch the sent message's actions come with a tap on its bubble.
      await page.evaluate(`(() => { const row = [...document.querySelectorAll("[data-user-prompt]")].at(-1); (row?.querySelector("[aria-haspopup]") ?? row)?.click(); return true; })()`);
      await until(`document.querySelector('button[aria-label="Edit as new message"]')`, 5000);
      const opened = await page.evaluate(`(() => { const b = [...document.querySelectorAll('button[aria-label="Edit as new message"]')].at(-1); if (!b) return false; b.click(); return true; })()`);
      const editing = await until("document.querySelector('textarea[aria-label=\"Edit as a new message\"]')", 5000);
      await shot("edit-open");
      if (!editing) throw new Error(`edit: no editor opened (button found: ${opened})`);
      await page.evaluate(`(() => {
        const t = document.querySelector('textarea[aria-label="Edit as a new message"]');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, "Pick a softer click sound");
        t.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      })()`);
      await page.sleep(300);
      await clickText("[data-sent-editor]", "Send as new message");
      await page.sleep(2000);
      const said = await page.evaluate(`document.querySelector("[data-sent-editor] [role=alert]")?.innerText.trim() ?? null`);
      const stillOpen = await page.evaluate(`document.querySelector('textarea[aria-label="Edit as a new message"]')?.value ?? null`);
      await shot("edit-held");
      const sent = (await threadNow(editThread.id)).messages.filter((m) => m.role === "user" && /softer click/.test(m.content)).length;
      report.phases.edit = { opened, posts: proxy.counts.chatPosts - posts, said, stillOpen, sent };
      check("edit", opened, "no Edit as new message on the sent message");
      check("edit", proxy.counts.chatPosts - posts === 0 && sent === 0, "Send as new message reached the hub for an engine it calls unavailable");
      check("edit", /Claude is not set up for your personal account on the Mac\. Nothing was sent\./.test(said ?? ""), `the editor said "${said}"`);
      check("edit", stillOpen === "Pick a softer click sound", "the edit was lost");
    }

    // --- recovered: the engine comes back while the hold shows (review item 4) ---
    if (o.phases.includes("recovered")) {
      await open(agyThread.id);
      await page.evaluate("(localStorage.setItem('qaDown', 'antigravity'), true)");
      await open(agyThread.id);
      const held = await until("document.querySelector('[data-engine-hold]')", 20_000);
      const heldLine = (await read()).hold;
      await setDraft("Count a rest day as practice");
      const posts = proxy.counts.chatPosts;
      const reads0 = await page.evaluate("window.__qaTelemetryReads");
      await page.evaluate("(localStorage.removeItem('qaDown'), true)");
      const released = await until("!document.querySelector('[data-engine-hold]')", 45_000);
      const after = await read();
      await shot("recovered");
      report.phases.recovered = { held, heldLine, released, reads: (await page.evaluate("window.__qaTelemetryReads")) - reads0, posts: proxy.counts.chatPosts - posts, draft: after.draft, sendDisabled: after.sendDisabled };
      check("recovered", held && /Antigravity is not available on the Mac/.test(heldLine ?? ""), `no hold for a down engine: "${heldLine}"`);
      check("recovered", released, "the hold stayed after the engine came back, with no reload");
      check("recovered", proxy.counts.chatPosts - posts === 0, "something was sent by itself when the engine came back");
      check("recovered", after.draft === "Count a rest day as practice" && after.sendDisabled === false, `draft "${after.draft}", Send disabled ${after.sendDisabled}`);
      await setDraft("");
    }

    // --- card: a real failure, plain words (F41, F43, S10) ---
    if (o.phases.includes("card")) {
      await direct(claudeThread, "claude", "Write the lesson two intro");
      await open(claudeThread.id);
      await until("document.querySelector('[data-recovery-card]')");
      const first = await read();
      await shot("card");
      await click("[data-recovery-more]");
      await page.sleep(300);
      await clickText("[data-recovery-card]", "Details");
      await page.sleep(300);
      const opened = await read();
      await shot("card-more-details");
      report.phases.card = { headline: first.headline, summary: first.summary, buttons: first.buttons, more: opened.buttons, details: opened.cardText };
      const lead = first.buttons.filter((b) => b.primary);
      check("card", !first.accountsPanel && !first.otherAgent, "the card points to an Accounts panel or 'the other agent'");
      check("card", first.headline === "Claude is not set up on the Mac", `headline "${first.headline}"`);
      check("card", /Antigravity or Codex can take this turn/.test(first.summary ?? ""), `summary "${first.summary}"`);
      check("card", lead.length === 1 && lead[0].text === "Hand off", `lead ${JSON.stringify(lead)}`);
      check("card", !first.buttons.some((b) => b.action === "retry" || b.action === "continue_session"), "Retry or Continue is offered on an engine that cannot run");
      check("card", opened.buttons.some((b) => b.action === "health"), "Open Health is not under More");
      check("card", !opened.homePath && /CLAUDE_CONFIG_DIR/.test(opened.cardText ?? ""), "Details lost the setting's name or show a home folder");
      // 44 pt on a phone; with a pointer the quiet Details disclosure is a text link.
      check("card", first.buttons.every((b) => b.h >= (mobile ? 44 : b.text === "Details" ? 16 : 28)), `a card button is small: ${JSON.stringify(first.buttons)}`);
    }

    // --- codex: Codex is the only ready engine (re-review item 2) ---
    if (o.phases.includes("codex")) {
      await open(claudeThread.id);
      await page.evaluate("(localStorage.setItem('qaDown', 'antigravity'), true)");
      await open(claudeThread.id);
      await until("document.querySelector('[data-recovery-card]')");
      await click('[data-recovery-action="handoff"]');
      await until("document.querySelector('[data-recovery-handoff]')", 5000);
      const panel = await page.evaluate(`(() => {
        const p = document.querySelector("[data-recovery-handoff]");
        return {
          chips: [...(p?.querySelectorAll('[aria-label="Hand off to"] button') ?? [])].map((b) => ({ text: b.innerText.trim(), pressed: b.getAttribute("aria-pressed") })),
          send: p?.querySelector('[data-recovery-action="send-handoff"]')?.innerText.trim() ?? null
        };
      })()`);
      await shot("codex-only-panel");
      await clickText("[aria-label='Hand off to']", "Codex");
      await page.sleep(400);
      const picked = await page.evaluate(`document.querySelector('[data-recovery-action="send-handoff"]')?.innerText.trim() ?? null`);
      await open(editThread.id);
      await until("document.querySelector('[data-engine-hold]')", 10_000);
      const bar = (await read()).holdButtons;
      await shot("codex-only-hold");
      await page.evaluate("(localStorage.removeItem('qaDown'), true)");
      report.phases.codex = { panel, picked, bar };
      check("codex", panel.chips.length === 1 && panel.chips[0].text === "Codex" && panel.chips[0].pressed !== "true", `the panel preselected ${JSON.stringify(panel.chips)}`);
      check("codex", panel.send === null, `the panel offered "${panel.send}" before Codex was picked`);
      check("codex", picked === "Hand off to Codex", `after picking Codex: "${picked}"`);
      check("codex", bar.some((b) => b.text === "Use Codex") && !bar.some((b) => b.text === "Use Codex" && b.primary), `the bar's choices ${JSON.stringify(bar)}`);
    }

    // --- refused: Hand off while the Mac is paused keeps the panel and the brief (review item 1) ---
    if (o.phases.includes("refused")) {
      await direct(refusedThread, "claude", "Draft the week three plan");
      await open(refusedThread.id);
      await until("document.querySelector('[data-recovery-card]')");
      await click('[data-recovery-action="handoff"]');
      await until("document.querySelector('[data-recovery-handoff]')");
      await clickText("[data-recovery-handoff]", "Preview / Edit handoff brief");
      const brief = "Keep the week three plan short: two grooves, one rest day.";
      await until("document.querySelector('[data-recovery-handoff] textarea')", 10_000);
      await page.evaluate(`(() => {
        const t = document.querySelector("[data-recovery-handoff] textarea");
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ${JSON.stringify(brief)});
        t.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      })()`);
      await page.sleep(300);
      const posts = proxy.counts.chatPosts;
      pauseHub(hub.child);
      const lost = await until("/(Mac|Hub) unreachable/.test(document.body.innerText)", 30_000);
      await click('[data-recovery-action="send-handoff"]');
      await page.sleep(1500);
      const after = await read();
      const panel = await page.evaluate(`({ open: Boolean(document.querySelector("[data-recovery-handoff]")), brief: document.querySelector("[data-recovery-handoff] textarea")?.value ?? null })`);
      await shot("refused-mac-paused");
      resumeHub(hub.child);
      await until("!/(Mac|Hub) unreachable/.test(document.body.innerText)", 30_000);
      await page.sleep(1500);
      const kept = await page.evaluate(`({ open: Boolean(document.querySelector("[data-recovery-handoff]")), brief: document.querySelector("[data-recovery-handoff] textarea")?.value ?? null })`);
      const why = after.toasts.filter((t) => /Mac is not answering/.test(t));
      report.phases.refused = { lostLine: lost, posts: proxy.counts.chatPosts - posts, panel, kept, toasts: after.toasts };
      check("refused", proxy.counts.chatPosts - posts === 0, "the hand-off was sent while the Mac was paused");
      check("refused", panel.open && panel.brief === brief, `the panel closed or the brief was lost: ${JSON.stringify(panel)}`);
      check("refused", kept.open && kept.brief === brief, `after the Mac came back: ${JSON.stringify(kept)}`);
      check("refused", why.length === 1, `the page said why ${why.length} times: ${JSON.stringify(after.toasts)}`);
    }

    // --- handoff: explicit, once, then the old card is a record (S11) ---
    if (o.phases.includes("handoff")) {
      replayTurn(2);
      await open(claudeThread.id);
      await until("document.querySelector('[data-recovery-card]')");
      await click('[data-recovery-action="handoff"]');
      await until("document.querySelector('[data-recovery-handoff]')");
      const chips = await page.evaluate(`[...document.querySelectorAll('[aria-label="Hand off to"] button')].map((b) => b.innerText.trim())`);
      await clickText("[aria-label='Hand off to']", "Antigravity");
      await page.sleep(300);
      const agentBefore = (await threadNow(claudeThread.id)).thread.activeAgent;
      const posts = proxy.counts.chatPosts;
      // Two taps, as a hurried thumb would.
      await page.evaluate(`(() => { const b = document.querySelector('[data-recovery-action="send-handoff"]'); b.click(); b.click(); return true; })()`);
      await settle(claudeThread.id);
      await page.sleep(2500);
      const after = await read();
      const data = await threadNow(claudeThread.id);
      await shot("handoff-record");
      report.phases.handoff = { chips, posts: proxy.counts.chatPosts - posts, agent: [agentBefore, data.thread.activeAgent], records: after.records, recordButtons: after.recordButtons, last: data.messages.at(-1)?.content?.slice(0, 60) };
      check("handoff", chips.join(",") === "Antigravity,Codex", `targets ${chips}`);
      check("handoff", proxy.counts.chatPosts - posts === 1, `${proxy.counts.chatPosts - posts} sends for one hand-off`);
      check("handoff", data.thread.activeAgent === "antigravity", `the thread is on ${data.thread.activeAgent}`);
      check("handoff", after.records >= 1 && after.recordButtons.every((b) => b === "Details" || b === "dismiss"), `the old card offers ${JSON.stringify(after.recordButtons)}`);
    }

    // --- race: a newer turn arrived after the card was drawn (S11) ---
    if (o.phases.includes("race")) {
      await direct(raceThread, "claude", "Add the store screenshots to the checklist");
      await open(raceThread.id);
      await until("document.querySelector('[data-recovery-card]')");
      await click('[data-recovery-action="handoff"]');
      await until("document.querySelector('[data-recovery-handoff]')");
      replayTurn(2);
      await direct(raceThread, "antigravity", "From the Mac: list what the checklist still misses");
      await settle(raceThread.id);
      const posts = proxy.counts.chatPosts;
      await click('[data-recovery-action="send-handoff"]');
      await page.sleep(2500);
      const after = await read();
      await shot("race-newer-turn");
      const data = await threadNow(raceThread.id);
      report.phases.race = { posts: proxy.counts.chatPosts - posts, toasts: after.toasts, userTurns: data.messages.filter((m) => m.role === "user").length };
      check("race", proxy.counts.chatPosts - posts === 0, "the stale card dispatched over a newer turn");
    }

    // --- relaunch: a failure with no saved reply survives a hub restart (F47) ---
    if (o.phases.includes("relaunch")) {
      let state = null;
      for (const delay of [150, 220, 300, 120, 400]) {
        replayTurn(1);
        void direct(agyThread, "antigravity", `Rebuild the streak cache (${delay})`).catch(() => undefined);
        await new Promise((r) => setTimeout(r, delay));
        const next = await hub.restart();
        hub = { ...hub, ...next };
        proxy.retarget(hub.base);
        await new Promise((r) => setTimeout(r, 1200));
        const data = await threadNow(agyThread.id);
        const status = await statusOf(agyThread.id);
        state = { delay, last: data.messages.at(-1)?.role, status: status?.status, reason: status?.reason };
        if (state.last === "user" && state.status === "error") break;
      }
      report.phases.relaunch = { persisted: state };
      check("relaunch", state?.last === "user" && state?.status === "error", `no persisted failure without a reply: ${JSON.stringify(state)}`);
      await open(agyThread.id);
      const shown = await until("document.querySelector('[data-held-failure]')", 10_000);
      const first = await read();
      await shot("relaunch-held");
      report.phases.relaunch.card = { shown, headline: first.headline, summary: first.summary, buttons: first.buttons };
      check("relaunch", shown, "the thread shows no failure after the relaunch");
      check("relaunch", first.buttons.some((b) => b.action === "retry" && b.primary), `lead ${JSON.stringify(first.buttons)}`);
      check("relaunch", !/Antigravity (hit|is|needs)/.test(first.cardText ?? ""), "the card invents an engine cause");
      // The Mac pauses: Retry waits, nothing is sent.
      const posts0 = proxy.counts.chatPosts;
      pauseHub(hub.child);
      const lost = await until("/(Mac|Hub) unreachable/.test(document.body.innerText)", 30_000);
      await click('[data-recovery-action="retry"]');
      await page.sleep(1500);
      await shot("relaunch-mac-paused");
      resumeHub(hub.child);
      await until("!/(Mac|Hub) unreachable/.test(document.body.innerText)", 30_000);
      await page.sleep(3000);
      report.phases.relaunch.paused = { lostLine: lost, posts: proxy.counts.chatPosts - posts0 };
      check("relaunch", proxy.counts.chatPosts - posts0 === 0, "Retry sent while the Mac was paused");
      // Retry, its answer lost on the way back: the hub takes one turn and the page finds it.
      replayTurn(2);
      proxy.dropChatAnswers(1);
      const posts1 = proxy.counts.chatPosts;
      await until("document.querySelector('[data-recovery-action=\"retry\"]')", 10_000);
      await click('[data-recovery-action="retry"]');
      await page.sleep(2500);
      await click('[data-recovery-action="retry"]');
      await settle(agyThread.id);
      await page.sleep(2500);
      const data = await threadNow(agyThread.id);
      const asked = data.messages.filter((m) => m.role === "user" && /Rebuild the streak cache/.test(m.content));
      const after = await read();
      await shot("relaunch-recovered");
      report.phases.relaunch.retry = { posts: proxy.counts.chatPosts - posts1, dropped: proxy.counts.dropped, sameRequest: asked.length, attempts: state?.delay, last: data.messages.at(-1)?.content?.slice(0, 60), held: after.held };
      check("relaunch", data.messages.at(-1)?.role === "assistant" && !data.messages.at(-1)?.metadata?.error, "Retry did not recover on a working engine");
      check("relaunch", !after.held, "the failure card stayed after the recovery");
    }

    // --- fixture: the sample Failed thread with no saved reply (F47) ---
    if (o.phases.includes("fixture")) {
      await open(fixtureThread.id);
      const shown = await until("document.querySelector('[data-held-failure]')", 8_000);
      const first = await read();
      await shot("fixture-held");
      report.phases.fixture = { shown, headline: first.headline, buttons: first.buttons.map((b) => b.text) };
      check("fixture", shown, "the Failed sample thread shows no failure");
    }

    // --- review: the diff review names a ready engine (S19) ---
    if (o.phases.includes("review")) {
      fs.writeFileSync(path.join(hub.threads.A.cwd, "lesson-two.md"), "# Lesson two\n\nA first groove.\n");
      await open(claudeThread.id);
      // Review changes (⇧⌘D), then Commit…: the sheet the audit saw (13).
      await page.evaluate(`(document.dispatchEvent(new KeyboardEvent("keydown", { key: "D", code: "KeyD", metaKey: true, shiftKey: true, bubbles: true, cancelable: true })), true)`);
      await page.sleep(2000);
      await clickText("", "Commit…");
      const opened = await until("document.querySelector('[data-review-diff]')", 8_000);
      const after = await read();
      await shot("review");
      report.phases.review = { opened, review: after.review };
      if (opened) check("review", /Review diff with Antigravity/.test(after.review ?? "") && /Claude is not set up/.test(after.review ?? ""), `review row "${after.review}"`);
    }
    // --- continue: Continue is bound to its own card (re-review item 1) ---
    if (o.phases.includes("continue")) {
      let state = null;
      for (const delay of [1500, 2500, 1000, 3000]) {
        replayTurn(1);
        void direct(agyThread, "antigravity", `Tidy the streak copy (${delay})`).catch(() => undefined);
        await new Promise((r) => setTimeout(r, delay));
        const next = await hub.restart();
        hub = { ...hub, ...next };
        proxy.retarget(hub.base);
        await new Promise((r) => setTimeout(r, 1200));
        const last = (await threadNow(agyThread.id)).messages.at(-1);
        state = { delay, role: last?.role, interrupted: Boolean(last?.metadata?.interrupted) };
        if (state.role === "assistant" && state.interrupted) break;
      }
      check("continue", state?.interrupted, `no interrupted turn to continue: ${JSON.stringify(state)}`);
      await open(agyThread.id);
      const drawn = await until(`document.querySelector('[data-recovery-action="continue_session"]')`, 10_000);
      await shot("continue-card");
      // Another device sends a newer turn, which fails, while this page has not looked again.
      await page.evaluate("(localStorage.setItem('qaFreeze', '1'), true)");
      replayTurn(1);
      await direct(agyThread, "antigravity", "From the Mac: shorten the streak copy");
      await settle(agyThread.id);
      const newer = (await threadNow(agyThread.id)).messages.at(-1);
      const posts = proxy.counts.chatPosts;
      const tapped = await page.evaluate(`(() => { localStorage.removeItem("qaFreeze"); const b = document.querySelector('[data-recovery-action="continue_session"]'); if (!b) return false; b.click(); return true; })()`);
      await page.sleep(2500);
      await settle(agyThread.id);
      const after = await read();
      await shot("continue-race");
      const sent = (await threadNow(agyThread.id)).messages.filter((m) => m.role === "user" && /^Continue /.test(m.content ?? ""));
      report.phases.continue = { state, drawn, newer: { role: newer?.role, error: Boolean(newer?.metadata?.error) }, tapped, posts: proxy.counts.chatPosts - posts, continues: sent.map((m) => m.content.slice(0, 90)), toasts: after.toasts.filter((t) => /Nothing was sent/.test(t)) };
      check("continue", drawn && tapped, "no Continue on the interrupted card");
      check("continue", newer?.role === "assistant" && newer?.metadata?.error, "the newer turn did not fail as staged");
      check("continue", proxy.counts.chatPosts - posts === 0 && sent.length === 0, `Continue sent over a newer turn: ${JSON.stringify(sent.map((m) => m.content.slice(0, 90)))}`);
      check("continue", after.toasts.some((t) => /A newer turn is in this thread\. Nothing was sent\./.test(t)), `the page did not say why: ${JSON.stringify(after.toasts)}`);
    }
  } finally {
    resumeHub(hub.child);
    proxy.close();
    hub.child.kill("SIGKILL");
    chrome?.kill("SIGKILL");
    fs.writeFileSync(path.join(out, `recovery-${o.width}-${o.theme}${o.reducedMotion ? "-reduced" : ""}.json`), JSON.stringify({ report, failures }, null, 2));
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 4 });
  }
  console.log(JSON.stringify(report, null, 2));
  if (o.measure) return 0;
  if (failures.length) {
    console.error(`recovery: ${failures.length} failure(s)\n- ${failures.join("\n- ")}`);
    return 1;
  }
  console.log("recovery: PASS");
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
