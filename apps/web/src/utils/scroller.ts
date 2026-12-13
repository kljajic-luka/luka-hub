/** The element that scrolls `el`, or null when only the page itself would. */
export function scrollerOf(el: Element | null): HTMLElement | null {
  const view = el?.ownerDocument.defaultView;
  for (let at = el?.parentElement ?? null; at && view; at = at.parentElement) {
    if (/auto|scroll/.test(view.getComputedStyle(at).overflowY)) return at;
  }
  return null;
}
