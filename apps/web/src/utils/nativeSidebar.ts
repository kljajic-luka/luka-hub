import { keepsWebKitMenu, setMenuSurface } from "../commands/nativeMenus.ts";
import { installMotionGovernor } from "../motion/governor.ts";
import { installBeepGuard } from "./macKeys.ts";
import { installWindowDrag } from "./windowDrag.ts";

/**
 * The Mac app's native sidebar (ADR 0048 F3). macOS draws the sidebar's material, divider and
 * collapse; the page draws what is in it, through a child window the shell puts there. The child
 * shares this page's process and memory, so its content is an ordinary React portal.
 */

/** Must match `NativeSidebar.windowName` in the Mac app. */
const CHILD_URL = "about:blank#luka-sidebar";

export interface SidebarWindow extends Window {
  __lukaNativeSidebar?: boolean;
  /** Set by the page; the shell calls it when the divider was dragged or closed by hand. */
  __lukaNativeSidebarChanged?: (collapsed: boolean, width: number) => void;
  webkit?: { messageHandlers?: Record<string, { postMessage(body: unknown): unknown } | undefined> };
}

const mainWindow = () => window as unknown as SidebarWindow;

export function hasNativeSidebar(win: SidebarWindow | undefined = typeof window === "undefined" ? undefined : mainWindow()): boolean {
  return Boolean(win?.__lukaNativeSidebar && win.webkit?.messageHandlers?.lukaMac);
}

export function postSidebar(state: { collapsed: boolean; width: number; animated: boolean }, win: SidebarWindow = mainWindow()): void {
  win.webkit?.messageHandlers?.lukaMac?.postMessage({ cmd: "sidebar", ...state });
}

/** Copies every attribute (theme, accessibility flags, title bar insets) and drops the ones that went. */
export function mirrorAttributes(from: Element, to: Element): void {
  for (const name of to.getAttributeNames()) if (name !== "data-surface" && !from.hasAttribute(name)) to.removeAttribute(name);
  for (const name of from.getAttributeNames()) {
    const value = from.getAttribute(name) ?? "";
    if (to.getAttribute(name) !== value) to.setAttribute(name, value);
  }
}

/** A key press the page did not handle in the sidebar belongs to the page's own shortcuts. */
function forwardKey(e: KeyboardEvent): void {
  if (e.defaultPrevented) return;
  const copy = new KeyboardEvent(e.type, {
    key: e.key, code: e.code, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, repeat: e.repeat, bubbles: true, cancelable: true
  });
  if (!window.dispatchEvent(copy)) e.preventDefault();
}

/**
 * Opens the sidebar's window and makes its document match the page: styles, theme, flags and key
 * handling. Returns the element to render into, or null when the shell refused.
 */
export function openNativeSidebar(): { root: HTMLElement; close: () => void } | null {
  const child = window.open(CHILD_URL, "luka-sidebar") as SidebarWindow | null;
  if (!child) return null;
  const doc = child.document;
  const html = document.documentElement;
  doc.title = "Sidebar";
  doc.documentElement.dataset.surface = "sidebar";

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
  const styles = new MutationObserver(copyStyles);
  styles.observe(document.head, { childList: true });

  mirrorAttributes(html, doc.documentElement);
  const flags = new MutationObserver(() => mirrorAttributes(html, doc.documentElement));
  flags.observe(html, { attributes: true });

  // A dialog in the page is modal for the whole window: Radix says so on <body>.
  const modal = () => doc.documentElement.toggleAttribute("data-page-modal", document.body.style.pointerEvents === "none");
  const modality = new MutationObserver(modal);
  modality.observe(document.body, { attributes: true, attributeFilter: ["style"] });

  const offs = [installBeepGuard(child), installMotionGovernor(child)];
  installWindowDrag(child);
  child.addEventListener("keydown", forwardKey);
  const inSidebar = () => setMenuSurface("sidebar");
  const inPage = () => setMenuSurface("page");
  for (const type of ["pointerdown", "keydown", "contextmenu"] as const) {
    child.addEventListener(type, inSidebar, true);
    window.addEventListener(type, inPage, true);
  }
  child.addEventListener("contextmenu", (e) => {
    if (!e.defaultPrevented && !keepsWebKitMenu(e.target, String(child.getSelection() ?? ""))) e.preventDefault();
  });
  // A click on a row acts on the page, so typing goes there next; a field in the sidebar keeps the caret.
  child.addEventListener("click", (e) => {
    if (e.detail === 0) return;
    child.setTimeout(() => {
      if (!doc.activeElement?.matches("input, textarea")) child.webkit?.messageHandlers?.lukaMac?.postMessage({ cmd: "focusPage" });
    }, 0);
  });

  const root = doc.createElement("div");
  root.id = "root";
  doc.body.replaceChildren(root);
  return {
    root,
    close: () => {
      for (const o of [styles, flags, modality]) o.disconnect();
      for (const off of offs) off();
      for (const type of ["pointerdown", "keydown", "contextmenu"] as const) window.removeEventListener(type, inPage, true);
      child.close();
    }
  };
}
