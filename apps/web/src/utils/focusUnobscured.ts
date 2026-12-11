/**
 * Focus Not Obscured (WCAG 2.2 SC 2.4.11, ADR 0048 E2): a control reached with the keyboard
 * is never fully hidden behind sticky or fixed UI (the toolbar, the composer, the inspector
 * header, the Changes batch bar). The browser scrolls a focused element into its scroller,
 * but it does not know about a sticky bar inside the same scroller. After each keyboard
 * focus this checks a few points of the element and, when something sticky covers it, scrolls
 * the nearest scroller just far enough to clear it.
 */

export type Rect = { top: number; bottom: number; left: number; right: number };

/** How far to scroll (positive = down) so `el` clears `cover` with a margin; 0 when clear. */
export function clearanceScroll(el: Rect, cover: Rect, margin = 8): number {
  const overlaps = el.top < cover.bottom && el.bottom > cover.top && el.left < cover.right && el.right > cover.left;
  if (!overlaps) return 0;
  const elMid = (el.top + el.bottom) / 2;
  const coverMid = (cover.top + cover.bottom) / 2;
  // A bar below the element (composer, batch bar): scroll down so the element rises above it.
  if (coverMid >= elMid) return el.bottom - cover.top + margin;
  // A bar above it (toolbar, inspector header): scroll up so the element drops below it.
  return -(cover.bottom - el.top + margin);
}

/** Points inside `r` that a cover must hit to count the element as hidden. */
export function probePoints(r: Rect): Array<[number, number]> {
  const inset = 2;
  const x0 = r.left + inset;
  const x1 = r.right - inset;
  const y0 = r.top + inset;
  const y1 = r.bottom - inset;
  return [
    [(x0 + x1) / 2, (y0 + y1) / 2],
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1]
  ];
}

function stickyAncestor(node: Element | null, stopAt: Element): Element | null {
  for (let n = node; n && n !== document.body; n = n.parentElement) {
    if (n === stopAt || n.contains(stopAt)) return null;
    const pos = getComputedStyle(n).position;
    if (pos === "sticky" || pos === "fixed") return n;
  }
  return null;
}

function scroller(el: Element): Element | null {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight) return n;
  }
  return document.scrollingElement;
}

/** The sticky or fixed element covering every probe point of `el`, if any. */
export function obscuringElement(el: Element): Element | null {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  let cover: Element | null = null;
  for (const [x, y] of probePoints(r)) {
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) continue;
    const hit = document.elementFromPoint(x, y);
    if (!hit || hit === el || el.contains(hit)) return null;
    const sticky = stickyAncestor(hit, el);
    if (!sticky) return null;
    cover = sticky;
  }
  return cover;
}

/** Scrolls `el` out from under sticky UI when it is fully covered. Returns the scroll applied. */
export function revealFocused(el: Element): number {
  const cover = obscuringElement(el);
  if (!cover) return 0;
  const dy = clearanceScroll(el.getBoundingClientRect(), cover.getBoundingClientRect());
  const box = scroller(el);
  if (!dy || !box) return 0;
  box.scrollBy({ top: dy, behavior: "auto" });
  return dy;
}

export function installFocusUnobscured(): () => void {
  const onFocus = (e: FocusEvent) => {
    const el = e.target;
    if (!(el instanceof Element)) return;
    // Pointer focus is where the pointer already is; only keyboard focus needs revealing.
    if (!el.matches(":focus-visible")) return;
    // After the browser's own scroll-into-view.
    requestAnimationFrame(() => revealFocused(el));
  };
  document.addEventListener("focusin", onFocus);
  return () => document.removeEventListener("focusin", onFocus);
}
