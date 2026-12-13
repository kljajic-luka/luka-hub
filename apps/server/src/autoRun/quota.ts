import { parseAgyUsage, quotaGroupForModel, type AgyQuotaGroup, type ClaudeRateLimitSnapshot } from "@luka-ai-hub/core";

/**
 * Quota readings and delta calculation for both Google (`agy usage --json`) and Claude
 * (`rate_limit_event` / statusLine) pools (ADR 0032 slices 3 & 5, report R5 & R12).
 * Reset epochs are never guessed across: a reset boundary yields `reset` / `unknown`.
 */

/** Exclusive floor. Every positive share is usable (ADR 0059). */
export const MIN_QUOTA_HEADROOM = 0;
const RESET_SHIFT_MS = 60_000;

export interface QuotaWindowReading {
  window: "5h" | "week";
  /** 0-1, how much of the window is used. */
  usedFraction: number;
  resetsAt: string | null;
}

export interface QuotaReading {
  at: string;
  /** The quota group the model belongs to, e.g. "Gemini Models" or "Claude". */
  group: string;
  windows: QuotaWindowReading[];
  /** The smallest share left across the group's windows, 0-1. */
  headroom: number;
  /** The window that has the least left (the one that limits the account). */
  limiting: "5h" | "week" | null;
}

function buildQuotaReading(group: string, windows: QuotaWindowReading[], at: string): QuotaReading | null {
  if (windows.length === 0) return null;
  let headroom = 1;
  let limiting: QuotaReading["limiting"] = null;
  for (const w of windows) {
    const left = 1 - w.usedFraction;
    if (limiting === null || left < headroom) {
      headroom = left;
      limiting = w.window;
    }
  }
  return {
    at,
    group,
    windows: windows.map((w) => ({ window: w.window, usedFraction: w.usedFraction, resetsAt: w.resetsAt })),
    headroom,
    limiting
  };
}

/** The reading from pre-parsed `AgyUsage` groups (used for cached UI display before Start). */
export function readingFromAgyGroups(groups: readonly AgyQuotaGroup[], modelLabel: string, at: string): QuotaReading | null {
  const mutable = [...groups];
  const group = quotaGroupForModel(mutable, modelLabel) ?? mutable.find((g) => /gemini/i.test(g.name));
  if (!group) return null;
  return buildQuotaReading(group.name, group.windows, at);
}

/** The reading for the auto-run model's quota group, or null when `agy usage` gave none. */
export function readingFromUsage(json: unknown, modelLabel: string, now: Date): QuotaReading | null {
  return readingFromAgyGroups(parseAgyUsage(json), modelLabel, now.toISOString());
}

/** Converts a Claude rate-limit snapshot to the shared `QuotaReading` shape. */
export function readingFromClaudeSnapshot(snapshot: ClaudeRateLimitSnapshot | null | undefined): QuotaReading | null {
  if (!snapshot || !Array.isArray(snapshot.windows) || snapshot.windows.length === 0) return null;
  const windows = snapshot.windows.map((w) => ({
    window: w.window,
    usedFraction: w.usedFraction,
    resetsAt: w.resetsAt
  }));
  return buildQuotaReading("Claude", windows, snapshot.observedAt);
}

/** Codex's plan windows in the same shape (ADR 0057, slice e). */
export function readingFromCodexSnapshot(snapshot: { observedAt: string; windows: readonly QuotaWindowReading[] } | null | undefined): QuotaReading | null {
  if (!snapshot || !Array.isArray(snapshot.windows) || snapshot.windows.length === 0) return null;
  return buildQuotaReading("Codex", snapshot.windows.map((w) => ({ window: w.window, usedFraction: w.usedFraction, resetsAt: w.resetsAt })), snapshot.observedAt);
}

const WINDOW_WORDS = { "5h": "5-hour", week: "weekly" } as const;

/** Whether the account has room to start a run, and the plain reason when it does not. */
export function quotaRoom(
  reading: QuotaReading,
  min = MIN_QUOTA_HEADROOM,
  now?: Date
): { ok: boolean; reason?: string; blocking?: { window: "5h" | "week"; left: number; min: number } } {
  if (now && reading.windows.length > 0) {
    const active = reading.windows.filter((w) => !w.resetsAt || !(Date.parse(w.resetsAt) <= now.getTime()));
    if (active.length === 0) return { ok: true };
    let headroom = 1;
    let limiting: QuotaReading["limiting"] = null;
    for (const w of active) {
      const left = 1 - w.usedFraction;
      if (limiting === null || left < headroom) {
        headroom = left;
        limiting = w.window;
      }
    }
    if (headroom > min) return { ok: true };
    const left = Math.round(headroom * 100);
    const window = limiting ? WINDOW_WORDS[limiting] : "quota";
    const resets = active.find((w) => w.window === limiting)?.resetsAt;
    return {
      ok: false,
      reason: `the ${reading.group} ${window} window has ${left}% left${resets ? `, it resets ${resets}` : ""}`,
      ...(limiting ? { blocking: { window: limiting, left: headroom, min } } : {})
    };
  }
  if (reading.headroom > min) return { ok: true };
  const left = Math.round(reading.headroom * 100);
  const window = reading.limiting ? WINDOW_WORDS[reading.limiting] : "quota";
  const resets = reading.windows.find((w) => w.window === reading.limiting)?.resetsAt;
  return {
    ok: false,
    reason: `the ${reading.group} ${window} window has ${left}% left${resets ? `, it resets ${resets}` : ""}`,
    ...(reading.limiting ? { blocking: { window: reading.limiting, left: reading.headroom, min } } : {})
  };
}

/** A window whose reset has passed since the reading counts as full. */
export function claudeRoom(reading: QuotaReading, now: Date): { ok: boolean; reason?: string; blocking?: { window: "5h" | "week"; left: number; min: number } } {
  for (const w of reading.windows) {
    if (w.resetsAt && Date.parse(w.resetsAt) <= now.getTime()) continue;
    const min = MIN_QUOTA_HEADROOM;
    const left = 1 - w.usedFraction;
    const room = quotaRoom({ ...reading, headroom: left, limiting: w.window }, min);
    if (!room.ok) return { ...room, blocking: { window: w.window, left, min } };
  }
  return { ok: true };
}

export type QuotaDeltaStatus = "measured" | "reset" | "unknown";

export interface QuotaWindowDelta {
  window: "5h" | "week";
  status: QuotaDeltaStatus;
  points: number | null;
  reason?: string;
}

export interface QuotaPoolDelta {
  status: QuotaDeltaStatus;
  /** Weekly pool percentage points consumed (`QG` or `QC`), null when reset or unknown. */
  weeklyPoints: number | null;
  /** 5-hour window points consumed (kept separate from weekly, never added to it). */
  fiveHourPoints: number | null;
  reason?: string;
  windows: QuotaWindowDelta[];
}

function windowDelta(
  window: "5h" | "week",
  before: QuotaReading | undefined,
  after: QuotaReading | undefined
): QuotaWindowDelta {
  if (!before || !after) {
    return { window, status: "unknown", points: null, reason: "missing before or after quota snapshot" };
  }
  const b = before.windows.find((x) => x.window === window);
  const a = after.windows.find((x) => x.window === window);
  if (!b || !a) {
    return { window, status: "unknown", points: null, reason: "window missing in quota snapshot" };
  }
  if (a.usedFraction < b.usedFraction) {
    return { window, status: "reset", points: null, reason: "usage dropped across a reset boundary" };
  }
  const bReset = b.resetsAt ? Date.parse(b.resetsAt) : Number.NaN;
  const aReset = a.resetsAt ? Date.parse(a.resetsAt) : Number.NaN;
  if (Number.isFinite(bReset) && Number.isFinite(aReset) && Math.abs(aReset - bReset) > RESET_SHIFT_MS) {
    return { window, status: "reset", points: null, reason: "reset epoch changed between snapshots" };
  }
  const afterMs = Date.parse(after.at);
  if (Number.isFinite(bReset) && Number.isFinite(afterMs) && bReset <= afterMs && (!Number.isFinite(aReset) || aReset > bReset + RESET_SHIFT_MS)) {
    return { window, status: "reset", points: null, reason: "window passed its reset time before the run finished" };
  }
  return {
    window,
    status: "measured",
    points: Math.round((a.usedFraction - b.usedFraction) * 1000) / 10
  };
}

/**
 * Honest quota delta across a run or review: returns `reset` or `unknown` whenever a reset
 * epoch boundary was crossed or snapshots are missing, instead of guessing. Weekly and 5h
 * windows stay separate.
 */
export function quotaDelta(before: QuotaReading | undefined, after: QuotaReading | undefined): QuotaPoolDelta {
  const week = windowDelta("week", before, after);
  const fiveHour = windowDelta("5h", before, after);
  const windows = [fiveHour, week].filter((d) => {
    const hasB = Boolean(before?.windows.some((x) => x.window === d.window));
    const hasA = Boolean(after?.windows.some((x) => x.window === d.window));
    return hasB || hasA || d.window === "week";
  });
  return {
    status: week.status,
    weeklyPoints: week.status === "measured" ? week.points : null,
    fiveHourPoints: fiveHour.status === "measured" ? fiveHour.points : null,
    ...(week.reason ? { reason: week.reason } : {}),
    windows
  };
}

/** How much of each window a run used, from the readings before and after it (account-wide: other use shows up too). */
export function quotaSpent(before: QuotaReading | undefined, after: QuotaReading | undefined): { window: "5h" | "week"; points: number }[] {
  if (!before || !after) return [];
  return quotaDelta(before, after)
    .windows.filter((d): d is { window: "5h" | "week"; status: "measured"; points: number } => d.status === "measured" && d.points !== null)
    .map((d) => ({ window: d.window, points: d.points }));
}
