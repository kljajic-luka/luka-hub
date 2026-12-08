import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * SQLite storage for the Mac mini watch loop (ADR 0024 Phase 1): collector
 * observations keyed by idempotency key, the GitHub ETag cache, and one
 * morning brief per day with Luka's verdicts.
 *
 * Its own file (`.hub/watch.sqlite`), so the watch data can be wiped or moved to
 * the Phase 2 worker without touching threads and messages in `hub.sqlite`.
 */

export type CollectorName = "ci" | "prs" | "state_drift" | "quota" | "system";
export type ObservationStatus = "ok" | "warn" | "fail" | "info";

export interface ObservationInput {
  collector: CollectorName;
  /** What the observation is about, e.g. `ci:owner/repo@main:CI`. */
  subject: string;
  /** Same key = same fact: recording it again only refreshes `lastSeenAt`. */
  idempotencyKey: string;
  status: ObservationStatus;
  data: unknown;
}

export interface ObservationRecord {
  id: number;
  collector: CollectorName;
  subject: string;
  idempotencyKey: string;
  status: ObservationStatus;
  data: unknown;
  observedAt: string;
  lastSeenAt: string;
}

export type BriefStatus = "pending" | "approved" | "edited" | "rejected";
export type BriefVerdict = Exclude<BriefStatus, "pending">;
export type PushStatus = "pending" | "sending" | "sent" | "skipped" | "failed";

export interface MorningBriefRecord {
  /** Local date, YYYY-MM-DD: the brief's idempotency key. */
  date: string;
  createdAt: string;
  headline: string;
  level: ObservationStatus;
  markdown: string;
  data: unknown;
  status: BriefStatus;
  editedMarkdown: string | null;
  reason: string | null;
  verdictAt: string | null;
  outboxPath: string | null;
  pushStatus: PushStatus;
  pushError: string | null;
  pushedAt: string | null;
}

export interface NewMorningBrief {
  date: string;
  headline: string;
  level: ObservationStatus;
  markdown: string;
  data: unknown;
  outboxPath?: string | null;
}

export interface BriefVerdictInput {
  verdict: BriefVerdict;
  editedMarkdown?: string | null;
  reason?: string | null;
  /** Where the verdict came from: the hub card or a push action. */
  via?: "card" | "push";
}

export interface CachedHttpResponse {
  etag: string;
  body: unknown;
  fetchedAt: string;
}

interface ObservationRow {
  id: number;
  collector: CollectorName;
  subject: string;
  idempotency_key: string;
  status: ObservationStatus;
  data_json: string;
  observed_at: string;
  last_seen_at: string;
}

interface BriefRow {
  date: string;
  created_at: string;
  headline: string;
  level: ObservationStatus;
  markdown: string;
  data_json: string;
  status: BriefStatus;
  edited_markdown: string | null;
  reason: string | null;
  verdict_at: string | null;
  outbox_path: string | null;
  push_status: PushStatus;
  push_error: string | null;
  pushed_at: string | null;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function toObservation(row: ObservationRow): ObservationRecord {
  return {
    id: row.id,
    collector: row.collector,
    subject: row.subject,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    data: parseJson(row.data_json),
    observedAt: row.observed_at,
    lastSeenAt: row.last_seen_at
  };
}

function toBrief(row: BriefRow): MorningBriefRecord {
  return {
    date: row.date,
    createdAt: row.created_at,
    headline: row.headline,
    level: row.level,
    markdown: row.markdown,
    data: parseJson(row.data_json),
    status: row.status,
    editedMarkdown: row.edited_markdown,
    reason: row.reason,
    verdictAt: row.verdict_at,
    outboxPath: row.outbox_path,
    pushStatus: row.push_status,
    pushError: row.push_error,
    pushedAt: row.pushed_at
  };
}

export class WatchStore {
  private readonly db: DatabaseSync;

  constructor(
    private readonly dbPath: string,
    private readonly now: () => Date = () => new Date()
  ) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath, { timeout: 5000 });
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
      this.db.exec("PRAGMA synchronous = NORMAL;");
    }
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.migrate();
    this.pruneOldObservations();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS watch_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        idempotency_key TEXT NOT NULL UNIQUE,
        collector TEXT NOT NULL,
        subject TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('ok', 'warn', 'fail', 'info')),
        data_json TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_watch_obs_collector_subject
        ON watch_observations(collector, subject, last_seen_at);

      CREATE TABLE IF NOT EXISTS watch_http_cache (
        url TEXT PRIMARY KEY,
        etag TEXT NOT NULL,
        body_json TEXT NOT NULL,
        fetched_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS morning_briefs (
        date TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        headline TEXT NOT NULL,
        level TEXT NOT NULL CHECK(level IN ('ok', 'warn', 'fail', 'info')),
        markdown TEXT NOT NULL,
        data_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK(status IN ('pending', 'approved', 'edited', 'rejected')),
        edited_markdown TEXT,
        reason TEXT,
        verdict_at TEXT,
        outbox_path TEXT,
        push_status TEXT NOT NULL DEFAULT 'pending'
          CHECK(push_status IN ('pending', 'sending', 'sent', 'skipped', 'failed')),
        push_error TEXT,
        pushed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS morning_brief_verdicts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL REFERENCES morning_briefs(date) ON DELETE CASCADE,
        verdict TEXT NOT NULL CHECK(verdict IN ('approved', 'edited', 'rejected')),
        reason TEXT,
        via TEXT NOT NULL DEFAULT 'card',
        created_at TEXT NOT NULL
      );
    `);
  }

  close(): void {
    try {
      if (this.dbPath !== ":memory:") {
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      }
      this.db.exec("PRAGMA optimize;");
    } catch {
      // Ignore shutdown pragma failures.
    }
    this.db.close();
  }

  private withWriteTx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const res = fn();
      this.db.exec("COMMIT");
      return res;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback errors.
      }
      throw err;
    }
  }

  pruneOldObservations(maxAgeDays = 90): number {
    const cutoff = new Date(this.now().getTime() - maxAgeDays * 86_400_000).toISOString();
    const res = this.db.prepare("DELETE FROM watch_observations WHERE last_seen_at < ?").run(cutoff);
    return Number(res.changes);
  }

  // ---- Observations --------------------------------------------------------

  /**
   * Records an observation once per idempotency key. A repeat only refreshes
   * `last_seen_at`, so polling an unchanged state every 5 minutes adds no rows.
   */
  record(input: ObservationInput): { inserted: boolean; record: ObservationRecord } {
    return this.withWriteTx(() => {
      const at = this.now().toISOString();
      const res = this.db
        .prepare(
          `INSERT INTO watch_observations
             (idempotency_key, collector, subject, status, data_json, observed_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(idempotency_key) DO NOTHING`
        )
        .run(input.idempotencyKey, input.collector, input.subject, input.status, JSON.stringify(input.data ?? null), at, at);
      const inserted = Number(res.changes) > 0;
      if (!inserted) {
        this.db
          .prepare("UPDATE watch_observations SET last_seen_at = ? WHERE idempotency_key = ?")
          .run(at, input.idempotencyKey);
      }
      const row = this.db
        .prepare("SELECT * FROM watch_observations WHERE idempotency_key = ?")
        .get(input.idempotencyKey) as unknown as ObservationRow;
      return { inserted, record: toObservation(row) };
    });
  }

  /** The most recently seen observation per subject for one collector. */
  latest(collector: CollectorName): ObservationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT o.* FROM watch_observations o
         WHERE o.collector = ?
           AND o.id = (
             SELECT i.id FROM watch_observations i
             WHERE i.collector = o.collector AND i.subject = o.subject
             ORDER BY i.last_seen_at DESC, i.id DESC LIMIT 1
           )
         ORDER BY o.subject`
      )
      .all(collector) as unknown as ObservationRow[];
    return rows.map(toObservation);
  }

  countObservations(collector?: CollectorName): number {
    const row = (
      collector
        ? this.db.prepare("SELECT COUNT(*) AS n FROM watch_observations WHERE collector = ?").get(collector)
        : this.db.prepare("SELECT COUNT(*) AS n FROM watch_observations").get()
    ) as { n: number };
    return Number(row.n);
  }

  // ---- HTTP cache (GitHub ETags) -------------------------------------------

  getHttpCache(url: string): CachedHttpResponse | null {
    const row = this.db.prepare("SELECT etag, body_json, fetched_at FROM watch_http_cache WHERE url = ?").get(url) as
      | { etag: string; body_json: string; fetched_at: string }
      | undefined;
    return row ? { etag: row.etag, body: parseJson(row.body_json), fetchedAt: row.fetched_at } : null;
  }

  putHttpCache(url: string, etag: string, body: unknown): void {
    this.db
      .prepare(
        `INSERT INTO watch_http_cache (url, etag, body_json, fetched_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(url) DO UPDATE SET etag = excluded.etag, body_json = excluded.body_json, fetched_at = excluded.fetched_at`
      )
      .run(url, etag, JSON.stringify(body ?? null), this.now().toISOString());
  }

  // ---- Morning briefs ------------------------------------------------------

  getBrief(date: string): MorningBriefRecord | null {
    const row = this.db.prepare("SELECT * FROM morning_briefs WHERE date = ?").get(date) as unknown as BriefRow | undefined;
    return row ? toBrief(row) : null;
  }

  latestBrief(): MorningBriefRecord | null {
    const row = this.db.prepare("SELECT * FROM morning_briefs ORDER BY date DESC LIMIT 1").get() as unknown as
      | BriefRow
      | undefined;
    return row ? toBrief(row) : null;
  }

  /** Inserts the day's brief once; a second call for the same date returns the first. */
  insertBrief(input: NewMorningBrief): { inserted: boolean; brief: MorningBriefRecord } {
    const res = this.db
      .prepare(
        `INSERT INTO morning_briefs (date, created_at, headline, level, markdown, data_json, outbox_path)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(date) DO NOTHING`
      )
      .run(
        input.date,
        this.now().toISOString(),
        input.headline,
        input.level,
        input.markdown,
        JSON.stringify(input.data ?? null),
        input.outboxPath ?? null
      );
    return { inserted: Number(res.changes) > 0, brief: this.getBrief(input.date)! };
  }

  /**
   * Records Luka's verdict on the brief, and logs it for Phase 3 scoring. A verdict
   * from the phone push only answers a pending brief, so a late tap on Approve never
   * overwrites a verdict already given on the card. Returns null when nothing changed.
   * The last edit is kept even after a later Approve or Reject; `status` says which applies.
   */
  setVerdict(date: string, input: BriefVerdictInput): MorningBriefRecord | null {
    return this.withWriteTx(() => {
      const at = this.now().toISOString();
      const onlyPending = input.via === "push" ? " AND status = 'pending'" : "";
      const res = this.db
        .prepare(
          `UPDATE morning_briefs
           SET status = ?, edited_markdown = COALESCE(?, edited_markdown), reason = ?, verdict_at = ?
           WHERE date = ?${onlyPending}`
        )
        .run(input.verdict, input.editedMarkdown ?? null, input.reason ?? null, at, date);
      if (Number(res.changes) === 0) return null;
      this.db
        .prepare("INSERT INTO morning_brief_verdicts (date, verdict, reason, via, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(date, input.verdict, input.reason ?? null, input.via ?? "card", at);
      return this.getBrief(date);
    });
  }

  listVerdicts(date: string): Array<{ verdict: BriefVerdict; reason: string | null; via: string; createdAt: string }> {
    const rows = this.db
      .prepare("SELECT verdict, reason, via, created_at FROM morning_brief_verdicts WHERE date = ? ORDER BY id")
      .all(date) as unknown as Array<{ verdict: BriefVerdict; reason: string | null; via: string; created_at: string }>;
    return rows.map((r) => ({ verdict: r.verdict, reason: r.reason, via: r.via, createdAt: r.created_at }));
  }

  /**
   * Claims the day's push: only one caller moves it from pending to sending, so a
   * brief is pushed at most once even if two ticks race.
   */
  claimPush(date: string): boolean {
    const res = this.db
      .prepare("UPDATE morning_briefs SET push_status = 'sending' WHERE date = ? AND push_status = 'pending'")
      .run(date);
    return Number(res.changes) > 0;
  }

  setPushResult(date: string, status: Exclude<PushStatus, "pending" | "sending">, error?: string): void {
    this.db
      .prepare("UPDATE morning_briefs SET push_status = ?, push_error = ?, pushed_at = ? WHERE date = ?")
      .run(status, error ?? null, status === "sent" ? this.now().toISOString() : null, date);
  }

  /** Marks pushes left in `sending` by a previous process as failed; returns how many. */
  failInterruptedPushes(message: string): number {
    const res = this.db
      .prepare("UPDATE morning_briefs SET push_status = 'failed', push_error = ? WHERE push_status = 'sending'")
      .run(message);
    return Number(res.changes);
  }

  setOutboxPath(date: string, outboxPath: string): void {
    this.db.prepare("UPDATE morning_briefs SET outbox_path = ? WHERE date = ?").run(outboxPath, date);
  }
}
