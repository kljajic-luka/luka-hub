import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { FileChangeSummary } from "@luka-ai-hub/core";
import { GitError, gitApplyPatch, invalidateGitCache, splitFileDiff, withRepoGitLock, type HunkAction } from "./git.js";

const exec = promisify(execFile);
const MiB = 1024 ** 2;
const worker = path.resolve(import.meta.dirname, "../changes/freeze.py");
const env = { PATH: process.env.PATH, LC_ALL: "C", GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1", GIT_LITERAL_PATHSPECS: "1", GIT_OPTIONAL_LOCKS: "0" };

export interface Selection {
  workspaceId: string;
  threadId: string | null;
  root: string;
  cwd: string;
  branch: string | null;
}
interface Identity {
  checkout: string;
  branch: string;
  common: string;
  directory: string;
  nodes: [string, string, number][];
  head: string;
}
interface Row extends FileChangeSummary {
  bodyKey: string;
  side: "net" | "staged" | "work";
  oldPath: string | null;
  size: number;
  label: string | null;
  left: string;
  right: string;
}
interface Frozen extends Identity {
  hint: { manifest: string; status: string[] };
  policy: string;
  index: string;
  stamp: string;
  postImage?: string;
  trees: [string, string, string];
  files: Row[];
  staged: Row[];
  work: Row[];
  totalAdditions: number;
  totalDeletions: number;
  bytes: number;
}

const changed = () => new GitError(409, "Checkout changed. Reload Changes before trying again.");
const limited = () => new GitError(503, "Private review capacity reached. Retry shortly.");
const owner = (s: Selection) => JSON.stringify([s.workspaceId, s.threadId, s.cwd]);
const generation = randomUUID();
let revision = 0;

async function scan(s: Selection, dest: string, hint?: Frozen["hint"], forcedPath?: string): Promise<Frozen> {
  try {
    const job = exec("python3", ["-I", worker, dest, s.root, s.branch ?? "", s.cwd, ...(forcedPath ? [forcedPath] : [])], {
      cwd: s.cwd, env: { ...env, HOME: os.homedir() }, timeout: 10000, maxBuffer: 6 * MiB
    });
    job.child.stdin?.on("error", () => { /* worker exited early */ }).end(JSON.stringify(hint ?? null));
    const { stdout } = await job;
    const f = JSON.parse(stdout);
    if (f.error) throw new GitError(409, f.error);
    if (s.branch && (s.branch !== f.branch || f.directory === f.common)) throw changed();
    return f;
  } catch (e) {
    if (e instanceof GitError) throw e;
    throw new GitError(503, "Checkout unavailable. Check Git and Python 3, then retry.");
  }
}

async function git(cwd: string, args: string[], maxBuffer = MiB) {
  try {
    const { stdout } = await exec("git", args, { cwd, env, timeout: 5000, maxBuffer, encoding: "buffer" });
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(stdout);
  } catch {
    throw new GitError(409, "Detail unavailable, too large or not UTF-8. Refresh Changes.");
  }
}

// Revalidate generation without reading disk lines or depending on current HEAD objects.
async function verifyCheckout(s: Selection, frozen: Identity) {
  try {
    const paths = [s.cwd, frozen.directory, path.join(s.cwd, ".git"), frozen.common];
    const [identity, common] = await Promise.all([
      git(s.cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir", "--git-common-dir", "--abbrev-ref", "HEAD"]),
      git(s.root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
      ...paths.map(async (p, i) => {
        const stat = await fs.lstat(p, { bigint: true });
        const [dev, ino] = frozen.nodes[i];
        if (stat.isSymbolicLink() || String(stat.dev) !== dev || String(stat.ino) !== ino) throw changed();
      })
    ]);
    const [top, directory, shared, branch] = identity.split("\n");
    if (await fs.realpath(s.cwd) !== top || directory !== frozen.directory ||
        shared !== frozen.common || common !== shared + "\n" || (s.branch && branch !== s.branch)) throw changed();
  } catch {
    throw changed();
  }
}

// Derive the expected post-image from the immutable new side. A later read alone
// could capture someone else's edit between git apply and issuing the Undo token.
function reversedImage(text: string, hunk: string[]) {
  const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(hunk[0]);
  if (!match) throw changed();
  const offset = Number(match[1]) - (match[2] === "0" ? 0 : 1);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const side = (skip: string) => hunk.slice(1).flatMap((line, i) =>
    line.startsWith(skip) || line.startsWith("\\") ? [] :
      [line.slice(1) + (hunk[i+2]?.startsWith("\\") ? "" : "\n")]);
  const current = side("-");
  if (lines.slice(offset, offset + current.length).join("") !== current.join("")) throw changed();
  lines.splice(offset, current.length, ...side("+"));
  return createHash("sha256").update(lines.join("")).digest("hex");
}

interface Lease {
  dir: string;
  owner: string;
  frozen: Frozen;
  revision: number;
  expires: number;
  readers: number;
  capturedAt: number;
}

// Private process leases only. Reserve the full worker ceiling BEFORE spawning.
// No alternate object directories, dependency on user GC, refs or persistent history.
export class Reviews {
  private active = new Map<string, Promise<void>>();
  private trailing = new Map<string, ReturnType<Reviews["publish"]>>();
  private leases = new Map<string, Lease>();
  private bindings = new Map<string, string>();
  private undos = new Map<string, { owner: string; path: string; stamp: string; patch: string; expires: number }>();
  private reserved = 0;
  private jobs = 0;
  private prefix = `luka-review-${process.getuid?.()}-`;
  private ready = this.recover();

  constructor(private ttl = 60_000, private budget = 128 * MiB) {}

  private async recover() {
    for (const name of await fs.readdir(os.tmpdir())) {
      if (!name.startsWith(this.prefix)) continue;
      const m = /^(\d+)-\w{6}$/.exec(name.slice(this.prefix.length));
      if (!m) continue;
      try { process.kill(Number(m[1]), 0); }
      catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ESRCH") {
          await fs.rm(path.join(os.tmpdir(), name), { recursive: true, force: true });
        }
      }
    }
  }

  async collect(now = Date.now()) {
    for (const [id, undo] of this.undos) if (undo.expires <= now) this.undos.delete(id);
    for (const [id, lease] of this.leases) {
      if (lease.readers || lease.expires > now) continue;
      this.leases.delete(id);
      await fs.rm(lease.dir, { recursive: true, force: true });
      this.reserved -= lease.frozen.bytes;
    }
  }

  private bind(s: Selection, actual: Identity) {
    const key = owner(s);
    if (this.bindings.has(key) && this.bindings.get(key) !== actual.checkout) throw changed();
    this.bindings.set(key, actual.checkout);
    return actual;
  }

  private async capture(s: Selection, retain: boolean, forcedPath?: string) {
    await this.ready;
    await this.collect();
    const reserve = 40 * MiB;
    if (this.jobs >= 3 || this.reserved + reserve > this.budget || this.leases.size + this.jobs >= 64) throw limited();
    this.jobs++;
    this.reserved += reserve;
    let dir = "";
    let kept = 0;
    try {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), this.prefix + process.pid + "-"));
      const previous = [...this.leases.values()].reverse().find(l => l.owner === owner(s));
      const frozen = await scan(s, dir, previous?.frozen.hint, forcedPath);
      this.bind(s, frozen);
      if (!retain) return { frozen, id: "", revision: 0, capturedAt: Date.now() };
      for (const [id, existing] of [...this.leases].reverse()) {
        if (existing.owner !== owner(s)) continue;
        if (existing.frozen.stamp === frozen.stamp && existing.expires > Date.now()) {
          existing.expires = Date.now() + this.ttl;
          setTimeout(() => void this.collect(), this.ttl + 1).unref();
          return { ...existing, id };
        }
        break;
      }
      const id = randomUUID();
      const lease = { dir, frozen, owner: owner(s), revision: ++revision, capturedAt: Date.now(),
        readers: 0, expires: Date.now() + this.ttl };
      kept = frozen.bytes;
      this.leases.set(id, lease);
      setTimeout(() => void this.collect(), this.ttl + 1).unref();
      return { ...lease, id };
    } finally {
      this.jobs--;
      if (dir && !kept) await fs.rm(dir, { recursive: true, force: true });
      this.reserved -= reserve - kept;
    }
  }

  // One running summary and one shared trailing refresh per selection.
  summary(s: Selection): ReturnType<Reviews["publish"]> {
    const key = owner(s);
    const pending = this.trailing.get(key);
    if (pending) return pending;
    const start = () => {
      this.trailing.delete(key);
      const request = this.publish(s);
      const done = () => { this.active.delete(key); };
      this.active.set(key, request.then(done, done));
      return request;
    };
    const current = this.active.get(key);
    if (!current) return start();
    const next = current.then(start);
    this.trailing.set(key, next);
    return next;
  }

  private async publish(s: Selection) {
    const { frozen: f, id, revision, capturedAt } = await this.capture(s, true);
    return {
      workspaceId: s.workspaceId, threadId: s.threadId, scope: "Uncommitted", generation, revision,
      id, capturedAt, checkout: f.checkout, head: f.head, index: f.index, policy: f.policy, target: f.trees[2],
      branch: f.branch, isWorktree: !!s.branch, worktreeBranch: s.branch, worktreePath: s.branch ? s.cwd : null,
      ahead: 0, behind: 0, clean: !f.files.length && !f.staged.length, changedCount: f.files.length,
      files: f.files, staged: f.staged, work: f.work, totalAdditions: f.totalAdditions, totalDeletions: f.totalDeletions
    };
  }

  private async read(s: Selection, id: string, key: string, whole = false) {
    const lease = this.leases.get(id);
    if (!lease || lease.expires <= Date.now() || lease.owner !== owner(s)) throw new GitError(410, "Review expired. Reload Changes.");
    const f = lease.frozen;
    const row = [...f.files, ...f.staged, ...f.work].find(r => r.bodyKey === key);
    if (!row) throw changed();
    if (row.size > MiB) throw new GitError(413, "File exceeds the 1 MiB detail limit.");
    if (this.jobs >= 6) throw limited();
    this.jobs++;
    lease.readers++;
    try {
      await verifyCheckout(s, f);
      const [a, b, c] = f.trees;
      const pair = row.side === "staged" ? [a, b] : row.side === "work" ? [b, c] : [a, c];
      const diff = await git(lease.dir, ["diff-tree", "-r", "-p", "--no-commit-id", "--full-index", "--no-color",
        "--no-ext-diff", "--no-textconv", "--diff-algorithm=myers", row.side === "net" ? "--find-renames=50%" : "--no-renames",
        ...pair, "--", ...new Set([row.oldPath ?? row.path, row.path])]);
      const { header, hunks } = splitFileDiff(diff);
      const lines = hunks.flat();
      if (diff.match(/^diff --git /gm)?.length !== 1 ||
          (row.left !== row.right && !header.some(l => l.startsWith(`index ${row.left}..${row.right}`))) ||
          lines.filter(l => l.startsWith("+")).length !== row.additions ||
          lines.filter(l => l.startsWith("-")).length !== row.deletions || lines.length > 12000) {
        throw new GitError(409, "Detail unavailable or too large for this row.");
      }
      const content = whole && row.status !== "D" ? await git(lease.dir, ["cat-file", "blob", row.right]) : undefined;
      return { id, key, diff, content, row, stamp: f.stamp };
    } finally {
      this.jobs--;
      lease.readers--;
      if (lease.expires <= Date.now()) await this.collect();
    }
  }

  async body(s: Selection, id: string, key: string, whole = false) {
    const { diff, content } = await this.read(s, id, key, whole);
    return { id, key, diff, content };
  }

  async guard(s: Selection, id: string) {
    const lease = this.leases.get(id);
    if (!lease || lease.owner !== owner(s) || lease.expires <= Date.now() ||
        (await this.capture(s, false)).frozen.stamp !== lease.frozen.stamp) throw changed();
  }

  async apply(s: Selection, input: { id: string; key: string; action: HunkAction; hunkIndex: number; hunkHeader: string; filePath: string }, allowed: () => void) {
    return withRepoGitLock(await fs.realpath(s.cwd), async () => {
      const { row, diff, content } = await this.read(s, input.id, input.key, input.action === "revert");
      const { header, hunks } = splitFileDiff(diff);
      const hunk = hunks[input.hunkIndex];
      const staged = input.action === "unstage";
      if (row.path !== input.filePath || !hunk || hunk[0] !== input.hunkHeader ||
          row.side === "net" && (!!this.leases.get(input.id)?.frozen.staged.length || !!row.oldPath) ||
          staged !== (row.side === "staged") || (!staged && row.untracked) ||
          (input.action === "revert" && !s.branch)) throw changed();
      const patch = [...header, ...hunk].join("\n") + "\n";
      const expected = input.action === "revert" ? reversedImage(content ?? "", hunk) : undefined;
      await this.guard(s, input.id);
      allowed();
      if (input.action === "revert" && this.undos.size >= 16) throw limited();
      await gitApplyPatch(s.cwd, patch, staged ? ["--cached", "-R"] : input.action === "stage" ? ["--cached"] : ["-R"]);
      invalidateGitCache(s.cwd);
      if (input.action !== "revert") return {};
      const expires = Date.now() + 8000;
      const token = randomUUID();
      const post = await this.capture(s, false, row.path);
      if (post.frozen.postImage !== expected) throw changed();
      this.undos.set(token, { owner: owner(s), path: row.path, stamp: post.frozen.stamp, patch, expires });
      setTimeout(() => this.undos.delete(token), 8000).unref();
      return { token, expires };
    });
  }

  async undo(s: Selection, token: string, allowed: () => void) {
    await withRepoGitLock(await fs.realpath(s.cwd), async () => {
      const saved = this.undos.get(token);
      if (!s.branch || !saved || saved.owner !== owner(s) ||
          (await this.capture(s, false, saved.path)).frozen.stamp !== saved.stamp || Date.now() >= saved.expires) throw changed();
      allowed();
      this.undos.delete(token);
      await gitApplyPatch(s.cwd, saved.patch, []);
      invalidateGitCache(s.cwd);
    });
  }
}
