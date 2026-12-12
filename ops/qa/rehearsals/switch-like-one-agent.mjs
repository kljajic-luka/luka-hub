#!/usr/bin/env node
/* global console, fetch, process, setTimeout, performance, TextDecoder */
/**
 * Rehearsal of "Switch like one agent" (agents plan, slice b; ADR 0057) on a scratch hub.
 *
 *   node ops/qa/rehearsals/switch-like-one-agent.mjs [--out DIR] [--keep]
 *
 * This one uses the real engines: Claude on the personal login in ~/.claude-personal and
 * Codex on the personal ChatGPT sign-in, through their own unmodified CLIs. It spends a
 * few small turns of the subscriptions and nothing else; it reads no token and no auth file.
 * The scratch hub has its own data folder, database, project and (empty) brain folder in a
 * temp folder that is deleted at the end (`--keep` leaves it). Auto-runs, self-update, the
 * retro, the morning brief, company runs, brain capture and the refresh of installed brain
 * copies are off, so nothing outside the temp folder is written by the hub. The live hub
 * and its kill switch are never touched.
 *
 * What it does, with real mouse events in headless Chrome:
 *   1. Claude writes a plan and asks one question card (a real turn from the composer).
 *   2. The Send menu opens with no network request; "Send and continue on Codex" is clicked.
 *   3. The brief Codex received holds the whole plan and the answered card.
 *   4. The timeline line is clicked and View brief shows that brief, byte for byte.
 *   5. Back to Claude and back to Codex inside their warm windows: both resume with a delta.
 *
 * Screenshots (1440 and 390 px, dark and light) and `rehearsal.json` go to --out, by
 * default qa-gallery/switch-like-one-agent/rehearsal. Exits 1 when a step fails.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { seedDatabase, seedProjectRepo } from "../fixtures.mjs";
import { ROOT, ensureBuild } from "../hub.mjs";

const argv = process.argv.slice(2);
const keep = argv.includes("--keep");
const outAt = argv.indexOf("--out");
const SHOTS = path.resolve(outAt >= 0 ? argv[outAt + 1] : path.join(ROOT, "qa-gallery", "switch-like-one-agent", "rehearsal"));
const SCR = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-switch-"));
const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".claude-personal");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = [];
const ok = (name, detail = "") => {
  results.push({ name, ok: true, detail });
  log("ok  ", name, detail);
};

// ---- The scratch hub -------------------------------------------------------------------

assert.notEqual(CLAUDE_CONFIG_DIR, path.join(os.homedir(), ".claude"), "the personal Claude profile, never the work one");
assert.ok(fs.existsSync(CLAUDE_CONFIG_DIR), "the personal Claude profile exists");
fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });
const built = ensureBuild(SHOTS);
if (built) log(built);

const HUB = path.join(SCR, "hub");
const stateDir = path.join(HUB, ".hub");
fs.mkdirSync(stateDir, { recursive: true });
fs.mkdirSync(path.join(SCR, "brain"), { recursive: true });
assert.ok(!HUB.startsWith(ROOT), "the scratch hub is outside this checkout");
const repo = seedProjectRepo(path.join(SCR, "projects", "rhythm"));
const dbPath = path.join(stateDir, "hub.sqlite");
await seedDatabase(ROOT, dbPath, repo);

const port = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => {
    const { port: p } = srv.address();
    srv.close(() => resolve(p));
  });
});
const base = `http://127.0.0.1:${port}`;
const hubLog = path.join(SCR, "hub.log");
const logFd = fs.openSync(hubLog, "a");
// Only what the hub needs: no webhook, token or API key from this shell reaches it.
const hub = spawn(process.execPath, [path.join(ROOT, "apps/server/dist/index.js")], {
  cwd: HUB,
  stdio: ["ignore", logFd, logFd],
  env: {
    PATH: process.env.PATH,
    // The real home: the Claude CLI finds its login through it. Everything the hub itself
    // would write there is switched off below.
    HOME: os.homedir(),
    // And the user name: the CLI looks its sign-in up in the keychain by it.
    USER: os.userInfo().username,
    LOGNAME: os.userInfo().username,
    TMPDIR: os.tmpdir(),
    PORT: String(port),
    HOST: "127.0.0.1",
    HUB_DIR: HUB,
    HUB_DB_PATH: dbPath,
    WEB_DIST_DIR: path.join(ROOT, "apps/web/dist"),
    BRAIN_DIR: path.join(SCR, "brain"),
    PROJECTS_ROOT: path.join(SCR, "projects"),
    CLAUDE_CONFIG_DIR,
    AGY_BIN: "/usr/bin/false",
    WHISPER_SERVER_BIN: "/usr/bin/false",
    LOCAL_MODEL_PATH: path.join(SCR, "no-model.gguf"),
    HUB_BRAIN_REFRESH: "off",
    HUB_BRAIN_CAPTURE: "off",
    HUB_VOICE: "false",
    HUB_RETRO: "off",
    HUB_THREAD_NAMES: "off",
    HUB_MORNING_BRIEF: "false",
    HUB_SELF_UPDATE: "off",
    HUB_AUTO_UPDATE: "off",
    HUB_AUTO_RUNS: "off",
    HUB_COMPANY_RUNS: "off",
    HUB_COMPANY_SWEEPS: "off",
    HUB_WATCH_REPOS: "-",
    PERSONAL_GIT_NAME: "QA Kit",
    PERSONAL_GIT_EMAIL: "qa@example.invalid"
  }
});
let chrome = null;
let browser = null;
const stop = () => {
  try {
    browser?.close();
  } catch {
    // Already closed.
  }
  chrome?.kill("SIGKILL");
  hub.kill("SIGTERM");
};
process.on("exit", () => {
  stop();
  if (keep) return;
  fs.rmSync(SCR, { recursive: true, force: true });
  // The Claude CLI keeps a session folder per working folder: drop the ones of this scratch hub.
  const token = path.basename(SCR);
  const projects = path.join(CLAUDE_CONFIG_DIR, "projects");
  for (const name of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    if (name.includes(token)) fs.rmSync(path.join(projects, name), { recursive: true, force: true });
  }
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));

for (let i = 0; ; i += 1) {
  if (hub.exitCode !== null) throw new Error(`the scratch hub exited: ${fs.readFileSync(hubLog, "utf8").slice(-1500)}`);
  try {
    if ((await fetch(`${base}/api/health`)).ok) break;
  } catch {
    // Not up yet.
  }
  if (i > 200) throw new Error("the scratch hub did not come up");
  await sleep(200);
}
log("scratch hub up on", base, "data in", HUB);

const api = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, { method, headers: { "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON.
  }
  return { status: res.status, json, text };
};
const until = async (what, fn, ms = 60_000, every = 250) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await sleep(every);
  }
};

// Both engines are there and signed in the way the rules ask.
const telemetry = (await api("GET", "/api/telemetry?workspaceId=qa-rhythm")).json;
const engine = (id) => telemetry.agents.find((a) => a.id === id);
assert.equal(engine("claude")?.available, true, "Claude is available on the scratch hub");
assert.equal(engine("codex")?.available, true, "Codex is available on the scratch hub");
const accounts = (await api("GET", "/api/accounts")).json.accounts;
const codexAccount = accounts.find((a) => a.agent === "codex");
assert.ok(!/sign in|signed out|api key/i.test(`${codexAccount?.quota?.note ?? ""} ${codexAccount?.quota?.error ?? ""}`), `Codex is signed in with ChatGPT: ${JSON.stringify(codexAccount?.quota)}`);
ok("scratch hub: Claude and Codex are available", `Codex usage source: ${codexAccount?.quota?.source}`);

const created = await api("POST", "/api/threads", { workspaceId: "qa-rhythm", title: "Weekly summary card", activeAgent: "claude", mode: "ask" });
assert.equal(created.status, 201, created.text);
const threadId = created.json.thread.id;
const thread = async () => (await api("GET", `/api/threads/${threadId}`)).json;
const settled = (count) =>
  until(`turn ${count} to finish`, async () => {
    const t = await thread();
    const replies = t.messages.filter((m) => m.role === "assistant");
    return !t.activeRun && replies.length >= count && !replies.at(-1).metadata?.pending ? t : null;
  }, 420_000, 1000);
const lastReply = (t) => t.messages.filter((m) => m.role === "assistant").at(-1);
const brief = async (handoff) => {
  const res = await api("GET", `/api/threads/${threadId}/handoffs/${handoff.turnSeq}${handoff.fellBack ? "?fellBack=1" : ""}`);
  assert.equal(res.status, 200, res.text);
  return res.json;
};

/** A turn over the same request the page sends, timed from the request to the first model event. */
const apiTurn = async (body) => {
  const t0 = performance.now();
  const res = await fetch(`${base}/api/chat/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId, workspaceId: "qa-rhythm", mode: "ask", ...body }) });
  // Only read the body on a failure: reading it here would wait for the whole turn.
  if (res.status !== 200) assert.fail(`${res.status}: ${await res.text()}`);
  const marks = { seam: null, start: null, firstModel: null, done: null };
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let cut;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const name = /^event: (.+)$/m.exec(buffer.slice(0, cut))?.[1];
      buffer = buffer.slice(cut + 2);
      const at = Math.round(performance.now() - t0);
      if (name === "handoff.seam.prepared") marks.seam ??= at;
      if (name === "start") marks.start ??= at;
      if (name === "thinking" || name === "delta" || name === "tool") marks.firstModel ??= at;
      if (name === "done" || name === "error") marks.done ??= at;
    }
  }
  return marks;
};

// ---- The browser -----------------------------------------------------------------------

const chromeBin = findChrome();
assert.ok(chromeBin, "Chrome is installed");
const { wsUrl } = await launchChrome(chromeBin, path.join(SCR, "chrome"), { onSpawn: (c) => (chrome = c) });
browser = await connect(wsUrl);
let page = null;
// Times a press on the Send menu and on an engine in it, inside the page.
const TIMER = `(() => {
  const t = (window.__switch = { chevron: null, menu: null, requestsAtChevron: 0, requestsAtMenu: 0, pick: null, sending: null, reply: null, stream: null });
  const requests = () => performance.getEntriesByType("resource").length;
  // A turn in flight has a local id until the hub confirms it.
  const row = () => document.querySelector('article[data-message-id^="local-a-"]');
  document.addEventListener("click", (e) => {
    if (!e.isTrusted || !e.target.closest) return;
    if (e.target.closest("button[data-send-menu]")) { t.chevron = performance.now(); t.menu = null; t.requestsAtChevron = requests(); }
    if (e.target.closest("[data-send-target]")) t.pick = performance.now();
  }, true);
  // The turn's own stream, read beside the page: the request, then the first model event.
  const send = window.fetch;
  window.fetch = async (...args) => {
    const url = typeof args[0] === "string" ? args[0] : args[0]?.url ?? "";
    if (!url.includes("/api/chat/stream")) return send(...args);
    const s = (t.stream = { request: performance.now(), seam: null, start: null, firstModel: null });
    const res = await send(...args);
    if (!res.body) return res;
    const [mine, theirs] = res.body.tee();
    (async () => {
      const reader = mine.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buffer.indexOf("\\n\\n")) >= 0) {
          const name = /^event: (.+)$/m.exec(buffer.slice(0, cut))?.[1];
          buffer = buffer.slice(cut + 2);
          const now = performance.now();
          if (name === "handoff.seam.prepared") s.seam ??= now;
          if (name === "start") s.start ??= now;
          if (name === "thinking" || name === "delta" || name === "tool") s.firstModel ??= now;
        }
      }
    })().catch(() => undefined);
    return new Response(theirs, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
  const look = () => {
    if (t.chevron !== null && t.menu === null && document.querySelector("div[data-send-menu]")) { t.menu = performance.now(); t.requestsAtMenu = requests(); }
    if (t.pick === null) return;
    if (t.sending === null && /Sending to /.test(document.querySelector("[data-question-card] [data-submit]")?.textContent ?? "")) t.sending = performance.now();
    const el = row();
    if (t.reply === null && el) t.reply = performance.now();
  };
  const arm = () => new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  if (document.documentElement) arm(); else document.addEventListener("DOMContentLoaded", arm);
})()`;
/** A fresh tab per load, as the QA kit does: a reused tab stalls on its open event stream. */
const fresh = async (v) => {
  const old = page;
  page = await browser.page();
  await page.addInitScript(TIMER);
  const mobile = v.width < 700;
  await page.setViewport({ width: v.width, height: mobile ? 844 : 900, mobile, scale: mobile ? 2 : 1 });
  await page.setMedia({ theme: v.theme, reducedMotion: false });
  await page.goto(`${base}/?thread=${encodeURIComponent(threadId)}`);
  if (old) await old.close();
  await page.waitFor("article[data-message-id], textarea[aria-label=\"Message\"]", 20_000);
  await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
  await sleep(600);
};
const VIEWS = [
  { width: 1440, theme: "dark" },
  { width: 1440, theme: "light" },
  { width: 390, theme: "dark" },
  { width: 390, theme: "light" }
];
const shot = async (name, v) => {
  await page.screenshot(path.join(SHOTS, `${name}-${v.width}-${v.theme}.png`));
};
/** A real mouse press and release on the centre of the element `js` evaluates to. */
const realClick = async (what, js) => {
  await until(`${what} to be there`, () => page.evaluate(`(() => { const el = ${js}; if (!el) return null; el.scrollIntoView({ block: "center" }); return true; })()`), 15_000);
  await sleep(350);
  const r = await until(`${what} to be there`, () =>
    page.evaluate(`(() => { const el = ${js}; if (!el) return null; const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height), disabled: el.disabled === true, hit: at === el || el.contains(at) }; })()`)
  , 10_000);
  assert.equal(r.disabled, false, `${what} is disabled`);
  assert.equal(r.hit, true, `${what} is covered by something else`);
  await page.mouseDown(r.x, r.y);
  await page.mouseUp(r.x, r.y);
  return r;
};
const CARD = `[...document.querySelectorAll("[data-question-card]")].at(-1)`;
const OPTION = `${CARD}?.querySelector('button[data-option="1"]')`;
const CHEVRON = `${CARD}?.querySelector("button[data-send-menu]")`;
const TARGET = (agent) => `document.querySelector('div[data-send-menu] [data-send-target="${agent}"]')`;
const LINES = `[...document.querySelectorAll("[data-handoff-line] button")]`;
const SHEET = `document.querySelector("[data-handoff-brief]")`;

// 1. Claude writes the plan and asks one question, from the composer. -------------------
const marker = `KEEL-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
const prompt = [
  "Plan only: do not edit or create any file.",
  "Write a numbered plan with exactly six steps for adding a weekly summary card to this app's home screen. Two or three sentences per step.",
  `Begin step 4 with the exact word ${marker}.`,
  "Then ask me one question with a question card: which day the week starts on. Offer Monday (recommended) and Sunday."
].join(" ");
await fresh(VIEWS[0]);
await page.type('textarea[aria-label="Message"]', prompt);
await page.press("Enter");
const t1 = await settled(1);
const plan = lastReply(t1);
assert.equal(plan.agent, "claude");
assert.ok(plan.content.includes(marker), "Claude's plan carries the marker");
assert.ok(Array.isArray(plan.metadata?.questions) && plan.metadata.questions.length > 0, `Claude asked with a card: ${plan.content.slice(-300)}`);
const question = plan.metadata.questions[0];
ok("Claude wrote the plan and asked one question", `${plan.content.length} characters, card: ${question.question}`);

// 2. The Send menu: no network wait, and it lists Codex with what is left. ----------------
const menuTimes = [];
for (const v of VIEWS) {
  await fresh(v);
  const pick = await realClick("the first option", OPTION);
  const chevron = await realClick("the Send menu", CHEVRON);
  const t = await until("the Send menu to open", () => page.evaluate("window.__switch.menu !== null ? window.__switch : null"), 5_000, 20);
  await sleep(300); // the menu's pop has ended, so its rows have their real size
  const rows = await page.evaluate(`[...document.querySelectorAll("div[data-send-menu] [data-send-target]")].map((b) => ({ agent: b.getAttribute("data-send-target"), text: b.innerText.replace(/\\s+/g, " ").trim(), h: Math.round(b.getBoundingClientRect().height) }))`);
  menuTimes.push({ width: v.width, theme: v.theme, ms: Math.round(t.menu - t.chevron), requests: t.requestsAtMenu - t.requestsAtChevron, option: `${pick.w}x${pick.h}`, chevron: `${chevron.w}x${chevron.h}`, rows });
  assert.equal(t.requestsAtMenu - t.requestsAtChevron, 0, "the menu opened without a network request");
  assert.ok(t.menu - t.chevron <= 100, `the menu opened in ${Math.round(t.menu - t.chevron)} ms`);
  assert.deepEqual(rows.map((r) => r.agent), ["codex"], "Antigravity is not installed on the scratch hub, so Codex is the one target");
  if (v.width < 700) {
    assert.ok(chevron.w >= 44 && chevron.h >= 44, `the chevron is ${chevron.w}x${chevron.h} on a phone`);
    // Headless Chrome keeps a fine pointer at a phone's width, so the page's touch rule
    // (44-point menu rows) only applies when the media query really matches.
    const coarse = await page.evaluate('matchMedia("(pointer: coarse)").matches');
    assert.ok(rows.every((r) => r.h >= (coarse ? 44 : 36)), `menu rows are ${rows.map((r) => r.h).join(", ")} points`);
  }
  await shot("01-send-menu-open", v);
  await page.press("Escape");
}
ok("the Send menu opens with no network wait", menuTimes.map((m) => `${m.width} ${m.theme}: ${m.ms} ms, ${m.rows.map((r) => r.text).join(" | ")}`).join("; "));

// 3. Send and continue on Codex. ----------------------------------------------------------
await fresh(VIEWS[0]);
await realClick("the first option", OPTION);
await realClick("the Send menu", CHEVRON);
await realClick("Codex in the Send menu", TARGET("codex"));
const sw = await until("Codex's first model event", () => page.evaluate("window.__switch.stream && window.__switch.stream.firstModel !== null && window.__switch.reply !== null ? window.__switch : null"), 180_000, 50).catch(async (err) => {
  await page.screenshot(path.join(SHOTS, "fail.png"));
  log("page timer:", JSON.stringify(await page.evaluate("window.__switch")));
  throw err;
});
// From the click on Codex: the status line, Codex's row, the request, then the model.
const since = (at) => (at === null ? null : Math.round(at - sw.pick));
const switchTiming = {
  sendingLineMs: since(sw.sending),
  replyRowMs: since(sw.reply),
  requestSentMs: since(sw.stream.request),
  briefPreparedMs: since(sw.stream.seam),
  engineStartedMs: since(sw.stream.start),
  firstModelEventMs: since(sw.stream.firstModel)
};
assert.ok(switchTiming.replyRowMs <= 300, `Codex's row appeared ${switchTiming.replyRowMs} ms after the click`);
await shot("02-codex-working", VIEWS[0]);
const t2 = await settled(2);
const codexReply = lastReply(t2);
assert.equal(codexReply.agent, "codex", `the turn ran on Codex: ${JSON.stringify(codexReply.metadata?.error ?? null)}`);
assert.ok(!codexReply.metadata?.error, `Codex answered: ${codexReply.content.slice(0, 300)}`);
assert.equal(t2.thread.activeAgent, "codex", "the thread moved to Codex with the same request");
const answered = t2.messages.find((m) => m.id === plan.id);
assert.ok(answered.metadata.questionAnswers && Object.keys(answered.metadata.questionAnswers).length > 0, "the answer was saved on the card");
const chosen = Object.values(answered.metadata.questionAnswers).flat()[0];
const seam1 = codexReply.metadata.handoff;
assert.equal(seam1.fromAgent, "claude");
assert.equal(seam1.toAgent, "codex");
assert.equal(seam1.syncMode, "fresh_ledger");
const brief1 = await brief(seam1);
const planLines = plan.content.split("\n").map((l) => l.trim()).filter((l) => l.length > 24 && !l.startsWith("```"));
const missing = planLines.filter((l) => !brief1.markdown.includes(l));
assert.deepEqual(missing, [], "every line of Claude's plan is in the brief Codex received");
assert.ok(brief1.markdown.includes(marker));
assert.ok(brief1.markdown.includes(question.question), "the question is in the brief");
assert.ok(brief1.markdown.includes(String(chosen)), "the answer is in the brief");
assert.ok(brief1.estimatedTokens <= brief1.maxTokens, `${brief1.estimatedTokens} of ${brief1.maxTokens} tokens`);
ok("a Claude plan plus the answered card reached Codex in full", `${planLines.length} plan lines, answer "${chosen}", brief ${brief1.estimatedTokens}/${brief1.maxTokens} tokens; first model event ${switchTiming.firstModelEventMs} ms after the click`);

// 4. The timeline line opens the exact brief. ---------------------------------------------
const sheetText = async () => page.evaluate(`${SHEET}?.querySelector("pre")?.textContent ?? null`);
for (const v of VIEWS) {
  await fresh(v);
  const label = await until("the timeline line", () => page.evaluate(`${LINES}.at(-1)?.innerText.replace(/\\s+/g, " ").trim() ?? null`), 15_000);
  assert.equal(label, "Claude to Codex · View brief");
  await page.evaluate(`${LINES}.at(-1).scrollIntoView({ block: "center" })`);
  await sleep(300);
  await shot("03-timeline-line", v);
  await realClick("the timeline line", `${LINES}.at(-1)`);
  const shown = await until("the brief in the sheet", sheetText, 10_000, 50);
  assert.equal(shown, brief1.markdown, "View brief shows the stored brief, character for character");
  const title = await page.evaluate(`${SHEET}.querySelector("h2")?.textContent`);
  assert.equal(title, "Brief sent to Codex");
  await sleep(450);
  await shot("04-view-brief", v);
  await realClick("Close", `${SHEET}.querySelector('button[aria-label="Close"]')`);
  await until("the sheet to close", async () => ((await page.evaluate(`${SHEET} === null`)) ? true : null), 5_000, 50);
}
ok("the timeline line opens the exact brief", `"Claude to Codex · View brief", ${brief1.markdown.length} characters, same in four views`);

// 5. Back inside the warm windows: a delta, on both engines. ------------------------------
const ask = `One line only, no tools: which step number of the plan begins with ${marker}?`;
const backToClaude = await apiTurn({ agent: "claude", prompt: ask, switchAgent: true });
const t3 = await settled(3);
const claudeBack = lastReply(t3);
assert.equal(claudeBack.agent, "claude");
assert.ok(!claudeBack.metadata?.error, `Claude answered: ${claudeBack.content.slice(0, 300)}`);
const seam2 = claudeBack.metadata.handoff;
assert.equal(seam2.syncMode, "resume_delta", `back to Claude: ${seam2.decisionReason}`);
assert.ok(!seam2.fellBack, "Claude reopened its session");
const brief2 = await brief(seam2);
assert.ok(!brief2.markdown.includes("## Goal"), "a delta does not repeat the goal");
assert.ok(!brief2.markdown.includes(planLines[0]), "a delta does not repeat the plan Claude already holds");
const codexLine = codexReply.content.split("\n").map((l) => l.trim()).find((l) => l.length > 24);
if (codexLine) assert.ok(brief2.markdown.includes(codexLine.slice(0, 60)), "the delta carries what Codex said");
assert.ok(brief2.estimatedTokens <= 3000, `${brief2.estimatedTokens} tokens`);
assert.match(claudeBack.content, /\b4\b|four/i, "Claude still knows its own plan");
ok("back to Claude inside the window resumed with a delta", `${seam2.decisionReason}, ${brief2.estimatedTokens} tokens, first model event ${backToClaude.firstModel} ms after the request`);

const backToCodex = await apiTurn({ agent: "codex", prompt: ask, switchAgent: true });
const t4 = await settled(4);
const codexBack = lastReply(t4);
assert.equal(codexBack.agent, "codex");
assert.ok(!codexBack.metadata?.error, `Codex answered: ${codexBack.content.slice(0, 300)}`);
const seam3 = codexBack.metadata.handoff;
assert.equal(seam3.syncMode, "resume_delta", `back to Codex: ${seam3.decisionReason}`);
assert.ok(!seam3.fellBack, "Codex reopened its session");
const brief3 = await brief(seam3);
assert.ok(brief3.estimatedTokens <= 3000, `${brief3.estimatedTokens} tokens`);
assert.match(codexBack.content, /\b4\b|four/i, "Codex still knows the plan it was handed");
ok("back to Codex inside the window resumed with a delta", `${seam3.decisionReason}, ${brief3.estimatedTokens} tokens, first model event ${backToCodex.firstModel} ms after the request`);

for (const v of VIEWS) {
  await fresh(v);
  const labels = await until("three timeline lines", async () => {
    const all = await page.evaluate(`${LINES}.map((b) => b.innerText.replace(/\\s+/g, " ").trim())`);
    return all.length >= 3 ? all : null;
  }, 15_000);
  assert.deepEqual(labels, ["Claude to Codex · View brief", "Codex to Claude · resumed · View brief", "Claude to Codex · resumed · View brief"]);
  await page.evaluate(`${LINES}.at(-2).scrollIntoView({ block: "center" })`);
  await sleep(300);
  await shot("05-resumed-lines", v);
}
await fresh(VIEWS[0]);
await realClick("the resumed line", `${LINES}.at(-2)`);
assert.equal(await until("the delta in the sheet", sheetText, 10_000, 50), brief2.markdown);
await sleep(450);
await shot("06-view-delta", VIEWS[0]);
ok("the resumed turns say so on the timeline", "Codex to Claude · resumed, Claude to Codex · resumed");

const errors = page.errors.filter((e) => !/favicon/.test(e));
fs.writeFileSync(
  path.join(SHOTS, "rehearsal.json"),
  `${JSON.stringify({ at: new Date().toISOString(), marker, results, menuTimes, switchTiming, backToClaude, backToCodex, briefs: [brief1, brief2, brief3].map((b) => ({ syncMode: b.syncMode, decisionReason: b.decisionReason, fromAgent: b.fromAgent, toAgent: b.toAgent, estimatedTokens: b.estimatedTokens, maxTokens: b.maxTokens })), pageErrors: errors }, null, 2)}\n`
);
fs.writeFileSync(path.join(SHOTS, "brief-claude-to-codex.md"), brief1.markdown);
fs.writeFileSync(path.join(SHOTS, "delta-codex-to-claude.md"), brief2.markdown);
log(`all ${results.length} steps passed; proof in ${SHOTS}`);
process.exit(0);
