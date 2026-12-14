/* global document, getComputedStyle, window */
/**
 * The Auto-runs card (ADR 0065, look B) as the QA kit shows it: the states of the approved
 * pictures (`docs/ideas/2026-12-13-auto-runs-glance/b.png` and `states.png`), a script that
 * feeds one of them to the app in place of the hub's own state stream, and the measurement
 * of the card's limits on the real page. Used by `npm run craft` (the `auto-run-card` check)
 * and by `ops/qa/rehearsals/auto-run-glance.mjs` for the picture comparison.
 */

const gemini = { engine: "antigravity", family: "Gemini", model: "Gemini 4 Hydrogen", effort: "high" };
const claude = { engine: "claude", family: "Claude", model: "Sonnet 5.5", effort: "high" };

const PICKS = [
  { agent: "claude", name: "Claude", models: [{ id: "sonnet", label: "Sonnet 5.5" }, { id: "opus", label: "Opus 5.5" }], defaultModel: "sonnet", defaultEffort: "high" },
  { agent: "antigravity", name: "Gemini", models: [{ id: "gemini-4-hydrogen", label: "4 Hydrogen" }], defaultModel: "gemini-4-hydrogen", defaultEffort: "high" },
  { agent: "codex", name: "Codex", models: [{ id: "gpt-6.2-sol", label: "Default" }], defaultModel: "gpt-6.2-sol", defaultEffort: "high" }
];

/** Times on the day of the pictures, on this machine's clock. */
function clock(now, hour, minute, daysAgo = 0) {
  const d = new Date(now);
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

/** Every state of the two pictures, by name. `now` anchors "6 min" and the clock times. */
export function glanceStates(now = Date.now()) {
  const ago = (min) => new Date(now - min * 60_000 - 5_000).toISOString();
  const input = { key: "job-1", runId: "r1", title: "Input box stays tall after clearing", threadId: "t1", agent: gemini, startedAt: ago(6), now: "Checking it at phone and Mac size", step: 1, steps: ["Built", "Checking", "Merge"] };
  const search = { key: "job-2", runId: "r2", title: "Search forgets my last filter", threadId: "t2", agent: claude, startedAt: ago(2), now: "Writing a test that shows it", step: 0, steps: ["Building", "Check", "Merge"] };
  const need = { key: "job-3", jobId: 3, title: "Gemini runs lose their finished work", threadId: "t3", why: "The fix is in the auto-runner itself", action: "fix", label: "Fix" };
  const today = {
    day: "today",
    label: "3 fixed today",
    jobs: [
      { key: "job-4-today", title: "Claude usage retries by itself", threadId: "t4", agent: claude, at: clock(now, 18, 37) },
      { key: "job-5-today", title: "Threads keep their own model", threadId: "t5", agent: claude, at: clock(now, 11, 1) },
      { key: "job-6-today", title: "Picking Claude refreshes usage", threadId: "t6", agent: claude, at: clock(now, 10, 29) }
    ]
  };
  const yesterday = {
    day: "yesterday",
    label: "2 fixed yesterday",
    jobs: [
      { key: "job-7-yesterday", title: "Coming back shows unmerged work", threadId: "t7", agent: gemini, at: clock(now, 17, 51, 1) },
      { key: "job-8-yesterday", title: "Headers fit on small phones", threadId: "t8", agent: gemini, at: clock(now, 17, 49, 1) }
    ]
  };
  const base = { calm: null, paused: false, running: [], moreRunning: 0, waiting: [], moreWaiting: 0, needsYou: [], moreNeedYou: 0, otherNeeds: [], found: 0, days: [today, yesterday], picks: PICKS };
  const building = (n) => ({ state: "building", label: `${n} building`, short: String(n) });
  const fixed = { state: "fixed", label: "3 fixed today", short: "3" };
  const waiting = [{ key: "job-1", title: "Input box stays tall after clearing" }];
  return {
    // b.png. The pill says the heaviest thing, so with a job that needs Luka it reads "Needs you".
    picture: { ...base, pill: { state: "needs-you", label: "Needs you", short: "" }, running: [input], needsYou: [need] },
    // states.png, left to right, top to bottom.
    "two-jobs": { ...base, pill: building(2), running: [input, { ...search, startedAt: ago(1) }] },
    "day-unfolded": { ...base, pill: building(1), running: [search], days: [today] },
    "all-quiet": { ...base, pill: fixed, calm: { title: "All quiet", sub: "Add something and it starts by itself" } },
    "out-of-usage": { ...base, pill: fixed, calm: { title: "Starts at 8:59 PM", sub: "Gemini is first to have usage again" }, waiting, days: [today] },
    paused: { ...base, pill: { state: "paused", label: "Paused", short: "" }, paused: true, calm: { title: "Paused", sub: "1 job is waiting", button: "resume" }, waiting, days: [today] },
    pick: { ...base, pill: fixed, calm: { title: "All quiet", sub: "Add something and it starts by itself" } }
  };
}

/** A whole hub state around one card, with the runs whose pages can be opened from it. */
export function stateWith(glance, runs = []) {
  return { enabled: true, at: new Date().toISOString(), killSwitch: false, cap: 6, capSource: "default", usedToday: 0, accounts: [], runs, paused: glance.paused, waiting: null, glance };
}

/**
 * Source for `page.addInitScript`: the app's state stream and state read answer with this
 * state instead of the hub's, and `threads` (id to `{ thread, messages }`) answer as if the
 * hub had them. Everything else still goes to the scratch hub.
 */
export function glanceInitScript(state, threads = {}) {
  return `(() => {
  const state = ${JSON.stringify(state)};
  const threads = ${JSON.stringify(threads)};
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input && input.url ? input.url : String(input);
    if (url.includes("/api/auto-runs/stream")) {
      const enc = new TextEncoder();
      const tick = () => enc.encode("event: state\\ndata: " + JSON.stringify(state) + "\\n\\n");
      let timer = null;
      const body = new ReadableStream({
        start(c) {
          c.enqueue(tick());
          timer = setInterval(() => { try { c.enqueue(enc.encode("event: ping\\ndata: {}\\n\\n")); } catch (e) { clearInterval(timer); } }, 5000);
          if (init && init.signal) init.signal.addEventListener("abort", () => { clearInterval(timer); try { c.close(); } catch (e) {} }, { once: true });
        },
        cancel() { clearInterval(timer); }
      });
      return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
    }
    if (/\\/api\\/auto-runs(\\?|$)/.test(url)) return Promise.resolve(new Response(JSON.stringify(state), { status: 200, headers: { "content-type": "application/json" } }));
    const thread = threads[(url.match(/\\/api\\/threads\\/([^/?]+)$/) || [])[1]];
    if (thread) return Promise.resolve(new Response(JSON.stringify(thread), { status: 200, headers: { "content-type": "application/json" } }));
    return real(input, init);
  };
})();`;
}

/** What may never be read on the card: PR and finding numbers, seats, emails, commit ids, budgets, diff sizes. */
export const BANNED_ON_CARD = [/#\d/, /\bF\d+\b/, /\bA[123]\b/, /\S@\S/, /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/, /\btokens?\b/i, /\bbudgets?\b/i, /\bseats?\b/i, /\bPR\b/, /[+−-]\d+\s*(lines?|files?)\b/i, /\bcommit\b/i];

/**
 * Runs in the page. The open card's words, the things that can be pressed, whether it has
 * to scroll or leaves the window, and every saturated colour on it that is not the amber
 * of "Needs you". Null when no card is open. The job page is measured the same way (`root`).
 */
export function cardLimitsInPage(root = ".glance-card, .glance-sheet") {
  const card = document.querySelector(root);
  if (!card) return null;
  const rect = card.getBoundingClientRect();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden";
  };
  const text = card.innerText.replace(/\s+/g, " ").trim();
  const placeholder = card.querySelector("textarea")?.getAttribute("placeholder") ?? "";
  const words = `${text} ${card.querySelector("textarea")?.value ? "" : placeholder}`.split(/\s+/).filter(Boolean);
  const pressables = [...card.querySelectorAll("button:not(:disabled), a[href], textarea, input, [role=button]")].filter(visible).map((el) => (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40));

  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const chroma = (str) => {
    const m = str && str.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?/);
    const s = str && str.match(/color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+))?/);
    const o = str && str.match(/oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?/);
    if (o) return { C: parseFloat(o[2]), h: parseFloat(o[3]), a: o[4] === undefined ? 1 : o[4].endsWith("%") ? parseFloat(o[4]) / 100 : parseFloat(o[4]) };
    let rgb;
    if (m) rgb = [m[1] / 255, m[2] / 255, m[3] / 255, m[4] === undefined ? 1 : +m[4]];
    else if (s) rgb = [+s[1], +s[2], +s[3], s[4] === undefined ? 1 : +s[4]];
    else return null;
    const [lr, lg, lb] = rgb.slice(0, 3).map(toLin);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const mm = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const ss = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    const A = 1.9779984951 * l - 2.428592205 * mm + 0.4505937099 * ss;
    const B = 0.0259040371 * l + 0.7827717662 * mm - 0.808675766 * ss;
    return { C: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360, a: rgb[3] };
  };
  const coloured = [];
  let amber = 0;
  for (const el of [card, ...card.querySelectorAll("*")]) {
    if (!visible(el) || el.tagName === "IMG") continue; // The agents' own icons are pictures, not the card's colour.
    const st = getComputedStyle(el);
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
    const paints = [["background", st.backgroundColor]];
    if (hasText) paints.push(["text", st.color]);
    if (parseFloat(st.borderTopWidth) > 0) paints.push(["border", st.borderTopColor]);
    if (el instanceof window.SVGElement && st.stroke && st.stroke !== "none") paints.push(["stroke", st.stroke]);
    for (const [what, value] of paints) {
      const c = chroma(value);
      if (!c || c.a <= 0.1 || c.C <= 0.08) continue;
      if (el.classList.contains("glance-am")) amber += 1;
      else coloured.push(`${what} ${value} on ${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).slice(0, 2).join(".")}`);
    }
  }
  return {
    text,
    words: words.length,
    pressables,
    scrolls: card.scrollHeight > card.clientHeight + 1,
    inside: rect.top >= 0 && rect.left >= 0 && rect.bottom <= window.innerHeight + 0.5 && rect.right <= window.innerWidth + 0.5,
    pageScrolls: document.documentElement.scrollHeight > window.innerHeight + 1,
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    coloured,
    amber
  };
}
