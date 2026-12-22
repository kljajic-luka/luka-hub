import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { CheckoutWatch, CheckoutWatches } from "./checkoutWatch.js";

/**
 * The idle half of `git_dirty` (ADR 0058, slice 4). A run already reports its edits on its own
 * stream. This one covers everything else that changes a visible folder, in the same format:
 * `hello` once with the current mark, then `git_dirty` with each new one, and `reread` in it when
 * the watch only looks again to be sure, as it does once a minute. It also says when the
 * hub's own check of the thread moved, because that can start on another device.
 */
export interface ChangesStreamOptions {
  watches: CheckoutWatches;
  heartbeatMs: number;
  /** The folder this page shows right now. Asked again whenever the thread may have moved. */
  folder: () => Promise<string | null>;
  onThread: (fn: () => void) => () => void;
  /** Which moment of the thread's proof state is the newest (ADR 0081), and when that may have moved. */
  proof: { mark: () => string | null; onMove: (fn: () => void) => () => void };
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
      stop = next?.subscribe((reread) => write("git_dirty", { mark: next.mark(), ...(reread ? { reread } : {}) })) ?? (() => {});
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
    let told = opts.proof.mark();
    const proof = () => { const now = opts.proof.mark(); return now ? { proof: now } : {}; };
    write("hello", { mark: mark(), ...proof() });
    const off = opts.onThread(look);
    const offProof = opts.proof.onMove(() => {
      const now = opts.proof.mark();
      if (now !== told) write("proof", { proof: (told = now) });
    });
    // It says the mark again, so an event that got lost costs one heartbeat at most.
    const heartbeat = setInterval(() => { write("ping", proof()); look(); }, opts.heartbeatMs);
    await aborted;
    clearInterval(heartbeat);
    off();
    offProof();
    stop();
  });
}
