import fs from "node:fs";
import path from "node:path";

/**
 * Token lint (ADR 0048): components use colour and radius tokens, never raw values.
 *
 * Rules
 *   hex       a raw hex colour (`#8b8cff`, `bg-[#111]`) in a .ts/.tsx file
 *   color-fn  an `rgb()`, `rgba()`, `hsl()` or `oklch()` literal in a .ts/.tsx file
 *   radius    an arbitrary Tailwind radius (`rounded-[10px]`) or an inline `borderRadius`
 *   type      an arbitrary font size (`text-[12.5px]`) or an inline `fontSize`: use text-caption/meta/ui/…
 *   cursor    `cursor-pointer`: Mac apps use the arrow; only links that open a browser get the hand
 *   weight-shift a font weight that changes on hover, focus or selection (it shifts layout)
 *   css-color a raw colour in the web CSS outside the token blocks
 *   css-radius a raw `border-radius` in the web CSS that is not a token, 0, 50% or 9999px
 *
 * Escape hatches, each with a reason that reviewers read:
 *   `craft-allow-file hex: pixel art palette` anywhere in a file turns a rule off for it;
 *   `craft-allow: <reason>` on the line, or the line above, allows that one line.
 *
 * `baseline.json` holds the violations that existed when the gate landed. The gate fails on
 * any file that has more than its baseline; slices that clean a surface shrink it.
 */

export const WEB_SRC = path.join("apps", "web", "src");
export const BASELINE = path.join("ops", "qa", "craft", "baseline.json");

const TS_RULES = [
  { id: "hex", re: /(?<![\w&/#-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g },
  { id: "color-fn", re: /\b(?:rgba?|hsla?|oklch|oklab)\(/g },
  { id: "radius", re: /\brounded(?:-[a-z]{1,2})?-\[(?!inherit\])[^\]]+\]|\bborderRadius\s*:/g },
  { id: "type", re: /(?<![\w-])text-\[\d[\d.]*(?:px|rem)\]|\bfontSize\s*:\s*["'\d]/g },
  { id: "cursor", re: /(?<![\w-])cursor-pointer\b|\bcursor\s*:\s*["']pointer/g },
  { id: "weight-shift", re: /(?:hover|focus|focus-visible|active|aria-[a-z]+|data-\[[^\]]+\]|group-hover|group-data-\[[^\]]+\]):font-(?:normal|medium|semibold|bold)\b/g }
];

const TOKEN_SELECTOR = /^(@theme\b|:root\b|\[data-theme=|:root\s*,)/;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(tsx?|css)$/.test(e.name)) out.push(full);
  }
  return out;
}

function allowedFile(text) {
  const rules = new Set();
  for (const m of text.matchAll(/craft-allow-file\s+([a-z-,\s]+):/g)) for (const r of m[1].split(/[,\s]+/)) if (r) rules.add(r);
  return rules;
}

const allowedLine = (lines, i) => /craft-allow:/.test(lines[i]) || (i > 0 && /craft-allow:/.test(lines[i - 1]));

function lintTs(file, text) {
  const off = allowedFile(text);
  const lines = text.split("\n");
  const hits = [];
  lines.forEach((line, i) => {
    if (allowedLine(lines, i)) return;
    // Skip comments: `// …` lines and JSDoc/block comment bodies.
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
    for (const rule of TS_RULES) {
      if (off.has(rule.id)) continue;
      for (const m of line.matchAll(rule.re)) hits.push({ file, line: i + 1, rule: rule.id, text: m[0] });
    }
  });
  return hits;
}

function lintCss(file, text) {
  const off = allowedFile(text);
  const hits = [];
  const lines = text.split("\n");
  const stack = [];
  let inComment = false;
  lines.forEach((raw, i) => {
    let line = raw;
    if (inComment) {
      const end = line.indexOf("*/");
      if (end < 0) return;
      line = line.slice(end + 2);
      inComment = false;
    }
    line = line.replace(/\/\*.*?\*\//g, "");
    const open = line.indexOf("/*");
    if (open >= 0) {
      line = line.slice(0, open);
      inComment = true;
    }
    const inTokens = () => stack.some((s) => TOKEN_SELECTOR.test(s));
    const body = line.includes("{") ? line.slice(line.lastIndexOf("{") + 1) : line;
    if (!allowedLine(lines, i) && !inTokens() && !/^\s*--[a-z0-9-]+\s*:/.test(body)) {
      if (!off.has("css-color")) for (const m of body.matchAll(/(?<![\w&-])#(?:[0-9a-fA-F]{3,8})\b|\b(?:rgba?|hsla?|oklch)\(/g)) hits.push({ file, line: i + 1, rule: "css-color", text: m[0] });
      const r = body.match(/border(?:-[a-z]+)*-radius\s*:\s*([^;]+)/);
      if (r && !off.has("css-radius") && !/^(0|50%|9999px|inherit|var\(--radius-[a-z0-9-]+\)|calc\(var\(--radius)/.test(r[1].trim())) hits.push({ file, line: i + 1, rule: "css-radius", text: r[0].trim() });
      const f = body.match(/font-size\s*:\s*([^;]+)/);
      if (f && !off.has("css-type") && /^\d[\d.]*(px|rem)$/.test(f[1].trim())) hits.push({ file, line: i + 1, rule: "css-type", text: f[0].trim() });
    }
    for (const ch of line) {
      if (ch === "{") stack.push(line.slice(0, line.indexOf("{")).trim() || stack.at(-1) || "");
      if (ch === "}") stack.pop();
    }
  });
  return hits;
}

export function lintTokens(root) {
  const hits = [];
  for (const file of walk(path.join(root, WEB_SRC))) {
    const rel = path.relative(root, file);
    const text = fs.readFileSync(file, "utf8");
    hits.push(...(file.endsWith(".css") ? lintCss(rel, text) : lintTs(rel, text)));
  }
  return hits;
}

export function countByKey(hits) {
  const counts = {};
  for (const h of hits) counts[`${h.rule} ${h.file}`] = (counts[`${h.rule} ${h.file}`] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

export function readBaseline(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, BASELINE), "utf8")).counts ?? {};
  } catch {
    return {};
  }
}

/** { over: [{ key, count, baseline, hits }], total, baselineTotal, counts } */
export function compareToBaseline(hits, baseline) {
  const counts = countByKey(hits);
  const over = [];
  for (const [key, count] of Object.entries(counts)) {
    const allowed = baseline[key] ?? 0;
    if (count > allowed) over.push({ key, count, baseline: allowed, hits: hits.filter((h) => `${h.rule} ${h.file}` === key) });
  }
  const total = hits.length;
  const baselineTotal = Object.values(baseline).reduce((a, b) => a + b, 0);
  return { over, total, baselineTotal, counts };
}
