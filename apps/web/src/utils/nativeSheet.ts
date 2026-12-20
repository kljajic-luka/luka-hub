import { mirrorAttributes } from "./nativeSidebar.ts";

/**
 * Native sheets on the iPhone (ADR 0048 F5). iOS draws the sheet: its detents (half and full
 * height), drag indicator and swipe to close. The page draws what is in it, through a child
 * window the app keeps warm behind the page; the child shares this page's process, so the
 * content is an ordinary React portal with the page's own state.
 *
 * page → app   {cmd: "sheet", open, id, detent, retarget}   {cmd: "sheetPainted", id, ms}
 * app → page   window.__lukaSheet({type: "dismissed" | "detent", id, detent})
 */

/** Must match `SheetModel.windowURL` in the iPhone app. */
const CHILD_URL = "about:blank#luka-sheet";
/** Wider than a phone, the inspector is a side panel, not a sheet. */
const PHONE_MAX = 768;

export type SheetDetent = "medium" | "large";
export interface NativeSheetMessage {
  type: "dismissed" | "detent";
  id?: string;
  detent?: SheetDetent;
}

export interface SheetWindow extends Window {
  __lukaNativeSheet?: number;
  __lukaCalmRoot?: number;
  __lukaCalmBack?: (message: { revision: number }) => void;
  __lukaSheet?: (message: NativeSheetMessage) => void;
  webkit?: { messageHandlers?: Record<string, { postMessage(body: unknown): unknown } | undefined> };
}

const page = () => window as unknown as SheetWindow;

/**
 * The layout's own question ("max-width: 767.98px"), asked the same way `useMediaQuery` asks it.
 * While the phone turns, `innerWidth` can still hold the old width when the query has already
 * changed: a gate that read it got a different answer from the layout and never recovered.
 */
function phoneWide(win: SheetWindow): boolean {
  // A phone with the app's bar keeps the phone layout when it turns (ADR 0075 F69).
  if ((win as SheetWindow & { __lukaNativeNav?: number }).__lukaNativeNav === 1) return true;
  return typeof win.matchMedia === "function" ? win.matchMedia(`(max-width: ${PHONE_MAX - 0.02}px)`).matches : win.innerWidth < PHONE_MAX;
}

export function hasNativeSheet(win: SheetWindow | undefined = typeof window === "undefined" ? undefined : page()): boolean {
  return Boolean(win?.__lukaNativeSheet && typeof win.webkit?.messageHandlers?.lukaApp?.postMessage === "function" && phoneWide(win));
}

/** Browsers draw their own dialogs. An embedded app must opt in at document start. */
export function calmPhoneSupported(win: SheetWindow = page()): boolean {
  const handlers = win.webkit?.messageHandlers;
  if (handlers?.lukaMac) return false;
  if (!handlers?.lukaApp) return true;
  return win.__lukaCalmRoot === 1 && hasNativeSheet(win);
}

export interface SheetEntry {
  id: string;
  detent: SheetDetent;
  /** Keep the sheet at its opened detent (no half-height stop on pull down, F59). */
  fixed?: boolean;
  onClose: () => void;
}

/**
 * The open sheets, newest last. iOS shows one sheet; the newest entry is the one on top, and
 * closing it brings back the one below.
 */
export function createSheetStack(post: (message: Record<string, unknown>) => void) {
  let entries: SheetEntry[] = [];
  let suspended = false;
  const top = () => entries[entries.length - 1];
  const sync = (retarget: boolean) => {
    const t = top();
    post(
      t && !suspended
        ? { cmd: "sheet", open: true, id: t.id, detent: t.detent, retarget, ...(t.fixed ? { fixed: true } : {}) }
        : { cmd: "sheet", open: false }
    );
  };
  return {
    open(entry: SheetEntry): void {
      entries = [...entries.filter((e) => e.id !== entry.id), entry];
      sync(true);
    },
    close(id: string): void {
      const wasTop = top()?.id === id;
      const before = entries.length;
      entries = entries.filter((e) => e.id !== id);
      if (entries.length !== before) sync(wasTop);
    },
    /**
     * The sheet's content now needs the full height (ADR 0075 F40: Files and Changes): it grows
     * in place, without closing. It never shrinks on its own; going back keeps what the reader has.
     */
    grow(id: string): void {
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.detent === "large") return;
      entries = entries.map((e) => (e.id === id ? { ...e, detent: "large" } : e));
      if (top()?.id === id && !suspended) sync(true);
    },
    /** The reader dragged a sheet to another height: coming back to it keeps that height. */
    resized(id: string, detent: SheetDetent): void {
      entries = entries.map((e) => (e.id === id ? { ...e, detent } : e));
    },
    /** The sheet was swiped away: everything in it closes. */
    dismissed(id?: string): void {
      if (suspended || (id && id !== top()?.id)) return;
      const closing = [...entries].reverse();
      entries = [];
      for (const e of closing) e.onClose();
    },
    /**
     * A dialog in the page is modal for the whole screen: the sheet steps aside while it is
     * up and comes back after, with what was in it.
     */
    suspend(on: boolean): void {
      if (suspended === on) return;
      suspended = on;
      if (entries.length > 0) sync(true);
    },
    top: () => top()?.id ?? null,
    size: () => entries.length
  };
}

interface SheetHost {
  root: HTMLElement;
  win: SheetWindow;
}

let host: SheetHost | null | undefined;
const stack = createSheetStack((message) => page().webkit?.messageHandlers?.lukaApp?.postMessage(message));

export function nativeSheetOpen(): boolean {
  return stack.size() > 0;
}

/** Opens the sheet's window once and makes its document match the page: styles, theme, flags. */
function openHost(): SheetHost | null {
  let child: SheetWindow | null;
  try {
    child = window.open(CHILD_URL, "luka-sheet") as SheetWindow | null;
    if (!child || child === window || child.closed || !child.document.body) return null;
  } catch {
    // A denied popup or inaccessible window leaves the web dialog in charge.
    return null;
  }
  const doc = child.document;
  const html = document.documentElement;
  doc.title = "Sheet";
  doc.documentElement.dataset.surface = "sheet";
  const viewport = doc.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover";
  doc.head.append(viewport);

  const copied = new Set<Node>();
  const copyStyles = () => {
    for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
      if (copied.has(node)) continue;
      copied.add(node);
      const copy = doc.importNode(node, true) as HTMLElement;
      // The child is about:blank, which has no base for a relative address.
      if (node instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = node.href;
      doc.head.append(copy);
    }
  };
  copyStyles();
  new MutationObserver(copyStyles).observe(document.head, { childList: true });
  const mirror = () => {
    mirrorAttributes(html, doc.documentElement);
    doc.documentElement.dataset.surface = "sheet";
    // The page's own inline variables (the composer's height) mean nothing in the sheet.
    doc.documentElement.removeAttribute("style");
  };
  mirror();
  new MutationObserver(mirror).observe(html, { attributes: true });

  // Radix marks a modal dialog in the page on <body>.
  const modal = () => stack.suspend(document.body.style.pointerEvents === "none");
  new MutationObserver(modal).observe(document.body, { attributes: true, attributeFilter: ["style"] });

  const root = doc.createElement("div");
  root.id = "root";
  doc.body.replaceChildren(root);
  page().__lukaSheet = (message) => {
    if (message.type === "dismissed") stack.dismissed(message.id);
    else if (message.id && message.detent) stack.resized(message.id, message.detent);
  };
  return { root, win: child };
}

/** Where sheet content renders, or null where there are no native sheets. Opens the window once. */
export function nativeSheetRoot(): HTMLElement | null {
  if (!hasNativeSheet()) return null;
  if (host === undefined) host = openHost();
  return host?.root ?? null;
}

/** The open native sheet `id` needs the full height now (see `grow`). */
export function growNativeSheet(id: string): void {
  stack.grow(id);
}

/** Shows `entry` in the native sheet; the returned function closes it. */
export function presentNativeSheet(entry: SheetEntry): () => void {
  const started = performance.now();
  stack.open(entry);
  const win = host?.win;
  // Two frames of the sheet's own window: its content is on screen.
  win?.requestAnimationFrame(() =>
    win.requestAnimationFrame(() =>
      page().webkit?.messageHandlers?.lukaApp?.postMessage({
        cmd: "sheetPainted",
        id: entry.id,
        ms: Math.round(performance.now() - started)
      })
    )
  );
  return () => stack.close(entry.id);
}
