import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs/promises";

/**
 * One writer per checkout (ADR 0058, slice 3). Every Hub entry point that lets something edit a
 * folder takes that folder's turn first, so a captured start and end belong to exactly one run.
 * The key is the folder itself (device and inode of its real path), not the thread or the path
 * string, so two routes to one folder wait for each other and separate worktrees never do.
 * The queue lives in memory: a restart ends every run, so it also ends every turn here.
 */
export interface Writer {
  label: string;
  threadId?: string | null;
}
export interface WaitOptions {
  signal?: AbortSignal;
  /** Called once, only when the folder is busy. */
  onWait?: (holder: Writer) => void;
}
interface Waiting {
  writer: Writer;
  start: () => void;
}

export class WriterBusy extends Error {
  readonly status = 409;
  constructor(readonly holder: Writer) {
    super(`${holder.label} is editing this folder. Try again when it finishes.`);
  }
}

export class WriterQueue {
  private readonly holders = new Map<string, Writer>();
  private readonly queues = new Map<string, Waiting[]>();
  private readonly held = new AsyncLocalStorage<ReadonlyMap<string, { active: boolean }>>();

  async key(dir: string): Promise<string> {
    const real = await fs.realpath(dir);
    const { dev, ino } = await fs.stat(real, { bigint: true });
    return `${dev}:${ino}`;
  }

  /** Who is editing this folder now, for an honest explanation. */
  async holder(dir: string): Promise<Writer | null> {
    const key = await this.key(dir).catch(() => null);
    return key ? this.holders.get(key) ?? null : null;
  }

  /**
   * Wait for the folder, then hold it until the returned release is called. Calling it twice is
   * safe. An aborted wait leaves the queue and rejects with the signal's reason.
   */
  async acquire(dir: string, writer: Writer, opts: WaitOptions = {}): Promise<() => void> {
    return this.take(await this.key(dir), writer, opts);
  }

  private async take(key: string, writer: Writer, opts: WaitOptions): Promise<() => void> {
    opts.signal?.throwIfAborted();
    const holder = this.holders.get(key);
    if (!holder) this.holders.set(key, writer);
    else {
      opts.onWait?.(holder);
      await new Promise<void>((resolve, reject) => {
        const queue = this.queues.get(key) ?? [];
        this.queues.set(key, queue);
        const entry: Waiting = { writer, start: () => { opts.signal?.removeEventListener("abort", abort); resolve(); } };
        const abort = () => {
          queue.splice(queue.indexOf(entry), 1);
          reject(opts.signal!.reason);
        };
        opts.signal?.addEventListener("abort", abort, { once: true });
        queue.push(entry);
      });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.queues.get(key)?.shift();
      // Hand over without a gap, so nobody slips in between two writers.
      if (next) {
        this.holders.set(key, next.writer);
        next.start();
      } else {
        this.holders.delete(key);
        this.queues.delete(key);
      }
    };
  }

  private inside(key: string) { return this.held.getStore()?.get(key)?.active === true; }

  private async hold<T>(key: string, writer: Writer, fn: () => Promise<T>, opts: WaitOptions): Promise<T> {
    if (this.inside(key)) return fn();
    const release = await this.take(key, writer, opts);
    // Work left running in the background after fn settles no longer counts as the holder.
    const turn = { active: true };
    try {
      return await this.held.run(new Map([...(this.held.getStore() ?? []), [key, turn]]), fn);
    } finally {
      turn.active = false;
      release();
    }
  }

  /** Hold the folder for one piece of work. Work the holder itself starts there does not wait. */
  async run<T>(dir: string, writer: Writer, fn: () => Promise<T>, opts: WaitOptions = {}): Promise<T> {
    return this.hold(await this.key(dir), writer, fn, opts);
  }

  /** A short action a person is waiting on: explain the current writer instead of queueing. */
  async now<T>(dir: string, writer: Writer, fn: () => Promise<T>): Promise<T> {
    const key = await this.key(dir);
    const holder = this.holders.get(key);
    if (holder && !this.inside(key)) throw new WriterBusy(holder);
    return this.hold(key, writer, fn, {});
  }
}
