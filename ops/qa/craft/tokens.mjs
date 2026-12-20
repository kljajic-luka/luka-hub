import fs from "node:fs";
import path from "node:path";
import { contrast, over, parseColor, toHex } from "./color.mjs";

/**
 * Reads the design tokens out of `apps/web/src/styles/tokens.css` and builds the contrast matrix
 * (ADR 0048, report 4.1): every text token on every surface it is used on, in dark and light.
 */

export const STYLES = path.join("apps", "web", "src", "styles", "tokens.css");

/** Every `selector { ... }` block with its own declarations (nested blocks excluded). */
export function cssBlocks(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks = [];
  const stack = [];
  let start = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === "{") {
      const selector = clean.slice(start, i).split(/[;}]/).pop().trim();
      stack.push({ selector, own: "" });
      start = i + 1;
    } else if (ch === "}") {
      const top = stack.pop();
      if (top) {
        top.own += clean.slice(start, i);
        blocks.push({ selector: top.selector, body: top.own, parents: stack.map((s) => s.selector) });
      }
      start = i + 1;
    } else if (ch === ";" && stack.length) {
      stack[stack.length - 1].own += clean.slice(start, i + 1);
      start = i + 1;
    }
  }
  return blocks;
}

function decls(body) {
  const out = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) out[m[1]] = m[2].trim();
  return out;
}

const isDarkSelector = (s) => s === "@theme" || s.startsWith("@theme ") || /^(:root\s*,\s*)?\[data-theme="dark"\]$|^:root$|^:root\s*,\s*\[data-theme="dark"\]$/.test(s);
const isLightSelector = (s) => /^\[data-theme="light"\]$/.test(s);

/** { dark, light }: custom property maps; light inherits whatever it does not override. */
export function readTokens(root) {
  const css = fs.readFileSync(path.join(root, STYLES), "utf8");
  const dark = {};
  const light = {};
  for (const b of cssBlocks(css)) {
    if (b.parents.some((p) => p.startsWith("@media") || p.startsWith("@supports"))) continue;
    if (isDarkSelector(b.selector)) Object.assign(dark, decls(b.body));
    else if (isLightSelector(b.selector)) Object.assign(light, decls(b.body));
  }
  return { dark, light: { ...dark, ...light } };
}

export function resolver(map) {
  const resolve = (name) => map[name] ?? null;
  return (value) => parseColor(value, resolve);
}

/**
 * The pairs the gate checks. Text needs 4.5:1, dots and rings 3:1 (WCAG 2.2 AA 1.4.3 and
 * 1.4.11). `on` lists the surfaces each token is actually used on; a token painted on a
 * tint lists the tint (it is composited over the canvas first).
 */
export const SURFACES = ["--color-surface-sidebar", "--color-surface-canvas", "--color-surface-raised", "--color-surface-hover", "--color-surface-selected", "--color-surface-overlay"];
const NO_SELECTED = SURFACES.filter((s) => s !== "--color-surface-selected");

export const PAIRS = [
  { token: "--color-fg", kind: "text", on: SURFACES },
  { token: "--color-fg-2", kind: "text", on: SURFACES },
  { token: "--color-fg-3", kind: "text", on: SURFACES },
  { token: "--color-accent-fg", kind: "text", on: SURFACES },
  { token: "--color-attention", kind: "text", on: NO_SELECTED, note: "no amber text on a selected row (report 4.1)" },
  { token: "--color-attention", kind: "text", on: ["--color-attention-tint"] },
  { token: "--color-fg", kind: "text", on: ["--color-accent-tint", "--color-attention-tint", "--color-danger-tint", "--color-success-tint"] },
  { token: "--color-danger-fg", kind: "text", on: SURFACES },
  { token: "--color-danger-fg", kind: "text", on: ["--color-danger-tint"] },
  { token: "--color-success-fg", kind: "text", on: SURFACES },
  { token: "--color-on-accent", kind: "text", on: ["--color-accent", "--color-accent-hover", "--color-danger-strong"] },
  { token: "--color-accent-fg", kind: "ring", on: SURFACES, note: "focus ring" },
  { token: "--color-attention", kind: "dot", on: SURFACES },
  { token: "--color-danger", kind: "dot", on: SURFACES },
  { token: "--color-success", kind: "dot", on: SURFACES },
  { token: "--color-info", kind: "dot", on: SURFACES },
  { token: "--color-diff-add-fg", kind: "text", on: ["--color-diff-add-bg"] },
  { token: "--color-diff-del-fg", kind: "text", on: ["--color-diff-del-bg"] },
  { token: "--color-syntax-keyword", kind: "text", on: ["--color-surface-canvas", "--color-surface-raised", "--color-diff-add-bg", "--color-diff-del-bg"] },
  { token: "--color-syntax-string", kind: "text", on: ["--color-surface-canvas", "--color-surface-raised", "--color-diff-add-bg", "--color-diff-del-bg"] },
  { token: "--color-syntax-number", kind: "text", on: ["--color-surface-canvas", "--color-surface-raised", "--color-diff-add-bg", "--color-diff-del-bg"] },
  { token: "--color-syntax-comment", kind: "text", on: ["--color-surface-canvas", "--color-surface-raised", "--color-diff-add-bg", "--color-diff-del-bg"] },
  { token: "--color-syntax-type", kind: "text", on: ["--color-surface-canvas", "--color-surface-raised", "--color-diff-add-bg", "--color-diff-del-bg"] }
];

export const MIN = { text: 4.5, dot: 3, ring: 3 };

/** Resolves a surface to an opaque colour: translucent tints sit on the canvas. */
function surfaceColor(name, read) {
  const c = read(`var(${name})`);
  if (!c) return null;
  if (c.a >= 1) return c;
  const canvas = read("var(--color-surface-canvas)");
  return canvas ? over(c, canvas) : null;
}

/** Rows: { theme, token, kind, surface, ratio, min, pass, missing? }. */
export function contrastMatrix(root, pairs = PAIRS) {
  const tokens = readTokens(root);
  const rows = [];
  for (const theme of ["dark", "light"]) {
    const read = resolver(tokens[theme]);
    for (const p of pairs) {
      for (const surface of p.on) {
        const bg = surfaceColor(surface, read);
        const fgRaw = read(`var(${p.token})`);
        const min = MIN[p.kind];
        if (!bg || !fgRaw) {
          rows.push({ theme, token: p.token, kind: p.kind, surface, min, pass: false, missing: !fgRaw ? p.token : surface });
          continue;
        }
        const fg = over(fgRaw, bg);
        const ratio = contrast(fg, bg);
        rows.push({ theme, token: p.token, kind: p.kind, surface, ratio: Math.round(ratio * 100) / 100, min, pass: ratio >= min, fg: toHex(fg), bg: toHex(bg) });
      }
    }
  }
  return rows;
}

/** A Markdown table of the matrix, one row per token, one column per surface. */
export function matrixMarkdown(rows) {
  const out = [];
  for (const theme of ["dark", "light"]) {
    const mine = rows.filter((r) => r.theme === theme);
    const surfaces = [...new Set(mine.map((r) => r.surface))];
    const keys = [...new Set(mine.map((r) => `${r.token}|${r.kind}`))];
    out.push(`**${theme}**`, "", `| token | ${surfaces.map((s) => s.replace("--color-", "")).join(" | ")} |`, `|---|${surfaces.map(() => "---").join("|")}|`);
    for (const k of keys) {
      const [token, kind] = k.split("|");
      const cells = surfaces.map((s) => {
        const r = mine.find((x) => x.token === token && x.kind === kind && x.surface === s);
        if (!r) return "";
        if (r.missing) return "missing";
        return `${r.ratio.toFixed(2)}${r.pass ? "" : " ✗"}`;
      });
      out.push(`| ${token.replace("--color-", "")} (${kind} ≥ ${MIN[kind]}) | ${cells.join(" | ")} |`);
    }
    out.push("");
  }
  return out.join("\n");
}
