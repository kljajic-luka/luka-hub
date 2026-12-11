/**
 * Mac conventions (ADR 0048 A3, report 6 item 3): WKWebView passes a key press it does not
 * use back to AppKit, which plays the system beep. A printable key (or Backspace/Delete)
 * pressed outside an editable field is never useful, so it is swallowed. Everything else
 * keeps its default: Tab, Enter, Space, arrows, Escape and every shortcut with a modifier.
 */

export type KeyLike = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  target: EventTarget | null;
};

function isEditable(target: EventTarget | null): boolean {
  const el = target as (HTMLElement & { isContentEditable?: boolean }) | null;
  if (!el || typeof el !== "object" || !("tagName" in el)) return false;
  const tag = String(el.tagName).toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"].includes(type);
  }
  return Boolean(el.isContentEditable);
}

/** True when the key press would only make the Mac beep. */
export function wouldBeep(e: KeyLike): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false;
  if (isEditable(e.target)) return false;
  if (e.key === "Backspace" || e.key === "Delete") return true;
  return e.key.length === 1 && e.key !== " ";
}

/** Installs the guard once, before any other key listener, so it runs first. */
export function installBeepGuard(win: Window = window): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (wouldBeep(e)) e.preventDefault();
  };
  win.addEventListener("keydown", onKey);
  return () => win.removeEventListener("keydown", onKey);
}
