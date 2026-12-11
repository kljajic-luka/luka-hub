/**
 * Accessibility flags on `<html>` (ADR 0048 E2, report 4.7, slice 22).
 *
 *   data-reduce-motion        Reduce Motion: no translate, scale or bounce; fades and colour stay
 *   data-reduce-transparency  Reduce Transparency: no backdrop-filter, solid surfaces
 *   data-increase-contrast    Increase Contrast: rings and dividers at ≥ 3:1, outlined pills
 *   data-cross-fade           iPhone "Prefer Cross-Fade Transitions": navigation cross-fades
 *
 * Each attribute is present (value "true") only while its setting is on, so CSS can use
 * `:root[data-reduce-motion]` and script can read `document.documentElement.dataset`.
 *
 * Sources, either one turns a flag on:
 *   - the media queries (`prefers-reduced-motion`, `prefers-contrast: more`,
 *     `prefers-reduced-transparency` where a browser has it; Safari does not)
 *   - the native shells, which read the system settings and set `window.__lukaNativeA11y`
 *     before the page loads, then call `window.__lukaSetNativeA11y(flags)` on every change.
 *
 * The motion, haptics and sound session (E1, E3, E4) reads `data-reduce-motion` / `reduceMotion()`.
 */

export type A11yFlags = {
  reduceMotion: boolean;
  reduceTransparency: boolean;
  increaseContrast: boolean;
  crossFade: boolean;
};

export type NativeA11y = Partial<A11yFlags>;

export const A11Y_ATTRIBUTES: Record<keyof A11yFlags, string> = {
  reduceMotion: "data-reduce-motion",
  reduceTransparency: "data-reduce-transparency",
  increaseContrast: "data-increase-contrast",
  crossFade: "data-cross-fade"
};

export const A11Y_QUERIES = {
  reduceMotion: "(prefers-reduced-motion: reduce)",
  reduceTransparency: "(prefers-reduced-transparency: reduce)",
  increaseContrast: "(prefers-contrast: more)"
} as const;

type MediaState = { reduceMotion: boolean; reduceTransparency: boolean; increaseContrast: boolean };

/** A flag is on when the media query or the native shell says so. */
export function combineA11y(media: MediaState, native: NativeA11y | undefined): A11yFlags {
  const n = native ?? {};
  return {
    reduceMotion: media.reduceMotion || n.reduceMotion === true,
    reduceTransparency: media.reduceTransparency || n.reduceTransparency === true,
    increaseContrast: media.increaseContrast || n.increaseContrast === true,
    // No CSS query maps to it (report 4.7); Reduce Motion implies it for navigation.
    crossFade: n.crossFade === true || media.reduceMotion || n.reduceMotion === true
  };
}

/** Writes the flags onto an element; returns true when any attribute changed. */
export function applyA11yFlags(el: Pick<Element, "setAttribute" | "removeAttribute" | "hasAttribute">, flags: A11yFlags): boolean {
  let changed = false;
  for (const key of Object.keys(A11Y_ATTRIBUTES) as Array<keyof A11yFlags>) {
    const attr = A11Y_ATTRIBUTES[key];
    if (flags[key] === el.hasAttribute(attr)) continue;
    changed = true;
    if (flags[key]) el.setAttribute(attr, "true");
    else el.removeAttribute(attr);
  }
  return changed;
}

type A11yWindow = Pick<Window, "matchMedia" | "addEventListener" | "dispatchEvent"> & {
  document: Pick<Document, "documentElement">;
  __lukaNativeA11y?: NativeA11y;
  __lukaSetNativeA11y?: (flags: NativeA11y) => void;
};

export const A11Y_CHANGE_EVENT = "luka:a11y";

let current: A11yFlags = { reduceMotion: false, reduceTransparency: false, increaseContrast: false, crossFade: false };

/** The flags as last applied (all off before `installA11yFlags` runs). */
export function a11yFlags(): A11yFlags {
  return current;
}

/** True while Reduce Motion is on, from either source. */
export function reduceMotion(): boolean {
  return current.reduceMotion;
}

/**
 * Sets the attributes now and keeps them in step with the media queries and the native
 * shell. Call once, before the first render. Returns a function that stops listening.
 */
export function installA11yFlags(win: A11yWindow = window as unknown as A11yWindow): () => void {
  const root = win.document.documentElement;
  const queries = Object.fromEntries(
    Object.entries(A11Y_QUERIES).map(([k, q]) => [k, typeof win.matchMedia === "function" ? win.matchMedia(q) : undefined])
  ) as Record<keyof MediaState, MediaQueryList | undefined>;
  const media = (): MediaState => ({
    reduceMotion: queries.reduceMotion?.matches === true,
    // `matches` is false where the query is unknown (Safari), so the native flag decides there.
    reduceTransparency: queries.reduceTransparency?.matches === true,
    increaseContrast: queries.increaseContrast?.matches === true
  });
  const update = () => {
    current = combineA11y(media(), win.__lukaNativeA11y);
    if (applyA11yFlags(root, current)) win.dispatchEvent(new CustomEvent(A11Y_CHANGE_EVENT, { detail: current }));
  };
  const listeners: Array<() => void> = [];
  for (const mq of Object.values(queries)) {
    if (!mq) continue;
    mq.addEventListener("change", update);
    listeners.push(() => mq.removeEventListener("change", update));
  }
  win.__lukaSetNativeA11y = (flags: NativeA11y) => {
    win.__lukaNativeA11y = { ...(win.__lukaNativeA11y ?? {}), ...flags };
    update();
  };
  update();
  return () => {
    for (const off of listeners) off();
    delete win.__lukaSetNativeA11y;
  };
}

/** Calls `fn` with the new flags whenever one changes. Returns the unsubscribe. */
export function onA11yChange(fn: (flags: A11yFlags) => void): () => void {
  const handler = (e: Event) => fn((e as CustomEvent<A11yFlags>).detail);
  window.addEventListener(A11Y_CHANGE_EVENT, handler);
  return () => window.removeEventListener(A11Y_CHANGE_EVENT, handler);
}
