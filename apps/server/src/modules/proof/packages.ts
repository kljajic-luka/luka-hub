import fs from "node:fs/promises";
import path from "node:path";
import { runGit } from "../../git.js";

/**
 * Whether Node would test this worktree or something else (ADR 0081). A thread's worktree lies
 * inside the project's main folder, so a package it does not have itself is found by climbing out:
 * the check would pass on the main folder's copy while the thread's own is broken. The answer is a
 * reason to show, or null when every package Node finds from here belongs here.
 */
const MAX_PACKAGES = 300;

interface Package {
  dir: string;
  name?: string;
  deps: string[];
}

const inside = (parent: string, file: string) => {
  const rel = path.relative(parent, file);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
};

export async function packagesIssue(worktree: string, main: string): Promise<string | null> {
  const root = await fs.realpath(worktree);
  const home = await fs.realpath(main);
  const packages = await readPackages(root);
  if (!packages.length) return null;
  // Yarn's own resolver never climbs.
  if (await fs.stat(path.join(root, ".pnp.cjs")).then(() => true, () => false)) return null;

  const listings = new Map<string, Promise<Set<string>>>();
  const listing = (dir: string) => {
    let names = listings.get(dir);
    if (!names) listings.set(dir, names = installed(path.join(dir, "node_modules")));
    return names;
  };
  /** The folder whose `node_modules` Node would take this package from. */
  const finds = async (from: string, name: string): Promise<string | null> => {
    for (let dir = from; ; dir = path.dirname(dir)) {
      if ((await listing(dir)).has(name)) return dir;
      if (dir === path.dirname(dir)) return null;
    }
  };

  if (packages.some((p) => p.dir === root && p.deps.length) && !(await listing(root)).size) {
    return "This thread's folder has no packages of its own, so the check would test the main folder's. Install them there, then run it.";
  }
  // The project's own packages count for everyone: a script can import one without naming it.
  const own = packages.flatMap((p) => (p.name ? [p.name] : []));
  for (const pkg of packages) {
    for (const name of new Set([...pkg.deps, ...(pkg.dir === root ? own : [])])) {
      const dir = await finds(pkg.dir, name);
      if (!dir) continue;
      const target = await fs.realpath(path.join(dir, "node_modules", name)).catch(() => null);
      if (inside(root, dir) && (!target || inside(root, target) || !inside(home, target))) continue;
      return `${name} would come from outside this thread's folder, so the check would not test this code. Install the packages there, then run it.`;
    }
  }
  return null;
}

async function readPackages(root: string): Promise<Package[]> {
  const listed = await runGit(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ":(glob)**/package.json"], { cwd: root });
  const out: Package[] = [];
  for (const rel of [...new Set(listed.stdout.split("\0"))].filter(Boolean).slice(0, MAX_PACKAGES)) {
    try {
      const file = path.join(root, rel);
      const json = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, unknown>;
      const names = (key: string) => Object.keys((json[key] ?? {}) as Record<string, string>);
      out.push({
        dir: path.dirname(file), ...(typeof json.name === "string" ? { name: json.name } : {}),
        deps: [...names("dependencies"), ...names("devDependencies"), ...names("optionalDependencies")]
      });
    } catch { /* deleted, or not a package Node could read either */ }
  }
  return out;
}

/** The packages in one `node_modules`. Caches and lock files, which start with a dot, are not packages. */
async function installed(dir: string): Promise<Set<string>> {
  const names = new Set<string>();
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (name.startsWith(".")) continue;
    if (!name.startsWith("@")) names.add(name);
    else for (const sub of await fs.readdir(path.join(dir, name)).catch(() => [] as string[])) names.add(`${name}/${sub}`);
  }
  return names;
}
