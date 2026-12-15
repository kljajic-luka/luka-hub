import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

/**
 * Craft Lab Save (ADR 0048 A6). The Lab tunes tokens live in the page; Save sends the edits
 * here. The hub writes them into a fresh worktree cut from `origin/main` (never the live
 * checkout, never `main`), commits on a `style/craft-lab-…` branch and opens a PR. The craft
 * gate in CI then checks contrast on the new values.
 */

export const STYLES_PATH = "apps/web/src/styles/tokens.css";
export const HAPTICS_PATH = "apps/web/src/craft/haptics.json";

export const HAPTIC_KINDS = ["light", "medium", "rigid", "soft", "selection", "success", "warning", "error"] as const;
export type CraftHapticKind = (typeof HAPTIC_KINDS)[number];

export interface CraftColorEdit {
  theme: "dark" | "light";
  name: string;
  value: string;
}

export interface CraftSave {
  colors?: CraftColorEdit[];
  /** Motion tokens: `--press-scale`, `--dur-x`, `--bounce-x`, `--spring-x` (and the hop's `--moment-hop`). */
  motion?: Record<string, string>;
  haptics?: Record<string, string>;
  note?: string;
}

export class CraftLabError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

const OKLCH_STRICT =
  /^oklch\(\s*\d{1,3}(?:\.\d+)?%\s+(?:0|0?\.\d+)\s+\d{1,3}(?:\.\d+)?(?:\s*\/\s*(?:0|1|0?\.\d+|\d{1,3}%))?\s*\)$/;
const MS = /^\d{1,3}ms$/;
const BOUNCE = /^(?:0|0?\.\d{1,3})$/;
const EASING = /^linear\([\d.,%\s]{3,2000}\)$/;
/** Motion tokens v2 (ADR 0048 E1): each spring is a duration, a bounce and the same spring as an easing. */
const MOTION_RULES: Record<string, RegExp> = {
  "--press-scale": /^(?:0\.(?:8[5-9]|9\d?)\d*|1(?:\.0+)?)$/,
  "--dur-press": MS,
  "--dur-exit": MS,
  ...Object.fromEntries(
    ["release", "select", "appear", "slide", "header"].flatMap((name) => [
      [`--dur-${name}`, MS],
      [`--bounce-${name}`, BOUNCE],
      [`--spring-${name}`, EASING]
    ])
  ),
  "--moment-hop": MS,
  "--bounce-hop": BOUNCE,
  "--spring-hop": EASING
};
/** No UI motion token above 300 ms; the hop is a moment and may run longer (principle P7 table). */
const MOTION_MAX_MS: Record<string, number> = { "--moment-hop": 600 };

export function validateCraftSave(body: unknown): CraftSave {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new CraftLabError(400, "Expected a JSON object");
  const raw = body as Record<string, unknown>;
  const save: CraftSave = {};
  if (raw.colors !== undefined) {
    if (!Array.isArray(raw.colors) || raw.colors.length > 80) throw new CraftLabError(400, "colors must be a list");
    save.colors = raw.colors.map((c) => {
      const edit = c as Partial<CraftColorEdit>;
      if (edit.theme !== "dark" && edit.theme !== "light") throw new CraftLabError(400, "theme must be dark or light");
      if (typeof edit.name !== "string" || !/^--color-[a-z0-9-]{1,40}$/.test(edit.name)) {
        throw new CraftLabError(400, `Not a colour token: ${String(edit.name)}`);
      }
      const value = typeof edit.value === "string" ? edit.value.trim() : "";
      if (!OKLCH_STRICT.test(value)) throw new CraftLabError(400, `${edit.name}: colours are oklch(L% C H)`);
      return { theme: edit.theme, name: edit.name, value };
    });
  }
  if (raw.motion !== undefined) {
    if (!raw.motion || typeof raw.motion !== "object") throw new CraftLabError(400, "motion must be an object");
    save.motion = {};
    for (const [name, value] of Object.entries(raw.motion as Record<string, unknown>)) {
      const rule = MOTION_RULES[name];
      if (!rule) throw new CraftLabError(400, `Not a motion token: ${name}`);
      if (typeof value !== "string" || !rule.test(value.trim())) throw new CraftLabError(400, `${name}: bad value`);
      if (rule === MS && Number.parseInt(value, 10) > (MOTION_MAX_MS[name] ?? 300)) {
        throw new CraftLabError(400, `${name}: at most ${MOTION_MAX_MS[name] ?? 300}ms`);
      }
      save.motion[name] = value.trim();
    }
  }
  if (raw.haptics !== undefined) {
    if (!raw.haptics || typeof raw.haptics !== "object") throw new CraftLabError(400, "haptics must be an object");
    save.haptics = {};
    for (const [event, kind] of Object.entries(raw.haptics as Record<string, unknown>)) {
      if (!/^[a-z][a-z-]{0,30}$/.test(event)) throw new CraftLabError(400, `Bad haptic event: ${event}`);
      if (typeof kind !== "string" || !(HAPTIC_KINDS as readonly string[]).includes(kind)) {
        throw new CraftLabError(400, `${event}: haptic must be one of ${HAPTIC_KINDS.join(", ")}`);
      }
      save.haptics[event] = kind;
    }
  }
  if (typeof raw.note === "string") save.note = raw.note.replace(/\s+/g, " ").trim().slice(0, 300);
  return save;
}

/** Top-level blocks: their selector text and `[start, end)` of the body. */
function topBlocks(css: string): Array<{ selector: string; start: number; end: number }> {
  const blocks: Array<{ selector: string; start: number; end: number }> = [];
  let depth = 0;
  let headStart = 0;
  let open = -1;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === "/" && css[i + 1] === "*") {
      const close = css.indexOf("*/", i + 2);
      i = close < 0 ? css.length : close + 1;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) open = i;
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0 && open >= 0) {
        blocks.push({ selector: css.slice(headStart, open).replace(/\/\*[\s\S]*?\*\//g, "").trim(), start: open + 1, end: i });
        headStart = i + 1;
        open = -1;
      }
    } else if (ch === ";" && depth === 0) {
      headStart = i + 1;
    }
  }
  return blocks;
}

const selectors = (selector: string) => selector.split(",").map((part) => part.trim());
/** Where dark values and motion live: `@theme static`, then `:root` / `[data-theme="dark"]`. */
const isDarkBlock = (selector: string) =>
  /^@theme\b/.test(selector) || (selectors(selector).includes(":root") && !selector.includes("light"));
const isLightBlock = (selector: string) => selectors(selector).includes('[data-theme="light"]');

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Replaces `--name: value;` inside the block; returns null when the block lacks it. */
function replaceIn(css: string, block: { start: number; end: number }, name: string, value: string): string | null {
  const body = css.slice(block.start, block.end);
  const re = new RegExp(`(^|[\\s;{])(${escapeRe(name)}\\s*:\\s*)([^;]+)(;)`, "m");
  const m = re.exec(body);
  if (!m) return null;
  const at = block.start + m.index + m[1].length + m[2].length;
  return css.slice(0, at) + value + css.slice(at + m[3].length);
}

/**
 * Writes token values into `styles/tokens.css`: dark values (and motion) where the token is defined
 * in `@theme static` or `:root`, light values in `[data-theme="light"]` (added at the end of
 * that block when the light theme did not override the token yet).
 */
export function applyTokenEdits(css: string, save: CraftSave): string {
  let out = css;
  const setDark = (name: string, value: string) => {
    for (const block of topBlocks(out).filter((b) => isDarkBlock(b.selector))) {
      const next = replaceIn(out, block, name, value);
      if (next !== null) {
        out = next;
        return;
      }
    }
    throw new CraftLabError(400, `Unknown token: ${name}`);
  };
  for (const edit of save.colors ?? []) {
    if (edit.theme === "dark") {
      setDark(edit.name, edit.value);
      continue;
    }
    const block = topBlocks(out).find((b) => isLightBlock(b.selector));
    if (!block) throw new CraftLabError(500, "tokens.css has no light theme block");
    const next = replaceIn(out, block, edit.name, edit.value);
    if (next !== null) {
      out = next;
      continue;
    }
    // The token must exist in the dark set before light may override it.
    if (!new RegExp(`${escapeRe(edit.name)}\\s*:`).test(out)) throw new CraftLabError(400, `Unknown token: ${edit.name}`);
    const indent = /\n(\s+)--/.exec(out.slice(block.start, block.end))?.[1] ?? "  ";
    const insert = `${indent}${edit.name}: ${edit.value};\n`;
    const closeLineStart = out.lastIndexOf("\n", block.end - 1) + 1;
    out = out.slice(0, closeLineStart) + insert + out.slice(closeLineStart);
  }
  for (const [name, value] of Object.entries(save.motion ?? {})) setDark(name, value);
  return out;
}

export function applyHapticEdits(json: string, haptics: Record<string, string> | undefined): string {
  const current = JSON.parse(json) as Record<string, string>;
  for (const [event, kind] of Object.entries(haptics ?? {})) {
    if (!(event in current)) throw new CraftLabError(400, `Unknown haptic event: ${event}`);
    current[event] = kind;
  }
  return `${JSON.stringify(current, null, 2)}\n`;
}

export function describeSave(save: CraftSave): string[] {
  const lines: string[] = [];
  for (const c of save.colors ?? []) lines.push(`- \`${c.name}\` (${c.theme}) → \`${c.value}\``);
  for (const [name, value] of Object.entries(save.motion ?? {})) {
    lines.push(`- \`${name}\` → \`${value.length > 60 ? `${value.slice(0, 57)}…` : value}\``);
  }
  for (const [event, kind] of Object.entries(save.haptics ?? {})) lines.push(`- haptic \`${event}\` → \`${kind}\``);
  return lines;
}

export type CraftCommandRunner = (
  bin: string,
  args: string[],
  cwd: string
) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

const execFileP = promisify(execFile);

export const defaultCraftRunner: CraftCommandRunner = async (bin, args, cwd) => {
  try {
    const { stdout, stderr } = await execFileP(bin, args, { cwd, maxBuffer: 4 * 1024 * 1024 });
    return { exitCode: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    return { exitCode: typeof e.code === "number" ? e.code : 1, stdout: e.stdout ?? "", stderr: e.stderr ?? e.message ?? "" };
  }
};

export interface CraftSaveResult {
  branch: string;
  url: string | null;
  changes: string[];
}

/**
 * Writes the edits in a throwaway worktree from `origin/main`, commits them on a new branch
 * and opens a PR through `publish`. The live checkout is only used to add and remove the
 * worktree; its files and branch never change.
 */
export async function saveCraftTokens(opts: {
  repoDir: string;
  save: CraftSave;
  publish: (cwd: string, title: string, body: string) => Promise<{ url: string | null }>;
  runCmd?: CraftCommandRunner;
  now?: Date;
  base?: string;
}): Promise<CraftSaveResult> {
  const run = opts.runCmd ?? defaultCraftRunner;
  const changes = describeSave(opts.save);
  if (changes.length === 0) throw new CraftLabError(400, "Nothing to save");
  const base = opts.base ?? "origin/main";
  const must = async (bin: string, args: string[], cwd: string) => {
    const res = await run(bin, args, cwd);
    if (res.exitCode !== 0) throw new CraftLabError(502, `${bin} ${args[0]} failed: ${(res.stderr || res.stdout).trim()}`);
    return res;
  };

  if (base.startsWith("origin/")) await must("git", ["fetch", "-q", "origin", base.slice("origin/".length)], opts.repoDir);
  const stamp = (opts.now ?? new Date()).toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
  const branch = `style/craft-lab-${stamp.toLowerCase()}`;
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "craft-lab-"));
  const wt = path.join(parent, "wt");
  await must("git", ["worktree", "add", "-q", "-b", branch, wt, base], opts.repoDir);
  try {
    const stylesFile = path.join(wt, STYLES_PATH);
    fs.writeFileSync(stylesFile, applyTokenEdits(fs.readFileSync(stylesFile, "utf8"), opts.save));
    if (opts.save.haptics && Object.keys(opts.save.haptics).length > 0) {
      const hapticsFile = path.join(wt, HAPTICS_PATH);
      fs.writeFileSync(hapticsFile, applyHapticEdits(fs.readFileSync(hapticsFile, "utf8"), opts.save.haptics));
    }
    await must("git", ["add", STYLES_PATH, HAPTICS_PATH], wt);
    const staged = await run("git", ["diff", "--cached", "--quiet"], wt);
    if (staged.exitCode === 0) throw new CraftLabError(409, "These values are already on main");
    const title = "style(web): Craft Lab tuning";
    await must("git", ["commit", "-q", "-m", `${title}\n\n${changes.join("\n")}\n\nSaved from the Craft Lab (ADR 0048 A6).`], wt);
    const body = [
      "Saved from the Craft Lab (ADR 0048 A6).",
      "",
      ...changes,
      ...(opts.save.note ? ["", `Note: ${opts.save.note}`] : []),
      "",
      "The craft gate checks contrast on the new values. The canvas colour also lives in `apps/web/index.html` and the Mac and iPhone shells; update those by hand if it changed."
    ].join("\n");
    const pr = await opts.publish(wt, title, body);
    return { branch, url: pr.url, changes };
  } finally {
    await run("git", ["worktree", "remove", "--force", wt], opts.repoDir);
    await run("git", ["branch", "-D", branch], opts.repoDir);
    fs.rmSync(parent, { recursive: true, force: true });
  }
}
