import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isCheckConfig } from "../../checkSurfaces.js";
import type { CheckFiles } from "../../infra/db/proofs.js";
import { isProtectedPath } from "../../protectedPaths.js";

/**
 * What a project's check is made of (ADR 0081): the scripts its command runs, the scripts those
 * run, and the lint, test and type settings beside them. A thread whose copy differs from the one
 * Luka confirmed says "Check changed". Tests are not part of it, because they change with the code.
 * It reads what a command names, so a script put together while it runs can be missed.
 */
const MAX_FILES = 1_000;
const MAX_BYTES = 512 * 1024;
const PACKAGE_PARENTS = ["apps", "packages"];
/** Settings that can live inside package.json. */
const PACKAGE_SETTINGS = ["jest", "vitest", "eslintConfig", "mocha", "ava", "xo", "c8", "nyc"];

// Every gap stays on one line and has one way to match: this reads text an agent wrote, on the
// hub's only thread.
const FILE = String.raw`["']?(?:\$\{?\w+\}?["']?\/|"?\$\([^)\n]{0,200}\)"?\/)?["']?([\w@.+-]+(?:\/[\w@.+-]+)*)`;
const FLAGS = String.raw`((?:[ \t]+-[\w=:./-]+)*)`;
/** What can stand between the start of a command and the file it runs. */
const BEFORE = String.raw`(?:then|do|else|elif|if|while|until|time|exec|!|env|nohup|nice(?:[ \t]+-n[ \t]*\d+)?|timeout[ \t]+[\w.]+|\w+=(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'|[^\s;&|("']{0,200}))[ \t]+`;
/** A file somebody runs or reads settings from, not one that is only mentioned. */
const RUNS: readonly RegExp[] = [
  new RegExp(String.raw`(?:^|[\s;&|("'${"`"}/])(?:ba|z|da)?sh${FLAGS}[ \t]+${FILE}`, "gm"),
  new RegExp(String.raw`(?:^|[\s;&|("'${"`"}/])(?:node|tsx|ts-node|python3?|ruby|perl|bun|deno|source|exec|env)${FLAGS}[ \t]+${FILE}`, "gm"),
  new RegExp(String.raw`(?:^|[;&|({])([ \t]*(?:${BEFORE})*(?:\.[ \t]+)?)${FILE}`, "gm"),
  new RegExp(String.raw`(\s(?:--config|--project|-c|-p)[ =])${FILE}`, "gm")
];
const IMPORTS = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["'](\.{1,2}\/[^"'\n]+)["']/g;
/** A script a script starts by its path. */
const NAMED = /["'`]((?:\.{0,2}\/)?[\w@.+-]+(?:\/[\w@.+-]+)*\.(?:sh|bash|zsh|mjs|cjs|py|rb))["'`]/g;
const PACKAGE_RUN = /\b(?:npm|pnpm|yarn|bun)[ \t]+(?:-[\w=@/.-]+[ \t]+)*(?:run(?:-script)?[ \t]+)?(?:-[\w=@/.-]+[ \t]+)*([\w:.-]+)/g;
const MAKES: readonly [RegExp, readonly string[]][] = [
  [/(?:^|[\s;&|(])make\b/m, ["Makefile", "makefile", "GNUmakefile"]],
  [/(?:^|[\s;&|(])just\b/m, ["justfile", "Justfile"]],
  [/(?:^|[\s;&|(])task\b/m, ["Taskfile.yml", "Taskfile.yaml"]]
];

interface PackageFile {
  scripts?: Record<string, unknown>;
  [key: string]: unknown;
}

const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex").slice(0, 32);
const slashed = (from: string, to: string) => path.relative(from, to).split(path.sep).join("/");
const closed = (rel: string) => isProtectedPath(rel) || /(?:^|\/)(?:node_modules|\.git|\.hub)(?:\/|$)/.test(rel);

/** One file of this checkout, or why it is not opened. A link counts as what it leads to. */
async function look(root: string, file: string): Promise<{ data: Buffer } | { meta: string } | null> {
  const rel = slashed(root, file);
  if (!rel || rel.startsWith("..") || /(?:^|\/)(?:node_modules|\.git|\.hub)(?:\/|$)/.test(rel)) return null;
  try {
    const target = await fs.realpath(file);
    const own = slashed(await fs.realpath(root), target);
    const stat = await fs.stat(target);
    if (!stat.isFile() || own.startsWith("..")) return null;
    // Never opened, but a check that runs it is made of it: a change still shows.
    if (closed(rel) || closed(own) || stat.size > MAX_BYTES) return { meta: `${stat.mode}.${stat.size}.${stat.mtimeMs}` };
    return { data: await fs.readFile(target) };
  } catch {
    return null;
  }
}

/** The bytes of a file the hub may read here. */
export async function readOwn(root: string, file: string): Promise<Buffer | null> {
  const found = await look(root, file);
  return found && "data" in found ? found.data : null;
}

export async function checkFiles(root: string, command: string): Promise<CheckFiles> {
  const out: CheckFiles = {};
  const seen = new Set<string>();

  /** The text of one file of this checkout, once, or null when it is not one to read. */
  const take = async (file: string): Promise<{ rel: string; text: string } | null> => {
    const rel = slashed(root, file);
    if (seen.has(rel)) return null;
    const found = await look(root, file);
    if (!found) return null;
    // Leaving the rest out would call a check unchanged that nobody looked at.
    if (seen.size >= MAX_FILES) throw new Error(`This check is made of more than ${MAX_FILES} files, too many for the hub to watch.`);
    seen.add(rel);
    out[rel] = "data" in found ? hash(found.data) : found.meta;
    return "data" in found ? { rel, text: found.data.toString("utf8") } : null;
  };

  const packages = async (): Promise<string[]> => {
    const dirs = [root];
    for (const parent of PACKAGE_PARENTS) {
      const entries = await fs.readdir(path.join(root, parent), { withFileTypes: true }).catch(() => []);
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) if (e.isDirectory()) dirs.push(path.join(root, parent, e.name));
    }
    return dirs;
  };
  const dirs = await packages();
  const manifests = new Map<string, PackageFile>();
  for (const dir of dirs) {
    try {
      manifests.set(dir, JSON.parse((await readOwn(root, path.join(dir, "package.json")))!.toString("utf8")) as PackageFile);
    } catch { /* no package here, or one that cannot be read */ }
  }
  const at = (dir: string, key: string) => `${slashed(root, path.join(dir, "package.json"))}#${key}`;

  const work: { text: string; dir: string; code: boolean }[] = [{ text: command, dir: root, code: false }];
  const follow = async (file: string) => {
    const found = await take(file);
    if (found) work.push({ text: found.text, dir: path.dirname(file), code: /\.(?:[cm]?[jt]sx?|py|rb)$/.test(found.rel) });
    return Boolean(found);
  };
  for (const dir of dirs) {
    for (const name of (await fs.readdir(dir).catch(() => [] as string[])).filter(isCheckConfig)) await follow(path.join(dir, name));
    for (const key of PACKAGE_SETTINGS) {
      const value = manifests.get(dir)?.[key];
      if (value !== undefined) out[at(dir, key)] = hash(JSON.stringify(value));
    }
  }
  for (let next = work.shift(); next; next = work.shift()) {
    const { dir, code } = next;
    const text = code ? next.text : next.text.replace(/\\\r?\n/g, " ");
    const names = new Set<string>();
    if (code) {
      for (const [, spec] of text.matchAll(IMPORTS)) {
        for (const end of ["", ".ts", ".js", ".mjs", ".cjs", ".tsx", "/index.ts", "/index.js"]) {
          // `./x.js` in a TypeScript project is the file `./x.ts`.
          const tries = end ? [spec + end] : [spec, spec.replace(/\.js$/, ".ts")];
          let found = false;
          for (const one of tries) found ||= await follow(path.resolve(dir, one));
          if (found) break;
        }
      }
    } else {
      for (const re of RUNS) for (const [, , name] of text.matchAll(re)) names.add(name);
    }
    for (const [, name] of text.matchAll(NAMED)) names.add(name);
    for (const name of names) {
      await follow(path.resolve(dir, name));
      await follow(path.resolve(root, name));
    }
    for (const [, name] of text.matchAll(PACKAGE_RUN)) {
      const wanted = name === "t" ? "test" : name;
      for (const [where, pkg] of manifests) {
        for (const key of [`pre${wanted}`, wanted, `post${wanted}`]) {
          const body = pkg.scripts?.[key];
          const label = at(where, key);
          if (typeof body !== "string" || label in out) continue;
          out[label] = hash(body);
          work.push({ text: body, dir: where, code: false });
        }
      }
    }
    for (const [re, files] of MAKES) if (!code && re.test(text)) for (const name of files) await follow(path.join(root, name));
  }
  return out;
}

/**
 * A part of the check that Git ignores and that the run made itself, like `dist/`. It follows from
 * the code, so what lies there before or after a run says nothing.
 */
const BUILT = "built";

export const builtParts = (files: CheckFiles): CheckFiles => Object.fromEntries(Object.entries(files).filter(([, value]) => value === BUILT));

/** The parts of a check that are not the same in both, by name. */
export function changedFiles(before: CheckFiles, now: CheckFiles): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(now)])]
    .filter((name) => before[name] !== now[name] && before[name] !== BUILT && now[name] !== BUILT).sort();
}

/** When each part was last written. A part that is not there has no mark. */
export async function stamps(root: string, files: CheckFiles): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of Object.keys(files)) {
    const s = await fs.stat(path.join(root, name), { bigint: true }).catch(() => null);
    if (s) out[name] = `${s.ino}.${s.ctimeNs}`;
  }
  return out;
}

/** The check as it was, with what this run built marked as such. `code`: every file Git does not ignore. */
export async function withBuilt(root: string, before: CheckFiles, marks: Record<string, string>, after: CheckFiles, code: Set<string>): Promise<CheckFiles> {
  const now = await stamps(root, { ...before, ...after });
  const built = Object.keys(now).filter((name) => now[name] !== marks[name] && !code.has(name));
  return { ...before, ...Object.fromEntries(built.map((name) => [name, BUILT])) };
}
