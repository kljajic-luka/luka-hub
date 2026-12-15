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
  /** Where the verdict came from: the hub card, a push action or Calm Home (slice 10d). */
  via?: "card" | "push" | "home";
  /**
   * The verdict count the caller last saw (`briefRevision`). When given, the verdict lands only if
   * nobody decided since; otherwise nothing changes and the caller gets the current brief.
   */
  expectedRevision?: number;
}

/**
 * The day's Home offer (ADR 0067, Calm slice 10d): who may show it now, and whether it was shown,
 * put off or opened. Apart from the brief, so none of it can ever write a verdict.
 */
export interface BriefOfferRecord {
  date: string;
  claimant: string | null;
  token: string | null;
  claimedAt: string | null;
  leaseUntil: string | null;
  presentedAt: string | null;
  presentedBy: string | null;
  laterAt: string | null;
  readAt: string | null;
}

export type OfferClaim =
  | { granted: true; token: string; leaseUntil: string }
  | { granted: false; code: "shown" | "later" | "read" | "claimed" | "no-brief" };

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

      -- Calm slice 10d: one Home offer per brief date. Its own table, so a rollback to a build
      -- without it reads the briefs and verdicts unchanged.
      CREATE TABLE IF NOT EXISTS morning_brief_offers (
        date TEXT PRIMARY KEY REFERENCES morning_briefs(date) ON DELETE CASCADE,
        claimant TEXT,
        token TEXT,
        claimed_at TEXT,
        lease_until TEXT,
        presented_at TEXT,
        presented_by TEXT,
        later_at TEXT,
        read_at TEXT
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
   * overwrites a verdict already given on the card. A caller that names the revision it saw
   * (Home) lands only if nobody decided since. Returns null when nothing changed.
   * The last edit is kept even after a later Approve or Reject; `status` says which applies.
   */
  setVerdict(date: string, input: BriefVerdictInput): MorningBriefRecord | null {
    return this.withWriteTx(() => {
      if (input.expectedRevision !== undefined && this.briefRevision(date) !== input.expectedRevision) return null;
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

  /** How many verdicts the brief has had: it only grows, so it names the version a caller saw. */
  briefRevision(date: string): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM morning_brief_verdicts WHERE date = ?").get(date) as { n: number };
    return Number(row.n);
  }

  /** The most recent briefs, newest first, for Inbox history. */
  recentBriefs(limit: number): MorningBriefRecord[] {
    const rows = this.db.prepare("SELECT * FROM morning_briefs ORDER BY date DESC LIMIT ?").all(limit) as unknown as BriefRow[];
    return rows.map(toBrief);
  }

  // ---- Home offer (Calm slice 10d) -------------------------------------------

  getOffer(date: string): BriefOfferRecord | null {
    const row = this.db
      .prepare(
        `SELECT date, claimant, token, claimed_at AS claimedAt, lease_until AS leaseUntil, presented_at AS presentedAt,
           presented_by AS presentedBy, later_at AS laterAt, read_at AS readAt
         FROM morning_brief_offers WHERE date = ?`
      )
      .get(date) as unknown as BriefOfferRecord | undefined;
    return row ? { ...row } : null;
  }

  /**
   * Gives one surface the right to show the day's offer, atomically. Refused once it was shown,
   * put off or opened, or while another surface holds an unexpired lease. The same claimant asking
   * again keeps its token. An unshown claim lapses after `leaseMs`, so a surface that died before
   * showing it never takes the day's offer with it.
   */
  claimOffer(date: string, claimant: string, token: string, leaseMs: number): OfferClaim {
    return this.withWriteTx(() => {
      if (!this.getBrief(date)) return { granted: false, code: "no-brief" } as const;
      const now = this.now();
      const offer = this.getOffer(date);
      // The same order as the offer's state: opened, then put off, then shown.
      if (offer?.readAt) return { granted: false, code: "read" } as const;
      if (offer?.laterAt) return { granted: false, code: "later" } as const;
      if (offer?.presentedAt) return { granted: false, code: "shown" } as const;
      const live = offer?.leaseUntil && Date.parse(offer.leaseUntil) > now.getTime();
      if (live && offer?.claimant !== claimant) return { granted: false, code: "claimed" } as const;
      const kept = live && offer?.token ? offer.token : token;
      const leaseUntil = new Date(now.getTime() + leaseMs).toISOString();
      this.db
        .prepare(
          `INSERT INTO morning_brief_offers (date, claimant, token, claimed_at, lease_until) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(date) DO UPDATE SET claimant = excluded.claimant, token = excluded.token,
             claimed_at = excluded.claimed_at, lease_until = excluded.lease_until`
        )
        .run(date, claimant, kept, now.toISOString(), leaseUntil);
      return { granted: true, token: kept, leaseUntil } as const;
    });
  }

  /**
   * Records that the claimant showed the offer. Once only: asking again with the same token (a lost
   * answer) says yes without changing anything; any other token is refused.
   */
  presentOffer(date: string, token: string): "presented" | "refused" {
    return this.withWriteTx(() => {
      const offer = this.getOffer(date);
      if (!offer || offer.token !== token) return "refused";
      // Asked again after a lost answer: it is already recorded, once.
      if (offer.presentedAt) return "presented";
      if (offer.laterAt || offer.readAt) return "refused";
      this.db
        .prepare("UPDATE morning_brief_offers SET presented_at = ?, presented_by = claimant WHERE date = ?")
        .run(this.now().toISOString(), date);
      return "presented";
    });
  }

  /** Gives back a claim that was never shown (Luka started typing first). Shown stays shown. */
  releaseOffer(date: string, token: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE morning_brief_offers SET claimant = NULL, token = NULL, claimed_at = NULL, lease_until = NULL
         WHERE date = ? AND token = ? AND presented_at IS NULL`
      )
      .run(date, token);
    return Number(res.changes) > 0;
  }

  /** Later or opening the brief: the offer is done for the day. Touches no verdict. */
  closeOffer(date: string, how: "later" | "read"): boolean {
    if (!this.getBrief(date)) return false;
    const column = how === "later" ? "later_at" : "read_at";
    this.db
      .prepare(
        `INSERT INTO morning_brief_offers (date, ${column}) VALUES (?, ?)
         ON CONFLICT(date) DO UPDATE SET ${column} = COALESCE(${column}, excluded.${column})`
      )
      .run(date, this.now().toISOString());
    return true;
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
