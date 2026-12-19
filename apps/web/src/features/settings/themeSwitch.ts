/**
 * An appearance change in one frame (ADR 0073 F70 A, M11). The theme attribute, the meta colour
 * and a freeze on every element's own colour transition go on in the same task, so the next
 * paint is the whole new theme: no pills fading at their own pace over a page that already
 * flipped, no frame between the two. The freeze lifts after two frames, once the new colours
 * have painted, so hovers and presses animate again.
 *
 * Reduce Motion needs nothing extra here: the change is already immediate.
 */

const THEME_SWITCHING = "data-theme-switching";

type Root = Pick<Element, "setAttribute" | "removeAttribute" | "getAttribute">;
type Doc = { documentElement: Root; querySelector(selector: string): Pick<Element, "setAttribute"> | null };

export interface ApplyThemeOptions {
  doc?: Doc;
  /** Runs a callback before the next paint (`requestAnimationFrame`). */
  frame?: (fn: () => void) => void;
  /** The canvas colour as the browser resolves it, read after the theme is on. */
  canvas?: () => string;
}

let switching = 0;

/** Puts `theme` on the page now. Returns false when it already was. */
export function applyTheme(theme: "light" | "dark", opts: ApplyThemeOptions = {}): boolean {
  const doc = opts.doc ?? (document as unknown as Doc);
  const root = doc.documentElement;
  if (root.getAttribute("data-theme") === theme) return false;
  const frame = opts.frame ?? ((fn: () => void) => void requestAnimationFrame(fn));
  const canvas = opts.canvas ?? (() => getComputedStyle(document.documentElement).getPropertyValue("--color-surface-canvas").trim());
  root.setAttribute(THEME_SWITCHING, "true");
  root.setAttribute("data-theme", theme);
  const meta = doc.querySelector('meta[name="theme-color"]');
  const colour = canvas();
  // theme-color takes any CSS colour, the canvas token included.
  if (meta && colour) meta.setAttribute("content", colour);
  const mine = ++switching;
  frame(() =>
    frame(() => {
      if (mine === switching) root.removeAttribute(THEME_SWITCHING);
    })
  );
  return true;
}
