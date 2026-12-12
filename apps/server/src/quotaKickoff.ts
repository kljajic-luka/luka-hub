import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { parseCodexRateLimits } from "@luka-ai-hub/core";
import type { CodexAccountRead } from "./accounts.js";
import { MIN_QUOTA_HEADROOM } from "./autoRun/quota.js";

const minute = 60_000;
const fiveHours = 300 * minute;

export interface WindowCheck {
  scope: string;
  observed: number;
  reset: number | null;
  weekly?: number | null;
  weekLeft: number | null;
  /** Requires both current, uncancelled entitlement and a provider-enforced no-charge request. */
  includedOnly: boolean;
  state: "active" | "idle" | "unknown";
}

// Only full account reads establish identity. Sparse events are hints, never proof of idle.
export function codexWindow(read: CodexAccountRead): WindowCheck | null {
  const raw = read.rateLimits as { limitId?: string } | null;
  if (read.accountType !== "chatgpt" || read.planType !== "plus" || !read.accountId || raw?.limitId !== "codex") return null;
  const snap = parseCodexRateLimits(raw);
  const five = snap?.windows.find(w => w.window === "5h");
  const week = snap?.windows.find(w => w.window === "week");
  if (!five || (snap?.planType && snap.planType !== read.planType)) return null;
  const reset = five.resetsAt ? Date.parse(five.resetsAt) : null;
  // Zero can be rounded. Only consider it idle at a claimed boundary, when the
  // reported reset is absent, expired, or moving in lockstep with read time.
  const idle = five.usedFraction === 0 && (!reset || reset <= Date.now() || Math.abs(reset - Date.now() - fiveHours) < 15000);
  return {
    scope: "codex:" + createHash("sha256").update(read.accountId).digest("hex") + ":codex",
    observed: Date.now(), reset,
    weekly: week?.resetsAt ? Date.parse(week.resetsAt) : null,
    weekLeft: week?.resetsAt && Date.parse(week.resetsAt) > Date.now() ? 1 - week.usedFraction : null,
    // ordinaryUsageAllowed and an empty balance cannot lock billing for a later request.
    includedOnly: false,
    state: idle ? "idle" : reset && reset > Date.now() ? "active" : "unknown"
  };
}

interface Pending {
  scope: string;
  enabled: number;
  reset: number | null;
  weekly: number | null;
  activity: number;
  through: number;
  result: string | null;
}

export interface KickoffSource {
  provider: string;
  read(reset: number): Promise<WindowCheck | null>;
  blocked(): string | null;
  /** Only supply a transport if the provider enforces included-only billing on the request. */
  sendIncludedOnly?: (prompt: "Reply only OK", scope: string, stillEligible: () => boolean) => Promise<void | number>;
}

const next = (row?: Pending) => Math.min(row?.reset ?? Infinity, row?.weekly ?? Infinity);

/** One selected account and pool per provider. Retain claims when a login is disabled. */
export class QuotaKickoff {
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private due = Infinity;
  private readonly provider: string;

  constructor(private db: DatabaseSync, private source: KickoffSource) {
    this.provider = source.provider;
    db.exec(`CREATE TABLE IF NOT EXISTS quota_kickoff (
      scope TEXT PRIMARY KEY, enabled INTEGER NOT NULL, reset INTEGER,
      through INTEGER NOT NULL DEFAULT 0, result TEXT
    )`);
    // Existing mode 1 is read-only. Only a new explicit opt-in sets mode 2.
    const columns = db.prepare("PRAGMA table_info(quota_kickoff)").all();
    for (const name of ["weekly", "activity"]) {
      if (!columns.some(c => c.name === name)) db.exec(`ALTER TABLE quota_kickoff ADD COLUMN ${name} INTEGER`);
    }
    // Prior opt-ins authorized best-effort billing only. Never upgrade them again.
    if (!source.sendIncludedOnly) {
      db.prepare("UPDATE quota_kickoff SET enabled=1 WHERE enabled=2 AND scope LIKE ?").run(this.provider + ":%");
    }
    this.arm();
  }

  private pending() {
    return this.db.prepare("SELECT * FROM quota_kickoff WHERE enabled>0 AND scope LIKE ?")
      .get(this.provider + ":%") as unknown as Pending | undefined;
  }

  status() {
    const row = this.pending();
    return {
      enabled: !!row, automatic: row?.enabled === 2 && !!this.source.sendIncludedOnly,
      lastReset: row?.through ? new Date(row.through).toISOString() : null,
      checkAt: Number.isFinite(next(row)) ? new Date(next(row) + minute).toISOString() : null,
      result: row?.result ?? null
    };
  }

  select(reading: WindowCheck | null, automatic = !!this.source.sendIncludedOnly) {
    if (reading && automatic && !this.source.sendIncludedOnly) throw new Error("No guaranteed $0 transport");
    this.db.prepare("UPDATE quota_kickoff SET enabled=0, reset=NULL, weekly=NULL WHERE enabled>0 AND scope LIKE ?")
      .run(this.provider + ":%");
    if (reading) {
      this.db.prepare(`INSERT INTO quota_kickoff(scope,enabled) VALUES(?,?)
        ON CONFLICT(scope) DO UPDATE SET enabled=excluded.enabled`).run(reading.scope, automatic ? 2 : 1);
      this.observe(reading);
    }
    this.arm();
  }

  activity() {
    const row = this.pending();
    if (row) this.db.prepare("UPDATE quota_kickoff SET activity=? WHERE scope=?").run(Date.now(), row.scope);
  }

  observe(reading: WindowCheck | null) {
    const row = this.pending();
    if (!row) return;
    if (!reading || reading.scope !== row.scope) return this.select(null);
    this.updateReset(reading.state === "active" ? reading.reset : null, reading.weekly);
  }

  updateReset(reset: number | null, weekly?: number | null) {
    const row = this.pending();
    if (!row) return;
    const now = Date.now();
    const valid = (at: number | null | undefined, duration: number) =>
      !!at && at > now && at <= now + duration && at > row.through;
    const five = valid(reset, fiveHours) ? reset! : row.reset;
    const week = valid(weekly, 7 * 24 * 60 * minute) ? weekly! : row.weekly;
    if (five === row.reset && week === row.weekly) return;
    const started = row.reset && row.reset <= now && five !== row.reset && (!row.weekly || row.weekly > row.reset);
    this.db.prepare(`UPDATE quota_kickoff SET reset=?, weekly=?, through=?, result=?
      WHERE scope=? AND enabled>0 AND through=?`).run(five, week, started ? row.reset : row.through,
      started ? "Window already started" : row.result, row.scope, row.through);
    this.arm();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  // The existing server heartbeat notices wall-clock jumps on wake.
  reconcileWake() {
    if (Date.now() >= this.due) this.arm();
  }

  private arm() {
    clearTimeout(this.timer);
    this.due = Infinity;
    if (this.stopped) return;
    const row = this.pending();
    const reset = next(row);
    if (!row || !Number.isFinite(reset)) return;
    this.due = reset + minute;
    this.timer = setTimeout(() => {
      this.due = Infinity;
      void this.check(row, reset).catch(() => console.warn("Quota check unavailable"));
    }, Math.max(0, this.due - Date.now()));
    this.timer.unref?.();
  }

  private async check(row: Pending, reset: number) {
    if (this.stopped) return;
    if (Date.now() < reset + minute) return this.arm();
    const { scope } = row;
    // One atomic claim handles coincident weekly and session deadlines.
    const claim = this.db.prepare(`UPDATE quota_kickoff SET through=?, result='Unconfirmed',
      reset=CASE WHEN reset>? THEN reset END, weekly=CASE WHEN weekly>? THEN weekly END
      WHERE enabled=? AND scope=? AND (reset=? OR weekly=?) AND through < ?`)
      .run(reset, reset, reset, row.enabled, scope, reset, reset, reset);
    if (!claim.changes) return;
    this.arm();
    const finish = (message: string) => {
      if (!this.stopped) this.db.prepare("UPDATE quota_kickoff SET result=? WHERE scope=? AND through=?").run(message, scope, reset);
    };
    const blocked = () => {
      if (this.stopped) return "Stopped";
      const current = this.pending();
      if (current?.scope !== scope || current.enabled !== row.enabled || current.through !== reset) return "Account or setting changed";
      if (current.activity >= reset) return "User activity";
      return Date.now() >= reset + 2 * minute ? "Missed reset during downtime" : this.source.blocked();
    };
    const reason = blocked();
    if (reason) return finish(reason);
    const data = await this.source.read(reset).catch(() => null);
    const skip = blocked();
    if (skip) return finish(skip);
    if (!data) return finish("No verified account reading");
    if (data.scope !== scope) return this.select(null);
    if (!(data.observed >= reset + minute && data.observed <= Date.now() && Date.now() - data.observed < minute)) return finish("Stale reading");
    this.observe(data);
    if (data.state === "active" || this.pending()?.reset) return finish("Window already started");
    const left = Math.round((data.weekLeft ?? 0) * 10000) / 10000;
    if (!(left >= MIN_QUOTA_HEADROOM && left <= 1)) return finish("Weekly reserve unavailable");
    if (!this.source.sendIncludedOnly || row.enabled !== 2) return finish("Checked · no prompt");
    if (data.includedOnly !== true) return finish("Included usage unconfirmed");
    if (data.state !== "idle") return finish("Idle window unconfirmed");
    const sentAt = Date.now();
    try {
      const tokens = await this.source.sendIncludedOnly("Reply only OK", scope, () => !blocked() && !this.pending()?.reset);
      if (this.stopped || this.pending()?.scope !== scope) return;
      // Percentage can round to zero on a tiny turn. Wait past the moving-reset
      // tolerance for a single confirmation read. Never repeat the model turn.
      if (this.source.provider === "codex" || this.source.provider === "antigravity") {
        await new Promise<void>(resolve => setTimeout(resolve, 16000).unref());
      }
      if (this.stopped || this.pending()?.scope !== scope) return;
      const after = await this.source.read(reset);
      if (this.stopped || this.pending()?.scope !== scope || after?.scope !== scope || after.state !== "active" ||
          after.observed < sentAt || after.observed > Date.now() || !after.reset || after.reset <= Date.now() || after.reset > Date.now() + fiveHours) return;
      finish(tokens ? `Confirmed · ${tokens} tokens` : "Confirmed");
      this.observe(after);
    } catch {
      // Keep the claim unconfirmed. Never repeat a possibly delivered request.
    }
  }
}
