/* global document, window, location, URL, getComputedStyle, performance, SVGElement, DOMMatrixReadOnly, setTimeout, PerformanceObserver, requestAnimationFrame, MutationObserver, ResizeObserver, fetch, Response */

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
    // Calm UI (ADR 0066, checked by calm-home): the Needs you story's eyebrow is the attention colour,
    // the project a draft goes to is marked with the accent, and so is Home B's Send. All three are the design,
    // not stray chroma.
    if (el.closest('[data-draft-destination], [data-home-story="needs"] .home-story-eyebrow, [data-home-story="blocker"] .home-story-eyebrow, [data-home="b"] button[aria-label="Send message"]')) continue;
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
  // Calm Home bundles Inter with the app and serves it from this hub (ADR 0066, checked by calm-home):
  // that one face from this origin is not a webfont request. Anything else still counts.
  const own = (n) => new URL(n, location.href).origin === location.origin && /\/assets\/inter-latin(-ext)?-[\w-]+\.woff2$/.test(new URL(n, location.href).pathname);
  const requests = performance
    .getEntriesByType("resource")
    .map((e) => e.name)
    .filter((n) => /\.(woff2?|ttf|otf)(\?|$)/i.test(n) || /fonts\.(googleapis|gstatic)\.com/.test(n))
    .filter((n) => !own(n));
  const faces = [...(document.fonts || [])].filter((f) => f.status === "loaded" && f.family.replace(/["']/g, "") !== "Inter Home").map((f) => f.family);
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
      return timing.iterations !== Infinity && !(t && t.closest && t.closest('[data-craft-allow-motion], [data-motion="ambient"], .status-dot-needs'));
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

/**
 * The calm sidebar's rows (ADR 0066 slice 11): each mini Soot is 16 px with crisp cells, an
 * active row says its state in its accessible name and shows only an age or a clock, every title
 * starts under its project's name, and no thread has two rows.
 */
export function calmSidebarRowsInPage() {
  const problems = [];
  const rows = [...document.querySelectorAll('aside [data-craft="sidebar-row"][data-state]')];
  const titles = rows.map((row) => row.querySelector("button[data-full-title]")?.dataset.fullTitle ?? "");
  for (const title of new Set(titles.filter((t, i) => titles.indexOf(t) !== i))) problems.push(`"${title}" has two rows`);
  const WORD = { working: "Working", "needs-you": "Needs you", "done-unreviewed": "Done", error: "Failed" };
  const starts = new Set([...document.querySelectorAll('aside [data-calm-project] .truncate')].map((el) => Math.round(el.getBoundingClientRect().left)));
  if (starts.size > 1) problems.push(`titles start at ${[...starts].join(", ")} px, not on one line`);
  let poses = 0;
  for (const row of rows) {
    const state = row.dataset.state;
    const name = titles[rows.indexOf(row)];
    const pose = row.querySelector("[data-mini-soot]");
    if (state === "idle") {
      if (pose) problems.push(`"${name}" rests but shows a pose`);
      continue;
    }
    if (!pose || pose.dataset.miniSoot !== state) {
      problems.push(`"${name}" is ${state} without its pose`);
      continue;
    }
    poses += 1;
    const r = pose.getBoundingClientRect();
    if (r.width !== 16 || r.height !== 16) problems.push(`"${name}": pose is ${r.width}×${r.height}, not 16×16`);
    // Rows sit on rem spacing, so a pose may start between pixels; crisp edges keep each cell one pixel.
    if (pose.getAttribute("shape-rendering") !== "crispEdges") problems.push(`"${name}": pose is not drawn with crisp edges`);
    const words = row.querySelector("[data-row-meta]")?.textContent.trim() ?? "";
    // ADR 0079 decision 3: a waiting question shows an amber Reply where the age was.
    const reply = state === "needs-you" && row.querySelector("[data-row-reply]")?.textContent.trim() === "Reply";
    if (!reply && !/^(now|\d.*|[A-Z][a-z]{2} \d+)$/.test(words)) problems.push(`"${name}" shows "${words}", not an age, a clock or Reply`);
    const spoken = row.querySelector("button[data-full-title]")?.textContent ?? "";
    if (!spoken.startsWith(`${WORD[state]}: `)) problems.push(`"${name}" is ${state} and its accessible name does not say so`);
  }
  if (document.querySelector("aside .status-spinner, aside .status-dot-needs, aside .status-dot-done, aside .status-error")) {
    problems.push("an old status glyph is still in the calm sidebar");
  }
  return { rows: rows.length, poses, problems };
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

/**
 * Calm UI's wait for the first words (ADR 0066 decision 5), on a fixture that is silent for
 * more than 3 s. Call it right after sending, with `window.__craftSent` set by the Enter that
 * sent. From 350 ms after the send (the sent bubble takes 300 ms to rise) until `afterMs` past
 * the first words it reads every frame:
 *   - main-thread tasks over 50 ms and renders of the turns that were already finished,
 *   - the slot's line and the ribbed line in the reserved reply space,
 *   - where the sent message and the reply's first line are (they must not move at all).
 */
export async function calmWaitInPage(finishedIds, afterMs) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sent = window.__craftSent;
  if (!sent) return { error: "the send was not timed" };
  const fresh = (selector) => [...document.querySelectorAll(selector)].find((el) => !finishedIds.includes(el.dataset.messageId));
  while (!(fresh("[data-user-prompt]") && fresh("article[data-message-id]")) && performance.now() - sent < 10_000) await sleep(16);
  const prompt = fresh("[data-user-prompt]");
  const turn = fresh("article[data-message-id]");
  if (!prompt || !turn) return { error: "the sent message and its reply never showed" };
  if (performance.now() - sent > 330) return { error: `the measurement started ${Math.round(performance.now() - sent)} ms after the send, too late to see the first 400 ms` };
  // Before 400 ms nothing new may show: read it before the settle below is over.
  const early = { line: "", rib: false };
  const slotLine = () => {
    const own = document.querySelector('[data-calm-status="working"] .calm-step [data-waiting-line]:not([hidden])');
    const standIn = document.querySelector('[data-calm-status="working"] .calm-step-fallback');
    return own ? own.textContent : standIn && standIn.getClientRects().length ? standIn.textContent : "";
  };
  while (performance.now() - sent < 350) {
    early.line ||= slotLine();
    early.rib ||= Boolean(document.querySelector("[data-reply-space] .reply-rib"));
    await new Promise((r) => requestAnimationFrame(r));
  }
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
  const place = () => turn.querySelector("[data-reply-space], .md");
  const tops = () => [prompt, place()].map((el) => (el ? el.getBoundingClientRect().top : null));
  const base = tops();
  const out = { reserved: Boolean(turn.querySelector("[data-reply-space]")), lineAt: null, line: "", ribAt: null, ribMoved: 0, wordsAt: null, maxShift: 0, samples: 0, moved: "" };
  let wordsSeen = 0;
  for (;;) {
    await new Promise((r) => requestAnimationFrame(r));
    const t = Math.round(performance.now() - sent);
    out.samples += 1;
    const line = slotLine();
    if (line && out.lineAt === null) {
      out.lineAt = t;
      out.line = line;
    }
    const rib = turn.querySelector("[data-reply-space] .reply-rib");
    if (rib && out.ribAt === null) out.ribAt = t;
    if (rib && new DOMMatrixReadOnly(getComputedStyle(rib.firstElementChild).transform).m41 !== 0) out.ribMoved += 1;
    if (out.wordsAt === null && (turn.querySelector(".md")?.textContent || "").trim()) {
      out.wordsAt = t;
      wordsSeen = performance.now();
    }
    tops().forEach((top, i) => {
      const shift = top === null || base[i] === null ? Infinity : Math.abs(top - base[i]);
      if (shift > out.maxShift) {
        out.maxShift = shift;
        out.moved = `${i ? "the reply's first line" : "the sent message"} at ${t} ms`;
      }
    });
    if ((wordsSeen && performance.now() - wordsSeen > afterMs) || t > 20_000) break;
  }
  observer.disconnect();
  const renders = Object.entries(window.__craftRenders).filter(([id]) => finishedIds.includes(id));
  delete window.__craftRenders;
  return { ...out, early, maxShift: Math.round(out.maxShift * 10) / 10, longTasks, finishedRenders: Object.fromEntries(renders) };
}

/**
 * Before a wheel up (ADR 0048 C3): notes when the wheel reached the thread and when the
 * "Jump to latest" pill was committed. The pill must not be showing yet.
 */
export function pillTimerInPage() {
  const main = document.querySelector('main[aria-label="Conversation"]');
  if (!main) return { error: "no thread scroller" };
  if (document.querySelector('button[aria-label="Jump to latest"]')) return { error: "the pill already shows before the wheel" };
  const t = (window.__craftPill = { wheel: 0, pill: 0 });
  main.addEventListener("wheel", () => (t.wheel ||= performance.now()), { capture: true, once: true });
  const mo = new MutationObserver(() => {
    if (t.wheel && !t.pill && document.querySelector('button[aria-label="Jump to latest"]')) {
      t.pill = performance.now();
      mo.disconnect();
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });
  return { ok: true };
}

/** After a 1 px wheel up: the pill shows and the thread stops following for `ms`. */
export async function detachedAfterWheelInPage(ms) {
  const main = document.querySelector('main[aria-label="Conversation"]');
  const top = main.scrollTop;
  const height = main.scrollHeight;
  await new Promise((r) => setTimeout(r, ms));
  const t = window.__craftPill || {};
  return {
    pill: Boolean(document.querySelector('button[aria-label="Jump to latest"]')),
    pillMs: t.wheel && t.pill ? Math.round(t.pill - t.wheel) : null,
    followed: main.scrollTop - top,
    grewPx: main.scrollHeight - height
  };
}

/**
 * While scrolled up: how far the first visible line moves for `seconds` of streaming. The
 * line is sampled from a ResizeObserver made after the thread's own (observers run in
 * creation order), so each sample is the layout that paints, plus on every scroll event.
 * `aboveGrewPx` says how much the content above the line grew (what had to be absorbed).
 */
export async function streamShiftInPage(seconds) {
  const main = document.querySelector('main[aria-label="Conversation"]');
  const content = main.firstElementChild;
  const box = main.getBoundingClientRect();
  const column = content.getBoundingClientRect();
  let line = null;
  for (const dy of [6, 20, 40]) {
    for (const f of [0.5, 0.3, 0.7]) {
      const n = line ? null : document.elementFromPoint(column.left + column.width * f, box.top + dy);
      if (n && main.contains(n) && n !== content && n.getBoundingClientRect().height < box.height / 2) line = n;
    }
  }
  if (!line) return { error: "no line at the top of the thread" };
  const top0 = line.getBoundingClientRect().top;
  const offset0 = top0 - content.getBoundingClientRect().top;
  const height0 = main.scrollHeight;
  let maxShift = 0;
  let samples = 0;
  let followed = false;
  const sample = () => {
    if (!line.isConnected) return;
    samples += 1;
    maxShift = Math.max(maxShift, Math.abs(line.getBoundingClientRect().top - top0));
    if (main.scrollHeight - main.clientHeight - main.scrollTop <= 28) followed = true;
  };
  const ro = new ResizeObserver(sample);
  ro.observe(content);
  main.addEventListener("scroll", sample, { passive: true });
  await new Promise((r) => setTimeout(r, seconds * 1000));
  sample();
  ro.disconnect();
  main.removeEventListener("scroll", sample);
  const tag = `${line.tagName.toLowerCase()}${line.className && typeof line.className === "string" ? `.${line.className.split(" ")[0]}` : ""}`;
  return {
    seconds,
    maxShift: Math.round(maxShift * 10) / 10,
    samples,
    replaced: !line.isConnected,
    followed,
    grewPx: main.scrollHeight - height0,
    aboveGrewPx: line.isConnected ? Math.round(line.getBoundingClientRect().top - content.getBoundingClientRect().top - offset0) : null,
    line: `${tag} "${(line.textContent || "").trim().slice(0, 40)}"`
  };
}

/**
 * Opens a thread whose history the page's fetch swaps for `turns` turns (the hub is not
 * touched) and times click → the newest turn painted (ADR 0048 C3, report slice 12).
 */
export async function threadOpenInPage(turns, titleMatch, navigation = false) {
  const threads = (await (await fetch("/api/threads")).json()).threads;
  const thread = threads.find((t) => t.title.includes(titleMatch));
  if (!thread) return { error: `no "${titleMatch}" thread` };
  const now = Date.now();
  const messages = [];
  for (let i = 0; i < turns; i += 1) {
    const at = (k) => new Date(now - (turns - i) * 60_000 + k * 1000).toISOString();
    messages.push({ id: `qa-u${i}`, threadId: thread.id, role: "user", content: `Step ${i}: tighten the cache key for job ${i}.`, createdAt: at(0) });
    messages.push({
      id: `qa-a${i}`, threadId: thread.id, role: "assistant", agent: "claude", createdAt: at(30),
      content: `Changed the key for job ${i} to hash only the lockfile.\n\n- restore keys keep a partial hit\n- tests pass\n\n\`\`\`yaml\nkey: npm-\${{ hashFiles('package-lock.json') }}\n\`\`\`\n\nThe next run should restore in a few seconds.`,
      metadata: { durationMs: 42_000, activity: [{ id: `t${i}a`, kind: "tool", title: "Read", detail: `ci/job-${i}.yml`, status: "done" }, { id: `t${i}b`, kind: "tool", title: "Edit", detail: `ci/job-${i}.yml`, status: "done" }] }
    });
  }
  const orig = window.fetch;
  window.fetch = async (url, init) => {
    const res = await orig(url, init);
    if (!new RegExp(`/api/threads/${thread.id}(\\?|$)`).test(String(url))) return res;
    const body = await res.clone().json();
    body.messages = messages;
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  const row = [...document.querySelectorAll('aside [data-craft="sidebar-row"] button')].find((b) => b.textContent.includes(titleMatch));
  if (!row) return { error: `no sidebar row for "${titleMatch}"` };
  const last = `[data-message-id="qa-a${turns - 1}"]`;
  const t0 = performance.now();
  row.click();
  while (!document.querySelector(last) && performance.now() - t0 < 10_000) await new Promise((r) => requestAnimationFrame(r));
  if (!document.querySelector(last)) return { error: "the newest turn never rendered" };
  // The frame that shows it has painted once the next task runs.
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  const ms = Math.round(performance.now() - t0);
  const main = document.querySelector('main[aria-label="Conversation"]');
  const atBottom = main.scrollHeight - main.clientHeight - main.scrollTop <= 28;
  window.fetch = orig;
  const rendered = () => main.querySelectorAll("article[data-message-id]").length;
  const first = rendered();
  const problems = [];
  const painted = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  if (navigation) {
    const check = async (index) => {
      await painted();
      await painted();
      const prompt = main.querySelector(`[data-message-id="qa-u${index}"]`);
      const top = prompt?.getBoundingClientRect().top - main.getBoundingClientRect().top;
      if (!(top >= 0 && top <= 33)) problems.push(`prompt ${index} landed at ${top}`);
      if (!document.querySelector(`[aria-label^="Prompt ${index + 1} of "][aria-current=true]`)) problems.push(`wrong highlight for ${index}`);
    };
    const step = key => window.dispatchEvent(new window.KeyboardEvent("keydown", { key, altKey: true }));
    document.querySelector('[aria-label^="Prompt 1 of "]')?.click();
    await check(0);
    step("ArrowDown");
    await check(1);
    step("ArrowUp");
    await check(0);
    document.querySelector('[aria-label^="Prompt 215 of "]')?.click();
    await check(214);
    return { problems };
  }
  window.__craftRenders = Object.fromEntries([...main.querySelectorAll("[data-message-id]")].map(el => [el.dataset.messageId, 1]));
  const tasks = [];
  const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()));
  observer.observe({ type: "longtask" });
  // As in stream-shift, sample after the application's ResizeObserver has
  // anchored the frame. A timer can see a React commit before layout.
  let line;
  let y;
  let shift = 0;
  const ro = new ResizeObserver(() => {
    if (line) {
      shift = Math.max(shift, Math.abs(line.getBoundingClientRect().top - y));
    } else {
      if (main.scrollHeight - main.clientHeight - main.scrollTop > 28) problems.push("lost pin");
      if (rendered() > first) {
        main.dispatchEvent(new window.WheelEvent("wheel", { deltaY: -400 }));
        main.scrollTop -= 400;
        const box = main.getBoundingClientRect();
        line = document.elementFromPoint(box.left + box.width / 2, box.top + 20);
        if (!line?.closest("[data-message-id]")) problems.push("no message at reader position");
        y = line.getBoundingClientRect().top;
      }
    }
  });
  ro.observe(main.firstElementChild);
  while (rendered() < turns && performance.now() - t0 < 30000) await painted();
  await painted();
  ro.disconnect();
  const full = Math.round(performance.now() - t0);
  await painted();
  tasks.push(...observer.takeRecords());
  observer.disconnect();
  // The browser only reports tasks over 50 ms; 0 means there was none.
  const longest = Math.max(0, ...tasks.map(t => t.duration));
  if (!line) problems.push("no progressive fill to test");
  if (shift > 0.5) problems.push(`reader moved ${shift}px`);
  if (rendered() !== turns) problems.push("incomplete history");
  const repeats = Object.values(window.__craftRenders).filter(count => count > 1).length;
  delete window.__craftRenders;
  if (repeats) problems.push(`${repeats} repeated renders`);
  return { ms, turns, atBottom, rendered: first, full, shift, longest, problems };
}

/** The composer's controls, left to right, with where each one sits (ADR 0048 C6). */
export function composerControlsInPage() {
  const form = document.querySelector('[data-craft="composer"]');
  if (!form?.querySelector("[data-composer-controls]")) return null;
  // The calm bar keeps + before the draft, outside the row of the other controls.
  return [...form.querySelectorAll("[data-calm-plus] button, [data-composer-controls] button")]
    .filter((b) => b.getClientRects().length > 0)
    .map((b) => {
      const r = b.getBoundingClientRect();
      return { label: b.getAttribute("aria-label") || b.textContent.trim().slice(0, 24), x: Math.round(r.left * 2) / 2, w: Math.round(r.width * 2) / 2 };
    });
}

/**
 * Arms a timer on the next Esc: from the keydown until the Stop button is gone (the press is
 * handled) and until Send is back (the run has stopped). Read it from `window.__qaEsc`.
 */
export function armEscTimerInPage() {
  const log = (window.__qaEsc = { t0: 0, acknowledged: null, stopped: null });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && !log.t0) log.t0 = performance.now(); }, { capture: true, once: true });
  const tick = () => {
    if (log.t0) {
      const t = Math.round(performance.now() - log.t0);
      if (log.acknowledged === null && !document.querySelector('button[aria-label="Stop generation"]')) log.acknowledged = t;
      if (document.querySelector('button[aria-label="Send message"]')) { log.stopped = t; return; }
      if (t > 10000) return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
}


/**
 * The focused element's ring, measured (ADR 0048 E2, report slice 22). Colours go through a
 * 1×1 canvas so `oklch(…)` and alpha are read the way the screen shows them; the ring sits at a
 * 2 px offset, so the colour next to it is the parent's composited background. "Hidden" means
 * every probe point (centre and four inset corners) hits sticky or fixed UI that is not inside
 * the element (WCAG 2.2 SC 2.4.11).
 */
export function focusStopInPage() {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const paint = (colors) => {
    cx.clearRect(0, 0, 1, 1);
    for (const c of colors) {
      cx.fillStyle = "#000";
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
    }
    const d = cx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]];
  };
  const lum = ([r, g, b]) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
  };
  const chain = [];
  for (let n = el.parentElement; n; n = n.parentElement) chain.unshift(getComputedStyle(n).backgroundColor);
  const canvasColor = getComputedStyle(document.documentElement).getPropertyValue("--color-surface-canvas").trim();
  const around = paint([canvasColor, ...chain]);
  const cs = getComputedStyle(el);
  const label = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("title") || el.tagName).replace(/\s+/g, " ").trim().slice(0, 40);
  const id = `${el.tagName.toLowerCase()}${el.getAttribute("role") ? `[${el.getAttribute("role")}]` : ""} "${label}"`;
  const isText = el.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable=true]");
  // A resize handle marks itself `data-focus-indicator`: its child line turns accent-text instead.
  const line = el.hasAttribute("data-focus-indicator") ? el.firstElementChild : null;
  const lineWidth = line ? Math.min(line.getBoundingClientRect().width, line.getBoundingClientRect().height) : 0;
  const outline = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || lineWidth >= 2;
  const ringColor = line ? getComputedStyle(line).backgroundColor : cs.outlineColor;
  const ring = outline ? paint([canvasColor, ...chain, ringColor]) : null;
  const r = el.getBoundingClientRect();
  const inset = 2;
  const pts = [
    [(r.left + r.right) / 2, (r.top + r.bottom) / 2],
    [r.left + inset, r.top + inset],
    [r.right - inset, r.top + inset],
    [r.left + inset, r.bottom - inset],
    [r.right - inset, r.bottom - inset]
  ].filter(([x, y]) => x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight);
  const stickyOf = (n) => {
    for (; n && n !== document.body; n = n.parentElement) {
      if (n.contains(el)) return null;
      const p = getComputedStyle(n).position;
      if (p === "sticky" || p === "fixed") return n;
    }
    return null;
  };
  let hiddenBy = null;
  if (pts.length && r.width > 0 && r.height > 0) {
    hiddenBy = "";
    for (const [x, y] of pts) {
      const hit = document.elementFromPoint(x, y);
      const s = hit && hit !== el && !el.contains(hit) ? stickyOf(hit) : null;
      if (!s) {
        hiddenBy = null;
        break;
      }
      hiddenBy = s.getAttribute("data-craft") || s.getAttribute("aria-label") || s.tagName.toLowerCase();
    }
  }
  return {
    id,
    isText,
    visible: r.width > 0 && r.height > 0,
    offscreen: pts.length === 0,
    outline,
    width: line ? lineWidth : parseFloat(cs.outlineWidth) || 0,
    offset: parseFloat(cs.outlineOffset) || 0,
    boxShadow: cs.boxShadow !== "none",
    ringVsAround: ring ? ratio(ring, around) : null,
    hiddenBy,
    debug: line ? `line ${lineWidth} px ${ringColor} fv=${el.matches(":focus-visible")}` : el.hasAttribute("data-focus-indicator") ? "indicator without line" : undefined
  };
}

/** Contrast of the ring token on the canvas, in this theme (report 4.1: 9.4:1 in dark). */
export function ringOnCanvasInPage() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const rgb = (c) => {
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = c;
    cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]];
  };
  const lum = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const root = getComputedStyle(document.documentElement);
  const a = lum(rgb(root.getPropertyValue("--color-accent-fg").trim()));
  const b = lum(rgb(root.getPropertyValue("--color-surface-canvas").trim()));
  return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
}

/** Elements whose computed backdrop-filter is not "none". */
export function backdropFiltersInPage() {
  return [...document.querySelectorAll("*")]
    .filter((e) => {
      const s = getComputedStyle(e);
      return (s.backdropFilter && s.backdropFilter !== "none") || (s.webkitBackdropFilter && s.webkitBackdropFilter !== "none");
    })
    .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ").slice(0, 3).join(".")}`);
}

/**
 * Follows one press of `[data-press-probe]` on the animation's own timeline, so a slow machine
 * cannot miss the spring. A real press or release starts each transition; it is held at once,
 * read at eleven points, then played to its end. Results land in `window.__press.down` and
 * `.up`: { ms, path, rest } or { error }.
 */
export function armPressInPage() {
  const el = document.querySelector("[data-press-probe]");
  const seen = (window.__press = { down: null, up: null });
  const scale = () => { const s = getComputedStyle(el).scale; return s === "none" ? 1 : Number(s.split(" ")[0]); };
  const follow = (name) => {
    let found = false;
    const giveUp = performance.now() + 2000;
    const look = () => {
      if (found) return;
      const move = el.getAnimations().find((a) => a.transitionProperty === "scale");
      if (!move) {
        if (performance.now() > giveUp) seen[name] = { error: "no transition of the scale started" };
        else requestAnimationFrame(look);
        return;
      }
      found = true;
      move.pause();
      const ms = Number(move.effect.getComputedTiming().endTime);
      const path = Array.from({ length: 11 }, (_, i) => { move.currentTime = (ms * i) / 10; return scale(); });
      move.currentTime = 0;
      move.play();
      move.finished.then(() => { seen[name] = { ms, path, rest: scale() }; }, (err) => { seen[name] = { error: `the transition was cancelled (${err.message})` }; });
    };
    look();
  };
  window.addEventListener("mousedown", () => follow("down"), { once: true, capture: true });
  window.addEventListener("mouseup", () => follow("up"), { once: true, capture: true });
  return true;
}

/**
 * `[data-press-probe]` while a key is held. Reading the style starts a transition without a frame,
 * so no frame has to be caught.
 * `active` says the key really pressed the button, so "no scaling" means something.
 */
export function heldPressInPage() {
  const el = document.querySelector("[data-press-probe]");
  const s = getComputedStyle(el).scale;
  return {
    active: el.matches(":active"),
    moves: el.getAnimations().filter((a) => a.transitionProperty === "scale").length,
    scale: s === "none" ? 1 : Number(s.split(" ")[0])
  };
}
