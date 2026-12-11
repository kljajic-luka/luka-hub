/**
 * Dragging the Mac window by its title bar (ADR 0048 F2, report 6 item 6). WebKit has no
 * `app-region: drag`, so a press on any empty pixel in the title bar's height is reported to
 * the shell, which moves the window, or zooms or minimises it on a double-click. Only the Mac
 * app sets `data-mac-chrome`; everywhere else this does nothing.
 */

/** What a press must land on to mean itself rather than "move the window". */
const CONTROLS =
  'button, a[href], input, textarea, select, label, summary, video, audio, [contenteditable="true"], [role="button"], [role="separator"], [role="menu"], [role="listbox"], [role="option"], [role="slider"], [role="dialog"], [tabindex]:not([tabindex="-1"]), [data-selectable], [data-message-id], [data-no-drag]';

export function isDragSpot(target: EventTarget | null, y: number, titlebarHeight: number): boolean {
  if (!(titlebarHeight > 0) || y < 0 || y >= titlebarHeight) return false;
  const el = target as Element | null;
  return Boolean(el && typeof el.closest === "function" && !el.closest(CONTROLS));
}

type ShellWindow = Window & { webkit?: { messageHandlers?: Record<string, { postMessage(body: unknown): unknown } | undefined> } };

export function installWindowDrag(win: ShellWindow = window as ShellWindow): void {
  const shell = win.webkit?.messageHandlers?.lukaMac;
  if (!shell) return;
  win.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.ctrlKey || e.defaultPrevented) return;
    const root = win.document.documentElement;
    if (root.dataset.macChrome !== "true") return;
    const height = Number.parseFloat(root.style.getPropertyValue("--mac-titlebar-h"));
    if (!isDragSpot(e.target, e.clientY, height)) return;
    // A title bar never takes the caret out of the composer.
    e.preventDefault();
    shell.postMessage({ cmd: "titlebarPress", clicks: e.detail });
  });
}
