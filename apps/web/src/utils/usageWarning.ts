import type { AccountSnapshot, QuotaWindow } from "../types.ts";

/**
 * Calm UI (ADR 0066 decision 9): the title bar shows usage only when there is something to
 * say. This is a warning, never a gate: nothing here blocks a send or switches an account.
 */
export const USAGE_WARN_PCT = 80;
/** A reading this old no longer says much about the weekly window. */
export const USAGE_STALE_MS = 24 * 60 * 60_000;

export type UsageSignal =
  | { kind: "exhausted"; window: QuotaWindow["window"]; pct: number }
  | { kind: "warn"; window: QuotaWindow["window"]; pct: number }
  | { kind: "unknown" }
  | { kind: "stale" };

const rolledOver = (w: QuotaWindow, now: number) => {
  const reset = w.resetsAt ? Date.parse(w.resetsAt) : Number.NaN;
  return Number.isFinite(reset) && reset <= now;
};
/** The whole per cent the pill prints, so the rule and the number never disagree. */
const pctOf = (w: QuotaWindow) => Math.round(Math.min(1, Math.max(0, w.usedFraction)) * 100);

/**
 * ADR 0075 F30 and 0066 decision 9: the few words beside the engine on the phone. Only a warning
 * from 80% or an exhausted window: an unknown or old reading is no news there, it stays in the
 * usage details on demand. Display only; it never holds a send.
 */
export function engineUsageNotice(signal: UsageSignal | null): string | null {
  if (!signal) return null;
  if (signal.kind === "exhausted") return "Out of usage";
  if (signal.kind === "warn") return `${signal.pct}% used`;
  return null;
}

/**
 * Why the usage pill should show, most urgent first, or null when the reading is fresh and
 * both windows are under 80%. Out of usage beats a warning; a missing or failed reading beats
 * an old one.
 */
export function usageSignal(snap: AccountSnapshot | undefined, now = Date.now()): UsageSignal | null {
  if (!snap) return null;
  const group = snap.quota.groups.find((g) => g.name === snap.quota.activeGroup) ?? snap.quota.groups[0];
  const windows = (group?.windows ?? []).filter((w) => w.window === "5h" || w.window === "week");
  const live = windows.filter((w) => !rolledOver(w, now));
  const out = live.find((w) => w.status === "rejected" || pctOf(w) >= 100);
  if (out) return { kind: "exhausted", window: out.window, pct: pctOf(out) };
  // The fuller window is the one to name.
  const near = live.filter((w) => pctOf(w) >= USAGE_WARN_PCT || w.status === "allowed_warning").sort((a, b) => pctOf(b) - pctOf(a))[0];
  if (near) return { kind: "warn", window: near.window, pct: pctOf(near) };
  if (snap.quota.error || windows.length === 0) return { kind: "unknown" };
  const observed = snap.quota.observedAt ? Date.parse(snap.quota.observedAt) : Number.NaN;
  const week = windows.find((w) => w.window === "week");
  if ((week && rolledOver(week, now)) || (Number.isFinite(observed) && now - observed >= USAGE_STALE_MS)) return { kind: "stale" };
  return null;
}
