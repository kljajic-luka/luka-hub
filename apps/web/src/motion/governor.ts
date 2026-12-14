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
 *
 * The second half is the flourish limits (ADR 0066 slice 02): `askFlourish` gives the rules in
 * `utils/companionPolicy.ts` the live picture (typing, scrolling, selecting, focus, power) and
 * keeps their memory on this device.
 */
import { readCalmUi } from "../utils/calmUi.ts";
import { companionModeNow } from "../utils/companionMode.ts";
import {
  createFlourishBook,
  decideFlourish,
  FLOURISH_NAMES,
  FLOURISHES,
  flourishFreeze,
  flourishFreezeEnds,
  markAnnoying,
  type FlourishBook,
  type FlourishContext,
  type FlourishHold,
  type FlourishId
} from "../utils/companionPolicy.ts";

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

// ---- Flourish limits (ADR 0066 slice 02) -------------------------------------------------

export const FLOURISH_KEY = "hub.flourishes";

let lastTypedAt: number | null = null;
let lastScrolledAt: number | null = null;
let powerSaving = false;
/** The page and, in the Mac app, its sidebar pane: one hand types, scrolls and selects in both. */
const watched = new Set<Window>();

/** Soot's idle time and his sleep end with these (ADR 0066 slice 07). */
const inputWatchers = new Set<() => void>();

/** Calls `fn` for every key, click, tap and scroll by hand, after the hold below heard of it. */
export function watchInput(fn: () => void): () => void {
  inputWatchers.add(fn);
  return () => {
    inputWatchers.delete(fn);
  };
}

function noteInput(): void {
  for (const tell of [...inputWatchers]) tell();
}

/** Luka typed (also for a field the page can't see, such as the iPhone's native message bar). */
export function noteTyping(at: number = Date.now()): void {
  lastTypedAt = at;
  // Already held for typing: the timer looks again when the last key is old enough.
  if (decorationHold !== "typing") refreshDecorationHold();
  noteInput();
}

/** Luka scrolled. The page following a streaming reply is not scrolling. */
export function noteScrolling(at: number = Date.now()): void {
  lastScrolledAt = at;
  if (decorationHold !== "reading" && decorationHold !== "typing") refreshDecorationHold();
  noteInput();
}

/** Low Power Mode or thermal pressure, from the native shells (`utils/powerState.ts`). */
export function setPowerSaving(on: boolean): void {
  powerSaving = on;
  refreshDecorationHold();
}

function isSelecting(win: Window): boolean {
  const doc = win.document;
  const field = doc.activeElement as HTMLTextAreaElement | null;
  if (isTextField(field)) {
    try {
      if (typeof field!.selectionStart === "number" && field!.selectionStart !== field!.selectionEnd) return true;
    } catch {
      // An input type without a selection.
    }
  }
  const selection = win.getSelection?.();
  return Boolean(selection && selection.rangeCount > 0 && !selection.isCollapsed);
}

function flourishContext(at: number): FlourishContext {
  const doc = document;
  const windows = [...new Set([window, ...watched])];
  return {
    now: at,
    companion: companionModeNow(),
    reducedMotion: prefersReducedMotion(),
    hidden: doc.visibilityState === "hidden",
    focused: windows.some((w) => w.document.hasFocus()),
    powerSaving,
    lastTypedAt,
    lastScrolledAt,
    selecting: windows.some(isSelecting),
    keyboard: keyboardTriggered()
  };
}

/** Used when storage can't be read or written (private mode). */
let memoryBook: FlourishBook | null = null;

/** Read on every ask, so two tabs and a reload share one cap. */
export function readFlourishBook(): FlourishBook {
  if (memoryBook) return memoryBook;
  try {
    const stored = JSON.parse(window.localStorage.getItem(FLOURISH_KEY) ?? "null") as Partial<FlourishBook> | null;
    const fresh = createFlourishBook();
    if (!stored || typeof stored !== "object") return fresh;
    return {
      big: Array.isArray(stored.big) ? stored.big.filter((n) => Number.isFinite(n)) : fresh.big,
      last: stored.last ?? fresh.last,
      variant: stored.variant ?? fresh.variant,
      events: Array.isArray(stored.events) ? stored.events : fresh.events,
      latest: stored.latest ?? null,
      counts: stored.counts ?? fresh.counts
    };
  } catch {
    return createFlourishBook();
  }
}

function writeFlourishBook(book: FlourishBook): void {
  try {
    window.localStorage.setItem(FLOURISH_KEY, JSON.stringify(book));
    memoryBook = null;
  } catch {
    memoryBook = book;
  }
}

export interface FlourishAnswer {
  granted: boolean;
  held: FlourishHold | null;
  variant: string | null;
}

/**
 * May this optional effect play now? Answers at once and never throws. Show the status first,
 * then ask: a "no" drops the effect and nothing else. With Calm UI off everything plays as it
 * always did and nothing is remembered.
 */
export function askFlourish(effect: FlourishId, opts: { event?: string; at?: number } = {}): FlourishAnswer {
  const rule = FLOURISHES[effect];
  try {
    if (!readCalmUi()) return { granted: true, held: null, variant: null };
    const { book, ...answer } = decideFlourish(readFlourishBook(), effect, rule, flourishContext(opts.at ?? Date.now()), { event: opts.event });
    writeFlourishBook(book);
    return answer;
  } catch {
    // A broken limit must not silence an alert, and must not let decoration loose either.
    return { granted: rule.tier === "alert", held: null, variant: null };
  }
}

// ---- One decision for everything that moves by itself (ADR 0066 slice 03) -----------------
// Soot's clock and his walk watch it instead of asking over and over. Window, visibility, power,
// heat, typing, reading and selecting all go through `flourishFreeze`, the rule the effects ask.

type HoldWatcher = (hold: FlourishHold | null) => void;
/** Each watcher and what it was last told (`undefined`: nothing yet). */
const holdWatchers = new Map<HoldWatcher, FlourishHold | null | undefined>();
let decorationHold: FlourishHold | null = null;
let holdTimer: ReturnType<typeof setTimeout> | undefined;

function refreshDecorationHold(): void {
  clearTimeout(holdTimer);
  if (!holdWatchers.size) return;
  const context = flourishContext(Date.now());
  decorationHold = flourishFreeze(context);
  // Only a typing or reading hold needs a timer; every other one ends with an event.
  const ends = flourishFreezeEnds(context);
  if (ends !== null) holdTimer = setTimeout(refreshDecorationHold, Math.max(0, ends - context.now) + 1);
  for (const [tell, told] of [...holdWatchers]) {
    if (told === decorationHold || !holdWatchers.has(tell)) continue;
    holdWatchers.set(tell, decorationHold);
    tell(decorationHold);
  }
}

/** Tells `fn` why decoration must hold still (null: it may move), now and on every change. */
export function watchDecorationHold(fn: HoldWatcher): () => void {
  holdWatchers.set(fn, undefined);
  refreshDecorationHold();
  return () => {
    holdWatchers.delete(fn);
    if (holdWatchers.size) return;
    clearTimeout(holdTimer);
    decorationHold = null;
  };
}

/** Luka's mark: counts the last effect once, on this device. Returns what to tell him. */
export function markLastFlourish(at: number = Date.now()): string {
  const { book, effect, counted } = markAnnoying(readFlourishBook(), at);
  if (!effect) return "No effect in the last 10 minutes";
  const name = FLOURISH_NAMES[effect as FlourishId] ?? effect;
  if (!counted) return `Already marked ${name}`;
  writeFlourishBook(book);
  return `Marked ${name} as annoying`;
}

/** Tests: a page that was just opened. */
export function resetFlourishSignals(): void {
  lastTypedAt = null;
  lastScrolledAt = null;
  powerSaving = false;
  memoryBook = null;
  refreshDecorationHold();
}

/** Keys that scroll the page when the caret is not in a field. */
const SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "]);
/** A flick keeps scrolling for a while after the finger lifts. */
const FLICK_MS = 2500;

/** Notes typing and scrolling by hand in `win`. Returns the uninstall. */
function watchHands(win: Window): () => void {
  let held = false;
  let liftedAt = Number.NEGATIVE_INFINITY;
  const onKey = (e: KeyboardEvent) => {
    if (!e.isTrusted || MODIFIER_KEYS.has(e.key)) return;
    if (isTextField(e.target)) noteTyping();
    else if (SCROLL_KEYS.has(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) noteScrolling();
    else noteInput();
  };
  // Paste, dictation and a soft keyboard change a field without a key press.
  const onInput = (e: Event) => {
    if (!e.isTrusted) return;
    if (isTextField(e.target)) noteTyping();
    else noteInput();
  };
  const onWheel = () => noteScrolling();
  const onTouchMove = () => noteScrolling();
  const onTouchEnd = () => {
    liftedAt = Date.now();
  };
  const onDown = (e: Event) => {
    held = true;
    if (e.isTrusted) noteInput();
  };
  const onUp = () => {
    held = false;
  };
  // The page scrolls itself while a reply streams: only a drag or a flick counts.
  const onScroll = () => {
    if (held || Date.now() - liftedAt < FLICK_MS) noteScrolling();
  };
  // The window's own events, and once more after them: some engines still say "focused" inside `blur`.
  const onWindow = () => {
    refreshDecorationHold();
    setTimeout(refreshDecorationHold, 0);
  };
  const passive = { capture: true, passive: true };
  const on: Array<[string, (e: never) => void]> = [
    ["keydown", onKey],
    ["input", onInput],
    ["wheel", onWheel],
    ["touchmove", onTouchMove],
    ["touchend", onTouchEnd],
    ["pointerdown", onDown],
    ["pointerup", onUp],
    ["pointercancel", onUp],
    ["scroll", onScroll]
  ];
  for (const [type, fn] of on) win.addEventListener(type, fn as EventListener, passive);
  win.addEventListener("focus", onWindow);
  win.addEventListener("blur", onWindow);
  win.document.addEventListener("visibilitychange", onWindow);
  win.document.addEventListener("selectionchange", refreshDecorationHold);
  // A selection inside a field: not every engine sends `selectionchange` for it.
  win.document.addEventListener("select", refreshDecorationHold, true);
  watched.add(win);
  return () => {
    win.removeEventListener("focus", onWindow);
    win.removeEventListener("blur", onWindow);
    win.document.removeEventListener("visibilitychange", onWindow);
    win.document.removeEventListener("selectionchange", refreshDecorationHold);
    win.document.removeEventListener("select", refreshDecorationHold, true);
    for (const [type, fn] of on) win.removeEventListener(type, fn as EventListener, passive);
    watched.delete(win);
  };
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

  const unwatch = watchHands(win);
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("keyup", onKey, true);
  win.addEventListener("focusin", onFocus, true);
  win.addEventListener("pointerdown", onPointer, true);
  win.addEventListener("pointerup", onPointer, true);
  win.addEventListener("pointermove", onPointer, { capture: true, passive: true });
  doc.addEventListener("animationstart", onStart, true);
  doc.addEventListener("transitionrun", onStart, true);
  return () => {
    unwatch();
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
