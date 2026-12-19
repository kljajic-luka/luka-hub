import fs from "node:fs";
import path from "node:path";
import { bootHub } from "../hub.mjs";
import { openSampleThread } from "../openThread.mjs";
import { until } from "../wait.mjs";
import { settleSurface, visibleControls } from "./calm.mjs";

/**
 * What every Calm UI check starts from: a hub, a page with known storage, the sample thread, and
 * the few actions they share. One place, so two checks cannot start from different settings.
 * Pass what a check needs; put a new helper here only when a second check uses it.
 */

/** The shown thread has a run in it. */
export const RUNNING = `Boolean(document.querySelector('button[aria-label^="Stop"]'))`;

/** The calm layout's switch (utils/calmUi.ts), as the palette command flips it. */
export const setCalm = (page, on) => page.evaluate(`(localStorage.setItem("calmUi", "${on ? 1 : 0}"), window.dispatchEvent(new Event("luka:calmUi")), true)`);

/** Boots a throwaway hub for `work` and always stops it. */
export async function withHub(scratch, options, work) {
  const hub = await bootHub(scratch, options);
  try {
    return await work(hub);
  } finally {
    hub.child.kill("SIGKILL");
  }
}

/**
 * Storage for a page: emptied and filled before its first document only, so a check that reloads
 * still sees what the app saved itself. Every page is a new tab with its own sessionStorage.
 */
function seedStorage({ theme, calm, companion }) {
  const values = {
    luka_hub_theme_v2: "1",
    luka_hub_theme: theme,
    luka_hub_sidebar_open_projects: '["qa-rhythm","qa-studio"]',
    // "default" stores nothing, so the page shows what the app picks for an absent setting (ADR 0071).
    ...(calm === "default" ? {} : { calmUi: calm ? "1" : "0" }),
    ...(companion ? { "hub.companion.mode": companion } : {})
  };
  return `try {
    if (!sessionStorage.getItem("qa-seeded")) {
      localStorage.clear();
      for (const [key, value] of Object.entries(${JSON.stringify(values)})) localStorage.setItem(key, value);
      sessionStorage.setItem("qa-seeded", "1");
    }
  } catch { /* about:blank has no storage */ }`;
}

/**
 * Opens the app at 1440 or 390 px. `calm` is true, false (an explicit legacy choice) or "default"
 * (nothing stored; the default is Calm at every width since plan slice 21). `thread` also
 * opens the sample thread and waits until nothing runs in it; `ready` are selectors that must be
 * there before the page counts as settled. `init` runs before the app's own code.
 */
export async function openCalmPage(browser, base, { theme = "dark", width = 1440, scale = 1, reducedMotion = false, calm = true, expected = calm === "default" ? true : calm, companion, thread = true, ready = [], init } = {}) {
  const mobile = width < 900;
  const page = await browser.page();
  try {
    await page.setViewport({ width, height: mobile ? 844 : 900, mobile, scale });
    await page.setMedia({ theme, reducedMotion });
    await page.addInitScript(seedStorage({ theme, calm, companion }));
    if (init) await page.addInitScript(init);
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.goto(base);
    await page.waitFor(`[data-calm-ui="${expected}"] [data-craft="home"]`, 15_000);
    if (thread) {
      await openSampleThread(page, width);
      await until(page, `!${RUNNING}`, 15_000, `the sample thread is idle at ${width} px`);
    }
    for (const selector of ready) await page.waitFor(selector, 10_000);
    await settleSurface(page);
    return page;
  } catch (err) {
    await closeCalmPage(page);
    throw err;
  }
}

export async function closeCalmPage(page) {
  await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
  await page.close().catch(() => undefined);
}

/** `openCalmPage` for `work`: a picture when it fails, and the page always closed. */
export async function withCalmPage(browser, base, { name, shot, ...options }, work) {
  const page = await openCalmPage(browser, base, options);
  try {
    return await work(page);
  } catch (err) {
    await shot?.(page, `failure-${name}`);
    throw err;
  } finally {
    await closeCalmPage(page);
  }
}

/**
 * The sample hub's engines are inert commands, so the hub rightly calls them unavailable and Send
 * waits for a fix (ADR 0075 F42). A check that is about something else and sends (its reply
 * scripted or not) runs with this before the app: the hub's engine list says the account engines
 * are ready, as on a working Mac.
 */
export const ENGINES_READY = `(() => {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const res = await real(input, init);
    if (!String(input?.url ?? input).includes("/api/telemetry") || !res.ok) return res;
    const body = await res.clone().json().catch(() => null);
    if (!body || !Array.isArray(body.agents)) return res;
    body.agents = body.agents.map((a) => (["claude", "antigravity", "codex"].includes(a.id) ? { ...a, available: true, unavailableReason: undefined } : a));
    return new Response(JSON.stringify(body), { status: res.status, headers: res.headers });
  };
})()`;

/** Saves `<prefix>-<name>.png` into `out`, or does nothing without one. */
export function shots(out, prefix) {
  if (out) fs.mkdirSync(out, { recursive: true });
  return async (page, name) => { if (out) await page.screenshot(path.join(out, `${prefix}-${name}.png`)); };
}

/** Labels of the controls you can see in one region of the page (calm.mjs `visibleControls`). */
export const labelsIn = (page, region) => page.evaluate(`(${visibleControls})().filter((c) => c.region === ${JSON.stringify(region)}).map((c) => c.label)`);

export const textOf = (page, selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`);

/** A real press and release where the control is drawn: what is hit, not what is in the DOM. */
export async function clickDrawn(page, selector) {
  await page.waitFor(selector);
  const at = await page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.mouseDown(at.x, at.y);
  await page.mouseUp(at.x, at.y);
  await page.sleep(120);
}

/**
 * A scripted Antigravity conversation for `bootHub({ agyReplay })`, in the CLI's own event
 * shapes. Without `result` the replay exits 1 and the hub records a failed run.
 */
export function conversation(id) {
  const step = (fields) => ({ event: "step_update", step_update: { conversation_id: id, ...fields } });
  return {
    start: [
      { replay: { everyTurn: true } },
      { event: "init", conversation_id: id, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
      step({ step_index: 0, state: "DONE", step_type: "user_input" })
    ],
    pause: (ms) => [{ replay: { sleep: ms } }],
    tool: (index, name, parameters, ms) => {
      const of = { step_index: index, step_type: "tool", tool_name: name };
      return [
        { replay: { sleep: 250 } },
        step({ ...of, state: "ACTIVE", tool_info: { name, parameters } }),
        { replay: { sleep: ms } },
        step({ ...of, state: "DONE", tool_info: { name, parameters, output: "ok" }, duration_seconds: ms / 1000 })
      ];
    },
    say: (index, text) => [step({ step_index: index, state: "ACTIVE", step_type: "agent_response", text_delta: text })],
    result: (text, seconds) => [{ event: "result", result: { conversation_id: id, status: "SUCCESS", response: text, duration_seconds: seconds, num_turns: 1, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } }]
  };
}

export const writeReplay = (file, events) => fs.writeFileSync(file, `${events.map((e) => JSON.stringify(e)).join("\n")}\n`);
