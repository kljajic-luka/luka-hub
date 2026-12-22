import fs from "node:fs/promises";
import path from "node:path";
import { runGit } from "../../git.js";
import { readOwn } from "./checkFiles.js";

/**
 * Whether this thread's folder has the packages its code needs (ADR 0081). The check runs in a
 * copy with nothing above it, so it can never use the main folder's. Without any of its own it
 * could only fail, and that would say nothing about the code: a reason to show, or null.
 */
const MAX_PACKAGES = 300;
const OWN = "no packages of its own, so the check cannot say anything about this code. Install them there, then run it.";
/** What tools say when a package or its command is not there. A path is the project's own file. */
const MISSING = /\bCannot find (?:module|package) ['"](?![./])|\b(?:Could not|Failed to) resolve (?:import )?["'](?![./])|(?:command not found|: not found)[ \t]*$/m;

export async function packagesIssue(worktree: string): Promise<string | null> {
  const root = await readPackage(worktree, "package.json");
  if (!root || await fs.stat(path.join(worktree, ".pnp.cjs")).then(() => true, () => false)) return null;
  // A link to the main folder's packages would test those.
  const modules = path.join(worktree, "node_modules");
  if (await isFolder(modules) && (await fs.readdir(modules)).some((name) => !name.startsWith("."))) return null;
  if (!root.deps && !(root.shared && (await needing(worktree)).length)) return null;
  return `This thread's folder has ${OWN}`;
}

/**
 * The same question once the check ran in this copy, because it may install packages itself: a
 * green one that used others than the lockfile names, or a red one that only missed some.
 */
export async function otherPackages(copy: string, output: string, green: boolean): Promise<string | null> {
  if (!green && !MISSING.test(output)) return null;
  const manifests = (await listed(copy, "package.json")).map((rel) => path.posix.dirname(rel));
  const locks = new Map<string, { rel: string; packages: Record<string, Manifest> }>();
  // Where both are, npm reads the second one.
  for (const rel of [...await listed(copy, "package-lock.json"), ...await listed(copy, "npm-shrinkwrap.json")]) {
    const packages = (await readJson<{ packages?: Record<string, Manifest> }>(path.join(copy, rel)))?.packages;
    if (packages) locks.set(path.posix.dirname(rel), { rel, packages });
  }
  for (const [at, { rel, packages }] of locks) {
    // npm does not read a lockfile inside a workspace. The one above it counts.
    if ([...locks].some(([above, lock]) => above !== at && lock.packages[path.posix.relative(above, at)])) continue;
    if (await asLocked(copy, at, packages, manifests)) continue;
    return `The installed packages are not the ones that package.json and ${rel} name, so this result can be about older ones. Install them in this thread's folder, then run it.`;
  }
  if (green) return null;
  for (const rel of await needing(copy)) if (!(await installedAbove(copy, path.dirname(rel)))) return `${path.dirname(rel) === "." ? "This thread's folder" : path.dirname(rel)} has ${OWN}`;
  return null;
}

type Manifest = Partial<Record<"dependencies" | "devDependencies" | "optionalDependencies" | "peerDependencies", Record<string, string>>> & { version?: string; link?: boolean; workspaces?: string[] | { packages?: string[] } };

/**
 * Whether what lies in `node_modules` is what the lockfile names, and the lockfile is of this
 * package.json. It looks at the packages themselves: npm's own list of them
 * (`node_modules/.package-lock.json`) is also written when npm only updates the lockfile.
 */
async function asLocked(copy: string, home: string, named: Record<string, Manifest>, manifests: string[]): Promise<boolean> {
  const dir = path.join(copy, home);
  if (!(await isFolder(path.join(dir, "node_modules")))) return true;
  const workspace = workspacesOf(await readJson<Manifest>(path.join(dir, "package.json")));
  if (manifests.map((at) => path.posix.relative(home, at)).some((at) => !at.startsWith("..") && workspace(at) && !named[at])) return false;
  for (const [at, entry] of Object.entries(named)) {
    // The project itself and its workspaces. Everything else is reached from these.
    if (at.split("/").includes("node_modules")) continue;
    const own = await readJson<Manifest>(path.join(dir, at, "package.json"));
    if (!own) continue;
    if (wants(own) !== wants(entry) || !(await sameBelow(dir, at, named))) return false;
  }
  return true;
}

/** A library names a package twice: the one it is tested with, and the range its users may have. */
const wants = ({ dependencies, devDependencies, optionalDependencies, peerDependencies }: Manifest) =>
  JSON.stringify([{ ...dependencies, ...devDependencies, ...optionalDependencies }, peerDependencies ?? {}].map((list) => Object.entries(list).sort(([a], [b]) => (a < b ? -1 : 1))));

/** Whether this package.json calls a folder below it a workspace. */
function workspacesOf(root: Manifest | null): (at: string) => boolean {
  const lists = root?.workspaces;
  const globs = (Array.isArray(lists) ? lists : lists?.packages ?? []).filter((glob) => typeof glob === "string").map((glob) => path.posix.normalize(glob).replace(/\/$/, ""));
  const like = (glob: string) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*{2,}\/?|\*/g, (stars) => (stars === "*" ? "[^/]*" : ".*"))}$`);
  const [out, some] = [globs.filter((glob) => glob.startsWith("!")).map((glob) => like(glob.slice(1))), globs.filter((glob) => !glob.startsWith("!")).map(like)];
  return (at) => some.some((glob) => glob.test(at)) && !out.some((glob) => glob.test(at));
}

/** The packages installed for the one at `at`, and theirs. What is missing is not looked at: npm leaves out those for other systems. */
async function sameBelow(dir: string, at: string, named: Record<string, Manifest>): Promise<boolean> {
  const folder = path.posix.join(at, "node_modules");
  const names = async (rel: string) => (await fs.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => []))
    .filter((entry) => !entry.isFile() && !entry.name.startsWith(".")).map((entry) => ({ rel: path.posix.join(rel, entry.name), link: entry.isSymbolicLink() }));
  const found = (await Promise.all((await names(folder)).map((one) => (path.basename(one.rel).startsWith("@") ? names(one.rel) : [one])))).flat();
  return (await Promise.all(found.map(async ({ rel, link }) => {
    // A workspace, or somebody's own copy that `npm link` put in place of the package.
    if (link) return Boolean(named[rel]?.link);
    const own = await readJson<Manifest>(path.join(dir, rel, "package.json"));
    return !own || (named[rel] !== undefined && named[rel].version === own.version && await sameBelow(dir, rel, named));
  }))).every(Boolean);
}

const isFolder = (dir: string) => fs.lstat(dir).then((s) => s.isDirectory(), () => false);
const readJson = <T>(file: string): Promise<T | null> => fs.readFile(file, "utf8").then((text) => JSON.parse(text) as T).catch(() => null);

/** Whether Node finds any packages from this folder. */
async function installedAbove(root: string, rel: string): Promise<boolean> {
  for (let at = rel; ; at = path.dirname(at)) {
    if ((await fs.readdir(path.join(root, at, "node_modules")).catch(() => [])).some((name) => !name.startsWith("."))) return true;
    if (at === ".") return false;
  }
}

async function listed(root: string, name: string): Promise<string[]> {
  const { stdout } = await runGit(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", `:(glob)**/${name}`], { cwd: root });
  return [...new Set(stdout.split("\0"))].filter(Boolean).slice(0, MAX_PACKAGES);
}

async function needing(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const rel of await listed(root, "package.json")) if ((await readPackage(root, rel))?.deps) found.push(rel);
  return found;
}

/** Null when it is gone, protected, or not a package Node could read either. */
async function readPackage(root: string, rel: string): Promise<{ deps: boolean; shared: boolean } | null> {
  try {
    const json = JSON.parse((await readOwn(root, path.join(root, rel)))!.toString("utf8")) as Record<string, unknown>;
    const has = (key: string) => Object.keys((json[key] ?? {}) as object).length > 0;
    return { deps: ["dependencies", "devDependencies", "optionalDependencies"].some(has), shared: has("workspaces") };
  } catch {
    return null;
  }
}
