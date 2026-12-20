import type { DatabaseSync } from "node:sqlite";
import type { FileChangeSummary } from "@luka-ai-hub/core";
import { GitError } from "./git.js";
import {
  generation, nextRevision, unread, type Baseline, type Comparison, type Frozen, type Reviews, type Selection
} from "./uncommitted.js";

/**
 * Thread and turn history (ADR 0058, slice 3). A thread keeps at most four private captures:
 * its start, its latest trusted revision, its last completed turn and a turn in flight. Nothing
 * here is inferred from agent events, and an uncertain boundary is reported, never guessed.
 */
export const CHANGE_HISTORY_SCHEMA = `
  CREATE TABLE IF NOT EXISTS change_history (
    thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
    state_json TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
  ) STRICT;
`;

export const ARCHIVE_RETENTION_MS = 7 * 24 * 60 * 60_000;
export const LEGACY_REASON = "Changes weren't tracked from the start of this thread. Track from now to see future edits here.";

interface Saved {
  dir: string;
  bytes: number;
  at: number;
}
type SavedStart = Saved & Omit<Baseline, "known">;
export type TurnStatus = "completed" | "cancelled" | "error";
export interface HistoryState {
  start?: SavedStart;
  /** Why there is no start. Only Track from now replaces it. */
  missing?: { code: "legacy" | "failed" | "expired"; reason: string };
  /** Track from now, asked for while no checkout exists: the next editing turn starts it. */
  armed?: boolean;
  /** Commits this checkout is known to have made or started from. */
  known: string[];
  /** The newest capture whose commits are trusted. Absent until one exists after the start. */
  latest?: Saved;
  last?: { runId: string; startedAt: number; at: number; status: TurnStatus; capture?: Saved; reason?: string; moved?: boolean };
  turn?: { runId: string; at: number; capture?: SavedStart; reason?: string };
  /** A turn the hub could not see the end of, because it stopped or restarted. */
  interrupted?: { runId: string; at: number };
}

export class ChangeHistoryStore {
  constructor(private readonly db: DatabaseSync, private readonly write: <T>(fn: () => T) => T) {}

  get(threadId: string): HistoryState | null {
    const row = this.db.prepare(`SELECT state_json FROM change_history WHERE thread_id = ?`).get(threadId) as { state_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.state_json) as HistoryState;
    } catch {
      return { known: [], missing: { code: "failed", reason: "The saved history of this thread is unreadable." } };
    }
  }

  /** False when the thread was deleted meanwhile. */
  put(threadId: string, state: HistoryState): boolean {
    return this.write(() => Number(this.db.prepare(`
      INSERT INTO change_history (thread_id, state_json, updated_at_ms)
      SELECT id, ?, ? FROM threads WHERE id = ?
      ON CONFLICT(thread_id) DO UPDATE SET state_json = excluded.state_json, updated_at_ms = excluded.updated_at_ms
    `).run(JSON.stringify(state), Date.now(), threadId).changes) > 0);
  }

  remove(threadId: string) {
    this.write(() => this.db.prepare(`DELETE FROM change_history WHERE thread_id = ?`).run(threadId));
  }

  all(): { threadId: string; archivedAt: string | null }[] {
    return this.db.prepare(`
      SELECT h.thread_id AS threadId, t.archived_at AS archivedAt FROM change_history h JOIN threads t ON t.id = h.thread_id
    `).all() as { threadId: string; archivedAt: string | null }[];
  }
}

export interface ComparisonView {
  id: string;
  capturedAt: number;
  files: Comparison["files"];
  totalAdditions: number;
  totalDeletions: number;
}
export interface ThreadScope {
  state: "ready" | "none" | "legacy" | "failed" | "expired" | "armed" | "moved" | "replaced" | "stale";
  reason?: string;
  since?: number;
  view: ComparisonView | null;
  /** What This thread would show if the uncertain movement were accepted. */
  preview?: ComparisonView | null;
}
export interface TurnScope {
  state: "ready" | "none" | "unavailable";
  reason?: string;
  runId?: string;
  status?: TurnStatus;
  startedAt?: number;
  endedAt?: number;
  moved?: boolean;
  interrupted?: boolean;
  view: ComparisonView | null;
}
export interface BranchScope {
  state: "ready" | "unavailable";
  reason?: string;
  target?: string;
  base?: string;
  view: ComparisonView | null;
}
/** What a finished turn's message remembers about its evidence. */
export interface TurnReview {
  runId: string;
  status: TurnStatus;
  endedAt: number;
  reason?: string;
}

const dirs = (state: HistoryState | null) => new Set(
  [state?.start, state?.latest, state?.last?.capture, state?.turn?.capture].flatMap(c => c ? [c.dir] : []));
/** `freeze.py` says this when a writer moved the files under it. Only another try can help. */
const RACED = "Checkout changed during capture. Retry.";
const message = (error: unknown) => error instanceof GitError ? error.message : "Could not capture this checkout.";
const view = (id: string, capturedAt: number, c: Comparison | undefined): ComparisonView => ({
  id, capturedAt, files: c?.files ?? [], totalAdditions: c?.totalAdditions ?? 0, totalDeletions: c?.totalDeletions ?? 0
});
const start = (dir: string, f: Frozen, at: number): SavedStart => ({
  dir, at, bytes: f.allocated, head: f.head, checkout: f.checkout, manifest: f.manifest!, log: f.log ?? 0
});
const trusted = (c: Comparison | undefined) => Boolean(c && !c.error && !c.moved && !c.replaced);
/** The start head stays first, so a bounded list never forgets where the thread began. */
const remember = (known: string[], { head, scopes }: Frozen) => {
  // A synced head needs its incoming base on every read. Never trust it against the original start.
  if (scopes.thread?.base || known.includes(head)) return known;
  return known.length < 256 ? [...known, head] : [known[0], ...known.slice(2), head];
};

export interface HistoryOptions {
  store: ChangeHistoryStore;
  reviews: Reviews;
  now?: () => number;
  /** A thread's saved history changed outside a publication: a turn began or ended, or a fresh start. */
  onChange?: (threadId: string) => void;
}

export class ChangeHistory {
  private readonly store: ChangeHistoryStore;
  private readonly reviews: Reviews;
  private readonly now: () => number;
  private readonly published = new Map<string, { key: string; revision: number }>();
  private readonly active = new Map<string, Promise<void>>();
  private readonly capturing = new Map<string, Promise<unknown>>();
  private readonly versions = new Map<string, number>();
  private readonly onChange?: (threadId: string) => void;
  private readonly trailing = new Map<string, { next: { s: Selection; opts: PublishOptions }; result: Promise<Publication> }>();

  constructor(opts: HistoryOptions) {
    this.store = opts.store;
    this.reviews = opts.reviews;
    this.now = opts.now ?? Date.now;
    this.onChange = opts.onChange;
  }

  /** Moves whenever saved history changes outside a publication, so a kept publication knows it is old. */
  version(threadId: string | null): number { return threadId ? this.versions.get(threadId) ?? 0 : 0; }

  private changed(threadId: string) {
    this.versions.set(threadId, this.version(threadId) + 1);
    this.onChange?.(threadId);
  }

  /** One capture at a time per checkout, whoever asks (ADR 0058, slice 4). */
  private async alone<T>(cwd: string, work: () => Promise<T>): Promise<T> {
    const before = this.capturing.get(cwd);
    const result = (before ?? Promise.resolve()).then(work);
    const settled = result.catch(() => undefined);
    this.capturing.set(cwd, settled);
    void settled.then(() => { if (this.capturing.get(cwd) === settled) this.capturing.delete(cwd); });
    return result;
  }

  /** The captures every saved thread still needs, for the review service to keep at startup. */
  static pins(store: ChangeHistoryStore): Map<string, number> {
    const pins = new Map<string, number>();
    for (const { threadId } of store.all()) {
      const state = store.get(threadId);
      for (const c of [state?.start, state?.latest, state?.last?.capture]) if (c) pins.set(c.dir, c.bytes);
    }
    return pins;
  }

  /** Reconcile after a restart: end turns nobody will finish, and say which captures are gone. */
  async recover(signal?: AbortSignal): Promise<void> {
    await this.reviews.settled();
    if (signal?.aborted) return;
    for (const { threadId } of this.store.all()) {
      if (signal?.aborted) return;
      const state = this.store.get(threadId);
      if (!state) continue;
      const next: HistoryState = { ...state };
      if (next.turn) {
        next.interrupted = { runId: next.turn.runId, at: next.turn.at };
        delete next.turn;
      }
      if (next.start && !this.reviews.has(next.start.dir)) {
        delete next.start;
        next.missing = { code: "failed", reason: "The saved start of this thread is no longer readable." };
      }
      if (next.latest && !this.reviews.has(next.latest.dir)) delete next.latest;
      if (next.last?.capture && !this.reviews.has(next.last.capture.dir)) {
        const { capture: _gone, ...last } = next.last;
        next.last = { ...last, reason: "The saved copy of the last turn is no longer readable." };
      }
      if (JSON.stringify(next) !== JSON.stringify(state)) await this.save(threadId, next, true);
    }
    if (signal?.aborted) return;
    await this.sweep(signal);
  }

  /** Archived copies expire after seven days. A turn in flight keeps its thread. */
  async sweep(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;
    for (const { threadId, archivedAt } of this.store.all()) {
      if (signal?.aborted) return;
      if (!archivedAt || this.now() - Date.parse(archivedAt) < ARCHIVE_RETENTION_MS) continue;
      const state = this.store.get(threadId);
      if (!state || state.turn || !dirs(state).size) continue;
      const reason = "Saved history expires seven days after a thread is archived.";
      await this.save(threadId, {
        known: [],
        missing: state.missing ?? { code: "expired", reason },
        ...(state.last ? { last: { ...state.last, capture: undefined, reason: state.last.reason ?? reason } } : {})
      }, true);
    }
    if (signal?.aborted) return;
    await this.reviews.collect();
  }

  /** A deleted or moved thread gives up its captures at once. */
  async forget(threadId: string, state = this.store.get(threadId)): Promise<void> {
    this.store.remove(threadId);
    this.versions.delete(threadId);
    for (const dir of dirs(state)) await this.reviews.unpin(dir);
  }

  state(threadId: string) { return this.store.get(threadId); }

  /** Save, then release what nothing refers to. False when the thread is gone: its captures go too. */
  private async save(threadId: string, next: HistoryState, outside = false): Promise<boolean> {
    const before = dirs(this.store.get(threadId));
    const kept = dirs(next);
    const ok = this.store.put(threadId, next);
    for (const dir of before) if (!ok || !kept.has(dir)) await this.reviews.unpin(dir);
    if (!ok) for (const dir of kept) await this.reviews.unpin(dir);
    if (outside) this.changed(threadId);
    return ok;
  }

  private baseline(state: HistoryState | null): Baseline | undefined {
    return state?.start && { ...state.start, known: state.known };
  }

  /** The checkout exactly as it is before a run edits it. Never throws: a run matters more. */
  async begin(s: Selection, runId: string, legacy: boolean): Promise<void> {
    const threadId = s.threadId!;
    const at = this.now();
    let captured: { dir: string; frozen: Frozen } | undefined;
    let reason: string | undefined;
    try {
      const before = this.store.get(threadId);
      captured = await this.reviews.boundary(s, { thread: this.baseline(before), latest: before?.latest });
      if (!(await this.reviews.pin(captured.dir, captured.frozen))) throw new GitError(507, "Private history is full. Archive or delete old threads to make room.");
    } catch (error) {
      reason = message(error);
      if (captured) await this.reviews.discard(captured.dir);
      captured = undefined;
    }
    const state: HistoryState = this.store.get(threadId) ??
      { known: [], ...(legacy ? { missing: { code: "legacy" as const, reason: LEGACY_REASON } } : {}) };
    const next: HistoryState = { ...state, turn: { runId, at, ...(reason ? { reason } : {}) } };
    if (captured) {
      const { dir, frozen } = captured;
      const saved = start(dir, frozen, at);
      next.turn!.capture = saved;
      this.reviews.rebind(s, frozen.checkout);
      if (!next.start && (!next.missing || next.armed)) {
        Object.assign(next, { start: saved, known: [frozen.head], latest: undefined, missing: undefined, armed: undefined });
      } else if (next.start && trusted(frozen.scopes.thread)) {
        next.latest = { dir, at, bytes: frozen.allocated };
        next.known = remember(next.known, frozen);
      }
    } else if (!next.start && !next.missing) {
      next.missing = { code: "failed", reason: reason! };
    }
    await this.save(threadId, next, true);
  }

  /** The frozen end of the run, whatever way it ended. Never throws. */
  async finish(s: Selection, runId: string, status: TurnStatus): Promise<{ review: TurnReview; files?: FileChangeSummary[]; branch?: string }> {
    const threadId = s.threadId!;
    const before = this.store.get(threadId);
    const turn = before?.turn;
    const at = this.now();
    const ended = { runId, status, startedAt: turn?.at ?? at, at };
    const review: TurnReview = { runId, status, endedAt: at };
    if (!turn || turn.runId !== runId) return { review: { ...review, reason: "The start of this turn was not captured." } };
    let captured: { dir: string; frozen: Frozen } | undefined;
    let reason = turn.capture ? undefined : turn.reason ?? "The start of this turn was not captured.";
    try {
      captured = await this.reviews.boundary(s, {
        thread: this.baseline(before), latest: before?.latest,
        ...(turn.capture ? { turn: { ...turn.capture, known: [turn.capture.head] } } : {})
      });
      reason ??= captured.frozen.scopes.turn?.error ??
        (captured.frozen.scopes.turn?.replaced ? "The folder was replaced during this turn." : undefined);
      if (!(await this.reviews.pin(captured.dir, captured.frozen))) throw new GitError(507, "Private history is full. Archive or delete old threads to make room.");
    } catch (error) {
      reason ??= message(error);
      if (captured) await this.reviews.discard(captured.dir);
      captured = undefined;
    }
    const state = this.store.get(threadId);
    if (!state) {
      if (captured) await this.reviews.unpin(captured.dir);
      return { review: { ...review, reason: "This thread was deleted." } };
    }
    const next: HistoryState = { ...state };
    delete next.turn;
    delete next.interrupted;
    const scope = captured?.frozen.scopes.turn;
    const saved = captured && { dir: captured.dir, at, bytes: captured.frozen.allocated };
    next.last = { ...ended, ...(reason ? { reason } : { capture: saved, ...(scope?.moved ? { moved: true } : {}) }) };
    if (captured && next.start && trusted(captured.frozen.scopes.thread)) {
      next.latest = saved;
      next.known = remember(next.known, captured.frozen);
    }
    const used = saved && dirs(next).has(saved.dir);
    await this.save(threadId, next, true);
    if (saved && !used) await this.reviews.unpin(saved.dir);
    const branch = captured?.frozen.branch;
    if (reason) return { review: { ...review, reason }, branch };
    return {
      review, branch,
      files: scope!.files.map(({ path, status: kind, additions, deletions, label, uncertain }) =>
        ({ path, status: kind, additions, deletions, untracked: kind === "A",
          ...(unread({ label }) ? { label } : {}), ...(uncertain ? { uncertain } : {}) }) as FileChangeSummary)
    };
  }

  /** An explicit fresh start, from the checkout as it is right now. */
  async track(s: Selection | null, threadId: string): Promise<void> {
    if (!s) {
      const state = this.store.get(threadId) ?? { known: [] };
      await this.save(threadId, { ...state, start: undefined, latest: undefined, known: [], armed: true,
        missing: state.missing ?? { code: "failed", reason: "The folder of this thread is gone." } }, true);
      return;
    }
    const at = this.now();
    const captured = await this.reviews.boundary(s, {});
    if (!(await this.reviews.pin(captured.dir, captured.frozen))) {
      await this.reviews.discard(captured.dir);
      throw new GitError(507, "Private history is full. Archive or delete old threads to make room.");
    }
    const { turn, last, interrupted } = this.store.get(threadId) ?? {};
    this.reviews.rebind(s, captured.frozen.checkout);
    await this.save(threadId, { start: start(captured.dir, captured.frozen, at), known: [captured.frozen.head], turn, last, interrupted }, true);
  }

  /** One running publication and one shared trailing refresh per selection. */
  publish(s: Selection, opts: PublishOptions): Promise<Publication> {
    const key = JSON.stringify([s.workspaceId, s.threadId]);
    const pending = this.trailing.get(key);
    if (pending) {
      // The newest facts about the thread, and every comparison any waiting reader asked for.
      pending.next.s = s;
      pending.next.opts = { ...opts, branch: opts.branch ?? pending.next.opts.branch };
      return pending.result;
    }
    const run = (selection: Selection, options: PublishOptions): Promise<Publication> => {
      this.trailing.delete(key);
      const request = this.compose(selection, options);
      const done = () => { this.active.delete(key); };
      this.active.set(key, request.then(done, done));
      return request;
    };
    const current = this.active.get(key);
    if (!current) return run(s, opts);
    const next: { s: Selection; opts: PublishOptions } = { s, opts };
    const result: Promise<Publication> = current.then(() => run(next.s, next.opts));
    this.trailing.set(key, { next, result });
    return result;
  }

  private compose(s: Selection, opts: PublishOptions): Promise<Publication> {
    return this.alone(s.cwd, () => this.composeAlone(s, opts));
  }

  private async composeAlone(s: Selection, opts: PublishOptions): Promise<Publication> {
    const threadId = s.threadId;
    opts.onStart?.();
    let live: Awaited<ReturnType<Reviews["capture"]>> | undefined;
    let error: string | undefined = opts.unavailable;
    const before = threadId ? this.store.get(threadId) : null;
    if (!error) {
      try {
        live = await this.reviews.capture(s, true, undefined, {
          // Without its own folder a thread reads the main one, which is never compared with its start.
          history: true, ...(s.branch ? { latest: before?.latest, thread: this.baseline(before) } : {}), ...(s.branch && opts.branch ? { branch: opts.branch } : {})
        });
      } catch (e) {
        error = message(e);
      }
    }
    const replaced = live && !this.reviews.bound(s, live.frozen.checkout)
      ? "This folder was replaced. Start fresh or send a turn to review it." : undefined;
    const uncommitted = live && !replaced ? { ...this.reviews.describe(s, live), worktreeBranch: s.branch ? live.frozen.branch : null } : null;
    const state = threadId ? this.store.get(threadId) : null;
    const body = {
      workspaceId: s.workspaceId, threadId, generation,
      error: error ?? replaced ?? null, ...(error === RACED ? { raced: true } : {}), uncommitted,
      thread: threadId ? await this.threadScope(s, state, before, live, error, opts.legacy) : null,
      last: threadId ? await this.turnScope(s, state) : null,
      branch: opts.branch ? branchScope(s, live, error, opts.branch) : null
    };
    const key = JSON.stringify(body);
    const owner = JSON.stringify([s.workspaceId, threadId]);
    const known = this.published.get(owner);
    const revision = known?.key === key ? known.revision : nextRevision();
    this.published.set(owner, { key, revision });
    if (this.published.size > 256) this.published.delete(this.published.keys().next().value!);
    return { ...body, revision, capturedAt: live?.capturedAt ?? this.now() };
  }

  private async saved(s: Selection, saved: Saved, side: "thread" | "turn"): Promise<ComparisonView> {
    const { id, frozen } = await this.reviews.open(s, saved.dir);
    return view(id, saved.at, frozen.scopes[side]);
  }

  private async threadScope(s: Selection, state: HistoryState | null, before: HistoryState | null,
    live: Awaited<ReturnType<Reviews["capture"]>> | undefined, error: string | undefined, legacy: boolean): Promise<ThreadScope> {
    if (!state?.start) {
      if (state?.armed) return { state: "armed", reason: "The next editing turn starts this comparison.", view: null };
      if (state?.missing) return { state: state.missing.code, reason: state.missing.reason, view: null };
      return legacy ? { state: "legacy", reason: LEGACY_REASON, view: null } : { state: "none", view: null };
    }
    const since = state.start.at;
    const scope = live?.frozen.scopes.thread;
    const current = before?.start?.dir === state.start.dir;
    if (live && current && trusted(scope)) {
      // Keep the newest trusted comparison. With no room the previous one simply stays.
      if ((state.latest?.at ?? 0) < live.capturedAt && await this.reviews.pin(live.dir, live.frozen)) {
        const now = this.store.get(s.threadId!);
        if (now?.start?.dir === state.start.dir && (now.latest?.at ?? 0) < live.capturedAt) {
          await this.save(s.threadId!, { ...now, known: remember(now.known, live.frozen),
            latest: { dir: live.dir, at: live.capturedAt, bytes: live.frozen.allocated } });
        } else if (!dirs(now).has(live.dir)) await this.reviews.unpin(live.dir);
      }
      return { state: "ready", since, view: view(live.id, live.capturedAt, scope) };
    }
    const kept = state.latest
      ? await this.saved(s, state.latest, "thread").catch(() => null)
      : { id: "", capturedAt: since, files: [], totalAdditions: 0, totalDeletions: 0 };
    const reason = error ?? (s.branch ? scope?.error : "This thread no longer has its own folder. These are its last trusted changes.");
    if (reason || !scope || !current) return { state: "stale", since, view: kept, reason: reason ?? "This comparison is being refreshed." };
    return {
      state: scope.replaced ? "replaced" : "moved", since, view: kept?.files.length ? kept : null,
      reason: scope.replaced ? "The folder of this thread was replaced." : "Commits arrived that this thread did not make.",
      preview: view(live!.id, live!.capturedAt, scope)
    };
  }

  private async turnScope(s: Selection, state: HistoryState | null): Promise<TurnScope> {
    const last = state?.last;
    const interrupted = state?.interrupted ? { interrupted: true } : {};
    if (!last) return { state: "none", ...interrupted, view: null };
    const facts = { runId: last.runId, status: last.status, startedAt: last.startedAt, endedAt: last.at,
      ...(last.moved ? { moved: true } : {}), ...interrupted };
    if (!last.capture) return { state: "unavailable", ...facts, reason: last.reason, view: null };
    try {
      return { state: "ready", ...facts, view: await this.saved(s, last.capture, "turn") };
    } catch (e) {
      return { state: "unavailable", ...facts, reason: message(e), view: null };
    }
  }
}

function branchScope(s: Selection, live: { id: string; capturedAt: number; frozen: Frozen } | undefined, error: string | undefined, target: string): BranchScope {
  if (!s.branch) return { state: "unavailable", reason: "This thread has no branch of its own yet.", view: null };
  const scope = live?.frozen.scopes.branch;
  if (error || !live || !scope || scope.error) return { state: "unavailable", target, reason: error ?? scope?.error ?? "Branch is unavailable.", view: null };
  return { state: "ready", target, base: scope.base, view: view(live.id, live.capturedAt, scope) };
}

export interface PublishOptions {
  /** Compare the committed tip with this local branch. */
  branch?: string;
  /** The thread made edits before the hub kept history. */
  legacy: boolean;
  /** Why the checkout cannot be read. Saved history is still served. */
  unavailable?: string;
  /** Called right before the files are read. */
  onStart?: () => void;
}
export interface Publication {
  workspaceId: string;
  threadId: string | null;
  generation: string;
  revision: number;
  capturedAt: number;
  error: string | null;
  /** The error is a lost race with a writer, and the next capture will most likely be whole. */
  raced?: boolean;
  uncommitted: ReturnType<Reviews["describe"]> | null;
  thread: ThreadScope | null;
  last: TurnScope | null;
  branch: BranchScope | null;
}
