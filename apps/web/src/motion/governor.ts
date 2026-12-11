/**
 * The keyboard-instant rule (ADR 0048 E1, principle P7): nothing animates when a key press
 * caused it. ⌘K, ↑/↓, ⌥⌘I, Esc and ⏎ happen a hundred times a day, so their result is simply
 * there.
 *
 * How: every command key stamps a short window. Inside it,
 *   - CSS animations and transitions that start are finished on the spot (before they paint),
 *   - script springs ask `keyboardTriggered()` and jump to their target instead,
 *   - `<html data-input="keyboard">` lets CSS drop the press scale for Space and ⏎.
 * Ambient motion that no key caused (a status pulse, the companion, a toast, loops) opts out
 * with `data-motion="ambient"` on itself or an ancestor.
 */

/** Long enough for React to commit and one late state update; short enough to end before a hand reaches the mouse. */
export const KEY_WINDOW_MS = 300;

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn", "Dead", "Process", "Unidentified"]);

export interface KeyLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

/**
 * Whether a key press is a command (it can open, close, move or send something) rather than a
 * character typed into a field. Typing must not cancel motion that happens to start meanwhile.
 */
export function isCommandKey(e: KeyLike, inTextField: boolean): boolean {
  if (MODIFIER_KEYS.has(e.key) || e.isComposing) return false;
  if (e.metaKey || e.ctrlKey) return true;
  if (!inTextField) return true;
  // In a field: a printable character (also ⌥-letters like "å") is typing; named keys are commands.
  return e.key.length > 1 && e.key !== "Backspace" && e.key !== "Delete";
}

let lastCommandKeyAt = Number.NEGATIVE_INFINITY;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** True while the result of a key press is still arriving. */
export function keyboardTriggered(at: number = now()): boolean {
  return at - lastCommandKeyAt < KEY_WINDOW_MS;
}

let lastPointerAt = Number.NEGATIVE_INFINITY;

/** True while the result of a click or tap is still arriving (and no key press came after it). */
export function pointerTriggered(at: number = now()): boolean {
  return at - lastPointerAt < KEY_WINDOW_MS && lastPointerAt > lastCommandKeyAt;
}

/** Tests and the rare caller that handles a key outside the DOM (a native menu command). */
export function markKeyboardAction(at: number = now()): void {
  lastCommandKeyAt = at;
}

export function clearKeyboardAction(): void {
  lastCommandKeyAt = Number.NEGATIVE_INFINITY;
}

/** Tests: as if a click just happened. */
export function markPointerAction(at: number = now()): void {
  lastPointerAt = at;
}

/** Reduce Motion from the system query or the native flag the shells set (`data-reduce-motion`, E2). */
export function prefersReducedMotion(win: Window | undefined = typeof window === "undefined" ? undefined : window): boolean {
  if (!win) return false;
  const flag = win.document.documentElement.dataset.reduceMotion;
  if (flag !== undefined) return flag !== "false";
  return typeof win.matchMedia === "function" && win.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName !== "INPUT") return false;
  const type = (el as HTMLInputElement).type;
  return !["checkbox", "radio", "button", "submit", "range", "color", "file"].includes(type);
}

/** Motion no key press caused: opted out by attribute, plus the "needs you" dot's one pulse. */
const AMBIENT = '[data-motion="ambient"], [data-craft-allow-motion], .status-dot-needs';

function isAmbient(target: EventTarget | null | undefined): boolean {
  const el = target as Element | null | undefined;
  return Boolean(el && typeof el.closest === "function" && el.closest(AMBIENT));
}

function finishIfKeyboard(animation: Animation): void {
  const effect = animation.effect as KeyframeEffect | null;
  if (!effect || animation.playState !== "running") return;
  // Only CSS-made motion; script springs decide for themselves.
  if (!("animationName" in animation) && !("transitionProperty" in animation)) return;
  if (effect.getTiming().iterations === Number.POSITIVE_INFINITY) return;
  if (isAmbient(effect.target)) return;
  try {
    animation.finish();
  } catch {
    // A zero-rate or already-idle animation: nothing to finish.
  }
}

/**
 * Installs the rule once per page. Returns an uninstall function (tests, hot reload).
 */
export function installMotionGovernor(win: Window = window): () => void {
  const doc = win.document;
  const root = doc.documentElement;
  let frames = 0;
  let raf = 0;

  const sweep = () => {
    raf = 0;
    if (typeof doc.getAnimations === "function") for (const a of doc.getAnimations()) finishIfKeyboard(a);
    if (frames > 0 && keyboardTriggered()) {
      frames -= 1;
      raf = win.requestAnimationFrame(sweep);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    // Only a real key press: the sheet grabber closes dialogs with a synthetic Escape.
    if (!e.isTrusted || MODIFIER_KEYS.has(e.key)) return;
    if (root.dataset.input !== "keyboard") root.dataset.input = "keyboard";
    if (!isCommandKey(e, isTextField(e.target))) return;
    lastCommandKeyAt = now();
    // React commits inside this event; the sweep runs before that frame paints, so the motion
    // never shows. A few more frames catch what a late state update starts.
    frames = 6;
    if (!raf) raf = win.requestAnimationFrame(sweep);
  };
  // While the keyboard is the input in use, a focus move is the result of a key press even
  // when it lands late (the palette's code loading on first use): its ring must not fade.
  const onFocus = () => {
    if (root.dataset.input !== "keyboard") return;
    lastCommandKeyAt = now();
    frames = 3;
    if (!raf) raf = win.requestAnimationFrame(sweep);
  };
  const onPointer = (e: PointerEvent) => {
    // A real pointer only: layout moving under a resting cursor also fires pointermove.
    if (e.type === "pointermove" && e.movementX === 0 && e.movementY === 0) return;
    if (root.dataset.input !== "pointer") root.dataset.input = "pointer";
    if (e.type === "pointerdown") lastCommandKeyAt = Number.NEGATIVE_INFINITY;
    if (e.type !== "pointermove" && e.isTrusted) lastPointerAt = now();
  };
  const onStart = (e: Event) => {
    if (!keyboardTriggered() || isAmbient(e.target)) return;
    const el = e.target as Element;
    if (typeof el.getAnimations === "function") for (const a of el.getAnimations()) finishIfKeyboard(a);
  };

  win.addEventListener("keydown", onKey, true);
  win.addEventListener("keyup", onKey, true);
  win.addEventListener("focusin", onFocus, true);
  win.addEventListener("pointerdown", onPointer, true);
  win.addEventListener("pointerup", onPointer, true);
  win.addEventListener("pointermove", onPointer, { capture: true, passive: true });
  doc.addEventListener("animationstart", onStart, true);
  doc.addEventListener("transitionrun", onStart, true);
  return () => {
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("keyup", onKey, true);
    win.removeEventListener("focusin", onFocus, true);
    win.removeEventListener("pointerdown", onPointer, true);
    win.removeEventListener("pointerup", onPointer, true);
    win.removeEventListener("pointermove", onPointer, true);
    doc.removeEventListener("animationstart", onStart, true);
    doc.removeEventListener("transitionrun", onStart, true);
    if (raf) win.cancelAnimationFrame(raf);
  };
}
