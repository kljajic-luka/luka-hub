/**
 * The iPhone's text size on the page (ADR 0075 F68, ADR 0067 §1: native scaling).
 *
 *   data-type-size  the iOS content size category: xs, s, m, l (the default), xl, xxl, xxxl,
 *                   ax1 … ax5. `styles/tokens.css` maps each one to `--type-scale` (Body) and
 *                   `--type-scale-heading` (Title 1), Apple's own ratios, and every text size
 *                   and line height token is `calc(Npx * var(--type-scale, 1))`.
 *   data-type-grow  the text is larger than the default: rows that held one line at a fixed
 *                   height grow with their words instead of clipping them.
 *   data-type-ax    an accessibility size (ax1 and up): rows that carry meaning wrap instead of
 *                   cutting their words short.
 *
 * Only the iPhone app knows the size. It sets `window.__lukaNativeType = {category}` before the
 * page loads and calls `window.__lukaSetNativeType({category})` on every change, from Settings or
 * Control Center, without a reload. Without the app's bridge (a browser, the Mac, an iPhone app
 * from before this) nothing is marked and every size stays as it was. The attributes live on
 * `<html>`, so the native sheet's window, which mirrors them, follows too.
 */

export const TYPE_SIZES = ["xs", "s", "m", "l", "xl", "xxl", "xxxl", "ax1", "ax2", "ax3", "ax4", "ax5"] as const;
export type TypeSize = (typeof TYPE_SIZES)[number];
export type NativeType = { category?: unknown };

/** `UIContentSizeCategory` raw values, as UIKit names them, in the order of `TYPE_SIZES`. */
const UIKIT_NAMES = ["XS", "S", "M", "L", "XL", "XXL", "XXXL", "AccessibilityM", "AccessibilityL", "AccessibilityXL", "AccessibilityXXL", "AccessibilityXXXL"];
const CATEGORIES = new Map<string, TypeSize>(UIKIT_NAMES.map((name, i) => [`UICTContentSizeCategory${name}`, TYPE_SIZES[i]]));

/** The page's name for an iOS category (or one of its own names); null for anything else. */
export function typeSizeFromCategory(category: unknown): TypeSize | null {
  if (typeof category !== "string") return null;
  if ((TYPE_SIZES as readonly string[]).includes(category)) return category as TypeSize;
  return CATEGORIES.get(category) ?? null;
}

type Root = Pick<Element, "setAttribute" | "removeAttribute" | "getAttribute">;

function mark(el: Root, name: string, on: boolean): boolean {
  if (on === (el.getAttribute(name) !== null)) return false;
  if (on) el.setAttribute(name, "true");
  else el.removeAttribute(name);
  return true;
}

/** Writes the size onto `<html>`; null clears it. Returns true when something changed. */
export function applyTypeSize(el: Root, size: TypeSize | null): boolean {
  let changed = false;
  if (size === null) {
    if (el.getAttribute("data-type-size") !== null) {
      el.removeAttribute("data-type-size");
      changed = true;
    }
  } else if (el.getAttribute("data-type-size") !== size) {
    el.setAttribute("data-type-size", size);
    changed = true;
  }
  const index = size === null ? -1 : TYPE_SIZES.indexOf(size);
  changed = mark(el, "data-type-grow", index > TYPE_SIZES.indexOf("l")) || changed;
  changed = mark(el, "data-type-ax", index >= TYPE_SIZES.indexOf("ax1")) || changed;
  return changed;
}

type TypeWindow = Pick<Window, "dispatchEvent"> & {
  document: { documentElement: Root };
  __lukaNativeType?: NativeType;
  __lukaSetNativeType?: (type: NativeType) => void;
};

const TYPE_SIZE_EVENT = "luka:type-size";

/**
 * Follows the app's text size from now on. Call once, before the first render, so the first
 * paint already has the right size. Returns a function that stops listening.
 */
export function installTypeSize(win: TypeWindow = window as unknown as TypeWindow): () => void {
  const root = win.document.documentElement;
  const update = (type: NativeType | undefined) => {
    const size = typeSizeFromCategory(type?.category);
    // A size the page does not know keeps the last one it did.
    if (size === null) return;
    if (applyTypeSize(root, size)) win.dispatchEvent(new CustomEvent(TYPE_SIZE_EVENT, { detail: size }));
  };
  win.__lukaSetNativeType = (type: NativeType) => {
    win.__lukaNativeType = type;
    update(type);
  };
  update(win.__lukaNativeType);
  return () => {
    delete win.__lukaSetNativeType;
  };
}

/** Under this much room above the iPhone's bar (on its side with the keyboard up) there is no
 * room for the cards and the edge above it. */
const TIGHT_ROOM = 120;

/** Whether the window leaves too little room above the bar; `barRoom` is `--composer-h`. */
export function barRoomIsTight(windowHeight: number, barRoom: string): boolean {
  const px = parseFloat(barRoom);
  return Number.isFinite(px) && windowHeight - px < TIGHT_ROOM;
}

/**
 * Marks `<html>` with `data-bar-tight` while the app's bar and keyboard leave too little room
 * above them (`type-size.css` then folds the cards and the edge away, out of sight and out of
 * VoiceOver, instead of leaving slivers). Follows `--composer-h` as the app sets it, and turns.
 */
export function watchBarRoom(win: Window & typeof globalThis = window): () => void {
  // The native type bridge is present from document start on the iPhone.
  if (!("__lukaNativeType" in win)) return () => {};
  const root = win.document.documentElement;
  const check = () => {
    root.toggleAttribute("data-bar-tight", barRoomIsTight(win.innerHeight, root.style.getPropertyValue("--composer-h")));
  };
  const observer = new win.MutationObserver(check);
  observer.observe(root, { attributes: true, attributeFilter: ["style"] });
  win.addEventListener("resize", check);
  check();
  return () => {
    observer.disconnect();
    win.removeEventListener("resize", check);
    root.removeAttribute("data-bar-tight");
  };
}
