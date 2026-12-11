/**
 * Colour maths for the craft gate (ADR 0048): parse CSS colours (hex, rgb(), oklch(),
 * color-mix(), named), convert between sRGB and OKLCH, and compute WCAG 2 contrast.
 * No dependencies, so it runs the same in Node and inside a page (`toString()` friendly
 * helpers live in `browser.mjs`).
 */

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** OKLCH (L 0–1, C, h degrees) → gamma sRGB 0–1, clamped to the sRGB gamut. */
export function oklchToRgb(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return { r: clamp01(toGamma(clamp01(r))), g: clamp01(toGamma(clamp01(g))), b: clamp01(toGamma(clamp01(bl))) };
}

/** Gamma sRGB 0–1 → OKLCH { L 0–1, C, h }. */
export function rgbToOklch({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  const h = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return { L, C, h };
}

const NAMED = { white: [1, 1, 1, 1], black: [0, 0, 0, 1], transparent: [0, 0, 0, 0] };

function num(token, scale = 1) {
  const t = token.trim();
  if (t === "none") return 0;
  return t.endsWith("%") ? (parseFloat(t) / 100) * scale : parseFloat(t);
}

function splitTop(str, sep) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of str) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/**
 * Parses a CSS colour into { r, g, b, a } (0–1). `resolve(name)` returns the value of a
 * custom property for `var(--name)`. Returns null for anything it does not understand.
 */
export function parseColor(input, resolve = () => null, depth = 0) {
  if (depth > 12 || input == null) return null;
  const s = String(input).trim().toLowerCase();
  if (NAMED[s]) {
    const [r, g, b, a] = NAMED[s];
    return { r, g, b, a };
  }
  const v = s.match(/^var\(\s*(--[a-z0-9-]+)\s*(?:,\s*(.+))?\)$/);
  if (v) {
    const val = resolve(v[1]);
    if (val != null) return parseColor(val, resolve, depth + 1);
    return v[2] ? parseColor(v[2], resolve, depth + 1) : null;
  }
  const hex = s.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i) => parseInt(h.slice(i, i + 2), 16) / 255;
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 };
  }
  const fn = s.match(/^([a-z-]+)\((.*)\)$/);
  if (!fn) return null;
  const [, name, body] = fn;
  if (name === "rgb" || name === "rgba") {
    const parts = body.includes(",") ? body.split(",") : body.replace("/", " ").split(/\s+/);
    const [r, g, b, a] = parts.map((p) => p.trim()).filter(Boolean);
    return { r: num(r, 255) / 255, g: num(g, 255) / 255, b: num(b, 255) / 255, a: a === undefined ? 1 : num(a) };
  }
  if (name === "oklch") {
    const [main, alpha] = body.split("/");
    const [L, C, h] = main.trim().split(/\s+/);
    const rgb = oklchToRgb(num(L), num(C, 0.4), num(h));
    return { ...rgb, a: alpha === undefined ? 1 : num(alpha) };
  }
  if (name === "color") {
    const m = body.match(/^srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?$/);
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] ? num(m[4]) : 1 };
    return null;
  }
  if (name === "color-mix") {
    // color-mix(in <space>, A p%, B [q%]): mixed in sRGB, which is exact for the alpha
    // mixes the tokens use (`X 14%, transparent`) and close enough for tone mixes.
    const [, a, b] = splitTop(body, ",");
    if (!a || !b) return null;
    const pa = a.match(/^(.*?)\s+([\d.]+)%$/);
    const pb = b.match(/^(.*?)\s+([\d.]+)%$/);
    const ca = parseColor(pa ? pa[1] : a, resolve, depth + 1);
    const cb = parseColor(pb ? pb[1] : b, resolve, depth + 1);
    if (!ca || !cb) return null;
    let wa = pa ? +pa[2] / 100 : pb ? 1 - +pb[2] / 100 : 0.5;
    wa = clamp01(wa);
    const wb = 1 - wa;
    const alpha = ca.a * wa + cb.a * wb;
    if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
    const ch = (k) => (ca[k] * ca.a * wa + cb[k] * cb.a * wb) / alpha;
    return { r: ch("r"), g: ch("g"), b: ch("b"), a: alpha };
  }
  return null;
}

/** Paints `fg` (with alpha) over an opaque `bg`. */
export function over(fg, bg) {
  const a = clamp01(fg.a);
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
}

export function luminance({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

export function contrast(c1, c2) {
  const l1 = luminance(c1);
  const l2 = luminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function toHex({ r, g, b }) {
  return `#${[r, g, b].map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0")).join("")}`;
}
