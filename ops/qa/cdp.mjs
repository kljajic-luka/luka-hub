/* global WebSocket, Buffer, setTimeout, clearTimeout, console */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

/**
 * A tiny Chrome DevTools Protocol client for the QA kit (ADR 0028). No dependencies:
 * Node 22's WebSocket talks to a headless Chrome that is already on the Mac, so agents
 * and Luka never have to find a browser or write a harness of their own.
 */

const CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser"
];

const KEYS = {
  Enter: ["Enter", 13, "\r"],
  Space: ["Space", 32, " "],
  Tab: ["Tab", 9],
  Escape: ["Escape", 27],
  ArrowLeft: ["ArrowLeft", 37],
  ArrowUp: ["ArrowUp", 38],
  ArrowRight: ["ArrowRight", 39],
  ArrowDown: ["ArrowDown", 40],
  F2: ["F2", 113]
};

export function findChrome() {
  const fromEnv = process.env.CHROME_BIN;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (const candidate of CANDIDATES) if (fs.existsSync(candidate)) return candidate;
  const cache = path.join(os.homedir(), "Library", "Caches", "ms-playwright");
  try {
    for (const dir of fs.readdirSync(cache).filter((d) => d.startsWith("chromium")).sort().reverse()) {
      const app = path.join(cache, dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium");
      if (fs.existsSync(app)) return app;
    }
  } catch {
    // No Playwright cache.
  }
  return null;
}

/**
 * Starts headless Chrome with a throwaway profile and returns its browser WebSocket URL.
 *
 * Agent turns run with HOME set to a Google account folder that has no `Library/Keychains`
 * on purpose (ADR 0013). Without a mock keychain, Chrome asks macOS to store its Safe
 * Storage key and Luka gets a "Keychain Not Found" dialog on every launch.
 * `--use-mock-keychain` is the macOS switch, `--password-store=basic` the Linux one.
 *
 * Chrome stays in the caller's process group, so a kill of that group takes it too.
 * `onSpawn` hands over the child before startup finishes, for signal cleanup.
 */
/** A desktop with a mouse. A CI runner has none, so Chrome there answers `(hover: none)` and
 *  hover-only rules never apply; pass this in `args` to measure what a Mac shows. Phone pages
 *  still get a coarse pointer from touch emulation. Values are Blink's HoverType and PointerType. */
export const MOUSE_ARGS = ["--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"];

export async function launchChrome(bin, profileDir, { onSpawn, startTimeoutMs = 20_000, args = [] } = {}) {
  const child = spawn(
    bin,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--use-mock-keychain",
      "--password-store=basic",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--hide-scrollbars",
      "--mute-audio",
      // A fake microphone, granted without a prompt: the composer check dictates (ADR 0048 C6).
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      // GitHub's Ubuntu runners restrict the user namespaces Chrome's sandbox needs.
      ...(process.env.CI === "true" ? ["--no-sandbox"] : []),
      "--disable-extensions",
      "--disable-background-networking",
      ...args,
      "about:blank"
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  onSpawn?.(child);
  let timer;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let buf = "";
      timer = setTimeout(() => reject(new Error(`Chrome did not start in ${startTimeoutMs / 1000} s: ${buf.slice(-400)}`)), startTimeoutMs);
      child.stderr.on("data", (d) => {
        buf += d.toString();
        const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) resolve(m[1]);
      });
      child.on("error", reject);
      child.on("exit", (code) => reject(new Error(`Chrome exited (${code}): ${buf.slice(-400)}`)));
    });
    // Chrome may wake its own updater, which keeps this pipe for minutes and with it the whole script.
    child.once("exit", () => child.stderr.destroy());
    return { child, wsUrl };
  } catch (err) {
    child.kill("SIGKILL");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** One browser connection; `page()` opens a tab and returns a small page API. */
export async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("Could not connect to Chrome.")), { once: true });
  });
  let seq = 0;
  const pending = new Map();
  const listeners = new Set();
  const failPending = (reason) => {
    for (const { reject } of pending.values()) reject(new Error(reason));
    pending.clear();
  };
  ws.addEventListener("close", () => failPending("Chrome DevTools WebSocket closed"));
  ws.addEventListener("error", () => failPending("Chrome DevTools WebSocket error"));
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message}`));
      else resolve(msg.result);
      return;
    }
    for (const fn of listeners) fn(msg);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) {
        reject(new Error("Chrome DevTools WebSocket is not open"));
        return;
      }
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  async function page() {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const errors = [];
    const httpErrors = [];
    let themeScript = null;
    const waiters = new Set();
    listeners.add((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text ?? "exception");
      if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        errors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      }
      if (msg.method === "Network.responseReceived" && msg.params.response?.status >= 400) {
        const { url, status } = msg.params.response;
        const type = msg.params.type ?? "Other";
        if (!url.endsWith("/favicon.ico")) {
          httpErrors.push({ url, status, type });
        }
      }
      for (const w of waiters) w(msg);
    });
    await call("Page.enable");
    await call("Runtime.enable");
    await call("Network.enable");

    const once = (method, ms) =>
      new Promise((resolve) => {
        const timer = setTimeout(() => {
          waiters.delete(fn);
          resolve(false);
        }, ms);
        const fn = (msg) => {
          if (msg.method !== method) return;
          clearTimeout(timer);
          waiters.delete(fn);
          resolve(true);
        };
        waiters.add(fn);
      });

    const evaluate = async (expression) => {
      const res = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
      return res.result?.value;
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitFor = async (selector, ms = 10_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return true;
        await sleep(100);
      }
      throw new Error(`Timed out waiting for ${selector}`);
    };
    const click = async (selector) => {
      await waitFor(selector);
      await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: "center" }); el.focus?.(); el.click(); return true; })()`);
      await sleep(350);
    };
    /** Clicks the first visible button or link whose visible text contains `text` (waits up to 10s). */
    const clickText = async (text, ms = 10_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const ok = await evaluate(
          `(() => { const t = ${JSON.stringify(text)}.toLowerCase(); const isVisible = (e) => { const r = e.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false; const s = getComputedStyle(e); return s.visibility !== "hidden" && s.display !== "none" && !e.disabled; }; const el = [...document.querySelectorAll("button, a, [role=button]")].find((e) => isVisible(e) && (e.innerText || e.getAttribute("aria-label") || "").toLowerCase().includes(t)); if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); return true; })()`
        );
        if (ok) {
          await sleep(350);
          return;
        }
        await sleep(100);
      }
      throw new Error(`No visible button or link with the text "${text}"`);
    };
    const type = async (selector, text) => {
      await click(selector);
      await call("Input.insertText", { text });
      await sleep(150);
    };
    /**
     * A real key press (Enter and Space activate buttons, Tab moves focus). Modifiers go first,
     * joined with "+": "Shift+Tab", "Meta+k", "Alt+Meta+i" (Meta is ⌘ on the Mac).
     */
    const press = async (combo) => {
      const parts = combo.split("+");
      const key = parts.pop();
      const bits = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
      const modifiers = parts.reduce((m, p) => m | (bits[p] ?? 0), 0);
      const letter = /^[a-z]$/i.test(key);
      const digit = /^[0-9]$/.test(key);
      const [code, keyCode, text] = KEYS[key] ?? (letter ? [`Key${key.toUpperCase()}`, key.toUpperCase().charCodeAt(0), key] : digit ? [`Digit${key}`, key.charCodeAt(0), key] : [key, 0, key.length === 1 ? key : undefined]);
      const typed = text && (modifiers & ~bits.Shift) === 0 ? text : undefined;
      const base = { key: key === "Space" ? " " : key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers };
      await call("Input.dispatchKeyEvent", { type: typed ? "keyDown" : "rawKeyDown", ...base, ...(typed ? { text: typed, unmodifiedText: typed } : {}) });
      await call("Input.dispatchKeyEvent", { type: "keyUp", ...base });
      await sleep(150);
    };

    const keyParts = (key) => {
      const [code, keyCode] = KEYS[key] ?? [key, 0];
      return { key: key === "Space" ? " " : key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
    };
    /** Half a key press, for what happens while a key is held. */
    const keyDown = (key) => call("Input.dispatchKeyEvent", { type: "rawKeyDown", ...keyParts(key) });
    const keyUp = (key) => call("Input.dispatchKeyEvent", { type: "keyUp", ...keyParts(key) });
    /** Half a click, for what happens while the button is held. */
    const mouseDown = async (x, y) => {
      await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
      await call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    };
    const mouseUp = (x, y) => call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    /** The pointer rests at a point with no button down: hover, pointerenter and pointerleave fire. */
    const hover = (x, y) => call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });

    /** A real mouse drag in steps (pointer capture and pointermove fire as for a person). */
    const drag = async (from, to, steps = 8) => {
      const mouse = (type, x, y, buttons) =>
        call("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
      await mouse("mouseMoved", from.x, from.y, 0);
      await mouse("mousePressed", from.x, from.y, 1);
      for (let i = 1; i <= steps; i += 1) {
        await mouse("mouseMoved", from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, 1);
      }
      await mouse("mouseReleased", to.x, to.y, 0);
      await sleep(200);
    };

    return {
      errors,
      httpErrors,
      evaluate,
      waitFor,
      click,
      clickText,
      type,
      press,
      keyDown,
      keyUp,
      mouseDown,
      mouseUp,
      hover,
      drag,
      sleep,
      async setViewport({ width, height, mobile, scale }) {
        await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile });
        await call("Emulation.setTouchEmulationEnabled", mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
      },
      async setMedia({ theme, reducedMotion }) {
        await call("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-color-scheme", value: theme },
            // Native flag tests need a neutral browser preference even on a Mac that reduces transparency.
            { name: "prefers-reduced-transparency", value: "no-preference" },
            { name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }
          ]
        });
        // The hub remembers the last theme in localStorage, which beats the media query:
        // set it before the page's own code runs on every load.
        if (themeScript) await call("Page.removeScriptToEvaluateOnNewDocument", { identifier: themeScript }).catch(() => undefined);
        ({ identifier: themeScript } = await call("Page.addScriptToEvaluateOnNewDocument", {
          source: `try { localStorage.setItem("luka_hub_theme_v2", "1"); localStorage.setItem("luka_hub_theme", ${JSON.stringify(theme)}); } catch {}`
        }));
      },
      /** Runs `source` in every document this page loads, before the page's own scripts. */
      async addInitScript(source) {
        await call("Page.addScriptToEvaluateOnNewDocument", { source });
      },
      async goto(url) {
        const loaded = once("Page.loadEventFired", 20_000);
        await call("Page.navigate", { url });
        await loaded;
      },
      async screenshot(file) {
        const { data } = await call("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(file, Buffer.from(data, "base64"));
      },
      /** A PNG of the viewport, or of `clip` ({ x, y, width, height } in CSS px). */
      async capture(clip) {
        const { data } = await call("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
        return Buffer.from(data, "base64");
      },
      /** A real mouse-wheel event at (x, y); negative deltaY scrolls up. */
      async wheel(x, y, deltaY) {
        await call("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY });
      },
      /** A raw DevTools call on this page, for the rare check no helper covers (CPU metrics, focus). */
      cdp: (method, params) => call(method, params),
      close: () => send("Target.closeTarget", { targetId }).catch(() => undefined)
    };
  }

  return {
    page,
    shutdown: () => send("Browser.close").catch(() => undefined),
    close() {
      try {
        ws.close();
      } catch (err) {
        console.warn(String(err));
      }
    }
  };
}
