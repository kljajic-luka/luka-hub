/* global console, fetch */
/**
 * The hub's own check of a thread, from the first "Unchecked" to "Proven" (ADR 0081).
 *
 *   node ops/qa/shots.mjs --route / --widths 1440,390 --themes dark --script ops/qa/scripts/project-check.mjs --agy-replay /tmp/replay.jsonl
 *
 * A stale "Proven" is a false one, so most of this is about when it has to go: a run on another
 * device, a page that was hidden, a folder that moved while its new content is still being read
 * or looks the same to Git, a hub that hangs and a reply that never comes.
 * The rest is about taps: a second click that lands on the button that took the first one's
 * place, "Run again" on the command that is on screen, "Fix it" after a send that was refused,
 * and a sheet that must not open by itself. The shot is the question about a risky command.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { conversation, writeReplay } from "../craft/calmPage.mjs";

const SHEET = "[data-proof-sheet]";
const CHECK = "bash scripts/verify.sh";

/**
 * Counts what the page asks for, can slow, refuse, hold back or lose it, and keeps every state the
 * line ever showed. `hang` leaves /api/health alone, so the page has to notice by itself. `reread`
 * marks the hub's events as its own second look.
 */
const WATCH = `(() => {
  const w = window.__check = { asked: [], delay: {}, refuse: null, states: [], hang: false, lose: null, reread: false };
  const real = window.fetch;
  const free = async () => { while (w.hang) await new Promise((r) => setTimeout(r, 50)); };
  const ended = (signal) => new Promise((_, no) => signal?.addEventListener("abort", () => no(signal.reason)));
  const events = () => new TransformStream({ async transform(chunk, out) {
    await free();
    const said = new TextDecoder().decode(chunk);
    out.enqueue(new TextEncoder().encode(w.reread ? said.replace(/(event: git_dirty\\ndata: {)/g, '$1"reread":true,') : said));
  } });
  window.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    const kind = url.includes("/proof") ? "proof" : /git\\/changes\\?/.test(url) ? "changes" : url.includes("/api/chat/stream") ? "send" : null;
    if (kind) w.asked.push({ kind, method: init?.method ?? "GET", url, body: String(init?.body ?? "") });
    if (kind && w.delay[kind]) await new Promise((r) => setTimeout(r, w.delay[kind]));
    if (w.hang && url.includes("/api/") && !url.includes("/api/health")) await Promise.race([free(), ended(init?.signal)]);
    if (w.lose && url.endsWith(w.lose)) { await real(input, init); await ended(init?.signal); }
    if (url.includes("/git/changes/stream")) {
      const res = await real(input, init);
      return new Response(res.body.pipeThrough(events()), { status: res.status, headers: res.headers });
    }
    if (kind === "send" && w.refuse) return new Response(JSON.stringify({ error: w.refuse }), { status: 503, headers: { "content-type": "application/json" } });
    return real(input, init);
  };
  const look = () => {
    const now = document.querySelector("[data-proof]")?.dataset.proof ?? null;
    if (w.states.at(-1) !== now) w.states.push(now);
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})();`;

export default async function ({ page, width, base, assert, agyReplay, shot }) {
  assert.ok(agyReplay, "run with --agy-replay and a file this script may write");
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "project-check-"));
  const flag = path.join(outside, "red");
  const step = (text) => console.log(`  ${width}: ${text}`);
  const api = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return text.startsWith("{") ? JSON.parse(text) : text;
  };
  const text = (selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`);
  const state = () => page.evaluate(`document.querySelector("[data-proof]")?.dataset.proof ?? null`);
  const until = async (what, look, ms = 15_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const found = await look();
      if (found) return found;
      if (Date.now() > end) {
        await shot("project-check-failed");
        assert.fail(`${what}. Line: ${await state()}. Sheet: ${await text(SHEET)}`);
      }
      await page.sleep(50);
    }
  };
  const asked = (kind, method = "GET") => page.evaluate(`window.__check.asked.filter((a) => a.kind === ${JSON.stringify(kind)} && a.method === ${JSON.stringify(method)})`);
  const forget = () => page.evaluate(`(() => { window.__check.asked = []; window.__check.states = []; return true; })()`);
  const set = (field, value) => page.evaluate(`(() => { Object.assign(window.__check, { ${field}: ${JSON.stringify(value)} }); return true; })()`);
  const buttons = () => page.evaluate(`[...document.querySelectorAll('${SHEET} footer button')].map((b) => b.textContent.trim())`);
  const at = (label) => until(`a button "${label}"`, () => page.evaluate(`(() => {
    const b = [...document.querySelectorAll('${SHEET} footer button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)} && !x.disabled);
    const r = b?.getBoundingClientRect();
    return r && r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
  })()`));
  const clickAt = async ({ x, y }) => { await page.mouseDown(x, y); await page.mouseUp(x, y); };
  /** One tap, once the buttons stood still for a moment. */
  const press = async (label) => {
    const now = async () => JSON.stringify([await at(label), await buttons()]);
    let seen = await now();
    for (let since = Date.now(); Date.now() - since < 600; await page.sleep(50)) {
      const next = await now();
      if (next !== seen) [seen, since] = [next, Date.now()];
    }
    await clickAt(await at(label));
  };
  const twice = async (label) => {
    await page.sleep(600);
    const spot = await at(label);
    await clickAt(spot);
    await page.sleep(150);
    await clickAt(spot);
  };
  const write = (command) => page.evaluate(`(() => {
    const field = document.querySelector("#proof-command");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(command)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  const openSheet = async () => {
    await page.click("[data-proof]");
    await until("the sheet", () => text(SHEET));
  };
  const closeSheet = async () => {
    await page.click(`${SHEET} [aria-label="Close"]`);
    await until("the sheet to close", async () => (await text(SHEET)) === null);
  };

  const { thread } = await api("POST", "/api/threads", { workspaceId: "qa-rhythm", title: `Project check ${width}`, activeAgent: "antigravity", mode: "edit" });
  const replay = (run, says) => {
    const talk = conversation(`check-${thread.id}`);
    writeReplay(agyReplay, [...talk.start, { replay: { run } }, ...talk.say(2, says), ...talk.result(says, 6)]);
  };
  const lines = ["#!/usr/bin/env bash", `if [ -e '${flag}' ]; then echo 'FAIL: the outside is red'; exit 1; fi`,
    "if grep -q oops src/streaks.ts; then echo 'FAIL streaks: oops is in it'; exit 1; fi", "sleep 0.4", "echo ok"];
  fs.writeFileSync(path.join(outside, "verify.sh"), `${lines.join("\n")}\n`, { mode: 0o755 });

  try {
    replay(`mkdir -p scripts && cp '${outside}/verify.sh' scripts/verify.sh && echo '// oops' >> src/streaks.ts`, "Done.");
    await api("POST", "/api/chat/stream", { workspaceId: "qa-rhythm", threadId: thread.id, agent: "antigravity", prompt: "Edit", mode: "edit" });
    await page.addInitScript(WATCH);
    await page.goto(`${base}/?thread=${thread.id}`);
    await until("the finished line", state);
    await page.sleep(800);
    const seen = (await page.evaluate("window.__check.states")).filter((s, i) => i > 0 || s !== null);
    assert.equal((await asked("proof")).length, 1, "opening a thread asks once");
    assert.equal(seen.length, 1, `opening a thread shows one state: ${JSON.stringify(seen)}`);
    step(`opening asks once and shows "${seen[0]}"`);

    if ((await state()) === "unchecked") {
      await openSheet();
      await write(`rm -rf dist && ${CHECK}`);
      await twice("Run it once");
      await until("the question", () => text(`${SHEET} [role=alert]`));
      await page.sleep(700);
      assert.deepEqual((await asked("proof", "POST")).map((a) => JSON.parse(a.body).confirmed ?? false), [false], "a double click confirmed a risky command");
      assert.deepEqual(await buttons(), ["Run it anyway"]);
      await shot("project-check-risky");
      await write(CHECK);
      await page.sleep(100);
      assert.deepEqual(await buttons(), ["Run it once"], "the question is about the old command");
      await twice("Run it once");
      await press("Use this check");
      assert.equal((await asked("proof", "POST")).some((a) => a.url.endsWith("/stop")), false, "a double click stopped the check it started");
      step("a double click neither confirms a risky command nor stops a check");
    }
    await until("Failed", async () => (await state()) === "failed");
    if (!(await text(SHEET))) await openSheet();
    await until("the log", async () => (await text("[data-proof-log]"))?.includes("FAIL streaks"));

    replay("sed -i.bak -e '/oops/d' src/streaks.ts && rm src/streaks.ts.bak", "Took it out.");
    await set("refuse", "The engine is not there right now.");
    await press("Fix it");
    await until("the refused send", async () => (await asked("send", "POST")).length === 1);
    await set("refuse", null);
    await page.sleep(400);
    await openSheet();
    await press("Fix it");
    await until("Proven", async () => (await state()) === "proven", 25_000);
    assert.equal((await asked("send", "POST")).length, 2, "Fix it sends once per tap");
    step("Fix it works again after a send that was refused");

    fs.writeFileSync(flag, "");
    await api("POST", `/api/threads/${thread.id}/proof/run`, {});
    await until("the other device's red run", async () => (await state()) === "failed");
    fs.rmSync(flag);
    await api("POST", `/api/threads/${thread.id}/proof/run`, {});
    await until("the other device's green run", async () => (await state()) === "proven");
    step("a run on another device shows by itself");

    await openSheet();
    await press("Other command");
    await write("true");
    await press("Run it once");
    await until("the other command's result", async () => (await text(SHEET))?.includes("true ·"));
    await forget();
    await press("Run again");
    await until("the run", async () => (await asked("proof", "POST")).length === 1);
    assert.equal(JSON.parse((await asked("proof", "POST"))[0].body).command, "true", "Run again runs what is on screen");
    await press("Run the project's check");
    await until("Proven again", async () => (await state()) === "proven");
    await closeSheet();
    step("Run again repeats the command on screen");

    const folder = (await api("GET", `/api/threads/${thread.id}`)).thread.worktreePath;
    const byHand = (line) => execFileSync("sh", ["-c", `echo '// ${line}' >> src/streaks.ts`], { cwd: folder });
    await set("delay", { changes: 2_500 });
    byHand("while its content is slow");
    const since = Date.now();
    await until("Proven to go", async () => (await state()) !== "proven", 2_000);
    step(`an edit by hand: Proven is gone after ${Date.now() - since} ms, before the new content is here`);
    await set("delay", {});
    await until("Needs recheck", async () => (await state()) === "recheck");

    await api("POST", `/api/threads/${thread.id}/proof/run`, {});
    await until("Proven after the edit", async () => (await state()) === "proven");
    const seenNow = () => page.evaluate("window.__check.states");
    const move = (from, to) => execFileSync("mv", [`src/${from}`, `src/${to}`], { cwd: folder });

    await set("delay", { proof: 600 });
    await forget();
    move("streaks.ts", "Streaks.ts");
    await until("a file that Git calls the same to count", async () => ["unchecked", "recheck"].includes(await state()), 8_000);
    assert.equal((await seenNow()).lastIndexOf("proven"), 0, "the old Proven came back before the answer");
    await set("delay", {});
    move("Streaks.ts", "streaks.ts");
    await until("Proven with the old name", async () => (await state()) === "proven");
    step("a new name that Git calls the same is asked about");

    await set("reread", true);
    await forget();
    fs.utimesSync(path.join(folder, "src/streaks.ts"), new Date(), new Date());
    await until("the quiet question", async () => (await asked("proof")).length > 0, 6_000);
    await page.sleep(800);
    assert.deepEqual(await seenNow(), ["proven"], "the hub's own second look made Proven blink");
    await set("reread", false);
    step("the hub's own second look is asked about without a blink");

    await openSheet();
    fs.writeFileSync(flag, "");
    await set("lose", "/proof/run");
    await press("Run again");
    const tapped = Date.now();
    await until("the result whose reply was lost", async () => (await state()) === "failed", 15_000);
    await at("Run again");
    assert.ok(Date.now() - tapped < 18_000, "the buttons waited for the lost reply");
    await set("lose", null);
    fs.rmSync(flag);
    await press("Run again");
    await until("Proven after the lost reply", async () => (await state()) === "proven");
    await closeSheet();
    step("a lost reply to Run again keeps neither Proven nor the buttons");

    await page.evaluate(`(window.__lukaSetNativeReach("offline"), true)`);
    await until("Proven to go with the network", async () => (await state()) !== "proven", 1_000);
    await page.evaluate(`(window.__lukaSetNativeReach("online"), true)`);
    await until("Proven with the network", async () => (await state()) === "proven");
    await set("hang", true);
    const hung = Date.now();
    await until("Proven to go while the hub hangs", async () => (await state()) !== "proven", 27_000);
    step(`a hub that hangs: Proven is gone after ${Math.round((Date.now() - hung) / 1000)} s`);
    await set("hang", false);
    await until("Proven once the hub answers", async () => (await state()) === "proven", 30_000);

    const hide = (on) => page.evaluate(`(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => ${on} });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => ${on ? '"hidden"' : '"visible"'} });
      document.dispatchEvent(new Event("visibilitychange"));
      ${on ? "" : 'window.dispatchEvent(new Event("focus"));'}
      return document.querySelector("[data-proof]")?.dataset.proof ?? null;
    })()`);
    await hide(true);
    byHand("while nobody looks");
    await page.sleep(400);
    await set("delay", { proof: 1_200 });
    await forget();
    await hide(false);
    await page.sleep(100);
    assert.notEqual(await state(), "proven", "the old Proven is there when he comes back");
    await until("the answer after coming back", async () => (await state()) === "recheck");
    assert.equal((await page.evaluate("window.__check.states")).includes("proven"), false, "the old Proven came back for a moment");
    await set("delay", {});
    step("coming back never shows the old Proven");

    if (width >= 900) {
      await openSheet();
      await page.evaluate(`window.__lukaRunCommand("new-thread")`);
      await until("the thread to be left", async () => (await state()) === null && (await text(SHEET)) === null);
      await page.clickText(`Project check ${width}`);
      await until("the thread again", async () => (await state()) === "recheck");
      await page.sleep(500);
      assert.equal(await text(SHEET), null, "the sheet opened by itself");
      step("the sheet stays closed on the way back");
    }
  } finally {
    fs.rmSync(outside, { recursive: true, force: true });
  }
}
