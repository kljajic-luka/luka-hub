/**
 * The Mac app's menus (ADR 0048 F1). The shell sets `__lukaMacMenus` before the page loads to
 * say it builds menus from the page's command list. Then the menu bar owns every command's
 * shortcut and the page stands down, so nothing runs twice. Without the flag (a browser, the
 * iPhone, an older shell) the page handles the keys itself.
 */
import { shortcutKey, type AppCommand, type Shortcut } from "./appCommands.ts";

type Handler = { postMessage(body: unknown): unknown };
export type NativeWindow = Window & {
  webkit?: { messageHandlers?: Record<string, Handler | undefined> };
  __lukaMacMenus?: boolean;
  /** The iPhone shell opens a menu the page asks for as a real UIMenu (ADR 0057). */
  __lukaPageMenus?: boolean;
  __lukaContextMenu?: (id: number, choice: string | null) => void;
};

export function macMenus(win: NativeWindow | undefined = typeof window === "undefined" ? undefined : (window as NativeWindow)): Handler | null {
  return (win?.__lukaMacMenus && win.webkit?.messageHandlers?.lukaMac) || null;
}

/** The iPhone shell, when it can open a menu for the page. */
function phoneMenus(win: NativeWindow | undefined): Handler | null {
  return (win?.__lukaPageMenus && win.webkit?.messageHandlers?.lukaApp) || null;
}

interface WireShortcut {
  key: string;
  cmd: boolean;
  alt: boolean;
  shift: boolean;
  ctrl: boolean;
}
export interface WireCommand {
  hideToolbarButton?: boolean;
  id: string;
  title: string;
  menu: string;
  section: number;
  submenu: string | null;
  checked: boolean;
  /** The first is shown beside the title; the rest work but stay hidden. */
  shortcuts: WireShortcut[];
}

const wireShortcut = (s: Shortcut): WireShortcut => ({ key: shortcutKey(s), cmd: !!s.cmd, alt: !!s.alt, shift: !!s.shift, ctrl: !!s.ctrl });

/** The command list as the shell reads it: no functions, menu order. */
export function wireCommands(commands: readonly AppCommand[]): WireCommand[] {
  return commands
    .map((c) => ({
      id: c.id,
      title: c.menuTitle ?? c.label,
      menu: c.menu,
      section: c.section,
      submenu: c.submenu ?? null,
      checked: Boolean(c.checked),
      ...(c.hideToolbarButton ? {hideToolbarButton:true} : {}),
      shortcuts: [c.shortcut, ...(c.aliases ?? [])].filter((s): s is Shortcut => Boolean(s)).map(wireShortcut)
    }))
    .sort((a, b) => a.section - b.section);
}

/* ---- Right-click menus ---- */

export interface MenuItem {
  label: string;
  run?: () => void;
  checked?: boolean;
  disabled?: boolean;
  items?: MenuEntry[];
}
/** null, false and undefined are skipped, so a list can be written with conditions inline. */
export type MenuEntry = MenuItem | "separator" | null | false | undefined;

interface WireItem {
  id: string;
  title: string;
  checked: boolean;
  enabled: boolean;
  separator: boolean;
  items: WireItem[] | null;
}

/** Wire form plus a lookup from id to what the item does. Ids are paths: "2", "3.1". */
export function wireMenu(entries: readonly MenuEntry[], prefix = ""): { items: WireItem[]; runs: Map<string, () => void> } {
  const runs = new Map<string, () => void>();
  const items = entries.flatMap((e, i): WireItem[] => {
    if (!e) return [];
    const id = `${prefix}${i}`;
    if (e === "separator") return [{ id, title: "", checked: false, enabled: false, separator: true, items: null }];
    const sub = e.items ? wireMenu(e.items, `${id}.`) : null;
    if (sub) for (const [k, v] of sub.runs) runs.set(k, v);
    if (e.run && !e.disabled) runs.set(id, e.run);
    return [{ id, title: e.label, checked: Boolean(e.checked), enabled: !e.disabled, separator: false, items: sub?.items ?? null }];
  });
  return { items, runs };
}

let nextMenuId = 1;

/** Which web view the last press was in: menus open at a point in that one (ADR 0048 F3). */
let surface: "page" | "sidebar" = "page";
export function setMenuSurface(next: "page" | "sidebar"): void {
  surface = next;
}

/**
 * Opens a native menu at a point in the page (CSS px). Returns false when there is no shell
 * that can, so the caller can open its own menu instead. The iPhone answers only when the
 * caller passes `rect`, the pressed control's box: its menu drops from that control.
 */
export function showNativeMenu(
  at: { x: number; y: number },
  entries: readonly MenuEntry[],
  win: NativeWindow | undefined = typeof window === "undefined" ? undefined : (window as NativeWindow),
  rect?: { x: number; y: number; w: number; h: number }
): boolean {
  const shell = macMenus(win) ?? (rect ? phoneMenus(win) : null);
  if (!shell || !win) return false;
  const { items, runs } = wireMenu(entries);
  const id = nextMenuId++;
  win.__lukaContextMenu = (answered, choice) => {
    if (answered !== id) return;
    delete win.__lukaContextMenu;
    if (choice) runs.get(choice)?.();
  };
  shell.postMessage({ cmd: "contextMenu", id, x: at.x, y: at.y, items, surface, ...(rect ? { rect } : {}) });
  return true;
}

/**
 * A menu opened from a button drops from its lower left corner, as native pull-downs do.
 * `phone` also asks the iPhone shell, for the menus that are flat lists it can draw.
 */
export function showNativeMenuFrom(el: Element, entries: readonly MenuEntry[], opts: { phone?: boolean } = {}): boolean {
  const r = el.getBoundingClientRect();
  return showNativeMenu(
    { x: r.left, y: r.bottom + 4 },
    entries,
    undefined,
    opts.phone ? { x: r.left, y: r.top, w: r.width, h: r.height } : undefined
  );
}

/**
 * WebKit's own menu (Copy, Look Up, Open Link) is right on text, links, images and fields.
 * On chrome it offers "Reload", which no Mac app does.
 */
export function keepsWebKitMenu(target: EventTarget | null, selection: string): boolean {
  if (selection.trim()) return true;
  const el = target as Element | null;
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest('a[href], img, video, pre, code, input, textarea, [contenteditable="true"], [data-diff-line], [data-selectable]'));
}
