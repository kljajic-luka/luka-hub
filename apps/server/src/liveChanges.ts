import type { ChangeHistory, Publication, PublishOptions } from "./changeHistory.js";
import type { CheckoutWatch, CheckoutWatches, Mark } from "./checkoutWatch.js";
import type { Reviews, Selection } from "./uncommitted.js";

/**
 * The latest publication of every comparison somebody looks at (ADR 0058, slice 4). Every tab and
 * device asks here. While the checkout's watch says nothing moved, they all get the same capture.
 */
interface Kept {
  mark: Mark;
  version: number;
  publication: Publication;
}
const ids = (p: Publication) => [...new Set(
  [p.uncommitted?.id, p.thread?.view?.id, p.thread?.preview?.id, p.last?.view?.id, p.branch?.view?.id].filter((id): id is string => Boolean(id)))];

export class LiveChanges {
  private readonly kept = new Map<string, Kept>();
  private readonly running = new Map<string, { mark: Mark; version: number; result: Promise<{ publication: Publication; mark: Mark }> }>();
  /** Captures asked for and answers served without one, for the probes and tests. */
  readonly counts = { captured: 0, reused: 0 };

  constructor(private readonly deps: { history: ChangeHistory; reviews: Reviews; watches: CheckoutWatches }) {}

  async publish(s: Selection, opts: PublishOptions, fresh = false): Promise<{ publication: Publication; mark: Mark }> {
    const { history, reviews, watches } = this.deps;
    const key = JSON.stringify([s.workspaceId, s.threadId, s.cwd, s.branch, opts.branch ?? null, opts.legacy, opts.unavailable ?? null]);
    const watch = opts.unavailable ? null : await watches.get(s.cwd);
    if (fresh) watch?.touch(true);
    const mark = watch?.mark() ?? null;
    const version = history.version(s.threadId);
    if (mark) {
      const kept = this.kept.get(key);
      if (kept?.mark === mark && kept.version === version && reviews.renew(ids(kept.publication))) {
        this.counts.reused++;
        return kept;
      }
      const current = this.running.get(key);
      if (current?.mark === mark && current.version === version) {
        this.counts.reused++;
        return current.result;
      }
    }
    const result = this.capture(s, opts, key, watch);
    const entry = { mark, version, result };
    this.running.set(key, entry);
    try {
      return await result;
    } finally {
      if (this.running.get(key) === entry) this.running.delete(key);
    }
  }

  private async capture(s: Selection, opts: PublishOptions, key: string, watch: CheckoutWatch | null) {
    const { history } = this.deps;
    this.counts.captured++;
    // Read before the files are: whatever moves during the capture makes this answer old at once.
    let mark = watch?.mark() ?? null;
    let version = history.version(s.threadId);
    const publication = await history.publish(s, { ...opts, onStart: () => {
      mark = watch?.mark() ?? null;
      version = history.version(s.threadId);
    } });
    if (mark && !publication.error) {
      this.kept.delete(key);
      this.kept.set(key, { mark, version, publication });
      if (this.kept.size > 32) this.kept.delete(this.kept.keys().next().value!);
    } else this.kept.delete(key);
    return { publication, mark };
  }
}
