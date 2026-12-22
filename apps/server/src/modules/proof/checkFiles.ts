import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isCheckConfig } from "../../checkSurfaces.js";
import type { CheckFiles } from "../../infra/db/proofs.js";
import { runGit } from "../../git.js";
import { isProtectedPath } from "../../protectedPaths.js";
import { doing, kindsIn } from "./kinds.js";
import { portsIn } from "./servers.js";

/**
 * What a project's check is made of (ADR 0081): the scripts its command runs, the scripts those
 * run, and the lint, test and type settings of the code. A thread whose copy differs from the one
 * Luka confirmed says "Check changed". Tests are not part of it, because they change with the code,
 * and neither is build output, because it follows from the code.
 * It reads what a command names, so a script put together while it runs can be missed.
 */
const MAX_FILES = 1_000;
const MAX_BYTES = 512 * 1024;
const MAX_FOLDERS = 24;
/** Folders that hold what a build made, as long as Git ignores them. */
const BUILT = /(?:^|\/)(?:dist|build|out|output|target|coverage|\.next|\.nuxt|\.output|\.svelte-kit|\.turbo|\.cache|\.vite)\//;
/** These decide which package scripts run. */
const RUNNER_CONFIG = /^(?:turbo|nx|lerna)\.json$/;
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
  new RegExp(String.raw`(\s(?:--config(?:uration)?|--project|-c|-p)[ =])${FILE}`, "gm")
];
const IMPORTS = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["'](\.{1,2}\/[^"'\n]+)["']/g;
/** A script a script starts by its path. */
const NAMED = /["'`]((?:\.{0,2}\/)?[\w@.+-]+(?:\/[\w@.+-]+)*\.(?:sh|bash|zsh|mjs|cjs|py|rb))["'`]/g;
/** Any word on one line with these can be the name of a package script. In code they start a text of their own. */
const RUNNER = /\b(?:npm|npx|pnpm|yarn|bun|turbo|nx|lerna|run-s|run-p|npm-run-all2?|concurrently)\b/;
const RUNNER_IN_CODE = /["'`](?:npm|npx|pnpm|yarn|bun|turbo|nx|lerna|run-s|run-p|npm-run-all2?|concurrently)\b/;
/** The words behind a program that runs a file. A flag's own value can come first. */
const PROGRAM = /(?:^|[\s;&|("'`}/])(?:(?:ba|z|da)?sh|node|tsx|ts-node|python3?|ruby|perl|bun|deno)[ \t]+([^\n;&|()]{1,400})/gm;
/** Where a script goes before it runs something. */
const GOES = /(?:\b(?:cd|pushd)|\s-C|--(?:prefix|dir|cwd|package-path))[ \t=]+["']?(?:\$\{?\w+\}?["']?\/)?([\w@.+-]+(?:\/[\w@.+-]+)*)/g;
const INCLUDES = /^[ \t]*-?s?include[ \t]+([^\n#]{1,400})/gm;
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

export interface CheckParts {
  files: CheckFiles;
  /** Tools it starts that the hub cannot vouch for (`kinds.ts`). */
  kinds: string[];
  /** Ports it names. A server that already answers there could be tested in place of this code. */
  ports: number[];
}

export async function checkFiles(root: string, command: string): Promise<CheckParts> {
  const out: CheckFiles = {};
  const kinds = new Set<string>();
  const ports = new Set<number>();
  const seen = new Set<string>();
  const listed = await runGit(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root });
  const code = [...new Set(listed.stdout.split("\0"))].filter(Boolean);
  // A name in a script can be spelled in another way than on disk, and still lead there.
  const alike = (name: string) => name.normalize("NFC").toLowerCase();
  const known = new Set(code.map(alike));

  const missing = new Set<string>();
  /** The text of one file of this checkout, once, or null when it is not one to read. */
  const take = async (file: string): Promise<{ rel: string; text: string } | null> => {
    const rel = slashed(root, file);
    if (seen.has(rel) || missing.has(rel)) return null;
    missing.add(rel);
    if (BUILT.test(rel) && !known.has(alike(rel))) return null;
    const found = await look(root, file);
    if (!found) return null;
    // Leaving the rest out would call a check unchanged that nobody looked at.
    if (seen.size >= MAX_FILES) throw new Error(`This check is made of more than ${MAX_FILES} files, too many for the hub to watch.`);
    missing.delete(rel);
    seen.add(rel);
    out[rel] = "data" in found ? hash(found.data) : found.meta;
    return "data" in found ? { rel, text: found.data.toString("utf8") } : null;
  };

  const manifests = new Map<string, PackageFile>();
  for (const rel of code.filter((name) => path.posix.basename(name) === "package.json").slice(0, MAX_FILES)) {
    try {
      manifests.set(path.dirname(path.join(root, rel)), JSON.parse((await readOwn(root, path.join(root, rel)))!.toString("utf8")) as PackageFile);
    } catch { /* one that cannot be read */ }
  }
  const at = (dir: string, key: string) => `${slashed(root, path.join(dir, "package.json"))}#${key}`;
  const scripts = new Map<string, { dir: string; body: string }[]>();
  for (const [dir, pkg] of manifests) {
    for (const [name, body] of Object.entries(pkg.scripts ?? {})) {
      if (typeof body === "string") scripts.set(name, [...(scripts.get(name) ?? []), { dir, body }]);
    }
  }

  interface Text { text: string; dirs: string[]; code: boolean; settings?: boolean }
  const work: Text[] = [{ text: command, dirs: [root], code: false }];
  const follow = async (file: string, dirs: string[], settings = false) => {
    const found = await take(file);
    if (!found) return seen.has(slashed(root, file));
    const own = path.dirname(file);
    if (/\.(?:py|rb)$/.test(found.rel) && !settings) kinds.add(found.rel.endsWith("py") ? "Python" : "Ruby");
    work.push({ text: found.text, dirs: [...new Set([own, ...dirs])], code: /\.(?:[cm]?[jt]sx?|py|rb)$/.test(found.rel), settings });
    return true;
  };
  for (const rel of code) {
    const name = path.posix.basename(rel);
    if (isCheckConfig(name) || RUNNER_CONFIG.test(name)) await follow(path.join(root, rel), [root], !/^(?:playwright|cypress)\./.test(name));
  }
  for (const [dir, pkg] of manifests) {
    for (const key of PACKAGE_SETTINGS) if (pkg[key] !== undefined) out[at(dir, key)] = hash(JSON.stringify(pkg[key]));
  }

  for (let next = work.shift(); next; next = work.shift()) {
    const { code: isCode, settings } = next;
    const text = doing(isCode ? next.text : next.text.replace(/\\\r?\n/g, " "), isCode);
    const dirs = [...next.dirs];
    if (!settings) {
      for (const kind of kindsIn(text, isCode)) kinds.add(kind);
      for (const port of portsIn(text)) ports.add(port);
    }
    const names = new Set<string>();
    if (isCode) {
      for (const [, spec] of text.matchAll(IMPORTS)) {
        for (const end of ["", ".ts", ".js", ".mjs", ".cjs", ".tsx", "/index.ts", "/index.js"]) {
          // `./x.js` in a TypeScript project is the file `./x.ts`.
          const tries = end ? [spec + end] : [spec, spec.replace(/\.js$/, ".ts")];
          let found = false;
          for (const one of tries) found ||= await follow(path.resolve(dirs[0], one), dirs, settings);
          if (found) break;
        }
      }
    } else {
      for (const re of RUNS) for (const [, , name] of text.matchAll(re)) names.add(name);
      for (const [, files] of text.matchAll(INCLUDES)) for (const name of files.trim().split(/\s+/)) names.add(name);
      for (const [, name] of text.matchAll(GOES)) {
        for (const dir of [...dirs]) {
          const to = path.resolve(dir, name);
          if (dirs.length < MAX_FOLDERS && !dirs.includes(to) && !slashed(root, to).startsWith("..") && await isFolder(to)) dirs.push(to);
        }
      }
      for (const [, words] of text.matchAll(PROGRAM)) {
        for (const word of words.trim().split(/\s+/).slice(0, 12)) {
          const name = word.replace(/^["']?(?:\$\{?\w+\}?["']?\/)?|["']$/g, "");
          if (!/^[\w@.+-]+(?:\/[\w@.+-]+)*$/.test(name) || name.startsWith("-")) continue;
          let found = false;
          for (const dir of dirs) found = (await follow(path.resolve(dir, name), dirs, settings)) || found;
          if (found) break;
        }
      }
    }
    for (const [, name] of text.matchAll(NAMED)) names.add(name);
    for (const name of names) for (const dir of dirs) await follow(path.resolve(dir, name), dirs, settings);
    for (const line of settings ? [] : text.split("\n")) {
      if (!(isCode ? RUNNER_IN_CODE : RUNNER).test(line)) continue;
      for (const word of new Set(line.split(/[\s"'`;&|()[\]{}=,]+/))) {
        const wanted = word.replace(/^npm:/, "").replace(/^t$/, "test");
        const same = wanted.endsWith("*") ? [...scripts.keys()].filter((key) => key.startsWith(wanted.replace(/\*+$/, ""))) : scripts.has(wanted) ? [wanted] : [];
        for (const key of same.flatMap((name) => [`pre${name}`, name, `post${name}`])) {
          for (const { dir, body } of scripts.get(key) ?? []) {
            const label = at(dir, key);
            if (label in out) continue;
            out[label] = hash(body);
            work.push({ text: body, dirs: [dir, root], code: false });
          }
        }
      }
    }
    for (const [re, files] of MAKES) if (!isCode && re.test(text)) for (const dir of dirs) for (const name of files) await follow(path.join(dir, name), dirs, settings);
  }
  return { files: out, kinds: [...kinds].sort(), ports: [...ports] };
}

const isFolder = (dir: string) => fs.stat(dir).then((s) => s.isDirectory(), () => false);

/** The parts of a check that are not the same in both, by name. */
export function changedFiles(before: CheckFiles, now: CheckFiles): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((name) => before[name] !== now[name]).sort();
}
