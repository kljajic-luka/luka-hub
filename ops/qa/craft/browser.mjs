/* global document, window, getComputedStyle, performance, SVGElement, setTimeout, PerformanceObserver, requestAnimationFrame */

/**
 * In-page craft checks (ADR 0048). Each function runs inside the hub page through CDP
 * `evaluate`, so it must be self-contained (no imports, no closures).
 */

/**
 * Saturated colour at rest (principle P1): every visible element's text, background, border
 * and SVG paint, converted to OKLCH. Anything with chroma > 0.08 counts, except inside
 * `[data-craft-allow-color]` (identity art such as the companion) and amber, which the tokens
 * reserve for "Needs you". Focus rings are outlines, which the check does not read.
 */
export function idleChromaInPage() {
  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const chroma = (str) => {
    const m = str && str.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?/);
    const s = str && str.match(/color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+))?/);
    const o = str && str.match(/oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?/);
    if (o) {
      const a = o[4] === undefined ? 1 : o[4].endsWith("%") ? parseFloat(o[4]) / 100 : parseFloat(o[4]);
      return { C: parseFloat(o[2]), h: parseFloat(o[3]), a };
    }
    let r;
    let g;
    let b;
    let a;
    if (m) [r, g, b, a] = [m[1] / 255, m[2] / 255, m[3] / 255, m[4] === undefined ? 1 : +m[4]];
    else if (s) [r, g, b, a] = [+s[1], +s[2], +s[3], s[4] === undefined ? 1 : +s[4]];
    else return null;
    const [lr, lg, lb] = [r, g, b].map(toLin);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const mm = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const ss = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    const A = 1.9779984951 * l - 2.428592205 * mm + 0.4505937099 * ss;
    const B = 0.0259040371 * l + 0.7827717662 * mm - 0.808675766 * ss;
    return { C: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360, a };
  };
  const hits = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[data-craft-allow-color]")) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || rect.bottom < 0 || rect.top > window.innerHeight) continue;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || parseFloat(st.opacity) < 0.05) continue;
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
    const paints = [["background", st.backgroundColor]];
    if (hasText) paints.push(["text", st.color]);
    if (parseFloat(st.borderTopWidth) > 0 || parseFloat(st.borderLeftWidth) > 0) paints.push(["border", st.borderTopColor]);
    if (el instanceof SVGElement) {
      if (st.fill && st.fill !== "none") paints.push(["fill", st.fill]);
      if (st.stroke && st.stroke !== "none") paints.push(["stroke", st.stroke]);
    }
    for (const [what, value] of paints) {
      const c = chroma(value);
      // Amber (the attention hue) is allowed: it only ever marks "Needs you".
      if (c && c.a > 0.1 && c.C > 0.08 && !(c.h >= 50 && c.h <= 95)) {
        hits.push({ what, value, chroma: Math.round(c.C * 1000) / 1000, el: `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? `.${el.className.trim().split(/\s+/).slice(0, 3).join(".")}` : ""}`, text: (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 40) });
        break;
      }
    }
    if (hits.length >= 40) break;
  }
  return hits;
}

/** Webfont requests and non-system faces in use (report 4.2: 0 webfont requests). */
export function webfontsInPage() {
  const requests = performance
    .getEntriesByType("resource")
    .map((e) => e.name)
    .filter((n) => /\.(woff2?|ttf|otf)(\?|$)/i.test(n) || /fonts\.(googleapis|gstatic)\.com/.test(n));
  const faces = [...(document.fonts || [])].filter((f) => f.status === "loaded").map((f) => f.family);
  return { requests, faces };
}

/** Running animations right now, minus the ones in `ignore` (spinners already on screen). */
export function runningAnimationsInPage() {
  return document
    .getAnimations()
    .filter((a) => a.playState === "running")
    .filter((a) => {
      const t = a.effect && a.effect.target;
      const timing = a.effect && a.effect.getTiming ? a.effect.getTiming() : {};
      return timing.iterations !== Infinity && !(t && t.closest && t.closest("[data-craft-allow-motion]"));
    })
    .map((a) => {
      const t = a.effect && a.effect.target;
      return `${a.constructor.name}:${a.animationName || a.transitionProperty || "waapi"} on ${t ? t.tagName.toLowerCase() + (t.getAttribute("aria-label") ? `[${t.getAttribute("aria-label")}]` : "") : "?"}`;
    });
}

/** Heights of the sidebar's thread rows (`[data-craft="sidebar-row"]`, report 5.2: 28 px). */
export function sidebarRowHeightsInPage() {
  return [...document.querySelectorAll('[data-craft="sidebar-row"]')]
    .map((el) => Math.round(el.getBoundingClientRect().height * 10) / 10)
    .filter((h) => h > 0);
}

/** Buttons and other controls that show the pointing hand (report 6 item 1: the arrow everywhere). */
export function pointerCursorsInPage() {
  const out = [];
  for (const el of document.querySelectorAll('button, [role="button"], [role="menuitem"], [role="tab"], summary, label, a')) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const href = el.getAttribute("href") || "";
    if (el.tagName === "A" && (/^https?:/.test(href) || el.getAttribute("target") === "_blank")) continue;
    if (getComputedStyle(el).cursor === "pointer") out.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30)}"`);
  }
  return out;
}

/** ⌘A over the whole page: the selected text, which should hold message content only. */
export function selectAllTextInPage() {
  document.activeElement?.blur?.();
  const sel = window.getSelection();
  sel.removeAllRanges();
  document.execCommand("selectAll");
  const text = sel.toString();
  sel.removeAllRanges();
  return text;
}

/**
 * Watches a fixture stream that has just been sent (ADR 0048 C2): waits for the new turn's
 * prose, then for `seconds` counts main-thread tasks over 50 ms, animation frames, and
 * renders of the turns that were already finished (`window.__craftRenders`, see
 * `apps/web/src/craft/renderProbe.ts`). Call it right after sending.
 */
export async function streamPerfInPage(seconds, finishedIds) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const streamingTurn = () => [...document.querySelectorAll("article[data-message-id]")]
    .find((el) => !finishedIds.includes(el.dataset.messageId) && (el.querySelector(".md")?.innerText || "").length > 20);
  const start = Date.now();
  while (!streamingTurn() && Date.now() - start < 30_000) await sleep(50);
  if (!streamingTurn()) return { error: "the fixture stream never showed prose" };
  window.__craftRenders = {};
  const longTasks = [];
  const observer = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.duration > 50) longTasks.push(Math.round(e.duration));
  });
  try {
    observer.observe({ type: "longtask" });
  } catch {
    /* no long-task API: report none */
  }
  let frames = 0;
  let running = true;
  const frame = () => {
    frames += 1;
    if (running) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const textBefore = streamingTurn().querySelector(".md").innerText.length;
  await sleep(seconds * 1000);
  running = false;
  observer.disconnect();
  const textAfter = (streamingTurn()?.querySelector(".md")?.innerText || "").length;
  const renders = Object.entries(window.__craftRenders).filter(([id]) => finishedIds.includes(id));
  delete window.__craftRenders;
  return { seconds, longTasks, fps: Math.round((frames / seconds) * 10) / 10, finishedRenders: Object.fromEntries(renders), grewBy: textAfter - textBefore };
}
