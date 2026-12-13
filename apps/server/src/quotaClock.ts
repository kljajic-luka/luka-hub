import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { QuotaWindow } from "@luka-ai-hub/core";

const MINUTE = 60_000;
/** Longest delay one Node timer can hold; a later time is reached in steps. */
const MAX_DELAY = 2 ** 31 - 1;

/**
 * One timer for the next due time. The kickoffs (`quotaKickoff.ts`) and the clock below
 * share it: it holds the earliest time only, survives a suspended Mac through `overdue()`,
 * and never repeats by itself.
 */
export class ResetTimer {
  private timer?: NodeJS.Timeout;
  private due = Infinity;

  set(due: number, fire: () => void): void {
    this.clear();
    if (!Number.isFinite(due)) return;
    this.due = due;
    const wait = Math.max(0, due - Date.now());
    this.timer = setTimeout(() => {
      if (wait > MAX_DELAY) return this.set(due, fire);
      this.due = Infinity;
      fire();
    }, Math.min(wait, MAX_DELAY));
    this.timer.unref?.();
  }

  /** The wall clock passed the due time while the timer slept. */
  overdue(): boolean {
    return Date.now() >= this.due;
  }

  clear(): void {
    clearTimeout(this.timer);
    this.due = Infinity;
  }
}

/** `reported`: the provider named the reset. `estimate`: a moving now + 5h guess. `none`: no reset known. */
export type WindowConfidence = "reported" | "estimate" | "none";

export interface WindowKey {
  provider: string;
  /** Hashed; never an email or an account id. */
  account: string;
  pool: string;
  window: QuotaWindow["window"];
}

export interface QuotaWindowRow extends WindowKey {
  resetsAt: number | null;
  usedFraction: number;
  confidence: WindowConfidence;
  observedAt: number;
}

export const hashAccount = (value: string) => createHash("sha256").update(value).digest("hex");

/** Google returns a moving now + 5h estimate while nothing is used yet. */
export const isMovingReset = (used: number, reset: number, observed: number) =>
  used === 0 && Math.abs(reset - observed - 300 * MINUTE) < 15_000;

/** What a job waits to do. Slices d to f add their runners; a kind with no runner is refused. */
export type QuotaJobKind = "resume_request" | "restart_auto_run" | "keep_warm";

/**
 * waiting → running → done or failed. `missed`: the hub or the Mac was off at the time.
 * `unknown`: the hub stopped while it ran. Neither is ever run again.
 */
export type QuotaJobState = "waiting" | "running" | "done" | "failed" | "missed" | "cancelled" | "unknown";

export interface QuotaJob extends WindowKey {
  id: string;
  kind: QuotaJobKind;
  resetAt: number;
  dueAt: number;
  state: QuotaJobState;
  /** One plain sentence about how it ended. */
  result: string | null;
  payload: unknown;
}

export type QuotaJobRefusal = "no_reset_known" | "reset_passed" | "already_waiting" | "no_runner";

const REFUSAL_TEXT: Record<QuotaJobRefusal, string> = {
  no_reset_known: "The provider has not said when this limit resets.",
  reset_passed: "This limit has already reset.",
  already_waiting: "This is already waiting for the same reset.",
  no_runner: "The hub cannot do this on its own."
};

export type QuotaJobRunner = (job: QuotaJob) => Promise<string | void>;

interface JobRow {
  id: string; kind: string; provider: string; account: string; pool: string; window: string;
  reset_at: number; due_at: number; state: string; result: string | null; payload_json: string;
}

const WHERE_WINDOW = "provider=? AND account=? AND pool=? AND window=?";
const windowArgs = (w: WindowKey) => [w.provider, w.account, w.pool, w.window] as const;

/**
 * The reset clock (agents plan, slice c): when each quota window resets, and one-shot jobs
 * that wait for a reset. A job is claimed in the database before it runs, so it runs at
 * most once across restarts and two open hubs. A job whose time passed while the hub or
 * the Mac was off is marked missed: the hub says so and never runs it later.
 */
export class QuotaClock {
  /** A job runs this long after the reset, so the provider's own clock has passed it too. */
  static readonly AFTER_RESET = MINUTE;
  /** How late a job may still start. Later than this it is missed. */
  static readonly GRACE = MINUTE;

  private readonly timer = new ResetTimer();
  private stopped = false;

  constructor(
    private readonly db: DatabaseSync,
    private readonly runners: Partial<Record<QuotaJobKind, QuotaJobRunner>> = {}
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS quota_windows (
        provider TEXT NOT NULL, account TEXT NOT NULL, pool TEXT NOT NULL, window TEXT NOT NULL,
        resets_at INTEGER, used_fraction REAL NOT NULL, confidence TEXT NOT NULL, observed_at INTEGER NOT NULL,
        PRIMARY KEY (provider, account, pool, window)
      );
      CREATE TABLE IF NOT EXISTS quota_jobs (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL,
        provider TEXT NOT NULL, account TEXT NOT NULL, pool TEXT NOT NULL, window TEXT NOT NULL,
        reset_at INTEGER NOT NULL, due_at INTEGER NOT NULL, state TEXT NOT NULL, result TEXT,
        payload_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quota_jobs_due ON quota_jobs(state, due_at);
    `);
    // A job caught by a stop may or may not have reached the engine, so it is never repeated.
    db.prepare("UPDATE quota_jobs SET state='unknown', result=?, updated_at=? WHERE state='running'")
      .run("The hub stopped while this ran, so it was not repeated.", Date.now());
    this.arm();
  }

  /** Saves what a provider reported, and moves the jobs waiting for a corrected reset. */
  observe(key: Omit<WindowKey, "window">, windows: readonly QuotaWindow[], observedAt: number): void {
    if (this.stopped || !Number.isFinite(observedAt)) return;
    let moved = false;
    for (const w of windows) {
      const at = w.resetsAt ? Date.parse(w.resetsAt) : NaN;
      const reset = Number.isFinite(at) ? at : null;
      const confidence: WindowConfidence =
        reset === null ? "none" : w.window === "5h" && isMovingReset(w.usedFraction, reset, observedAt) ? "estimate" : "reported";
      const id = { ...key, window: w.window };
      const saved = this.db
        .prepare(`INSERT INTO quota_windows VALUES (?,?,?,?,?,?,?,?)
          ON CONFLICT(provider, account, pool, window) DO UPDATE SET resets_at=excluded.resets_at,
            used_fraction=excluded.used_fraction, confidence=excluded.confidence, observed_at=excluded.observed_at
          WHERE excluded.observed_at >= quota_windows.observed_at`)
        .run(...windowArgs(id), reset, w.usedFraction, confidence, observedAt);
      const now = Date.now();
      if (!saved.changes || confidence !== "reported" || reset === null || reset <= now) continue;
      // Only a correction moves a job. Once its own reset has passed, a new reading names the next window.
      moved = Boolean(
        this.db
          .prepare(`UPDATE quota_jobs SET reset_at=?, due_at=?, updated_at=?
            WHERE state='waiting' AND ${WHERE_WINDOW} AND reset_at > ? AND reset_at <> ?`)
          .run(reset, reset + QuotaClock.AFTER_RESET, now, ...windowArgs(id), now, reset).changes
      ) || moved;
    }
    if (moved) this.arm();
  }

  windows(): QuotaWindowRow[] {
    return (this.db.prepare("SELECT * FROM quota_windows ORDER BY provider, pool, window").all() as unknown as Array<{
      provider: string; account: string; pool: string; window: string;
      resets_at: number | null; used_fraction: number; confidence: string; observed_at: number;
    }>).map((r) => ({
      provider: r.provider, account: r.account, pool: r.pool, window: r.window as WindowKey["window"],
      resetsAt: r.resets_at, usedFraction: r.used_fraction,
      confidence: r.confidence as WindowConfidence, observedAt: r.observed_at
    }));
  }

  /** Waits for the window's reported reset, or says in one sentence why it cannot. */
  schedule(kind: QuotaJobKind, key: WindowKey, payload: unknown = {}):
    { ok: true; job: QuotaJob } | { ok: false; code: QuotaJobRefusal; text: string } {
    const refuse = (code: QuotaJobRefusal) => ({ ok: false as const, code, text: REFUSAL_TEXT[code] });
    if (!this.runners[kind]) return refuse("no_runner");
    const row = this.db.prepare(`SELECT resets_at, confidence FROM quota_windows WHERE ${WHERE_WINDOW}`)
      .get(...windowArgs(key)) as { resets_at: number | null; confidence: string } | undefined;
    if (!row?.resets_at || row.confidence !== "reported") return refuse("no_reset_known");
    const now = Date.now();
    if (row.resets_at <= now) return refuse("reset_passed");
    const id = randomUUID();
    const payloadJson = JSON.stringify(payload) ?? "null";
    const added = this.db.prepare(`INSERT INTO quota_jobs
      SELECT ?,?,?,?,?,?,?,?,'waiting',NULL,?,?,?
      WHERE NOT EXISTS (SELECT 1 FROM quota_jobs WHERE state='waiting' AND kind=? AND ${WHERE_WINDOW} AND payload_json=?)`)
      .run(id, kind, ...windowArgs(key), row.resets_at, row.resets_at + QuotaClock.AFTER_RESET,
        payloadJson, now, now, kind, ...windowArgs(key), payloadJson);
    if (!added.changes) return refuse("already_waiting");
    this.arm();
    return { ok: true, job: this.job(id)! };
  }

  cancel(id: string): boolean {
    const done = this.db.prepare("UPDATE quota_jobs SET state='cancelled', updated_at=? WHERE id=? AND state='waiting'").run(Date.now(), id);
    if (done.changes) this.arm();
    return done.changes > 0;
  }

  job(id: string): QuotaJob | null {
    const row = this.db.prepare("SELECT * FROM quota_jobs WHERE id=?").get(id) as unknown as JobRow | undefined;
    return row
      ? {
          id: row.id, kind: row.kind as QuotaJobKind, provider: row.provider, account: row.account, pool: row.pool,
          window: row.window as WindowKey["window"], resetAt: row.reset_at, dueAt: row.due_at,
          state: row.state as QuotaJobState, result: row.result, payload: JSON.parse(row.payload_json) as unknown
        }
      : null;
  }

  /** The jobs of one kind that still wait, soonest first. */
  waiting(kind: QuotaJobKind): QuotaJob[] {
    return (this.db.prepare("SELECT id FROM quota_jobs WHERE state='waiting' AND kind=? ORDER BY due_at, created_at").all(kind) as Array<{ id: string }>)
      .flatMap(({ id }) => this.job(id) ?? []);
  }

  /** The server's heartbeat calls this, so a Mac that slept past a due time settles it on wake. */
  reconcileWake(): void {
    if (this.timer.overdue()) this.arm();
  }

  stop(): void {
    this.stopped = true;
    this.timer.clear();
  }

  private arm(): void {
    if (this.stopped) return;
    const now = Date.now();
    this.db.prepare("UPDATE quota_jobs SET state='missed', result=?, updated_at=? WHERE state='waiting' AND due_at < ?")
      .run("The hub was not running at the reset, so this was skipped.", now, now - QuotaClock.GRACE);
    const next = this.db.prepare("SELECT MIN(due_at) AS due FROM quota_jobs WHERE state='waiting'").get() as { due: number | null };
    this.timer.set(next.due ?? Infinity, () => this.fire());
  }

  private fire(): void {
    if (this.stopped) return;
    const now = Date.now();
    const due = this.db.prepare("SELECT id FROM quota_jobs WHERE state='waiting' AND due_at<=? AND due_at>=? ORDER BY due_at, created_at")
      .all(now, now - QuotaClock.GRACE) as Array<{ id: string }>;
    for (const { id } of due) void this.run(id);
    this.arm();
  }

  private async run(id: string): Promise<void> {
    const claim = this.db.prepare("UPDATE quota_jobs SET state='running', updated_at=? WHERE id=? AND state='waiting'").run(Date.now(), id);
    if (!claim.changes) return;
    const job = this.job(id)!;
    const finish = (state: QuotaJobState, result: string | null) => {
      if (!this.stopped) {
        this.db.prepare("UPDATE quota_jobs SET state=?, result=?, updated_at=? WHERE id=? AND state='running'").run(state, result, Date.now(), id);
      }
    };
    const runner = this.runners[job.kind];
    if (!runner) return finish("failed", REFUSAL_TEXT.no_runner);
    try {
      finish("done", (await runner(job)) ?? null);
    } catch (err) {
      finish("failed", err instanceof Error ? err.message : String(err));
    }
  }
}
