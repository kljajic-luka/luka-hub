import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { CheckoutWatch, CheckoutWatches } from "./checkoutWatch.js";

/**
 * The idle half of `git_dirty` (ADR 0058, slice 4). A run already reports its edits on its own
 * stream. This one covers everything else that changes a visible folder, in the same format:
 * `hello` once with the current mark, then `git_dirty` with each new one.
 */
export interface ChangesStreamOptions {
  watches: CheckoutWatches;
  heartbeatMs: number;
  /** The folder this page shows right now. Asked again whenever the thread may have moved. */
  folder: () => Promise<string | null>;
  onThread: (fn: () => void) => () => void;
}

export function streamChanges(c: Context, opts: ChangesStreamOptions) {
  return streamSSE(c, async (stream) => {
    let closed = false;
    let writing: Promise<unknown> = Promise.resolve();
    let queued = 0;
    const write = (event: string, data: unknown) => {
      // A reader that stopped reading gets nothing more. Its own watchdog brings it back.
      if (closed || queued >= 32) return;
      queued++;
      writing = writing.then(() => stream.writeSSE({ event, data: JSON.stringify(data) })).catch(() => undefined).finally(() => { queued--; });
    };
    let watch: CheckoutWatch | null = null;
    let stop = () => {};
    const mark = () => watch?.mark() ?? null;
    /** Whether this page's folder is another one than a moment ago: a thread can get or lose its worktree. */
    const follow = async () => {
      const cwd = await opts.folder().catch(() => null);
      const next = cwd ? await opts.watches.get(cwd) : null;
      if (closed || next === watch) return false;
      stop();
      watch = next;
      stop = next?.subscribe(() => write("git_dirty", { mark: next.mark() })) ?? (() => {});
      return true;
    };
    let looking: Promise<unknown> = Promise.resolve();
    const look = () => {
      looking = looking.then(async () => {
        if (!closed && await follow()) write("git_dirty", { mark: mark() });
      });
    };

    const aborted = new Promise<void>((resolve) => stream.onAbort(() => { closed = true; resolve(); }));
    await follow();
    write("hello", { mark: mark() });
    const off = opts.onThread(look);
    const heartbeat = setInterval(() => { write("ping", {}); look(); }, opts.heartbeatMs);
    await aborted;
    clearInterval(heartbeat);
    off();
    stop();
  });
}
