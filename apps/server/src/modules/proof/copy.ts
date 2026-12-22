import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { killStrays } from "../../autoRun/strays.js";
import type { CheckGuard } from "../../commandRuns.js";
import { PROTECTED_PATTERN } from "../../protectedPaths.js";
import type { Selection } from "../../uncommitted.js";

/**
 * Where a check runs: a private copy of the thread's folder, outside the project (ADR 0081). A
 * worktree lies inside the project's main folder, so a check that ran there could test the main
 * folder's packages or scripts, and anybody could move files under it. Here nobody else writes,
 * and there is nothing above it to climb into. `copy_code.py` makes it.
 */
const worker = fileURLToPath(new URL("../../../proof/copy_code.py", import.meta.url));
const pythonWatch = fileURLToPath(new URL("../../../proof/python/sitecustomize.py", import.meta.url));
const COPY_MS = 120_000;
const MAX_REPLY = 32 * 1024 * 1024;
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
  /** The Git folder it shares history with. */
  common: string;
  /** Links that lead into the project's other folders. */
  links: string[];
  /** Build folders in the code itself that work in the thread's folder only. */
  bound: string[];
  /** What a check gets to run here: its folders, and the files that watch it. */
  guard: Pick<CheckGuard, "noPush" | "empty" | "env">;
  /** What the check itself wrote since the copy was made, and the names of all files of the code. */
  written: () => Promise<{ files: string[]; code: Set<string> }>;
  /** The first file of the project's main folder that a Python of the check loaded. */
  strayed: () => Promise<string | null>;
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

export class CodeCopies {
  /** A hub that was killed can leave a check behind that still writes, so each start has its own folder. */
  private readonly mine = randomBytes(4).toString("hex");

  constructor(private readonly root: string) {
    void this.sweep().catch(() => undefined);
  }

  static rootFor(hubDir: string): string {
    return path.join(os.tmpdir(), `hub-check-${createHash("sha256").update(path.resolve(hubDir)).digest("hex").slice(0, 8)}`);
  }

  private async sweep(): Promise<void> {
    if (!(await ours(this.root))) return;
    const old = (await fs.readdir(this.root)).filter((name) => name !== this.mine).map((name) => path.join(this.root, name));
    if (old.length) await killStrays(old);
    for (const dir of old) await erase(await aside(dir));
  }

  /** The same place for each run of a thread, so caches that go by path stay warm. */
  async make(s: Selection, threadId: string): Promise<CodeCopy> {
    const [src, home] = await Promise.all([fs.realpath(s.cwd), fs.realpath(s.root)]);
    const thread = createHash("sha256").update(threadId).digest("hex").slice(0, 8);
    const base = path.join(this.root, this.mine, thread);
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    if (!(await ours(this.root))) throw new Error(`${this.root} belongs to somebody else, so the hub runs no check there.`);
    void erase(await aside(base));
    await fs.mkdir(path.join(base, "code"), { recursive: true, mode: 0o700 });
    const place = await fs.realpath(base);
    const above = await climbs(place);
    if (above) throw new Error(`${above} lies above the folder where the hub runs checks, so a check would use it. Move it away, then run it.`);
    const dir = path.join(place, "code", path.basename(home));
    const empty = path.join(place, "empty");
    const noPush = path.join(place, "no-push");
    const python = path.join(place, "python");
    const note = path.join(place, "strayed");
    const remove = async () => { void erase(await aside(place)); };
    try {
      const made = await run<Seen & { common: string; links: string[]; bound: string[] }>({ action: "copy", src, dst: dir, home, unread: PROTECTED_PATTERN });
      await fs.mkdir(empty);
      await fs.mkdir(python);
      await fs.copyFile(pythonWatch, path.join(python, "sitecustomize.py"));
      // Only this project's own pushes: a test may push between repositories it just made.
      await fs.writeFile(noPush, [
        "#!/bin/sh", `[ "$(git rev-parse --path-format=absolute --git-common-dir)" = ${quote(made.common)} ] || exit 0`,
        'echo "The hub closed this push: a check never pushes." >&2', "exit 1", ""
      ].join("\n"), { mode: 0o700 });
      return {
        dir, look: made.look, common: made.common, links: made.links, bound: made.bound, remove,
        guard: { noPush, empty, env: {
          PYTHONPATH: python, HUB_CHECK_NOTE: note, HUB_CHECK_CODE: src, HUB_CHECK_HOME: [...new Set([home, s.root])].join(path.delimiter),
          // Docker Compose names a project after its folder, and this one is called like the main folder.
          COMPOSE_PROJECT_NAME: `hub-check-${thread}`
        } },
        written: async () => {
          const now = await run<Seen>({ action: "look", dst: dir });
          return { files: written(made, now), code: new Set([...Object.keys(made.touch), ...Object.keys(now.touch)]) };
        },
        strayed: async () => (await fs.readFile(note, "utf8").catch(() => "")).replace(`${home}/`, "") || null,
        quiet: async () => { await killStrays([place]); },
        plain: (text) => text.replaceAll(dir, s.cwd).replaceAll(dir.replace(/^\/private(?=\/)/, ""), s.cwd)
      };
    } catch (err) {
      await remove();
      throw err;
    }
  }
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

async function erase(dir: string | null): Promise<void> {
  if (!dir) return;
  const gone = () => fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  await gone().catch(async () => {
    // Some package caches are read-only on purpose.
    await new Promise<void>((resolve) => { execFile("chmod", ["-R", "u+w", dir], () => resolve()); });
    await gone();
  }).catch(() => undefined);
}
