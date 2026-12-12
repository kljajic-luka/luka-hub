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
  weekLeft: number | null;
  includedOnly: boolean;
  state: "active" | "idle" | "unknown";
}

// Only full account reads establish identity. Sparse events are hints, never proof of idle.
export function codexWindow(read: CodexAccountRead): WindowCheck | null {
  const raw = read.rateLimits as { limitId?: string; credits?: { hasCredits?: boolean; unlimited?: boolean } } | null;
  if (read.accountType !== "chatgpt" || read.planType !== "plus" || !read.accountId || raw?.limitId !== "codex") return null;
  const snap = parseCodexRateLimits(raw);
  const five = snap?.windows.find(w => w.window === "5h");
  const week = snap?.windows.find(w => w.window === "week");
  if (!five || (snap?.planType && snap.planType !== read.planType)) return null;
  const reset = five.resetsAt ? Date.parse(five.resetsAt) : null;
  return {
    scope: "codex:" + createHash("sha256").update(read.accountId).digest("hex") + ":codex",
    observed: Date.now(), reset,
    weekLeft: week?.resetsAt && Date.parse(week.resetsAt) > Date.now() ? 1 - week.usedFraction : null,
    includedOnly: read.allowed === true && raw.credits?.hasCredits === false && raw.credits.unlimited === false,
    state: reset && reset > Date.now() && five.usedFraction > 0 ? "active" : "unknown"
  };
}

interface Pending { scope: string; reset: number | null; through: number; result: string | null }
interface Source {
  read(): Promise<WindowCheck | null>;
  blocked(): string | null;
  // No production provider currently proves idle and guarantees subscription-only isolation.
  send?: (prompt: "Reply only OK") => Promise<void>;
}

/** One selected pool. The high-water mark survives disable, sign-out and process loss. */
export class QuotaKickoff {
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private due = Infinity;

  // The existing server heartbeat can notice a wall-clock jump while Node timers
  // were suspended. No timer, DB access or network request added to idle ticks.
  reconcileWake() {
    if (Date.now() >= this.due) this.arm();
  }

  constructor(private db: DatabaseSync, private source: Source) {
    db.exec(`CREATE TABLE IF NOT EXISTS quota_kickoff (
      scope TEXT PRIMARY KEY, enabled INTEGER NOT NULL, reset INTEGER,
      through INTEGER NOT NULL DEFAULT 0, result TEXT
    )`);
    this.arm();
  }

  private pending() {
    return this.db.prepare("SELECT scope, reset, through, result FROM quota_kickoff WHERE enabled=1").get() as unknown as Pending | undefined;
  }

  status() {
    const row = this.pending();
    return {
      enabled: !!row,
      lastReset: row?.through ? new Date(row.through).toISOString() : null,
      checkAt: row?.reset ? new Date(row.reset + minute).toISOString() : null,
      result: row?.result ?? null
    };
  }

  select(reading: WindowCheck | null) {
    this.db.prepare("UPDATE quota_kickoff SET enabled=0, reset=NULL WHERE enabled=1").run();
    if (reading) {
      this.db.prepare(`INSERT INTO quota_kickoff(scope,enabled) VALUES(?,1)
        ON CONFLICT(scope) DO UPDATE SET enabled=1`).run(reading.scope);
      this.observe(reading);
    }
    this.arm();
  }

  observe(reading: WindowCheck | null) {
    const row = this.pending();
    if (!row) return;
    if (!reading || reading.scope !== row.scope) return this.select(null);
    if (reading.state === "active") this.updateReset(reading.reset);
  }

  updateReset(reset: number | null) {
    const row = this.pending();
    if (!row || !reset || reset <= Date.now() || reset > Date.now() + fiveHours || row.reset === reset) return;
    const started = row.reset !== null && row.reset <= Date.now();
    this.db.prepare(`UPDATE quota_kickoff SET reset=?, through=CASE WHEN ? THEN reset ELSE through END,
      result=CASE WHEN ? THEN 'Window already started' ELSE result END
      WHERE scope=? AND enabled=1 AND through < ?`).run(reset, Number(started), Number(started), row.scope, reset);
    this.arm();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private arm() {
    clearTimeout(this.timer);
    this.due = Infinity;
    if (this.stopped) return;
    const row = this.pending();
    if (!row?.reset) return;
    const { scope, reset } = row;
    this.due = reset + minute;
    this.timer = setTimeout(() => {
      this.due = Infinity;
      void this.check(scope, reset).catch(() => console.warn("Quota check unavailable"));
    }, Math.max(0, reset + minute - Date.now()));
    this.timer.unref?.();
  }

  private async check(scope: string, reset: number) {
    if (this.stopped) return;
    if (Date.now() < reset + minute) return this.arm();
    // Claim before any I/O. A crash, lost reply or concurrent timer cannot retry it.
    const claim = this.db.prepare(`UPDATE quota_kickoff SET through=?, reset=NULL, result='Unconfirmed'
      WHERE enabled=1 AND scope=? AND reset=? AND through < ?`).run(reset, scope, reset, reset);
    if (!claim.changes) return;
    const finish = (message: string) => {
      if (!this.stopped) this.db.prepare("UPDATE quota_kickoff SET result=? WHERE scope=? AND through=?").run(message, scope, reset);
    };
    const blocked = () => Date.now() >= reset + 2 * minute ? "Missed reset during downtime" : this.source.blocked();
    const reason = blocked();
    if (reason) return finish(reason);
    const data = await this.source.read().catch(() => null);
    if (this.stopped || this.pending()?.scope !== scope) return;
    if (!data) return finish("No verified account reading");
    if (data.scope !== scope) return this.select(null);
    const skip = blocked();
    if (skip) return finish(skip);
    if (!(data.observed >= reset + minute && data.observed <= Date.now() && Date.now() - data.observed < minute)) return finish("Stale reading");
    if (data.reset && data.reset > Date.now()) {
      if (data.state === "active") this.updateReset(data.reset);
      return finish(data.state === "active" ? "Window already started" : "New reset reported, activity unconfirmed");
    }
    if (this.pending()?.reset) return finish("Reset changed");
    const left = Math.round((data.weekLeft ?? 0) * 10000) / 10000;
    if (!(left >= MIN_QUOTA_HEADROOM && left <= 1)) return finish("Weekly reserve unavailable");
    if (!data.includedOnly) return finish("Included usage unconfirmed");
    if (data.state !== "idle" || !this.source.send) {
      return finish(data.reset ? "Previous reset still reported, idle unconfirmed" : "No reset reported, idle unconfirmed");
    }
    const sentAt = Date.now();
    try {
      await this.source.send("Reply only OK");
      const after = await this.source.read();
      if (this.stopped || this.pending()?.scope !== scope || after?.scope !== scope || after.state !== "active" ||
          after.observed < sentAt || after.observed > Date.now() || !after.reset || after.reset <= Date.now() || after.reset > Date.now() + fiveHours) return;
      finish("Confirmed");
      this.updateReset(after.reset);
    } catch {
      // Leave the durable claim unconfirmed. Never repeat a possibly delivered request.
    }
  }
}
