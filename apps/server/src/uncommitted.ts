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
  nodes: [string, string, number | string][];
  head: string;
}
export type HistorySide = "thread" | "turn" | "branch";
export interface Row extends FileChangeSummary {
  bodyKey: string;
  side: "net" | "staged" | "work" | HistorySide;
  oldPath: string | null;
  size: number;
  label: string | null;
  /** The file was not read and metadata does not settle it: it may have changed. */
  uncertain?: boolean;
  left: string;
  right: string;
}
/** One captured checkout reduced against one saved baseline (slice 3). */
export interface Comparison {
  trees: [string, string];
  files: Row[];
  totalAdditions: number;
  totalDeletions: number;
  error?: string;
  /** HEAD reached a commit this checkout did not itself make since the baseline. */
  moved?: boolean;
  /** The folder at this path is not the one the baseline was captured in. */
  replaced?: boolean;
  target?: string;
  targetHead?: string;
  base?: string;
}
/** A private start boundary: every path's identity, plus the bytes Git did not have. */
export interface Baseline {
  head: string;
  dir: string;
  manifest: string;
  checkout: string;
  log: number;
  known: string[];
}
export interface CaptureJob {
  /** Follow the checkout through branch renames, and allow comparisons. */
  history?: boolean;
  /** Save the full start inventory, so later captures can compare against this one. */
  boundary?: boolean;
  /** Also say when each file was last written, so an edit that was undone still shows. */
  touch?: boolean;
  thread?: Baseline;
  turn?: Baseline;
  latest?: { dir: string };
  branch?: string;
}
export interface Frozen extends Identity {
  hint: { manifest: string; status: string[]; blocked: string[] };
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
  allocated: number;
  scopes: Partial<Record<HistorySide, Comparison>>;
  manifest?: string;
  log?: number;
  touch?: Record<string, string>;
  look?: Record<string, string>;
}
/** One exact state of a checkout's code (ADR 0081). */
export interface CodeState {
  /** Every path, mode and content that Git does not ignore. A commit of the same content keeps it. */
  manifest: string;
  /** One value per file that moves with every write to it. */
  touch: Record<string, string>;
  /** Mode, size and change time per file: what a faithful copy has as well. */
  look: Record<string, string>;
}

const changed = () => new GitError(409, "Checkout changed. Reload Changes before trying again.");
const limited = () => new GitError(503, "Private review capacity reached. Retry shortly.");
export const HISTORY_FULL = "Private history is full. Archive or delete old threads to make room.";
const TOO_LARGE = "Too large";
/** A row whose file was never read: its counts are unknown, not zero. */
export const unread = (row: Pick<Row, "label">) => row.label === TOO_LARGE || row.label === "Protected";
const historical = (side: Row["side"]): side is HistorySide => side === "thread" || side === "turn" || side === "branch";
const owner = (s: Selection) => JSON.stringify([s.workspaceId, s.threadId, s.cwd]);
export const generation = randomUUID();
const EXTENDED = 64 * MiB;
let revision = 0;
export const nextRevision = () => ++revision;

/** Two captures show the same thing only when every comparison they carry does. */
function sameView(a: Frozen, b: Frozen) {
  const view = (f: Frozen) => JSON.stringify([f.stamp, Object.entries(f.scopes).map(([k, c]) =>
    [k, c.trees, c.error, c.moved, c.replaced, c.base, c.target, c.targetHead, c.files?.length])]);
  return view(a) === view(b);
}

async function scan(s: Selection, dest: string, hint?: Frozen["hint"], forcedPath?: string, job?: CaptureJob): Promise<Frozen> {
  try {
    const child = exec("python3", ["-I", worker, dest, s.root, s.branch ?? "", s.cwd, ...(forcedPath ? [forcedPath] : [])], {
      cwd: s.cwd, env: { ...env, HOME: os.homedir() }, timeout: job ? 20000 : 10000, maxBuffer: (job ? 16 : 6) * MiB
    });
    child.child.stdin?.on("error", () => { /* worker exited early */ }).end(JSON.stringify({ hint: hint ?? null, ...job }));
    const { stdout } = await child;
    const f = JSON.parse(stdout);
    if (f.error) throw new GitError(409, f.error);
    if (s.branch && (!job?.history && s.branch !== f.branch || f.directory === f.common)) throw changed();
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
        const [dev, ino, stamp] = frozen.nodes[i];
        if (stat.isSymbolicLink() || String(stat.dev) !== dev || String(stat.ino) !== ino) throw changed();
        // freeze.py uses the linked .git file's change time where birth time is unavailable.
        if (typeof stamp === "string" && String(stat.ctimeNs) !== stamp) throw changed();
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
  thread: string;
  frozen: Frozen;
  revision: number;
  expires: number;
  readers: number;
  capturedAt: number;
  /** Pages that show this capture. Each keeps it readable until its own time runs out. */
  holders?: Map<string, { until: number; parked: boolean }>;
}

/** A replaced capture stays this long for a request already on its way. */
const SUPERSEDED = 10_000;
/** The longest a page may ask for while it is in the background. */
export const PARKED_MS = 15 * 60_000;
/** When a capture may go: its own lease, or the last page that still shows it. */
const until = (l: Lease) => Math.max(l.expires, ...[...l.holders?.values() ?? []].map(h => h.until));

/** Capture folders this process is using. Two services in one process never sweep each other. */
const mine = new Set<string>();
const threadKey = (s: Pick<Selection, "workspaceId" | "threadId">) => JSON.stringify([s.workspaceId, s.threadId]);

// Reserve the full worker ceiling BEFORE spawning. No alternate object directories,
// dependency on user GC or refs. A capture folder lives while a lease or a history
// pin (changeHistory.ts) holds it, and the two have separate storage budgets.
export class Reviews {
  private active = new Map<string, Promise<void>>();
  private trailing = new Map<string, ReturnType<Reviews["publish"]>>();
  private leases = new Map<string, Lease>();
  private bindings = new Map<string, string>();
  private undos = new Map<string, { owner: string; path: string; stamp: string; patch: string; expires: number }>();
  private pinned = new Map<string, number>();
  private pinnedBytes = 0;
  private boundaries: Promise<unknown> = Promise.resolve();
  private codes: Promise<unknown> = Promise.resolve();
  private reserved = 0;
  private jobs = 0;
  private waiting: (() => void)[] = [];
  private prefix = `luka-review-${process.getuid?.()}-`;
  private ready: Promise<void>;

  constructor(private ttl = 60_000, private budget = 128 * MiB,
    private root = os.tmpdir(), private historyBudget = 512 * MiB, pins?: Map<string, number>) {
    this.ready = this.recover(pins);
    this.ready.catch(() => { /* surfaced by the next capture */ });
  }

  /** Remove folders no live process and no saved pin owns, then count what stays. */
  private async recover(pins = new Map<string, number>()) {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    const found = new Set<string>();
    for (const name of await fs.readdir(this.root)) {
      const m = name.startsWith(this.prefix) && /^(\d+)-\w{6}$/.exec(name.slice(this.prefix.length));
      if (!m) continue;
      const dir = path.join(this.root, name);
      if (pins.has(dir)) { found.add(dir); continue; }
      if (mine.has(dir)) continue;
      const pid = Number(m[1]);
      if (pid !== process.pid) {
        try { process.kill(pid, 0); continue; }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== "ESRCH") continue; }
      }
      await fs.rm(dir, { recursive: true, force: true });
    }
    for (const [dir, bytes] of pins) if (found.has(dir)) this.account(dir, bytes);
  }

  private account(dir: string, bytes: number) {
    if (this.pinned.has(dir)) return;
    this.pinned.set(dir, bytes);
    this.pinnedBytes += bytes;
    mine.add(dir);
  }

  /** Settles once startup recovery has finished. */
  settled() { return this.ready; }
  has(dir: string) { return this.pinned.has(dir); }
  storage() {
    return { pinned: this.pinned.size, pinnedBytes: this.pinnedBytes, leasedBytes: this.reserved, budget: this.historyBudget,
      leases: this.leases.size, held: [...this.leases.values()].filter(l => l.holders?.size).length };
  }

  /** Keep a capture past its lease. False when the history budget has no room for it. */
  async pin(dir: string, frozen: Frozen): Promise<boolean> {
    if (this.pinned.has(dir)) return true;
    if (this.pinnedBytes + frozen.allocated > this.historyBudget) return false;
    // Written last and renamed: a folder without it was interrupted and is never trusted.
    const file = path.join(dir, "frozen.json");
    const reading = [...this.leases.values()].filter(l => l.dir === dir);
    for (const lease of reading) lease.readers++;
    try {
      await fs.writeFile(file + ".tmp", JSON.stringify({ ...frozen, hint: undefined }), { mode: 0o600, flush: true });
      await fs.rename(file + ".tmp", file);
      this.account(dir, frozen.allocated);
    } finally {
      for (const lease of reading) lease.readers--;
    }
    if ([...this.leases.values()].some(l => l.dir === dir)) this.reserved -= frozen.bytes;
    return true;
  }

  /** Drop a pin. Open reviews of the same capture keep their content until their lease ends. */
  async unpin(dir: string) {
    const bytes = this.pinned.get(dir);
    if (bytes === undefined) return;
    this.pinned.delete(dir);
    this.pinnedBytes -= bytes;
    const open = [...this.leases.values()].find(l => l.dir === dir);
    if (open) this.reserved += open.frozen.bytes;
    else await this.drop(dir);
  }

  private async drop(dir: string) {
    await fs.rm(dir, { recursive: true, force: true });
    mine.delete(dir);
  }

  /** Lease a pinned capture for reading, for example the last trusted revision. */
  async open(s: Selection, dir: string): Promise<{ id: string; frozen: Frozen; capturedAt: number }> {
    for (const [id, lease] of this.leases) {
      if (lease.dir !== dir || lease.thread !== threadKey(s)) continue;
      lease.expires = Math.max(lease.expires, Date.now() + this.ttl);
      this.sweepLater();
      return { id, frozen: lease.frozen, capturedAt: lease.capturedAt };
    }
    let frozen: Frozen;
    try {
      frozen = JSON.parse(await fs.readFile(path.join(dir, "frozen.json"), "utf8")) as Frozen;
    } catch {
      throw new GitError(410, "The saved comparison is no longer readable.");
    }
    if (!this.pinned.has(dir)) throw new GitError(410, "The saved comparison was released.");
    const id = randomUUID();
    // No live owner: a historical lease never satisfies a Git action's guard.
    this.leases.set(id, { dir, frozen, owner: "", thread: threadKey(s), revision: 0, readers: 0,
      expires: Date.now() + this.ttl, capturedAt: 0 });
    this.sweepLater();
    return { id, frozen, capturedAt: 0 };
  }

  private sweepLater(ms = this.ttl) {
    setTimeout(() => void this.collect(), ms + 1).unref();
  }

  /**
   * Keep exactly these captures readable for one page (ADR 0058, slice 4), and let go of the ones
   * it held before. A page in the background asks once for longer. Returns the ids already gone.
   */
  hold(client: string, ids: string[], parked = false): string[] {
    const ms = parked ? PARKED_MS : this.ttl;
    const wanted = new Set(ids);
    for (const [id, lease] of this.leases) {
      if (wanted.has(id) && until(lease) > Date.now()) {
        (lease.holders ??= new Map()).set(client, { until: Date.now() + ms, parked });
        wanted.delete(id);
      } else lease.holders?.delete(client);
    }
    this.sweepLater(ids.length ? ms : 0);
    return [...wanted];
  }

  /** Serve the same captures again: false when one of them is already gone. */
  renew(ids: string[]): boolean {
    const leases = ids.map(id => this.leases.get(id));
    if (leases.some(l => !l || until(l) <= Date.now())) return false;
    for (const lease of leases) lease!.expires = Math.max(lease!.expires, Date.now() + this.ttl);
    this.sweepLater();
    return true;
  }

  /** Under pressure a page in the background gives way to one somebody is looking at. */
  private async unpark(): Promise<boolean> {
    const now = Date.now();
    const parked = [...this.leases.values()]
      .filter(l => !l.readers && l.expires <= now && l.holders?.size && [...l.holders.values()].every(h => h.parked || h.until <= now))
      .sort((a, b) => until(a) - until(b))[0];
    if (!parked) return false;
    parked.holders = undefined;
    await this.collect();
    return true;
  }

  /** Forget this process's hold on every folder, as a restart would. */
  async close() {
    await this.ready.catch(() => undefined);
    await this.collect(Infinity);
    for (const dir of this.pinned.keys()) mine.delete(dir);
  }

  /**
   * One full boundary of a checkout, returned unleased: pin it or release it. Boundaries run one
   * at a time with their own reservation, so open reviews cannot starve the history of a turn.
   */
  boundary(s: Selection, job: CaptureJob): Promise<{ dir: string; frozen: Frozen }> {
    const next = this.boundaries.then(() => this.whole(s, job, () => {
      if (this.pinnedBytes + EXTENDED > this.historyBudget) throw new GitError(507, HISTORY_FULL);
    }));
    this.boundaries = next.catch(() => undefined);
    return next;
  }

  /** What the code is right now, by the same capture. Nothing is kept, and no turn waits for it. */
  code(s: Selection): Promise<CodeState> {
    const next = this.codes.then(async () => {
      const { dir, frozen } = await this.whole(s, { touch: true });
      await this.discard(dir);
      return { manifest: frozen.manifest!, touch: frozen.touch!, look: frozen.look! };
    });
    this.codes = next.catch(() => undefined);
    return next;
  }

  private async whole(s: Selection, job: CaptureJob, admit?: () => void): Promise<{ dir: string; frozen: Frozen }> {
    await this.ready;
    for (let attempt = 1; ; attempt++) {
      admit?.();
      const dir = await fs.mkdtemp(path.join(this.root, this.prefix + process.pid + "-"));
      mine.add(dir);
      try {
        return { dir, frozen: await scan(s, dir, undefined, undefined, { ...job, history: true, boundary: true }) };
      } catch (e) {
        await this.drop(dir);
        // An editor or a build may still be settling. A refusal would not change by asking again.
        if (attempt >= 4 || !(e instanceof GitError) || !/retry/i.test(e.message)) throw e;
        await new Promise(resolve => setTimeout(resolve, 120 * attempt));
      }
    }
  }

  async discard(dir: string) {
    if (!this.pinned.has(dir)) await this.drop(dir);
  }

  async collect(now = Date.now()) {
    for (const [id, undo] of this.undos) if (undo.expires <= now) this.undos.delete(id);
    for (const [id, lease] of this.leases) {
      for (const [client, h] of lease.holders ?? []) if (h.until <= now) lease.holders!.delete(client);
      if (lease.readers || until(lease) > now) continue;
      this.leases.delete(id);
      if (this.pinned.has(lease.dir) || [...this.leases.values()].some(l => l.dir === lease.dir)) continue;
      await this.drop(lease.dir);
      this.reserved -= lease.frozen.bytes;
    }
  }

  /** Accept a different checkout at this selection: the hub itself just started work there. */
  rebind(s: Selection, checkout: string) { this.bindings.set(owner(s), checkout); }

  /** Whether this selection still names the folder it was first reviewed in. */
  bound(s: Selection, checkout: string) {
    const known = this.bindings.get(owner(s));
    if (!known) this.bindings.set(owner(s), checkout);
    return !known || known === checkout;
  }

  private bind(s: Selection, actual: Identity) {
    const key = owner(s);
    if (this.bindings.has(key) && this.bindings.get(key) !== actual.checkout) throw changed();
    this.bindings.set(key, actual.checkout);
    return actual;
  }

  async capture(s: Selection, retain: boolean, forcedPath?: string, job?: CaptureJob) {
    await this.ready;
    await this.collect();
    const reserve = job?.history ? EXTENDED : 40 * MiB;
    // A running capture gives its reservation back within moments, so a quick thread switch waits
    // for it. Without one running, the pool is full of open reviews and only time frees it.
    while (this.jobs >= 3 || this.reserved + reserve > this.budget || this.leases.size + this.jobs >= 64) {
      if (!this.jobs && await this.unpark()) continue;
      if (!this.jobs || this.waiting.length >= 32) throw limited();
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.jobs++;
    this.reserved += reserve;
    let dir = "";
    let kept = 0;
    try {
      dir = await fs.mkdtemp(path.join(this.root, this.prefix + process.pid + "-"));
      mine.add(dir);
      const previous = [...this.leases.values()].reverse().find(l => l.owner === owner(s));
      const frozen = await scan(s, dir, previous?.frozen.hint, forcedPath, job);
      if (!job?.history) this.bind(s, frozen);
      if (!retain) return { dir, frozen, id: "", revision: 0, capturedAt: Date.now() };
      for (const [id, existing] of [...this.leases].reverse()) {
        if (existing.owner !== owner(s)) continue;
        if (sameView(existing.frozen, frozen) && until(existing) > Date.now()) {
          existing.expires = Date.now() + this.ttl;
          this.sweepLater();
          return { ...existing, id };
        }
        break;
      }
      const id = randomUUID();
      const lease = { dir, frozen, owner: owner(s), thread: threadKey(s), revision: ++revision, capturedAt: Date.now(),
        readers: 0, expires: Date.now() + this.ttl };
      kept = frozen.bytes;
      // Live updates replace captures quickly. Only pages that still show an old one keep it.
      for (const old of this.leases.values()) {
        if (old.owner === lease.owner) old.expires = Math.min(old.expires, Date.now() + SUPERSEDED);
      }
      this.sweepLater(Math.min(SUPERSEDED, this.ttl));
      this.leases.set(id, lease);
      this.sweepLater();
      return { ...lease, id };
    } finally {
      this.jobs--;
      if (dir && !kept) await this.drop(dir);
      this.reserved -= reserve - kept;
      for (const wake of this.waiting.splice(0)) wake();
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
    return this.describe(s, await this.capture(s, true));
  }

  /** The live Uncommitted view of one capture. */
  describe(s: Selection, { frozen: f, id, revision, capturedAt }: { frozen: Frozen; id: string; revision: number; capturedAt: number }) {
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
    const f = lease?.frozen;
    const row = f && [...f.files, ...f.staged, ...f.work, ...Object.values(f.scopes).flatMap(c => c.files ?? [])].find(r => r.bodyKey === key);
    const past = row && historical(row.side) ? row.side : null;
    // Frozen history belongs to its thread. Live rows also belong to the exact checkout.
    if (!lease || !f || until(lease) <= Date.now() || (past ? lease.thread !== threadKey(s) : lease.owner !== owner(s))) {
      throw new GitError(410, "Review expired. Reload Changes.");
    }
    if (!row) throw changed();
    if (row.label === TOO_LARGE) throw new GitError(413, "This file is too large to review here.");
    if (row.label === "Protected") throw new GitError(403, "Content of protected and ignored files is never shown.");
    if (row.size > MiB) throw new GitError(413, "File exceeds the 1 MiB detail limit.");
    if (this.jobs >= 6) throw limited();
    this.jobs++;
    lease.readers++;
    try {
      if (!past) await verifyCheckout(s, f);
      const [a, b, c] = f.trees;
      const pair = past ? f.scopes[past]!.trees : row.side === "staged" ? [a, b] : row.side === "work" ? [b, c] : [a, c];
      const diff = await git(lease.dir, ["diff-tree", "-r", "-p", "--no-commit-id", "--full-index", "--no-color",
        "--no-ext-diff", "--no-textconv", "--diff-algorithm=myers", row.side === "staged" || row.side === "work" ? "--no-renames" : "--find-renames=50%",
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
      if (until(lease) <= Date.now()) await this.collect();
    }
  }

  async body(s: Selection, id: string, key: string, whole = false) {
    const { diff, content } = await this.read(s, id, key, whole);
    return { id, key, diff, content };
  }

  async guard(s: Selection, id: string) {
    const lease = this.leases.get(id);
    if (!lease || lease.owner !== owner(s) || until(lease) <= Date.now() ||
        (await this.capture(s, false)).frozen.stamp !== lease.frozen.stamp) throw changed();
  }

  async apply(s: Selection, input: { id: string; key: string; action: HunkAction; hunkIndex: number; hunkHeader: string; filePath: string }, allowed: () => void) {
    return withRepoGitLock(await fs.realpath(s.cwd), async () => {
      const { row, diff, content } = await this.read(s, input.id, input.key, input.action === "revert");
      const { header, hunks } = splitFileDiff(diff);
      const hunk = hunks[input.hunkIndex];
      const staged = input.action === "unstage";
      if (historical(row.side) || row.path !== input.filePath || !hunk || hunk[0] !== input.hunkHeader ||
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
