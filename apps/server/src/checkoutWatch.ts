import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import nodeFs, { type FSWatcher } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * One coalesced watcher per visible checkout (ADR 0058, slice 4), shared by every tab and device.
 * It only says "something Git can see may have changed here" and moves a mark. The content always
 * comes from a capture, so a late or extra event costs one capture and never a wrong number.
 *
 * Node shares one macOS event stream between all its watches and restarts it when a watch is added
 * or closed. Events in that gap are lost (measured: 131 of 400). So a new watch counts only once a
 * private canary file proves it delivers, and every other checkout is marked as changed as well.
 */

/** A capture taken at this mark is current while the mark stands. Null: nobody is watching reliably. */
export type Mark = string | null;

export interface WatchOptions {
  /** Wait for this much quiet before telling anyone, so one save is one event. */
  quietMs?: number;
  /** Shortest time between two notifications, so a build cannot keep captures running back to back. */
  gapMs?: number;
  /** Keep watching this long after the last reader leaves, for a reload or a quick app switch. */
  lingerMs?: number;
  /** Check the watch itself and read once more, in case the system dropped events. */
  auditMs?: number;
  /** How often readers are told to look when watching does not work. */
  pollMs?: number;
  /** Where the canary files go. */
  canaryRoot?: string;
  /** More checkouts than this are polled instead. */
  limit?: number;
  watch?: typeof nodeFs.watch;
}

const DEFAULTS = {
  quietMs: 40, gapMs: 1000, lingerMs: 15_000, auditMs: 60_000, pollMs: 5000,
  canaryRoot: os.tmpdir(), limit: 16, watch: nodeFs.watch
};
type Settings = typeof DEFAULTS;
const MAX_PENDING = 2000;
const MAX_CHECKED = 256;

function git(cwd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("git", ["-c", "core.fsmonitor=false", ...(args[0] === "ls-files" ? ["--literal-pathspecs"] : []), ...args], {
      cwd, timeout: 5000, maxBuffer: 4 * 1024 ** 2, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }
    }, (error, stdout) => {
      // check-ignore answers 1 when nothing matches.
      if (error && (error as { code?: unknown }).code !== 1) reject(error);
      else resolve(stdout);
    });
    child.stdin?.on("error", () => { /* git exited early */ });
    child.stdin?.end(input ?? "");
  });
}

/** Which of these paths Git hides, and which hidden folders hold nothing tracked. */
async function ignored(cwd: string, names: string[]): Promise<{ hidden: Set<string>; folders: string[] }> {
  const parents = new Set<string>();
  for (const name of names) {
    for (let i = name.indexOf("/"); i > 0; i = name.indexOf("/", i + 1)) parents.add(name.slice(0, i + 1));
  }
  const asked = [...names, ...parents];
  const hidden = new Set((await git(cwd, ["check-ignore", "-z", "--stdin"], asked.join("\0") + "\0")).split("\0").filter(Boolean));
  const folders = [...parents].filter((p) => hidden.has(p));
  if (!folders.length) return { hidden, folders };
  // `git add -f` can track a file inside an ignored folder. Such a folder is never skipped whole.
  const tracked = (await git(cwd, ["ls-files", "-z", "--", ...folders])).split("\0").filter(Boolean);
  return { hidden, folders: folders.filter((f) => !tracked.some((t) => t.startsWith(f))) };
}

const branchRef = async (dir: string) => {
  const head = await fs.readFile(path.join(dir, "HEAD"), "utf8").catch(() => "");
  return /^ref: (refs\/\S+)/.exec(head)?.[1];
};

export class CheckoutWatch {
  readonly epoch = randomUUID().slice(0, 8);
  private seq = 0;
  private state: "starting" | "watching" | "polling" | "stopped" = "starting";
  private readonly listeners = new Set<(reread: boolean) => void>();
  /** Something happened here since the last notification, as far as this watch knows. */
  private happened = false;
  private handles: FSWatcher[] = [];
  private canary = "";
  private heard: (() => void) | undefined;
  private pending = new Set<string>();
  private overflow = false;
  private flushTimer: NodeJS.Timeout | undefined;
  private notifyTimer: NodeJS.Timeout | undefined;
  private steady: NodeJS.Timeout | undefined;
  private linger: NodeJS.Timeout | undefined;
  private flushing = false;
  private firstEventAt = 0;
  private notifiedAt = 0;
  private skip = new Set<string>();
  private gitDir = "";
  private commonDir = "";
  /** An event of the folder itself comes under this name, like one of an entry that is called the same. */
  private readonly own: string;
  private namesake = false;
  ready: Promise<void> = Promise.resolve();

  constructor(readonly key: string, readonly cwd: string, private readonly opts: Settings,
    private readonly events: { stopped: () => void; disturbed: () => void }) { this.own = path.basename(cwd); }

  get mode() { return this.state; }
  /** A getter, because the state can change across an await. */
  private get over() { return this.state === "stopped"; }
  get readers() { return this.listeners.size; }
  /** An event is still being looked at, or a notification is due. Tests wait for this instead of sleeping. */
  get busy() { return this.flushing || this.flushTimer !== undefined || this.notifyTimer !== undefined; }
  mark(): Mark { return this.state === "watching" ? `${this.epoch}:${this.seq}` : null; }

  start(allowed: boolean) {
    this.ready = (allowed ? this.arm() : Promise.reject(new Error("limit"))).catch(() => this.poll());
    return this;
  }

  private async arm() {
    const { watch, canaryRoot } = this.opts;
    const [gitDir, commonDir] = (await git(this.cwd, ["rev-parse", "--path-format=absolute", "--absolute-git-dir", "--git-common-dir"])).trim().split("\n");
    if (!gitDir || !commonDir) throw new Error("not a checkout");
    this.gitDir = gitDir;
    this.commonDir = commonDir;
    const canary = await fs.mkdtemp(path.join(canaryRoot, "luka-watch-"));
    if (this.over) return void fs.rm(canary, { recursive: true, force: true });
    this.canary = canary;
    const root = this.cwd;
    const inside = (dir: string) => !path.relative(root, dir).startsWith("..");
    const add = (dir: string, recursive: boolean, on: (name: string | null) => void) => {
      const handle = watch(dir, { recursive, persistent: false }, (_event, name) => on(name === null ? null : String(name)));
      handle.on("error", () => this.fail());
      this.handles.push(handle);
    };
    add(root, true, (name) => this.note(name === null ? null : inside(gitDir) && /^\.git(\/|$)/.test(name) ? `\0${name.slice(5) || "-"}` : name));
    if (!inside(gitDir)) {
      // A linked worktree keeps its own HEAD and index apart from the shared refs.
      add(gitDir, false, (name) => this.note(name === null ? null : `\0${name}`));
      add(commonDir, false, (name) => this.note(name === null ? null : name === "HEAD" || name === "packed-refs" ? `\0${name}` : "\0-"));
      for (const dir of ["refs", "reftable"]) {
        if (nodeFs.existsSync(path.join(commonDir, dir))) add(path.join(commonDir, dir), true, (name) => this.note(name === null ? null : `\0${dir}/${name}`));
      }
      if (nodeFs.existsSync(path.join(commonDir, "info"))) add(path.join(commonDir, "info"), false, (name) => this.note(name === null ? null : `\0info/${name}`));
    }
    // Added last: the stream that delivers this one already carries every watch above.
    add(canary, false, () => this.heard?.());
    await this.prove();
    await this.hasNamesake();
    if (this.over) return;
    this.state = "watching";
    this.steady = setInterval(() => void this.audit(), this.opts.auditMs);
    this.steady.unref();
    this.events.disturbed();
  }

  /** Resolves when a write to the canary comes back as an event. */
  private async prove() {
    let heard = false;
    this.heard = () => { heard = true; };
    const dir = this.canary;
    try {
      // Stopping clears the folder while this waits. A bare "canary" would land in the hub's own folder.
      for (let i = 0; i < 100 && !heard && dir && this.canary === dir; i++) {
        await fs.writeFile(path.join(dir, "canary"), String(i));
        await new Promise((r) => setTimeout(r, 10));
      }
    } finally {
      this.heard = undefined;
    }
    if (!heard) throw new Error("no events");
  }

  /** Once a minute: still the same folder, still delivering, and one more read in case events were dropped. */
  private async audit() {
    if (!this.listeners.size) return;
    try {
      if (await checkoutKey(this.cwd) !== this.key) throw new Error("replaced");
      await this.prove();
      this.reread();
    } catch {
      this.fail();
    }
  }

  private fail() {
    if (this.state === "watching") this.poll();
  }

  /** Watching does not work here: say so in the mark, and have readers look at a bounded rate. */
  private poll() {
    if (this.state === "stopped") return;
    const disturbed = this.drop();
    this.state = "polling";
    this.seq++;
    this.steady = setInterval(() => this.tell(), this.opts.pollMs);
    this.steady.unref();
    this.tell();
    if (disturbed) this.events.disturbed();
  }

  private drop(): boolean {
    const had = this.handles.length > 0;
    for (const handle of this.handles.splice(0)) handle.close();
    clearInterval(this.steady);
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.pending.clear();
    if (this.canary) void fs.rm(this.canary, { recursive: true, force: true }).catch(() => undefined);
    this.canary = "";
    return had;
  }

  /** Git paths carry a leading NUL, which no file name can. */
  private note(name: string | null) {
    if (this.state === "stopped") return;
    if (name !== null && this.irrelevant(name)) return;
    if (name === null || this.pending.size >= MAX_PENDING) this.overflow = true;
    else this.pending.add(name);
    const now = Date.now();
    this.firstEventAt ||= now;
    clearTimeout(this.flushTimer);
    // Quiet first, but a steady writer cannot postpone it for longer than the gap.
    const at = Math.max(Math.min(now + this.opts.quietMs, this.firstEventAt + 5 * this.opts.quietMs), this.notifiedAt + this.opts.gapMs);
    this.flushTimer = setTimeout(() => void this.flush(), at - now);
    this.flushTimer.unref();
  }

  /** Cheap answers that need no Git process: object churn, locks, hub data and known ignored folders. */
  private irrelevant(name: string) {
    if (name.startsWith("\0")) {
      const at = name.slice(1);
      return at.endsWith(".lock") || !/^(HEAD|index|packed-refs|config|info\/exclude|reftable\/.*|refs(\/heads(\/.*)?)?)$/.test(at);
    }
    if (/(^|\/)\.hub(\/|$)/.test(name)) return true;
    for (let i = name.indexOf("/"); i > 0; i = name.indexOf("/", i + 1)) if (this.skip.has(name.slice(0, i + 1))) return true;
    return this.skip.has(name + "/");
  }

  /** Whether an entry has the folder's own name, or had it since the watch began: its last event is that it went. */
  private async hasNamesake() {
    return this.namesake ||= await fs.lstat(path.join(this.cwd, this.own)).then(() => true, () => false);
  }

  private async flush() {
    this.flushTimer = undefined;
    if (this.flushing) {
      this.flushTimer = setTimeout(() => void this.flush(), this.opts.quietMs);
      this.flushTimer.unref();
      return;
    }
    this.flushing = true;
    const names = [...this.pending];
    const overflow = this.overflow;
    this.pending.clear();
    this.overflow = false;
    this.firstEventAt = 0;
    try {
      const itself = names.includes(this.own) && !(await this.hasNamesake());
      if (overflow || await this.matters(itself ? names.filter((name) => name !== this.own) : names)) this.touch();
      // macOS reports this of a folder that was cloned, as before each check (ADR 0081). Nothing in it changed.
      else if (itself) this.reread();
    } catch {
      this.touch();
    } finally {
      this.flushing = false;
    }
  }

  private async matters(names: string[]): Promise<boolean> {
    const refs = names.filter((n) => n.startsWith("\0")).map((n) => n.slice(1));
    const files = names.filter((n) => !n.startsWith("\0"));
    // What is ignored may have changed, so ask again about every folder.
    if (refs.some((r) => r === "index" || r === "config" || r === "info/exclude") || files.some((f) => path.basename(f) === ".gitignore")) this.skip.clear();
    if (refs.some((r) => !r.startsWith("refs"))) return true;
    if (refs.length) {
      // Other threads commit to the same repository all the time. Only this branch and its target count.
      const own = await Promise.all([branchRef(this.gitDir), branchRef(this.commonDir)]);
      if (refs.some((r) => own.some((o) => o && (o === r || o.startsWith(r + "/"))))) return true;
    }
    if (!files.length) return false;
    if (files.length > MAX_CHECKED) {
      // Too many to ask about one by one. Learn the ignored folders from a sample, then decide.
      const { folders } = await ignored(this.cwd, files.filter((_, i) => i % Math.ceil(files.length / MAX_CHECKED) === 0));
      for (const f of folders) this.remember(f);
      const left = files.filter((f) => !this.irrelevant(f));
      return left.length > MAX_CHECKED || (left.length > 0 && this.matters(left));
    }
    const { hidden, folders } = await ignored(this.cwd, files);
    for (const f of folders) this.remember(f);
    // The folder itself also reports an event when its content changes.
    return files.some((f) => !hidden.has(f) && !hidden.has(f + "/"));
  }

  private remember(folder: string) {
    if (this.skip.size >= 512) this.skip.clear();
    this.skip.add(folder);
  }

  /** Readers are behind from this moment. `now` skips the gap, for the hub's own turn ends and actions. */
  touch(now = false) {
    this.happened = true;
    this.reread(now);
  }

  /** Readers look again, only to be sure. */
  reread(now = false) {
    if (this.state === "stopped") return;
    this.seq++;
    const wait = now ? 0 : this.notifiedAt + this.opts.gapMs - Date.now();
    if (wait <= 0) return this.tell();
    if (this.notifyTimer) return;
    this.notifyTimer = setTimeout(() => this.tell(), wait);
    this.notifyTimer.unref();
  }

  private tell() {
    clearTimeout(this.notifyTimer);
    this.notifyTimer = undefined;
    this.notifiedAt = Date.now();
    const reread = !this.happened;
    this.happened = false;
    for (const fn of [...this.listeners]) fn(reread);
  }

  /** `reread`: nothing is known to have happened, the reader only looks to be sure. */
  subscribe(fn: (reread: boolean) => void): () => void {
    this.listeners.add(fn);
    clearTimeout(this.linger);
    return () => {
      if (this.listeners.delete(fn)) this.rest();
    };
  }

  /** With nobody looking, stop after a short while. Each new request starts that while again. */
  rest() {
    clearTimeout(this.linger);
    if (this.listeners.size || this.state === "stopped") return;
    this.linger = setTimeout(() => this.stop(), this.opts.lingerMs);
    this.linger.unref();
  }

  stop() {
    if (this.state === "stopped") return;
    const disturbed = this.drop();
    this.state = "stopped";
    clearTimeout(this.linger);
    clearTimeout(this.notifyTimer);
    this.events.stopped();
    if (disturbed) this.events.disturbed();
  }
}

/** The folder itself, whatever path names it. */
export async function checkoutKey(dir: string): Promise<string> {
  const { dev, ino } = await fs.stat(await fs.realpath(dir), { bigint: true });
  return `${dev}:${ino}`;
}

export class CheckoutWatches {
  private readonly open = new Map<string, CheckoutWatch>();
  private readonly opts: Settings;

  constructor(opts: WatchOptions = {}) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  /** The shared watch of this folder, proven to deliver or openly polling. Null when the folder is gone. */
  async get(cwd: string): Promise<CheckoutWatch | null> {
    let key: string, real: string;
    try {
      [key, real] = await Promise.all([checkoutKey(cwd), fs.realpath(cwd)]);
    } catch {
      return null;
    }
    let watch = this.open.get(key);
    if (!watch) {
      if (this.open.size >= this.opts.limit) [...this.open.values()].find((w) => !w.readers)?.stop();
      const created: CheckoutWatch = new CheckoutWatch(key, real, this.opts, {
        stopped: () => { if (this.open.get(key) === created) this.open.delete(key); },
        disturbed: () => {
          // The shared event stream just restarted: what happened meanwhile elsewhere is unknown.
          setTimeout(() => { for (const w of this.open.values()) if (w !== created) w.reread(); }, 60).unref();
        }
      });
      const room = this.open.size < this.opts.limit;
      this.open.set(key, created);
      watch = created.start(room);
    }
    await watch.ready;
    watch.rest();
    return watch;
  }

  /** The hub itself changed this folder or its saved history. */
  async touch(cwd: string): Promise<void> {
    const key = await checkoutKey(cwd).catch(() => null);
    if (key) this.open.get(key)?.touch(true);
  }

  stats() {
    const all = [...this.open.values()];
    return { open: all.length, watching: all.filter((w) => w.mode === "watching").length, readers: all.reduce((n, w) => n + w.readers, 0) };
  }

  close() {
    for (const watch of [...this.open.values()]) watch.stop();
  }
}
