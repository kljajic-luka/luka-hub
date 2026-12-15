import fs from "node:fs";
import path from "node:path";

/**
 * The motion ceiling (ADR 0048 E1, report 4.6): no UI motion runs longer than 300 ms.
 * Sheets and toasts may (`--dur-sheet*`, `--dur-toast`), and so may the two rare moments
 * (`--moment-*`) and endless loops (`--loop-*`, `infinite`).
 *
 * Checked: every duration token in `styles/tokens.css`, every literal time in a `transition` or
 * `animation` declaration there, and literal durations in components (`duration-500`,
 * `duration-[2000ms]`, `"… 400ms ease-out"`). `craft-allow: <reason>` on the line or the line
 * above allows one line.
 */
export const CEILING_MS = 300;
const EXEMPT_TOKEN = /^--dur-(?:sheet|toast)(?:-|$)/;

const toMs = (n, unit) => (unit === "s" ? Number(n) * 1000 : Number(n));
const allowed = (lines, i) => /craft-allow:/.test(lines[i]) || (i > 0 && /craft-allow:/.test(lines[i - 1]));

export function ceilingInCss(text, file = "styles.css") {
  const hits = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (allowed(lines, i)) return;
    const token = /^\s*(--(?:dur|stagger)-[a-z0-9-]+)\s*:\s*([\d.]+)(ms|s)\s*;/.exec(line);
    if (token) {
      if (!EXEMPT_TOKEN.test(token[1]) && toMs(token[2], token[3]) > CEILING_MS) hits.push({ file, line: i + 1, text: `${token[1]}: ${token[2]}${token[3]}` });
      return;
    }
    for (const decl of line.matchAll(/(?:^|[\s;{])((?:transition|animation)(?:-duration)?)\s*:\s*([^;}]*)/g)) {
      if (/\binfinite\b/.test(decl[2])) continue;
      // A shorthand lists duration first, then delay: the first time of each comma part.
      for (const part of decl[2].split(",")) {
        const m = /(?<![\w.-])([\d.]+)(ms|s)\b/.exec(part);
        if (m && toMs(m[1], m[2]) > CEILING_MS) hits.push({ file, line: i + 1, text: `${decl[1]}: ${decl[2].trim()}`.slice(0, 80) });
      }
    }
  });
  return hits;
}

export function ceilingInScript(text, file) {
  const hits = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (allowed(lines, i)) return;
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
    for (const m of line.matchAll(/(?<![\w-])duration-(?:\[(\d+)ms\]|(\d+))(?![\w-])/g)) {
      if (Number(m[1] ?? m[2]) > CEILING_MS) hits.push({ file, line: i + 1, text: m[0] });
    }
    for (const m of line.matchAll(/(?:transition|animation)\w*:\s*["'`][^"'`]*?(?<![\w.-])([\d.]+)(ms|s)\b/g)) {
      if (toMs(m[1], m[2]) > CEILING_MS && !/\binfinite\b/.test(line)) hits.push({ file, line: i + 1, text: m[0].slice(0, 80) });
    }
  });
  return hits;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(tsx?|css)$/.test(e.name)) out.push(full);
  }
  return out;
}

export function motionCeiling(root) {
  const src = path.join(root, "apps", "web", "src");
  const hits = [];
  for (const full of walk(src)) {
    const file = path.relative(root, full);
    const text = fs.readFileSync(full, "utf8");
    hits.push(...(full.endsWith(".css") ? ceilingInCss(text, file) : ceilingInScript(text, file)));
  }
  return hits;
}
