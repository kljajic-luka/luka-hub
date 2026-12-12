import fs from "node:fs";
import type { ClaudeRateLimitSnapshot, QuotaWindow } from "@luka-ai-hub/core";
import type { ObservationInput, ObservationStatus } from "./store.js";

/**
 * Quota readings for the brief and the (Phase 2+) dispatch gate. Read only:
 * - Claude: the statusLine file (`ops/claude-statusline.mjs`) and the hub's own
 *   last `rate_limit_event` (`.hub/claude-usage.json`), whichever is newer.
 * - Antigravity: the active account's cached reading, never a new `agy usage` call.
 * Never `/api/oauth/usage` (ADR 0024).
 */

/** Warning thresholds only. ADR 0059 keeps remaining capacity usable. */
export const CLAUDE_WEEKLY_GATE = 0.6;
/** Antigravity counts as low at 95% used in any window (same as the capacity switcher). */
export const AGY_LOW_USED = 0.95;
/** A reading older than this is shown as stale. */
export const QUOTA_STALE_MS = 24 * 60 * 60 * 1000;

function toIso(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    // Epoch seconds (Claude Code) or milliseconds.
    return new Date(value < 1e12 ? value * 1000 : value).toISOString();
  }
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return null;
}

function windowFrom(raw: unknown, window: QuotaWindow["window"]): QuotaWindow | null {
  if (!raw || typeof raw !== "object") return null;
  const w = raw as Record<string, unknown>;
  let used: number | null = null;
  if (typeof w.used_percentage === "number" && Number.isFinite(w.used_percentage)) used = w.used_percentage / 100;
  else if (typeof w.utilization === "number" && Number.isFinite(w.utilization)) {
    used = w.utilization > 1 ? w.utilization / 100 : w.utilization;
  }
  if (used === null) return null;
  return { window, usedFraction: Math.max(0, used), resetsAt: toIso(w.resets_at ?? w.resetsAt) };
}

/** Parses the statusLine file into the same shape as the hub's own Claude reading. */
export function parseStatusLineFile(raw: unknown): ClaudeRateLimitSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const file = raw as Record<string, unknown>;
  const limits = file.rate_limits as Record<string, unknown> | undefined;
  if (!limits || typeof limits !== "object") return null;
  const windows = [windowFrom(limits.five_hour, "5h"), windowFrom(limits.seven_day, "week")].filter(
    (w): w is QuotaWindow => w !== null
  );
  const observedAt = toIso(file.written_at);
  if (windows.length === 0 || !observedAt) return null;
  return { observedAt, windows };
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export interface ClaudeQuota {
  source: "statusline" | "hub_run";
  observedAt: string;
  fiveHour: QuotaWindow | null;
  week: QuotaWindow | null;
  stale: boolean;
}

export interface AgyQuota {
  account: string;
  observedAt: string;
  /** The most-used window across the account's groups. */
  worst: { group: string; window: QuotaWindow } | null;
  signedOut: boolean;
  low: boolean;
  stale: boolean;
}

export interface QuotaStatus {
  claude: ClaudeQuota | null;
  antigravity: AgyQuota | null;
  /** Would the Phase 2+ dispatcher be allowed to start a run now? */
  gate: { open: boolean; reasons: string[] };
}

export interface AgyQuotaReading {
  label: string;
  observedAt: string;
  groups: Array<{ name: string; windows: QuotaWindow[] }>;
  signedOut: boolean;
}

export interface QuotaSources {
  statusLineFile: string;
  claudeUsageFile: string;
  agy?: () => AgyQuotaReading | null;
}

export function pickClaudeReading(
  statusLine: ClaudeRateLimitSnapshot | null,
  hubRun: ClaudeRateLimitSnapshot | null,
  now: Date
): ClaudeQuota | null {
  const candidates: Array<[ClaudeQuota["source"], ClaudeRateLimitSnapshot]> = [];
  if (statusLine) candidates.push(["statusline", statusLine]);
  if (hubRun?.windows?.length && hubRun.observedAt) candidates.push(["hub_run", hubRun]);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => Date.parse(b[1].observedAt) - Date.parse(a[1].observedAt));
  const [source, snap] = candidates[0];
  return {
    source,
    observedAt: snap.observedAt,
    fiveHour: snap.windows.find((w) => w.window === "5h") ?? null,
    week: snap.windows.find((w) => w.window === "week") ?? null,
    stale: now.getTime() - Date.parse(snap.observedAt) > QUOTA_STALE_MS
  };
}

export function summarizeAgy(reading: AgyQuotaReading | null, now: Date): AgyQuota | null {
  if (!reading) return null;
  let worst: AgyQuota["worst"] = null;
  for (const group of reading.groups) {
    for (const window of group.windows) {
      if (!worst || window.usedFraction > worst.window.usedFraction) worst = { group: group.name, window };
    }
  }
  return {
    account: reading.label,
    observedAt: reading.observedAt,
    worst,
    signedOut: reading.signedOut,
    low: reading.signedOut || (worst ? worst.window.usedFraction >= AGY_LOW_USED : false),
    stale: now.getTime() - Date.parse(reading.observedAt) > QUOTA_STALE_MS
  };
}

export function quotaGate(claude: ClaudeQuota | null, agy: AgyQuota | null): QuotaStatus["gate"] {
  const reasons: string[] = [];
  if (!claude) reasons.push("no Claude reading");
  else if (claude.stale) reasons.push("Claude reading is over a day old");
  else if ([claude.week, claude.fiveHour].some(w => w && w.usedFraction >= 1)) {
    reasons.push("Claude quota exhausted");
  }
  if (agy && (agy.signedOut || (agy.worst?.window.usedFraction ?? 0) >= 1)) {
    reasons.push(`Antigravity ${agy.account} is ${agy.signedOut ? "signed out" : "out of quota"}`);
  }
  return { open: reasons.length === 0, reasons };
}

export function collectQuota(sources: QuotaSources, now: Date): QuotaStatus {
  const statusLine = parseStatusLineFile(readJson(sources.statusLineFile));
  const hubRun = readJson(sources.claudeUsageFile) as ClaudeRateLimitSnapshot | null;
  const claude = pickClaudeReading(statusLine, hubRun, now);
  const antigravity = summarizeAgy(sources.agy?.() ?? null, now);
  return { claude, antigravity, gate: quotaGate(claude, antigravity) };
}

export function quotaObservations(q: QuotaStatus): ObservationInput[] {
  const out: ObservationInput[] = [];
  if (q.claude) {
    const level: ObservationStatus = q.claude.stale
      ? "warn"
      : (q.claude.week?.usedFraction ?? 0) > CLAUDE_WEEKLY_GATE || (q.claude.fiveHour?.usedFraction ?? 0) >= 0.9
        ? "warn"
        : "ok";
    out.push({
      collector: "quota",
      subject: "quota:claude",
      idempotencyKey: `quota:claude:${q.claude.source}:${q.claude.observedAt}`,
      status: level,
      data: q.claude
    });
  }
  if (q.antigravity) {
    out.push({
      collector: "quota",
      subject: "quota:antigravity",
      idempotencyKey: `quota:antigravity:${q.antigravity.account}:${q.antigravity.observedAt}`,
      status: q.antigravity.low || q.antigravity.stale ? "warn" : "ok",
      data: q.antigravity
    });
  }
  return out;
}
