/**
 * Motion tokens for script (ADR 0048 E1, report 4.6). The values live in `styles/tokens.css`
 * (`--dur-x`, `--bounce-x`), so the Craft Lab tunes CSS and script springs with one slider and
 * Save writes one file. A spring is always handed to Motion as
 * `{ type: "spring", visualDuration, bounce }`, never as stiffness and damping.
 */

export type SpringName = "release" | "select" | "appear" | "slide" | "header" | "hop";

export interface SpringToken {
  type: "spring";
  /** Seconds until the spring visually arrives; Motion folds an interrupted gesture's velocity in. */
  visualDuration: number;
  bounce: number;
}

/** Where each spring's duration lives; the hop is a moment, outside the 300 ms ceiling. */
export const SPRING_VARS: Record<SpringName, { dur: string; bounce: string; easing: string }> = {
  release: { dur: "--dur-release", bounce: "--bounce-release", easing: "--spring-release" },
  select: { dur: "--dur-select", bounce: "--bounce-select", easing: "--spring-select" },
  appear: { dur: "--dur-appear", bounce: "--bounce-appear", easing: "--spring-appear" },
  slide: { dur: "--dur-slide", bounce: "--bounce-slide", easing: "--spring-slide" },
  header: { dur: "--dur-header", bounce: "--bounce-header", easing: "--spring-header" },
  hop: { dur: "--moment-hop", bounce: "--bounce-hop", easing: "--spring-hop" }
};

/** The shipped values, used when a token can't be read (tests, a missing stylesheet). */
export const SPRING_DEFAULTS: Record<SpringName, { ms: number; bounce: number }> = {
  release: { ms: 200, bounce: 0 },
  select: { ms: 200, bounce: 0 },
  appear: { ms: 300, bounce: 0.1 },
  slide: { ms: 300, bounce: 0 },
  header: { ms: 250, bounce: 0 },
  hop: { ms: 400, bounce: 0.3 }
};

/** `"200ms"`, `"0.2s"` or `"200"` in milliseconds; null when it isn't a time. */
export function parseMs(value: string | null | undefined): number | null {
  const m = /^\s*(-?\d*\.?\d+)\s*(ms|s)?\s*$/.exec(value ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  return m[2] === "s" ? n * 1000 : n;
}

type ReadVar = (name: string) => string;

function cssReader(): ReadVar {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return () => "";
  const style = getComputedStyle(document.documentElement);
  return (name) => style.getPropertyValue(name);
}

/** Apple's rule of thumb: above 0.4 a bounce is "too exaggerated for a UI element". */
const clampBounce = (b: number) => Math.min(0.4, Math.max(0, b));

/**
 * The spring for `name` as Motion options. Read at the start of each animation (never per
 * frame), so a Craft Lab slider is felt on the very next interaction. Reduce Motion: bounce 0.
 */
export function springToken(name: SpringName, opts: { reduced?: boolean; read?: ReadVar } = {}): SpringToken {
  const read = opts.read ?? cssReader();
  const vars = SPRING_VARS[name];
  const fallback = SPRING_DEFAULTS[name];
  const ms = parseMs(read(vars.dur)) ?? fallback.ms;
  const bounceRaw = Number.parseFloat(read(vars.bounce));
  const bounce = opts.reduced ? 0 : clampBounce(Number.isFinite(bounceRaw) ? bounceRaw : fallback.bounce);
  return { type: "spring", visualDuration: Math.max(0.05, ms / 1000), bounce };
}

/** A plain duration token (`--dur-list`, `--stagger-list`, …) in seconds. */
export function durationToken(name: string, fallbackMs: number, read: ReadVar = cssReader()): number {
  return (parseMs(read(name)) ?? fallbackMs) / 1000;
}

/** A finished run earns Soot's hop only when it took over a minute (report 4.6: a rare moment). */
export const HOP_MIN_RUN_MS = 60_000;
export function hopsForRun(runMs: number): boolean {
  return Number.isFinite(runMs) && runMs > HOP_MIN_RUN_MS;
}
/**
 * With Calm UI on, from 20 seconds (ADR 0066 decision 6): the flourish limits keep it rare. This
 * is the picture only; when a notification, a haptic or a sound fires is ADR 0048 §14's.
 */
export const CALM_HOP_MIN_RUN_MS = 20_000;
export function calmHopsForRun(runMs: number): boolean {
  return Number.isFinite(runMs) && runMs >= CALM_HOP_MIN_RUN_MS;
}
