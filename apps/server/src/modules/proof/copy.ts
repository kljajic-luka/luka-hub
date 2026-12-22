import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BLOCKED_PUSH_SCHEME } from "@luka-ai-hub/core";
import { killStrays } from "../../autoRun/strays.js";
import type { CheckGuard } from "../../commandRuns.js";
import { runGit } from "../../git.js";
import { PROTECTED_PATTERN } from "../../protectedPaths.js";
import type { Selection } from "../../uncommitted.js";

/**
 * Where a check runs: a private copy of the thread's folder, outside the project (ADR 0081). A
 * worktree lies inside the project's main folder, so a check that ran there could test the main
 * folder's packages or scripts, and anybody could move files under it. Here nobody else writes,
 * and there is nothing above it to climb into. `copy_code.py` makes it.
 */
const worker = fileURLToPath(new URL("../../../proof/copy_code.py", import.meta.url));
const COPY_MS = 120_000;
const MAX_REPLY = 32 * 1024 * 1024;
const CLOSE_MS = 1_000;
/** `npm install` writes these again on each run, also when nothing changed. */
const LOCKS = new Set(["package-lock.json", "npm-shrinkwrap.json"]);
/** What tools look for in parent folders. One of these above the copy would be used by a check. */
const CLIMBED = new Set(["node_modules", "package.json", "pnpm-workspace.yaml", "tsconfig.json", "deno.json", ".git",
  "justfile", "taskfile.yml", "taskfile.yaml", "cargo.toml", "go.mod", "go.work", "package.swift", "pyproject.toml"]);

interface Seen {
  look: Record<string, string>;
  touch: Record<string, string>;
  /** Inode, change time, and whether that is also when its entries last changed. */
  folders: Record<string, [number, string, boolean]>;
}
export interface CodeCopy {
  dir: string;
  look: Record<string, string>;
  /** Links that lead into the project's other folders. */
  links: string[];
  /** What Git ignores and this copy went without. */
  left: string[];
  /** What a check gets to run here. */
  guard: Pick<CheckGuard, "noPush" | "closed" | "empty" | "env">;
  /** What the check itself wrote since the copy was made. */
  written: () => Promise<string[]>;
  /** Ends what the check left running, also in a group of its own. */
  quiet: () => Promise<void>;
  /** The thread's folder in place of this one, for people and engines who read the output. */
  plain: (text: string) => string;
  /** Out of the way when this returns. The deletion itself goes on, and nobody waits for it. */
  remove: () => Promise<void>;
}

function run<T>(job: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile("python3", ["-I", worker, JSON.stringify(job)], { timeout: COPY_MS, maxBuffer: MAX_REPLY }, (error, stdout) => {
      if (error) reject(new Error("The hub could not copy this code to check it."));
      else resolve(JSON.parse(stdout) as T);
    });
  });
}

const quote = (text: string) => `'${text.replaceAll("'", String.raw`'\''`)}'`;

/** What a copy is made of. */
export interface CopyPlan {
  remotes: string[];
  /** Every other folder that holds this project's code (`checkouts`). */
  others: string[];
  /** Without what Git ignores, except packages, protected files and these files of the check. */
  bare: boolean;
  keep: string[];
}

/** The folders that hold this repository: its main folder, every worktree, and the project itself. */
export async function checkouts(cwd: string, root: string): Promise<string[]> {
  const { stdout } = await runGit(["worktree", "list", "--porcelain", "-z"], { cwd, allowFailure: true });
  const listed = stdout.split("\0").flatMap((line) => (line.startsWith("worktree ") ? [line.slice("worktree ".length)] : []));
  const there = await Promise.all([...new Set([root, ...listed])].map((dir) => fs.realpath(dir).catch(() => null)));
  return [...new Set(there)].filter((dir) => dir !== null);
}

export class CodeCopies {
  private cleared: Promise<void> | undefined;
  private readonly erasing = new Set<Promise<void>>();

  constructor(private readonly root: string) {
    void this.clear();
  }

  static rootFor(hubDir: string): string {
    return path.join(os.tmpdir(), `hub-check-${createHash("sha256").update(path.resolve(hubDir)).digest("hex").slice(0, 8)}`);
  }

  /** A hub that was killed can leave a check behind that still writes. It ends before the first copy is made. */
  private clear(): Promise<void> {
    return this.cleared ??= (async () => {
      if (!(await ours(this.root))) return;
      const old: string[] = [];
      for (const name of await fs.readdir(this.root)) {
        const dir = path.join(this.root, name);
        old.push(name.includes(".gone-") ? dir : await aside(dir) ?? dir);
      }
      if (old.length) await killStrays(old, { all: true });
      for (const dir of old) this.erase(dir);
    })().catch(() => undefined);
  }

  private erase(dir: string | null): void {
    const gone = erase(dir).finally(() => { this.erasing.delete(gone); });
    this.erasing.add(gone);
  }

  /** The hub ends. Its folder goes with it, unless a big copy is still being deleted. */
  async close(): Promise<void> {
    await Promise.race([Promise.all(this.erasing), new Promise((resolve) => { setTimeout(resolve, CLOSE_MS).unref(); })]);
    await fs.rmdir(this.root).catch(() => undefined);
  }

  /** The same place for each run of a thread, so caches that go by path stay warm. */
  async make(s: Selection, threadId: string, { remotes, others, bare, keep }: CopyPlan): Promise<CodeCopy> {
    await this.clear();
    const src = await fs.realpath(s.cwd);
    const thread = createHash("sha256").update(threadId).digest("hex").slice(0, 8);
    const base = path.join(this.root, thread);
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    if (!(await ours(this.root))) throw new Error(`${this.root} belongs to somebody else, so the hub runs no check there.`);
    this.erase(await aside(base));
    await fs.mkdir(path.join(base, "code"), { recursive: true, mode: 0o700 });
    const place = await fs.realpath(base);
    const above = await climbs(place);
    if (above) throw new Error(`${above} lies above the folder where the hub runs checks, so a check would use it. Move it away, then run it.`);
    const dir = path.join(place, "code", path.basename(s.root));
    const empty = path.join(place, "empty");
    const noPush = path.join(place, "no-push");
    const rules = path.join(place, "git-config");
    const remove = async () => { this.erase(await aside(place)); };
    try {
      const made = await run<Seen & { repository: string; links: string[]; left: string[] }>({
        action: "copy", src, dst: dir, others: others.filter((other) => other !== src), unread: PROTECTED_PATTERN, bare, keep
      });
      await fs.mkdir(empty);
      // Only this project's own pushes: a test may push between repositories it just made.
      await fs.writeFile(noPush, [
        "#!/bin/sh", `[ "$(git rev-parse --path-format=absolute --git-common-dir)" = ${quote(made.repository)} ] || exit 0`,
        'echo "The hub closed this push: a check never pushes." >&2', "exit 1", ""
      ].join("\n"), { mode: 0o700 });
      // The empty value drops the addresses this repository set itself.
      await fs.writeFile(rules, remotes.map((name) =>
        `[remote "${name.replace(/["\\]/g, "\\$&")}"]\n\tpushurl =\n\tpushurl = "${BLOCKED_PUSH_SCHEME}${name.replace(/["\\]/g, "\\$&")}"\n`).join(""));
      return {
        dir, look: made.look, links: made.links, left: made.left, remove,
        guard: {
          noPush, empty,
          // Its own Git folder, and those of worktrees a check makes from it.
          closed: { rules, repositories: [made.repository, `${made.repository}/`], folders: [dir, ...others] },
          // Docker Compose names a project after its folder, and this one is called like the main folder.
          env: { COMPOSE_PROJECT_NAME: `hub-check-${thread}` }
        },
        written: async () => {
          const now = await run<Seen>({ action: "look", dst: dir });
          const files = written(made, now);
          const again = await Promise.all(files.map((name) => sameLock(name, src, dir)));
          return files.filter((_, i) => !again[i]);
        },
        quiet: async () => { await killStrays([place], { all: true }); },
        plain: (text) => text.replaceAll(dir, s.cwd).replaceAll(dir.replace(/^\/private(?=\/)/, ""), s.cwd)
      };
    } catch (err) {
      await remove();
      throw err;
    }
  }
}

/** A lockfile that was written again with the same content. */
async function sameLock(name: string, src: string, dir: string): Promise<boolean> {
  if (!LOCKS.has(path.basename(name))) return false;
  const [was, now] = await Promise.all([src, dir].map(async (at) => {
    const file = path.join(at, name);
    const s = await fs.lstat(file);
    return s.isFile() ? `${s.mode}:${await fs.readFile(file, "latin1")}` : null;
  })).catch(() => [null, null]);
  return was !== null && was === now;
}

function written(before: Seen, after: Seen): string[] {
  const files = [...new Set([...Object.keys(before.touch), ...Object.keys(after.touch)])].filter((name) => before.touch[name] !== after.touch[name]);
  const folders = Object.entries(after.folders).filter(([name, [inode, changed, entries]]) => {
    const was = before.folders[name];
    return was && (was[0] !== inode || (was[1] !== changed && !entries));
  }).map(([name]) => name);
  return [...files, ...folders].sort();
}

/** The first thing above this folder that a tool in it would find. */
async function climbs(dir: string): Promise<string | null> {
  for (let at = path.dirname(dir); at !== path.dirname(at); at = path.dirname(at)) {
    const found = (await fs.readdir(at).catch(() => [] as string[])).find((name) => CLIMBED.has(name.toLowerCase()));
    if (found) return path.join(at, found);
  }
  return null;
}

/** Only a real folder of this user that nobody else can write to: what lies in it is deleted, and checks run in it. */
async function ours(dir: string): Promise<boolean> {
  const s = await fs.lstat(dir).catch(() => null);
  return Boolean(s?.isDirectory() && s.uid === process.getuid?.() && (s.mode & 0o022) === 0);
}

/** Out of the way at once, so that a slow deletion never meets the next copy. */
async function aside(dir: string): Promise<string | null> {
  const old = `${dir}.gone-${randomBytes(4).toString("hex")}`;
  return fs.rename(dir, old).then(() => old, () => null);
}

/** In a process of its own: Node would delete on the same few threads that read files for the pages. */
async function erase(dir: string | null): Promise<void> {
  if (!dir) return;
  const does = (command: string, ...args: string[]) => new Promise<boolean>((resolve) => { execFile(command, args, (error) => resolve(!error)); });
  if (await does("/bin/rm", "-rf", dir)) return;
  // Some package caches are read-only on purpose.
  await does("chmod", "-R", "u+w", dir);
  await does("/bin/rm", "-rf", dir);
}
