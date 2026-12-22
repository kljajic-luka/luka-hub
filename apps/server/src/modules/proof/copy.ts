import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  /** A folder with nothing in it. */
  empty: string;
  noPush: string;
  /** What the check itself wrote since the copy was made. */
  written: () => Promise<string[]>;
  /** The thread's folder in place of this one, for people and engines who read the output. */
  plain: (text: string) => string;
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
    void this.sweep();
  }

  static rootFor(hubDir: string): string {
    return path.join(os.tmpdir(), `hub-check-${createHash("sha256").update(path.resolve(hubDir)).digest("hex").slice(0, 8)}`);
  }

  private async sweep(): Promise<void> {
    for (const name of await fs.readdir(this.root).catch(() => [] as string[])) if (name !== this.mine) await discard(path.join(this.root, name));
  }

  /** The same place for each run of a thread, so caches that go by path stay warm. */
  async make(s: Selection, threadId: string): Promise<CodeCopy> {
    const [src, home] = await Promise.all([fs.realpath(s.cwd), fs.realpath(s.root)]);
    const base = path.join(this.root, this.mine, createHash("sha256").update(threadId).digest("hex").slice(0, 8));
    await discard(base);
    await fs.mkdir(path.join(base, "code"), { recursive: true, mode: 0o700 });
    const place = await fs.realpath(base);
    const above = await climbs(place);
    if (above) throw new Error(`${above} lies above the folder where the hub runs checks, so a check would use it. Move it away, then run it.`);
    const dir = path.join(place, "code", path.basename(home));
    const empty = path.join(place, "empty");
    const noPush = path.join(place, "no-push");
    const remove = () => discard(place);
    try {
      const made = await run<Seen & { common: string; links: string[] }>({ action: "copy", src, dst: dir, home, unread: PROTECTED_PATTERN });
      await fs.mkdir(empty);
      // Only this project's own pushes: a test may push between repositories it just made.
      await fs.writeFile(noPush, [
        "#!/bin/sh", `[ "$(git rev-parse --path-format=absolute --git-common-dir)" = ${quote(made.common)} ] || exit 0`,
        'echo "The hub closed this push: a check never pushes." >&2', "exit 1", ""
      ].join("\n"), { mode: 0o700 });
      return {
        dir, look: made.look, common: made.common, links: made.links, empty, noPush, remove,
        written: async () => written(made, await run<Seen>({ action: "look", dst: dir })),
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

async function discard(dir: string): Promise<void> {
  const gone = () => fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  await gone().catch(async () => {
    // Some package caches are read-only on purpose.
    await new Promise<void>((resolve) => { execFile("chmod", ["-R", "u+w", dir], () => resolve()); });
    await gone();
  }).catch(() => undefined);
}
