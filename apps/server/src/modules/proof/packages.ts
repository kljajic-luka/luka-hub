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

export async function packagesIssue(worktree: string): Promise<string | null> {
  const root = await readPackage(worktree, "package.json");
  if (!root || await fs.stat(path.join(worktree, ".pnp.cjs")).then(() => true, () => false)) return null;
  // A link to the main folder's packages would test those.
  const modules = path.join(worktree, "node_modules");
  const own = await fs.lstat(modules).then((s) => s.isDirectory(), () => false);
  if (own && (await fs.readdir(modules)).some((name) => !name.startsWith("."))) return null;
  if (!root.deps && !(root.shared && await anyNeeds(worktree))) return null;
  return "This thread's folder has no packages of its own, so the check cannot say anything about this code. Install them there, then run it.";
}

async function anyNeeds(root: string): Promise<boolean> {
  const listed = await runGit(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ":(glob)**/package.json"], { cwd: root });
  for (const rel of [...new Set(listed.stdout.split("\0"))].filter(Boolean).slice(0, MAX_PACKAGES)) {
    if ((await readPackage(root, rel))?.deps) return true;
  }
  return false;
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
