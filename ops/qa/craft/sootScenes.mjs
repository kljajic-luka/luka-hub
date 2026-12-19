/* global Response, ReadableStream, TextEncoder, window */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { writeApng } from "../apng.mjs";
import { setDraft } from "../openThread.mjs";
import { until } from "../wait.mjs";
import { accessibilityIssues } from "./calm.mjs";
import { ENGINES_READY, RUNNING, shots, withCalmPage, withHub } from "./calmPage.mjs";

// ADR 0078: Soot at work under a live reply. The shipped page on a throwaway hub; only the reply's
// event stream is scripted, in the hub's own event shapes, because three of the events (CI,
// background jobs, a lost connection) can't be asked of a sample agent.

/** Runs in the page before the app. `__soot.send(type, data)` is the hub speaking. */
function scriptedStream() {
  const real = window.fetch.bind(window);
  const encoder = new TextEncoder();
  const soot = { out: null, seq: 0, ended: false, reads: 0 };
  const open = () => new Response(new ReadableStream({ start(controller) { soot.out = controller; } }), { headers: { "content-type": "text/event-stream" } });
  soot.send = (type, data) => soot.out.enqueue(encoder.encode(`id: ${(soot.seq += 1)}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
  soot.end = () => { soot.ended = true; soot.send("end", { runId: "qa-soot", status: "completed" }); soot.out.close(); };
  window.__soot = soot;
  window.fetch = (input, init) => {
    const url = String(input?.url ?? input);
    if (url.includes("/api/chat/stream")) {
      soot.ended = false;
      soot.seq = 0;
      return Promise.resolve(open());
    }
    if (url.includes("/api/runs/qa-soot")) {
      soot.reads += 1;
      return Promise.resolve(soot.offline ? new Response("", { status: 503 }) : open());
    }
    // The sample hub never saw this reply, so it must not take it off the page.
    if (soot.seq && /\/api\/threads\/[^/?]+(?:\?|$)/.test(url)) return new Promise(() => undefined);
    return real(input, init);
  };
}

const SLOT = `document.querySelector("[data-live-action]")`;
const ART = `document.querySelector(".action-scene-art")`;
const PROSE = `${SLOT}.closest("article").querySelector(".md").getBoundingClientRect().top`;
const kind = `(${SLOT}?.dataset.liveScene ?? null)`;
const draws = `Number(${ART}?.dataset.draws ?? 0)`;
const atRest = `${ART}?.dataset.moving === "false"`;
const words = `(${SLOT} ?? document.querySelector("[data-turn-verdict]"))?.innerText.replace(/\\s+/g, " ").trim()`;

const send = (page, type, data) => page.evaluate(`(window.__soot.send(${JSON.stringify(type)}, ${JSON.stringify(data)}), true)`);
const tool = (id, name, detail, status = "running") => ({ toolId: id, text: name, toolDetail: detail, toolStatus: status, ...(status === "running" ? {} : { toolDurationMs: 900 }) });
const step = (page, id, name, detail, status) => send(page, "tool", tool(id, name, detail, status));

/** Sends a prompt, as Luka does, and lets go of the message box: typing holds every decoration. */
async function begin(page, prose = "I found the cause. The streak counts days in UTC, so a late practice lands on the next day.") {
  await setDraft(page, "Fix the practice streak and check it.");
  await page.press("Enter");
  await until(page, "Boolean(window.__soot.out)", 10_000, "the message was sent");
  await page.evaluate("(document.activeElement?.blur?.(), true)");
  await send(page, "run", { runId: "qa-soot" });
  await until(page, RUNNING, 10_000, "the reply started");
  await send(page, "start", {});
  await send(page, "delta", { text: prose });
  await until(page, `Boolean(${SLOT})`, 5000, "the action slot is under the prose");
  await page.sleep(1700);
}

async function finish(page, done = {}) {
  await send(page, "done", { text: "", ...done });
  await page.evaluate("(window.__soot.end(), true)");
  await until(page, `!${RUNNING}`, 10_000, "the reply finished");
}

const CHECKS = ["Typecheck", "Lint", "Unit tests", "Build", "Craft gate"];
const ci = (seq, states, state = "running") => ({ toolId: "ci", seq, key: "qa/rhythm@abc#1.1", state, observedAt: Date.now(), checks: states.map((s, i) => ({ id: String(i + 1), label: CHECKS[i], state: s })) });

/** The eight scenes and the honest fallbacks, in the order a piece of work has them. */
const STORY = [
  ["read", async (page) => { await step(page, "r", "Read", "src/streaks.ts"); }, "Reading src/streaks.ts"],
  ["edit", async (page) => { await step(page, "r", "Read", "src/streaks.ts", "done"); await step(page, "e", "Edit", "src/streaks.ts"); }, "Editing src/streaks.ts"],
  ["build", async (page) => { await step(page, "e", "Edit", "src/streaks.ts", "done"); await step(page, "b", "Bash", "npm run build"); }, "Running npm run build"],
  ["terminal", async (page) => { await step(page, "b", "Bash", "npm run build", "done"); await step(page, "t", "Bash", "npm test"); }, "Running npm test"],
  ["ci", async (page) => {
    await step(page, "t", "Bash", "npm test", "done");
    await step(page, "ci", "Bash", "gh pr checks 12 --watch");
    await send(page, "ci", ci(1, ["passed", "running", "queued", "queued", "queued"]));
    await page.sleep(400);
    await send(page, "ci", ci(2, ["passed", "passed", "running", "queued", "queued"]));
  }, "CI · Unit tests running"],
  ["background", async (page) => {
    await send(page, "ci", { ...ci(3, ["passed", "passed", "passed", "passed", "passed"], "passed"), ended: true });
    await step(page, "ci", "Bash", "gh pr checks 12 --watch", "done");
    await send(page, "background", { waiting: 1 });
  }, "Waiting on a background job"]
];

export async function sootScenes(browser, scratch, out) {
  const shot = shots(out, "soot");
  const notes = [];
  const init = `(${scriptedStream.toString()})();${ENGINES_READY}`;
  const open = (hub, name, options, work) => withCalmPage(browser, hub.base, { name, shot, init, companion: "on", ...options }, work);

  await withHub(path.join(scratch, "soot"), {}, async (hub) => {
    for (const [name, options] of [["mac-dark", {}], ["mac-light", { theme: "light" }], ["phone", { width: 390, scale: 2 }]]) {
      await open(hub, name, { ...options, calm: true }, async (page) => {
        await begin(page);
        assert.equal(await page.evaluate(kind), null, "prose alone is no action");
        let top = 0;
        let height = null;
        for (const [scene, act, label] of STORY) {
          const before = await page.evaluate(draws);
          await act(page);
          await until(page, `${kind} === ${JSON.stringify(scene)}`, 3000, `${name}: the ${scene} scene`);
          await until(page, `(${words} ?? "").startsWith(${JSON.stringify(label)})`, 2000, `${name}: the words "${label}", not "${await page.evaluate(words)}"`);
          await until(page, `${draws} > ${before + 10}`, 4000, `${name}: ${scene} moves`);
          await shot(page, `${name}-${scene}`);
          const box = await page.evaluate(`(() => { const a = ${SLOT}.getBoundingClientRect(), c = ${ART}.getBoundingClientRect(); return { h: a.height, right: a.right, wide: document.documentElement.scrollWidth <= innerWidth, art: c.width }; })()`);
          height ??= box.h;
          assert.equal(box.h, height, `${name}: ${scene} keeps the slot's height`);
          assert.ok(box.wide, `${name}: ${scene} does not widen the page`);
          await until(page, atRest, 6000, `${name}: ${scene} comes to rest`);
          // The first edit puts its file chip above the prose, as it always did. Measured from there.
          if (scene === "edit") top = await page.evaluate(PROSE);
        }
        const moved = await page.evaluate(PROSE) - top;
        assert.ok(Math.abs(moved) <= 0.5, `${name}: the prose moved ${moved} px while the scenes changed`);

        // At rest nothing is drawn, however long it waits.
        await page.sleep(1600);
        const still = await page.evaluate(draws);
        await page.sleep(3000);
        assert.equal(await page.evaluate(draws), still, `${name}: no draw in three seconds of waiting`);
        // One tap opens the turn's Activity, with the checks in words.
        await page.evaluate(`(${SLOT}.querySelector("button.action-scene").click(), true)`);
        await until(page, `document.querySelectorAll("[data-turn-ci] li").length === 5`, 3000, `${name}: Activity lists the five checks`);
        assert.deepEqual(await accessibilityIssues(page), [], `${name}: no accessibility findings with Activity open`);
        await shot(page, `${name}-activity`);
        await page.evaluate(`(${SLOT}.querySelector("button.action-scene").click(), true)`);

        await send(page, "background", { waiting: 0 });
        await finish(page, { runSummary: { summary: "Fixed", source: "rules", files: [], stepCount: 5, checks: [{ label: "Tests", status: "passed" }] } });
        await until(page, `Boolean(document.querySelector('[data-turn-verdict="success"]'))`, 3000, `${name}: the flag`);
        await until(page, `${draws} > 10`, 3000, `${name}: the flag is planted once`);
        await until(page, atRest, 4000, `${name}: the flag stands`);
        await shot(page, `${name}-success`);
        notes.push(`${name}: six live scenes, ${height} px each, then the flag`);
      });
    }

    await open(hub, "honest", { calm: true }, async (page) => {
      await begin(page);
      await step(page, "ci", "Bash", "gh pr checks 12 --watch");
      await until(page, `${kind} === "terminal" || ${kind} === "ci"`, 3000, "a wait without evidence shows");
      await send(page, "ci", { toolId: "ci", seq: 1, state: "unknown", checks: [], observedAt: Date.now() });
      await until(page, `${kind} === "ci"`, 3000, "an unnamed CI wait");
      await shot(page, "ci-unknown");
      await send(page, "ci", ci(2, ["passed", "failed", "queued", "queued", "queued"], "failed"));
      await until(page, `/failed/.test(${words})`, 3000, "a failed check is said");
      await page.sleep(400);
      await shot(page, "ci-failed");
      // The connection drops, and comes back.
      await page.evaluate("(window.__soot.offline = true, window.__soot.out.close(), true)");
      await until(page, `${kind} === "lost"`, 4000, "a lost connection replaces the scene");
      await page.sleep(300);
      await shot(page, "lost");
      await page.evaluate("(window.__soot.offline = false, true)");
      await until(page, `${kind} === "ci"`, 15_000, "the scene is back");
      const moves = await page.evaluate(draws);
      await page.sleep(1000);
      assert.ok(await page.evaluate(draws) - moves <= 2, "reconnecting replays nothing");
      await finish(page);
      await until(page, `Boolean(document.querySelector('[data-turn-verdict="ci"]'))`, 3000, "a failed CI stays at the end, and no flag");
      await shot(page, "end-failed");
    });

    await open(hub, "needs", { calm: true }, async (page) => {
      await begin(page);
      await finish(page, { questions: [{ id: "q", header: "Days", question: "Which day should a late practice count for?", options: [{ label: "The day it started" }, { label: "The day it ended" }] }] });
      await until(page, `Boolean(document.querySelector('[data-turn-verdict="needs"]'))`, 3000, "Soot raises his hand");
      await page.sleep(900);
      await shot(page, "needs");
    });

    // Away and back, typing, Reduce Motion and the companion's other modes.
    await open(hub, "hold", { calm: true }, async (page) => {
      await begin(page, `${"A long answer keeps the slot far below the first line. ".repeat(6)}\n\n`.repeat(8));
      await page.evaluate(`(${SLOT}.scrollIntoView({ block: "center" }), true)`);
      await page.sleep(1700);
      await step(page, "e", "Edit", "src/streaks.ts");
      await until(page, `${draws} > 10`, 3000, "editing moves");
      await setDraft(page, "Also");
      await page.press("a");
      await until(page, atRest, 1000, "typing ends the movement at once");
      const held = await page.evaluate(draws);
      await page.sleep(3000);
      assert.equal(await page.evaluate(draws), held, "a stopped movement is not picked up again");
      const bar = `(document.querySelector(".calm-step")?.innerText ?? "")`;
      assert.ok(!(await page.evaluate(bar)).includes("Editing"), "the bar does not repeat a visible action");
      await page.evaluate(`(${SLOT}.closest(".thread-scroller").scrollTo({ top: 0 }), true)`);
      await until(page, `${bar}.includes("Editing src/streaks.ts")`, 3000, "scrolled away, the bar names the action");
      await page.evaluate(`(${SLOT}.scrollIntoView({ block: "center" }), true)`);
      await until(page, `!${bar}.includes("Editing")`, 3000, "back in view, the bar lets go");
      await page.sleep(1500);
      assert.ok(await page.evaluate(draws) - held <= 1, "scrolling back replays nothing");
    });
    await open(hub, "reduced", { calm: true, reducedMotion: true }, async (page) => {
      await begin(page);
      await step(page, "b", "Bash", "npm run build");
      await until(page, `${kind} === "build" && ${draws} > 0`, 3000, "Reduce Motion still shows the scene");
      await page.sleep(1200);
      assert.ok(await page.evaluate(draws) <= 3, "Reduce Motion shows one still picture");
      await shot(page, "reduced");
    });
    for (const companion of ["quiet", "off"]) {
      await open(hub, companion, { calm: true, companion }, async (page) => {
        await begin(page);
        await step(page, "b", "Bash", "npm run build");
        await until(page, `${words} === "Running npm run build"`, 3000, `${companion}: the plain line`);
        assert.equal(await page.evaluate(`Boolean(${ART})`), false, `${companion}: no scene`);
      });
    }
    notes.push("typing, scrolling away, a lost connection and Reduce Motion each leave one still picture; Quiet and Off keep the plain line");
  });
  return notes;
}

/** A recording of every scene in the real thread, Mac and phone width, for a pull request. */
export async function recordScenes(browser, scratch, out) {
  fs.mkdirSync(out, { recursive: true });
  await withHub(path.join(scratch, "soot-record"), {}, async (hub) => {
    for (const [name, options] of [["mac", {}], ["phone", { width: 390 }]]) {
      await withCalmPage(browser, hub.base, { name, init: `(${scriptedStream.toString()})();${ENGINES_READY}`, companion: "on", calm: true, ...options }, async (page) => {
        await begin(page);
        const clip = await page.evaluate(`(() => { const r = ${SLOT}.closest("article").getBoundingClientRect(); return { x: Math.max(0, r.x - 8), y: r.y, width: Math.min(innerWidth, r.width + 16), height: Math.min(innerHeight - r.y, r.height + 110) }; })()`);
        const frames = [];
        const roll = async (ms) => {
          const end = Date.now() + ms;
          while (Date.now() < end) {
            const at = Date.now();
            const png = await page.capture(clip);
            frames.push({ png, ms: Math.max(16, Date.now() - at) });
          }
        };
        for (const [scene, act] of STORY) {
          await act(page);
          await roll(scene === "background" ? 4600 : 4100);
        }
        await send(page, "background", { waiting: 0 });
        await finish(page, { runSummary: { summary: "Fixed", source: "rules", files: [], stepCount: 5, checks: [{ label: "Tests", status: "passed" }] } });
        await roll(2500);
        writeApng(path.join(out, `soot-at-work-${name}.png`), frames);
      });
    }
  });
}
