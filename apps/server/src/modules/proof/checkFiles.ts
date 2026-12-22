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
 * unless the command names one. Neither is build output, because it follows from the code.
 * It reads what a command names, so a script put together while it runs can be missed.
 */
const MAX_FILES = 1_000;
const MAX_BYTES = 512 * 1024;
const MAX_FOLDERS = 24;
const MAX_GLOBS = 24;
/** Folders that hold what a build made, as long as Git ignores them. */
const BUILT = /(?:^|\/)(?:dist|build|out|output|target|coverage|\.next|\.nuxt|\.output|\.svelte-kit|\.turbo|\.cache|\.vite)\//;
/** These decide which package scripts run. */
const RUNNER_CONFIG = /^(?:turbo|nx|lerna)\.json$/;
/** Settings that can live inside package.json. */
const PACKAGE_SETTINGS = ["jest", "vitest", "eslintConfig", "mocha", "ava", "xo", "c8", "nyc"];
/** Whose packages these are, when no lockfile of npm lies beside it. The hub cannot tell whether they are the right ones. */
const LOCKFILES: readonly [string, string][] = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "Yarn"], ["bun.lock", "Bun"], ["bun.lockb", "Bun"]];
/** Runners whose settings start a server of their own. */
const BROWSER = /\b(?:playwright|cypress)\b/i;
/** Tests, by their folder or name. */
const TEST = /(?:^|\/)(?:tests?|__tests__|spec|e2e)\/|(?:^|[/.])(?:test|spec)\.[cm]?[jt]sx?$/;

// Every gap stays on one line or has an end, and has one way to match: this reads text an agent
// wrote, on the hub's only thread.
const FILE = String.raw`["']?(?:\$\{?\w+\}?["']?\/|"?\$\([^)\n]{0,200}\)"?\/)?["']?([\w@.+-]+(?:\/[\w@.+-]+)*)`;
const FLAGS = String.raw`((?:[ \t]+-[\w=:./-]+)*)`;
const PROGRAMS = "(?:ba|z|da)?sh|node|tsx|ts-node|vite-node|zx|python3?|ruby|perl|bun|deno";
/** Where a command can start, also behind the `@` of a Makefile. */
const AT = String.raw`(?:^(?:[ \t]{0,80}[@+-]{1,3})?|[\s;&|("'${"`"}/])`;
/** What can stand between the start of a command and the file it runs. */
const BEFORE = String.raw`(?:then|do|else|elif|if|while|until|time|exec|!|env|nohup|nice(?:[ \t]+-n[ \t]*\d+)?|timeout[ \t]+[\w.]+|\w+=(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'|[^\s;&|("']{0,200}))[ \t]+`;
/** A file somebody runs or reads settings from, not one that is only mentioned. */
const RUNS: readonly RegExp[] = [
  new RegExp(String.raw`${AT}(?:${PROGRAMS}|source|exec|env)${FLAGS}[ \t]+${FILE}`, "gm"),
  new RegExp(String.raw`(?:^|[;&|({])([ \t]*(?:[@+-]{1,3})?(?:${BEFORE})*(?:\.[ \t]+)?)${FILE}`, "gm"),
  new RegExp(String.raw`(\s(?:--config(?:uration)?|--project|-c|-p)[ =])${FILE}`, "gm"),
  new RegExp(String.raw`(\b(?:make|just|task)\b[^\n;&|]{0,200}?[ \t](?:-f|--file|--makefile|-t|--taskfile|--justfile)[ \t=]+)${FILE}`, "gm")
];
/** A shell script behind a script's own function, `step "Types" ./x.sh`, or in the list of a loop. */
const SHELL_SCRIPT = /(?:^|[\s"'`=(]|[)}"']\/|\$\w{1,40}\/)((?:\.{0,2}\/)?[\w@.+*-]+(?:\/[\w@.+*-]+)*\.(?:ba|z)?sh)(?![\w./*-])/gm;
/** Where a shell script is only read or moved. */
const HANDLED = /(?:^|[\s;&|(@/])(?:shellcheck|shfmt|chmod|cat|grep|rg|sed|awk|head|tail|cp|mv|rm|ln|ls|git|diff|cmp|wc|find|touch)[ \t][^\n;&|]*/gm;
const QUOTED = /(["'])([^"'\n]{0,600})\1/g;
/** `for f in scripts/*.sh` */
const LOOP = /\bfor[ \t]+(\w{1,60})[ \t]+in[ \t]+([^\n;]{1,1000})/g;
/** The variable that a loop hands to a program, or runs itself. */
const RUN_BY_LOOP = new RegExp(String.raw`(?:${AT}(?:${PROGRAMS}|source|\.)${FLAGS}[ \t]+|(?:^|[;&|({]|\b(?:do|then)[ \t])[ \t]{0,40})["']?\$\$?\{?(\w{1,60})`, "gm");
const IMPORTS = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["'](\.{1,2}\/[^"'\n]+)["']/g;
/** A script a script starts by its path. */
const NAMED = /["'`]((?:\.{0,2}\/)?[\w@.+-]+(?:\/[\w@.+-]+)*\.(?:sh|bash|zsh|mjs|cjs|py|rb))["'`]/g;
/** Any word on one line with these can be the name of a package script. In code they start a text of their own. */
const RUNNERS = String.raw`(?:npm|npx|pnpm|yarn|bun|turbo|nx|lerna|run-s|run-p|npm-run-all2?|concurrently|node[ \t"',[\]]{1,20}--run)\b`;
const RUNNER = new RegExp(String.raw`\b${RUNNERS}`);
const RUNNER_IN_CODE = new RegExp(`["'\`]${RUNNERS}`);
const NOT_A_NAME = /[\s"'`;&|()[\]{}=,]+/;
/** The server that a browser check is run against. */
const SERVED = /\b(?:start-server-and-test|start-test|server-test)[ \t]+(?:["']([^"'\n]{1,200})["']|([\w:.-]{1,60}))/g;
const VALUE_FLAG = String.raw`(?:-w|-C|--(?:workspace|prefix|cwd|dir|filter))\b`;
const OPTIONS = String.raw`(?:[ \t]+(?:${VALUE_FLAG}[ \t=]+[^\s;&|-][^\s;&|]{0,100}|(?!${VALUE_FLAG})-[\w=:./-]{1,60})){0,8}`;
/** `npm run "$s"`, or `npm run ` at the end of a text in code: which script it is, is said somewhere else. */
const VARIED = new RegExp(String.raw`\b(?:(?:npm|pnpm|yarn|bun)${OPTIONS}(?:[ \t]+run(?:-script)?${OPTIONS})?|run-s|run-p|npm-run-all2?|node[ \t]+--run)[ \t]+(?:["']?(?!-)[\w:.-]{0,40}\$|$)`, "m");
/** `["run", "-s", step]` and `spawn("npm", args)` */
const VARIED_IN_CODE = /(?:\[|["'`],)[ \t\n]{0,40}["'`]run(?:-script)?["'`],(?:[ \t\n]{0,40}["'`]-[^"'`\n]{0,60}["'`],){0,6}[ \t\n]{0,40}(?:\.{3})?(?:[A-Za-z_$]|`[^`$\n]{0,60}\$\{)|["'`]npm["'`],[ \t\n]{0,40}[A-Za-z_$][\w$]{0,60}(?![\w$:])/;
/** What a list holds, with lists of its own inside. */
const ITEMS = String.raw`\[((?:\[[^[\]]{0,400}\]|[^[\]]){0,1000})\]`;
const EACH = String.raw`\.(?:map|forEach|flatMap|entries|reduce)\(`;
/** `for (const s of ["types"])`, `["types"].map(`, and the names of the lists that code goes through. */
const LISTS_IN_CODE = new RegExp(String.raw`\b(?:of|in)[ \t\n]{1,20}${ITEMS}|${ITEMS}${EACH}`, "g");
const LOOPED = new RegExp(String.raw`\b(?:of|in)[ \t\n]{1,20}(?:Object\.\w{1,12}\()?([\w$]{1,60})|(?<![\w$.])([\w$]{1,60})${EACH}`, "g");
const NAMED_LIST = new RegExp(String.raw`\b([\w$]{1,60})(?:[ \t]{0,8}:[^=\n]{0,80})?[ \t]{0,8}=[ \t\n]{0,20}${ITEMS}`, "g");
/** `run("types")` and `step("Types", "types")` */
const HANDED_IN_CODE = /(?<![\w$.])[\w$]{1,60}\([ \t\n]{0,20}((?:["'`][^"'`\n]{0,60}["'`][, \t\n]{0,20}){1,6})/g;
/** `steps=(types lint)` and `STEPS="types lint"` */
const LISTS = /\b\w{1,60}\+?=(?:\(([^()]{1,1000})\)|["']([\w:.*-]{1,60}(?:[ \t]+[\w:.*-]{1,60}){1,40})["'])/g;
/** A shell script's own functions, and what every command there gets. */
const FUNCTIONS = /^[ \t]*(?:function[ \t]+)?(\w{1,60})[ \t]*\(\)/gm;
const HANDED = /(?:^|[;&|])[ \t]{0,80}(\w{1,60})[ \t]+([^\n;&|]{1,200})/gm;
/** The words behind a program that runs a file. A flag's own value can come first. */
const PROGRAM = new RegExp(String.raw`${AT}(?:${PROGRAMS})[ \t]+([^\n;&|()]{1,400})`, "gm");
/** A text in code that starts as a command does, and is not a quote inside a sentence. */
const COMMAND = new RegExp(String.raw`(?<=[$(,[=:{?|&>][ \t\n]{0,40})["'${"`"}]((?:${BEFORE}|npx[ \t]+){0,8}(?:(?:${PROGRAMS}|${RUNNERS}|make(?![ \t]+sure\b))(?=[ \t])|cd[ \t]|(?:\$\{?[\w.]{1,60}\}?\/)?[\w@.+/-]{1,200}\.(?:ba|z)?sh\b)[^\n"'${"`"}]{0,400})`, "g");
/** `"node", ["x.js"` is one command. */
const JOINED = /["'`],[ \t\n]{0,40}\[?[ \t\n]{0,40}["'`]/g;
/** Where a script goes before it runs something. */
const GOES = /(?:\b(?:cd|pushd)|\s-C|--(?:prefix|dir|cwd|package-path))[ \t=]+["']?(?:\$\{?\w+\}?["']?\/)?([\w@.+-]+(?:\/[\w@.+-]+)*)/g;
const INCLUDES = /^[ \t]*-?s?include[ \t]+([^\n#]{1,400})/gm;
const MAKES: readonly [RegExp, readonly string[]][] = [
  [/(?:^|[\s;&|(@+-])make\b|\$[({]MAKE\b/m, ["Makefile", "makefile", "GNUmakefile"]],
  [/(?:^|[\s;&|(])just\b/m, ["justfile", "Justfile"]],
  [/(?:^|[\s;&|(])task\b/m, ["Taskfile.yml", "Taskfile.yaml"]]
];

interface PackageFile {
  scripts?: Record<string, unknown>;
  [key: string]: unknown;
}

const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex").slice(0, 32);
const slashed = (from: string, to: string) => path.relative(from, to).split(path.sep).join("/");
/** A path as it stands in a script, without its quotes and the folder that a variable names. */
const bare = (word: string) => word.replace(/^["']?(?:\$\{?\w+\}?["']?\/)?|["']$/g, "");
const isTest = (rel: string) => TEST.test(rel) && !isCheckConfig(path.posix.basename(rel));

/** The commands that code hands over as text. */
function commandsIn(text: string): string {
  const whole = text.replace(/\bprocess\.execPath\b/g, '"node"');
  return doing([whole, whole.replace(JOINED, " ")].flatMap((one) => [...one.matchAll(COMMAND)].map(([, command]) => command)).join("\n"), false);
}

/** What stands in the lists this text goes through, and what it hands to its own functions. */
function namesIn(text: string, code: boolean): string[] {
  if (!code) {
    const own = new Set([...text.matchAll(FUNCTIONS)].map(([, name]) => name));
    return [...[...text.matchAll(LOOP)].map(([, , items]) => items), ...[...text.matchAll(LISTS)].map(([, a, b]) => a ?? b), ...[...text.matchAll(HANDED)].filter(([, name]) => own.has(name)).map(([, , words]) => words)];
  }
  const looped = new Set([...text.matchAll(LOOPED)].map(([, a, b]) => a ?? b));
  return [...[...text.matchAll(LISTS_IN_CODE)].map(([, a, b]) => a ?? b), ...[...text.matchAll(NAMED_LIST)].filter(([, name]) => looped.has(name)).map(([, , items]) => items), ...[...text.matchAll(HANDED_IN_CODE)].map(([, words]) => words)];
}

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
  const { stdout } = await runGit(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root });
  const code = [...new Set(stdout.split("\0"))].filter(Boolean);
  // A name in a script can be spelled in another way than on disk, and still lead there.
  const alike = (name: string) => name.normalize("NFC").toLowerCase();
  const known = new Set(code.map(alike));

  const missing = new Set<string>();
  /** The text of one file of this checkout, once, or null when it is not one to read. */
  const take = async (file: string, quiet?: boolean): Promise<string | null> => {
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
    if (!quiet) out[rel] = "data" in found ? hash(found.data) : found.meta;
    return "data" in found ? found.data.toString("utf8") : null;
  };

  const manifests = new Map<string, PackageFile>();
  for (const rel of code.filter((name) => path.posix.basename(name) === "package.json")) {
    try {
      manifests.set(path.dirname(path.join(root, rel)), JSON.parse((await readOwn(root, path.join(root, rel)))!.toString("utf8")) as PackageFile);
    } catch { /* one that cannot be read */ }
  }
  const at = (dir: string, key: string) => `${slashed(root, path.join(dir, "package.json"))}#${key}`;
  const scriptsOf = (dir: string) => Object.entries(manifests.get(dir)?.scripts ?? {}).filter((one): one is [string, string] => typeof one[1] === "string");
  const scripts = new Map<string, { dir: string; body: string }[]>();
  for (const dir of manifests.keys()) for (const [name, body] of scriptsOf(dir)) scripts.set(name, [...(scripts.get(name) ?? []), { dir, body }]);

  interface Text {
    text: string;
    rel: string;
    dirs: string[];
    code: boolean;
    /** Part of the check, but what it names is not started by it. */
    settings?: boolean;
    /** Playwright's or Cypress's own. */
    browser?: boolean;
    /** The code under test, which a browser check starts: read for its ports and tools, not watched. */
    quiet?: boolean;
  }
  const first: Text = { text: command, rel: "", dirs: [root], code: false };
  /** Where it runs something. An example with a lockfile of its own is no part of the project. */
  const visited = new Set([root]);
  const work = [first];
  const follow = async (file: string, from: Text) => {
    const rel = slashed(root, file);
    // What a test loads is the code it tests.
    if (from.code && isTest(from.rel) && !isTest(rel)) return false;
    const text = await take(file, from.quiet);
    if (text === null) return seen.has(rel);
    if (/\.(?:py|rb)$/.test(rel) && !from.settings) kinds.add(rel.endsWith("py") ? "Python" : "Ruby");
    work.push({ ...from, text, rel, dirs: [...new Set([path.dirname(file), ...from.dirs])], code: /\.(?:[cm]?[jt]sx?|py|rb)$/.test(rel) });
    return true;
  };
  const matching = (dir: string, glob: string) => {
    const like = new RegExp(`^${alike(slashed(root, path.resolve(dir, glob))).replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*+/g, "[^/]*")}$`);
    return code.filter((rel) => !isTest(rel) && like.test(alike(rel)));
  };
  const ran = new Set<string>();
  const given: string[] = [];
  /** The package scripts that are named here. */
  const scriptsIn = (words: string) => [...new Set(words.split(NOT_A_NAME))].flatMap((word) => {
    const wanted = word.replace(/^npm:/, "").replace(/^t$/, "test");
    return /[\w:]\*+$/.test(wanted) ? [...scripts.keys()].filter((key) => key.startsWith(wanted.replace(/\*+$/, ""))) : scripts.has(wanted) ? [wanted] : [];
  });
  const start = (names: string[], quiet?: boolean) => {
    for (const key of names.flatMap((name) => [`pre${name}`, name, `post${name}`])) {
      for (const { dir, body } of scripts.get(key) ?? []) {
        const label = at(dir, key);
        if (ran.has(label)) continue;
        ran.add(label);
        if (!quiet) out[label] = hash(body);
        work.push({ ...first, text: body, dirs: [dir, root], quiet });
      }
    }
  };

  for (const rel of code) {
    const name = path.posix.basename(rel);
    if (isCheckConfig(name) || RUNNER_CONFIG.test(name)) await follow(path.join(root, rel), { ...first, settings: true, browser: BROWSER.test(name) });
  }
  for (const [dir, pkg] of manifests) {
    for (const key of PACKAGE_SETTINGS) if (pkg[key] !== undefined) out[at(dir, key)] = hash(JSON.stringify(pkg[key]));
  }

  // What the command starts comes first, so a file it shares with the settings counts as started.
  // The browser settings are read a second time, at the end, when something here starts that browser.
  const own = work.splice(1);
  const later: Text[] = [];
  let browses = false;
  for (let next = work.shift(); next; next = work.shift() ?? own.shift() ?? (browses ? later.shift() : undefined)) {
    const { code: isCode, settings, quiet } = next;
    if (next.browser) later.push({ ...next, settings: false, browser: false, quiet: true });
    const lines = /(?:^|\/)Taskfile\.ya?ml$/.test(next.rel) ? next.text.replace(/^[ \t]*(?:-[ \t]+)?(?:cmd:[ \t]+)?/gm, "") : next.text;
    const text = doing(isCode ? lines : lines.replace(/\\\r?\n/g, " "), isCode);
    // What this text runs, as a shell reads it.
    const runs = !isCode ? text : settings ? "" : commandsIn(text);
    const shell = runs.replace(SERVED, " npm ");
    const from: Text = { ...next, dirs: [...next.dirs] };
    const { dirs } = from;
    if (isCode) {
      // What a test loads gives no ports and tools either.
      const parts = { ...from, settings: settings || isTest(next.rel) };
      for (const [, spec] of text.matchAll(IMPORTS)) {
        for (const end of ["", ".ts", ".js", ".mjs", ".cjs", ".tsx", "/index.ts", "/index.js"]) {
          // `./x.js` in a TypeScript project is the file `./x.ts`.
          const tries = end ? [spec + end] : [spec, spec.replace(/\.js$/, ".ts")];
          let found = false;
          for (const one of tries) found ||= await follow(path.resolve(dirs[0], one), parts);
          if (found) break;
        }
      }
    }
    const names = new Set([...text.matchAll(NAMED)].map(([, name]) => name));
    for (const re of RUNS) for (const [, , name] of shell.matchAll(re)) names.add(name);
    for (const [, files] of shell.matchAll(INCLUDES)) for (const name of files.trim().split(/\s+/)) names.add(name);
    // A sentence can name a script as well: `die "Run ./setup.sh first"`.
    const plain = shell.replace(QUOTED, (all, _quote, words: string) => /^\S*(?:\.(?:ba|z)?sh\b|$)/.test(words) ? all : " ").replace(HANDLED, " ");
    for (const [, name] of plain.matchAll(SHELL_SCRIPT)) names.add(name);
    const run = new Set([...shell.matchAll(RUN_BY_LOOP)].map((found) => found.at(-1)));
    for (const [, name, items] of shell.matchAll(LOOP)) if (run.has(name)) for (const word of items.trim().split(/\s+/)) names.add(bare(word));
    for (const name of new Set([...shell.matchAll(GOES)].map(([, folder]) => folder))) {
      for (const dir of [...dirs]) {
        const to = path.resolve(dir, name);
        if (dirs.length < MAX_FOLDERS && !dirs.includes(to) && !slashed(root, to).startsWith("..") && await isFolder(to)) {
          dirs.push(to);
          visited.add(to);
        }
      }
    }
    for (const [, words] of shell.matchAll(PROGRAM)) {
      for (const name of words.trim().split(/\s+/).slice(0, 12).map(bare)) {
        if (!/^[\w@.+-]+(?:\/[\w@.+-]+)*$/.test(name) || name.startsWith("-")) continue;
        let found = false;
        for (const dir of dirs) found = (await follow(path.resolve(dir, name), from)) || found;
        if (found) break;
      }
    }
    const globs = [...names].filter((name) => name.includes("*"));
    for (const name of names) if (!name.includes("*")) for (const dir of dirs) await follow(path.resolve(dir, name), from);
    for (const glob of globs.slice(0, MAX_GLOBS)) if (glob.split("*").length < 4) for (const dir of dirs) for (const rel of matching(dir, glob)) await follow(path.join(root, rel), from);
    for (const [re, files] of MAKES) if (re.test(shell)) for (const dir of dirs) for (const name of files) await follow(path.join(dir, name), from);
    if (settings) continue;

    for (const kind of [...kindsIn(text, isCode), ...(isCode ? kindsIn(shell, false) : [])]) kinds.add(kind);
    for (const port of portsIn(text)) ports.add(port);
    browses ||= BROWSER.test(text);
    for (const [, words, name] of runs.matchAll(SERVED)) {
      browses = true;
      later.push({ ...from, text: words ?? `npm run ${name}`, rel: "", code: false, quiet: true });
    }
    for (const line of shell.split("\n")) if (RUNNER.test(line)) start(scriptsIn(line), quiet);
    if (isCode) for (const line of text.split("\n")) if (RUNNER_IN_CODE.test(line)) start(scriptsIn(line), quiet);
    if (VARIED.test(shell) || (isCode && VARIED_IN_CODE.test(text))) {
      browses = true;
      // Any script can be meant, so each one is watched. Only those that are listed are looked into,
      // or the part of the list that somebody asked for: `node check.mjs --only types,lint`.
      for (const dir of quiet ? [] : dirs) {
        let home = dir;
        while (!manifests.has(home) && home.startsWith(root + path.sep)) home = path.dirname(home);
        for (const [name, body] of scriptsOf(home)) out[at(home, name)] = hash(body);
      }
      const startsThis = (one: string) => next.rel !== "" && one.includes(path.posix.basename(next.rel));
      const asked = scriptsIn(given.filter(startsThis).flatMap((one) => one.split(/[\n;&|]/)).filter(startsThis).join(" "));
      const listed = scriptsIn(namesIn(text, isCode).join(" "));
      start(asked.length && asked.every((name) => listed.includes(name)) ? asked : [...listed, ...asked], quiet);
    }
    given.push(shell);
  }
  for (const dir of visited) {
    const has = (name: string) => known.has(alike(slashed(root, path.join(dir, name))));
    if (!has("package-lock.json") && !has("npm-shrinkwrap.json")) for (const [name, kind] of LOCKFILES) if (has(name)) kinds.add(kind);
  }
  return { files: out, kinds: [...kinds].sort(), ports: [...ports] };
}

const isFolder = (dir: string) => fs.stat(dir).then((s) => s.isDirectory(), () => false);

/** The parts of a check that are not the same in both, by name. */
export function changedFiles(before: CheckFiles, now: CheckFiles): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((name) => before[name] !== now[name]).sort();
}
