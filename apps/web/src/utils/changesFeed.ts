import type { ChangesAnswer, ChangesMark } from "../api.ts";
import type { ChangesPublication, ComparisonView, ReviewRow } from "../types.ts";

/**
 * What one page knows about one folder's changes (ADR 0058, slice 4). It asks with plain requests
 * and takes a publication whole or not at all. While someone reads, the shown publication stays
 * exactly as it is and the newest complete one waits for "Updates available".
 */
export interface Shown {
  changes: ChangesPublication | null;
  error?: string;
}
export interface FeedState extends Shown {
  /** A newer publication with different content is ready. */
  pending: boolean;
  /** Grows when the newest publication, shown or held back, has other files in it. 0: none is here. */
  files: number;
  /** The hub said that the folder moved, and what it holds now is not here yet. */
  moving: boolean;
  /** Grows with each answer about a newer moment, also when Git sees the same files in it. */
  reads: number;
  /** The events broke off and nothing was read since, so nobody knows whether the folder moved. */
  lost: boolean;
  /** Why the newest state is not known, while an older one stays on screen for the reader. */
  behind?: string;
}
export interface FeedOptions {
  fetch: (q: { branch: boolean; fresh: boolean; etag: string | null }, signal: AbortSignal) => Promise<ChangesAnswer>;
  /** Throws when an answer does not belong here or does not add up. */
  check: (changes: ChangesPublication) => void;
  onChange: (state: FeedState) => void;
  visible: () => boolean;
  online: () => boolean;
}

/** Triggers this close together mean one thing happened: the page came back. */
const TOGETHER_MS = 1000;
/** Captures can lose to a writer this many times in a row before the page says so. */
const RACES = 3;
const RACE_MS = 400;
/** A request older than this is a dead connection, not a slow capture. */
const DEADLINE_MS = 20_000;

const captures = (p: ChangesPublication | null) => (p
  ? [p.uncommitted?.id, p.thread?.view?.id, p.thread?.preview?.id, p.last?.view?.id, p.branch?.view?.id] : [])
  .filter((id): id is string => Boolean(id));
const rows = (files?: readonly ReviewRow[]) => files?.map((f) => [f.path, f.bodyKey, f.additions, f.deletions]);
const compared = (v?: ComparisonView | null) => v && [rows(v.files), v.totalAdditions, v.totalDeletions];

/** Two publications that would draw the same badge, rows, notes and bodies in every scope. */
export function sameContent(a: ChangesPublication, b: ChangesPublication): boolean {
  // Branch is only computed while someone looks at it, so its absence is not a difference.
  const both = Boolean(a.branch && b.branch);
  const key = (p: ChangesPublication) => {
    const { uncommitted: u, thread: t, last: l } = p;
    const r = both ? p.branch : null;
    return JSON.stringify([p.folder, p.error,
      u && [u.checkout, u.branch, u.head, rows(u.files), rows(u.staged), rows(u.work), u.totalAdditions, u.totalDeletions],
      t && [t.state, t.reason, t.since, compared(t.view), compared(t.preview)],
      l && [l.state, l.reason, l.runId, l.status, l.moved, l.interrupted, compared(l.view)],
      r && [r.state, r.reason, r.target, compared(r.view)]]);
  };
  return key(a) === key(b);
}

/** `epoch:number`. Another epoch means another watch, so nothing is known about the time between. */
function behindMark(have: ChangesMark, seen: ChangesMark): boolean {
  if (!have || !seen) return true;
  const [epoch, n] = have.split(":");
  const [other, m] = seen.split(":");
  return epoch !== other || Number(n) < Number(m);
}

export class ChangesFeed {
  private shown: Shown = { changes: null };
  private newest: Shown = { changes: null };
  private mark: ChangesMark = null;
  private etag: string | null = null;
  private wanted: ChangesMark | undefined;
  private serial = 0;
  private latest: Promise<void> = Promise.resolve();
  private current: { controller: AbortController; startedAt: number; deadline: ReturnType<typeof setTimeout>; explicit: boolean } | undefined;
  private lastStart = -Infinity;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private races = 0;
  private reading = false;
  private pending = false;
  private moving = false;
  private files = 0;
  private reads = 0;
  private streaming = false;
  /** The last request from before the events broke off. */
  private brokeAt: number | undefined;
  private stopped = false;
  private branch = false;
  private adopting = 0;
  /** Loads what the open rows need, so counts and lines change in the same frame. */
  prepare: ((next: ChangesPublication) => Promise<unknown> | undefined) | undefined;
  /** Requests started, for the tests and probes. */
  requests = 0;

  constructor(private readonly opts: FeedOptions) {}

  state(): FeedState {
    const error = this.pending || this.reading ? this.shown.error : this.newest.error;
    return {
      changes: this.shown.changes, ...(error ? { error } : {}), pending: this.pending, files: this.files,
      moving: this.moving, reads: this.reads, lost: this.brokeAt !== undefined,
      ...(this.newest.error && this.newest.error !== error ? { behind: this.newest.error } : {})
    };
  }

  /** The captures this page still needs: what it shows, and what "Updates available" would show. */
  ids(): string[] { return [...new Set([...captures(this.shown.changes), ...captures(this.newest.changes)])].sort(); }

  /** The hub no longer has some of them. Only the newest can be read again, so only those matter. */
  gone(missing: string[]) {
    if (!captures(this.newest.changes).some((id) => missing.includes(id))) return;
    this.etag = null;
    if (!this.current) void this.request();
  }

  setBranch(on: boolean) {
    if (this.branch === on) return;
    this.branch = on;
    // Asking for a comparison the held publication never had is asking for a newer one.
    if (on && !this.shown.changes?.branch) void this.request({ explicit: true });
  }

  /** Coming back, going online, reconnecting: several of these at once are one request. */
  wake() {
    if (this.stopped || !this.opts.visible()) return;
    const now = Date.now();
    if (this.current && now - this.current.startedAt < TOGETHER_MS) return;
    if (!this.current && now - this.lastStart < TOGETHER_MS) return;
    void this.request();
  }

  /** Whether events arrive. A page that just opened has not lost any. */
  live(on: boolean) {
    if (this.stopped || on === this.streaming) return;
    this.streaming = on;
    this.brokeAt = on ? undefined : this.serial;
    this.emit();
  }

  /** While no events arrive, the page asks. One still out keeps its deadline, or a hub that hangs never shows. */
  ask() {
    if (!this.streaming && !this.current) this.wake();
  }

  /**
   * The folder moved to this mark. A null mark means the hub is polling, so always look. A reread
   * is the hub looking once more without having seen anything: worth a request, not a change.
   */
  dirty(mark: ChangesMark, reread = false) {
    if (this.stopped) return;
    if (!reread && !this.moving && behindMark(this.mark, mark)) {
      this.moving = true;
      this.emit();
    }
    if (this.current) this.wanted = mark;
    else if (behindMark(this.mark, mark)) void this.request();
  }

  /** The stream is up. Only what happened before it, and is not already here, needs a request. */
  hello(mark: ChangesMark) {
    if (mark) this.dirty(mark);
    else this.wake();
  }

  /** An explicit reload or the end of the reader's own action: a fresh capture, shown at once. */
  reload(): Promise<void> {
    return this.request({ explicit: true, fresh: true });
  }

  private request(how: { explicit?: boolean; fresh?: boolean } = {}): Promise<void> {
    return (this.latest = this.run(how));
  }

  private async run({ explicit = false, fresh = false }: { explicit?: boolean; fresh?: boolean }): Promise<void> {
    if (this.stopped) return;
    const ticket = ++this.serial;
    const inherited = explicit || (this.current?.explicit ?? false);
    this.end();
    const controller = new AbortController();
    this.current = {
      controller, startedAt: Date.now(), explicit: inherited,
      deadline: setTimeout(() => controller.abort(new Error("The hub did not answer.")), DEADLINE_MS)
    };
    this.lastStart = Date.now();
    this.wanted = undefined;
    this.requests++;
    const branch = this.branch;
    try {
      const answer = await this.opts.fetch({ branch, fresh, etag: this.etag }, controller.signal);
      if (ticket !== this.serial) return this.latest;
      const changes = answer.changes ?? this.newest.changes;
      if (!changes) throw new Error("Changes unavailable");
      if (answer.changes) this.opts.check(answer.changes);
      if (!this.streaming || behindMark(this.mark, answer.mark)) this.reads++;
      if (this.brokeAt !== undefined && ticket > this.brokeAt) this.brokeAt = undefined;
      this.mark = answer.mark;
      this.etag = answer.etag;
      if (changes.raced && this.newest.changes?.uncommitted) {
        // A writer moved the files under the capture. The last complete list stays, and says it is
        // old once the writer keeps going. An empty page would be the one wrong answer.
        this.end();
        this.etag = null;
        if (++this.races >= RACES) {
          this.newest = { changes: this.newest.changes, error: "Files keep changing. Showing the last complete version." };
          if (!this.reading && !this.pending) this.shown = this.newest;
          this.emit();
        }
        clearTimeout(this.retry);
        this.retry = setTimeout(() => { if (this.opts.visible()) void this.request({ explicit: inherited }); }, this.races < RACES ? RACE_MS : 2000);
        return;
      }
      this.races = 0;
      if (!changes.error) {
        this.failures = 0;
        clearTimeout(this.retry);
      }
      this.end();
      this.moving &&= this.wanted !== undefined && behindMark(this.mark, this.wanted);
      await this.arrive({ changes }, inherited);
      // A capture that lost a race with a writer says so. Nothing else may come to correct it.
      if (changes.error) this.again();
    } catch (error) {
      if (ticket !== this.serial) return this.stopped ? undefined : this.latest;
      this.end();
      const late = controller.signal.aborted ? (controller.signal.reason as Error | undefined)?.message : undefined;
      const message = !this.opts.online() ? "Offline" : late ?? (error instanceof Error ? error.message : "Changes unavailable");
      this.mark = null;
      this.etag = null;
      this.newest = { changes: this.newest.changes, error: message };
      if (!this.shown.changes || inherited) this.shown = { changes: this.shown.changes, error: message };
      this.emit();
      this.again();
    }
    if (ticket !== this.serial) return;
    const wanted = this.wanted;
    this.wanted = undefined;
    if (wanted !== undefined && behindMark(this.mark, wanted)) void this.request();
  }

  private end() {
    if (!this.current) return;
    clearTimeout(this.current.deadline);
    this.current.controller.abort();
    this.current = undefined;
  }

  private again() {
    clearTimeout(this.retry);
    this.failures++;
    this.retry = setTimeout(() => this.wake(), Math.min(30_000, 1000 * 2 ** Math.min(this.failures, 5)));
  }

  private async arrive(next: Shown & { changes: ChangesPublication }, explicit: boolean) {
    const old = this.newest.changes;
    // A slower answer from the same hub process never replaces a newer one.
    if (old?.generation === next.changes.generation && old.revision > next.changes.revision) {
      next = { changes: old };
      this.etag = null;
    }
    if (!old || !sameContent(old, next.changes)) this.files++;
    this.newest = next;
    const held = this.shown.changes;
    if (held && !explicit && (this.reading || this.pending)) {
      const same = sameContent(held, next.changes);
      // The same content under fresh captures is taken quietly: every line stays readable.
      if (same) this.shown = next;
      this.pending = !same;
      return this.emit();
    }
    await this.adopt();
  }

  /** "Updates available": the newest complete publication, with the lines its open rows need. */
  accept(): Promise<void> { return this.adopt(); }

  private async adopt() {
    const turn = ++this.adopting;
    const next = this.newest;
    const waiting = next.changes && this.shown.changes ? this.prepare?.(next.changes) : undefined;
    if (waiting) {
      await waiting.catch(() => undefined);
      if (turn !== this.adopting || this.stopped) return;
    }
    this.shown = this.newest;
    this.pending = false;
    this.emit();
  }

  /** Reading starts holding what is shown. It ends by taking the update, or by closing the review. */
  setReading(on: boolean) {
    this.reading = on;
  }

  /** The review closed: the badge goes back to the newest state. */
  release() {
    this.reading = false;
    this.adopting++;
    if (this.stopped || (!this.pending && this.shown === this.newest)) return;
    this.shown = this.newest;
    this.pending = false;
    this.emit();
  }

  private emit() {
    if (!this.stopped) this.opts.onChange(this.state());
  }

  stop() {
    this.stopped = true;
    this.serial++;
    this.end();
    clearTimeout(this.retry);
  }
}
