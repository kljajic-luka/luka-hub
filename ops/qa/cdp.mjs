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

/** Starts headless Chrome with a throwaway profile and returns its browser WebSocket URL. */
export async function launchChrome(bin, profileDir) {
  const child = spawn(
    bin,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--hide-scrollbars",
      "--mute-audio",
      "--disable-extensions",
      "--disable-background-networking",
      "about:blank"
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error(`Chrome did not start in 20 s: ${buf.slice(-400)}`)), 20_000);
    child.stderr.on("data", (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited (${code}): ${buf.slice(-400)}`));
    });
  });
  return { child, wsUrl };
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
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  async function page() {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const errors = [];
    const waiters = new Set();
    listeners.add((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text ?? "exception");
      if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        errors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      }
      for (const w of waiters) w(msg);
    });
    await call("Page.enable");
    await call("Runtime.enable");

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
      await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: "center" }); el.click(); return true; })()`);
      await sleep(350);
    };
    /** Clicks the first button or link whose visible text contains `text`. */
    const clickText = async (text) => {
      const ok = await evaluate(
        `(() => { const t = ${JSON.stringify(text)}.toLowerCase(); const el = [...document.querySelectorAll("button, a, [role=button]")].find((e) => (e.innerText || e.getAttribute("aria-label") || "").toLowerCase().includes(t)); if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); return true; })()`
      );
      if (!ok) throw new Error(`No button or link with the text "${text}"`);
      await sleep(350);
    };
    const type = async (selector, text) => {
      await click(selector);
      await call("Input.insertText", { text });
      await sleep(150);
    };
    const press = async (key) => {
      await call("Input.dispatchKeyEvent", { type: "keyDown", key });
      await call("Input.dispatchKeyEvent", { type: "keyUp", key });
      await sleep(150);
    };

    return {
      errors,
      evaluate,
      waitFor,
      click,
      clickText,
      type,
      press,
      sleep,
      async setViewport({ width, height, mobile, scale }) {
        await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile });
        await call("Emulation.setTouchEmulationEnabled", mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
      },
      async setMedia({ theme, reducedMotion }) {
        await call("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-color-scheme", value: theme },
            { name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }
          ]
        });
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
      close: () => send("Target.closeTarget", { targetId }).catch(() => undefined)
    };
  }

  return {
    page,
    close() {
      try {
        ws.close();
      } catch (err) {
        console.warn(String(err));
      }
    }
  };
}
