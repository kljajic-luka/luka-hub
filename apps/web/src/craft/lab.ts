// craft-allow-file color-fn: the Craft Lab edits colour tokens, which are oklch() values.
/**
 * Craft Lab state (ADR 0048 A6). Edits live only in memory and in one injected <style>; closing
 * the Lab without Save removes it, so nothing changes until Save opens a token PR.
 */
import type { HapticEvent, HapticKind } from "../utils/haptics.ts";
import { springEasing } from "./spring.ts";

export type LabTheme = "dark" | "light";

/** Colour tokens the Lab can tune, in the order the panel lists them. */
export const LAB_COLORS = [
  "--color-surface-sidebar",
  "--color-surface-canvas",
  "--color-surface-raised",
  "--color-surface-hover",
  "--color-surface-selected",
  "--color-hairline",
  "--color-fg",
  "--color-fg-2",
  "--color-fg-3",
  "--color-accent",
  "--color-accent-fg",
  "--color-attention",
  "--color-danger-fg",
  "--color-success-fg"
] as const;

export type LabColor = (typeof LAB_COLORS)[number];

export interface Oklch {
  l: number;
  c: number;
  h: number;
  alpha?: string;
}

export interface LabMotion {
  pressScale: number;
  appearMs: number;
  bounce: number;
}

export interface LabState {
  colors: Record<LabTheme, Partial<Record<LabColor, Oklch>>>;
  motion: LabMotion | null;
  haptics: Partial<Record<HapticEvent, HapticKind>>;
}

export const EMPTY_LAB: LabState = { colors: { dark: {}, light: {} }, motion: null, haptics: {} };

export function parseOklch(value: string): Oklch | null {
  const m = /oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)/.exec(value.trim());
  if (!m) return null;
  return { l: Number(m[1]), c: Number(m[2]), h: Number(m[3]), ...(m[4] ? { alpha: m[4] } : {}) };
}

const round = (n: number, digits: number) => String(Math.round(n * 10 ** digits) / 10 ** digits);

export function formatOklch(v: Oklch): string {
  return `oklch(${round(v.l, 1)}% ${round(v.c, 3)} ${round(v.h, 1)}${v.alpha ? ` / ${v.alpha}` : ""})`;
}

export function labMotionCss(m: LabMotion): Record<string, string> {
  return {
    "--press-scale": round(m.pressScale, 3),
    "--dur-appear": `${Math.round(m.appearMs)}ms`,
    "--spring-bounce": round(m.bounce, 2),
    "--spring-soft": springEasing(m.bounce)
  };
}

function decls(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}: ${v} !important;`)
    .join(" ");
}

/** The live stylesheet: dark edits outside the light theme, light edits inside it, motion everywhere. */
export function labLiveCss(state: LabState): string {
  const rules: string[] = [];
  const colorVars = (theme: LabTheme) =>
    Object.fromEntries(Object.entries(state.colors[theme]).map(([k, v]) => [k, formatOklch(v as Oklch)]));
  const dark = colorVars("dark");
  const light = colorVars("light");
  if (Object.keys(dark).length) rules.push(`html:not([data-theme="light"]) { ${decls(dark)} }`);
  if (Object.keys(light).length) rules.push(`html[data-theme="light"] { ${decls(light)} }`);
  if (state.motion) rules.push(`html { ${decls(labMotionCss(state.motion))} }`);
  return rules.join("\n");
}

export function labHasEdits(state: LabState): boolean {
  return Boolean(
    Object.keys(state.colors.dark).length ||
      Object.keys(state.colors.light).length ||
      state.motion ||
      Object.keys(state.haptics).length
  );
}

/** The body for `POST /api/craft/save`. */
export function labSaveBody(state: LabState, note?: string) {
  const colors = (["dark", "light"] as const).flatMap((theme) =>
    Object.entries(state.colors[theme]).map(([name, v]) => ({ theme, name, value: formatOklch(v as Oklch) }))
  );
  return {
    ...(colors.length ? { colors } : {}),
    ...(state.motion ? { motion: labMotionCss(state.motion) } : {}),
    ...(Object.keys(state.haptics).length ? { haptics: state.haptics } : {}),
    ...(note?.trim() ? { note: note.trim() } : {})
  };
}

/** WCAG 2 contrast of two sRGB colours (0–255 channels). */
export function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const lum = ([r, g, bl]: [number, number, number]) => {
    const ch = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl);
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The pairs the panel shows live; the craft gate checks the full matrix on Save. */
export const LAB_CONTRAST_PAIRS: Array<{ fg: string; bg: string; min: number }> = [
  { fg: "--color-fg", bg: "--color-surface-canvas", min: 4.5 },
  { fg: "--color-fg-2", bg: "--color-surface-canvas", min: 4.5 },
  { fg: "--color-fg-3", bg: "--color-surface-canvas", min: 4.5 },
  { fg: "--color-fg-3", bg: "--color-surface-sidebar", min: 4.5 },
  { fg: "--color-fg-2", bg: "--color-surface-raised", min: 4.5 },
  { fg: "--color-accent-fg", bg: "--color-surface-canvas", min: 4.5 },
  { fg: "--color-attention", bg: "--color-surface-canvas", min: 3 },
  { fg: "--color-on-accent", bg: "--color-accent", min: 4.5 }
];
