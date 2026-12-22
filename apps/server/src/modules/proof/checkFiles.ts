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
const MAX_FILES = 80;
const MAX_BYTES = 512 * 1024;
const PACKAGE_PARENTS = ["apps", "packages"];
/** Settings that can live inside package.json. */
const PACKAGE_SETTINGS = ["jest", "vitest", "eslintConfig", "mocha", "ava", "xo", "c8", "nyc"];

const FILE = String.raw`["']?(?:\$\{?\w+\}?\/|"?\$\([^)\n]*\)"?\/)?["']?([\w@.+-]+(?:\/[\w@.+-]+)*)`;
/** A file somebody runs or reads settings from, not one that is only mentioned. */
const RUNS: readonly RegExp[] = [
  new RegExp(String.raw`(?:^|[\s;&|("'${"`"}/])(?:ba|z|da)?sh((?:\s+-{1,2}[\w=:./-]+)*)\s+${FILE}`, "gm"),
  new RegExp(String.raw`(?:^|[\s;&|("'${"`"}/])(?:node|tsx|ts-node|python3?|ruby|perl|bun|deno|source|exec|env)((?:\s+-{1,2}[\w=:./-]+)*)\s+${FILE}`, "gm"),
  new RegExp(String.raw`(?:^|[;&|(]|\b(?:then|do|else|if|!)\s)(\s*\.?\s*)${FILE}`, "gm"),
  new RegExp(String.raw`(\s(?:--config|--project|-c|-p)[ =])${FILE}`, "gm")
];
const IMPORTS = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](\.{1,2}\/[^"'\n]+)["']/g;
/** A script a script starts by its path. */
const NAMED = /["'`]((?:\.{0,2}\/)?[\w@.+-]+(?:\/[\w@.+-]+)*\.(?:sh|bash|zsh|mjs|cjs|py|rb))["'`]/g;
const PACKAGE_RUN = /\b(?:npm|pnpm|yarn|bun)\s+(?:-{1,2}[\w=@/.-]+\s+)*(?:run(?:-script)?\s+)?(?:-{1,2}[\w=@/.-]+\s+)*([\w:.-]+)/g;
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

export async function checkFiles(root: string, command: string): Promise<CheckFiles> {
  const out: CheckFiles = {};
  const seen = new Set<string>();
  const real = await fs.realpath(root);

  /** The text of one file of this checkout, once, or null when it is not one to read. */
  const take = async (file: string): Promise<{ rel: string; text: string } | null> => {
    const rel = path.relative(root, file).split(path.sep).join("/");
    if (!rel || rel.startsWith("..") || seen.has(rel) || seen.size >= MAX_FILES) return null;
    if (/(?:^|\/)(?:node_modules|\.git|\.hub)(?:\/|$)/.test(rel) || isProtectedPath(rel)) return null;
    try {
      const target = await fs.realpath(file);
      const stat = await fs.stat(target);
      if (!stat.isFile() || stat.size > MAX_BYTES || path.relative(real, target).startsWith("..")) return null;
      const data = await fs.readFile(target);
      seen.add(rel);
      out[rel] = hash(data);
      return { rel, text: data.toString("utf8") };
    } catch {
      return null;
    }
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
      manifests.set(dir, JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as PackageFile);
    } catch { /* no package here, or one that cannot be read */ }
  }
  const at = (dir: string, key: string) => `${path.relative(root, path.join(dir, "package.json")).split(path.sep).join("/")}#${key}`;

  const work: { text: string; dir: string; code: boolean }[] = [{ text: command, dir: root, code: false }];
  const follow = async (file: string) => {
    const found = await take(file);
    if (found) work.push({ text: found.text, dir: path.dirname(file), code: /\.(?:[cm]?[jt]sx?|py|rb)$/.test(found.rel) });
    return Boolean(found);
  };
  for (let next = work.shift(); next; next = work.shift()) {
    const { text, dir, code } = next;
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

  for (const dir of dirs) {
    for (const name of (await fs.readdir(dir).catch(() => [] as string[])).filter(isCheckConfig)) await take(path.join(dir, name));
    for (const key of PACKAGE_SETTINGS) {
      const value = manifests.get(dir)?.[key];
      if (value !== undefined) out[at(dir, key)] = hash(JSON.stringify(value));
    }
  }
  return out;
}

/** The parts of a check that are not the same in both, by name. */
export function changedFiles(before: CheckFiles, now: CheckFiles): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((name) => before[name] !== now[name]).sort();
}
