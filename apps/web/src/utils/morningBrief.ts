import type { BriefLevel, MorningBriefRecord } from "../types.ts";

/** ADR 0024: which brief the card shows, and how. Pure, so it is easy to test. */

const DISMISS_KEY = "luka-hub-brief-dismissed";

/** `?brief=YYYY-MM-DD` (the push's Open link) or null. */
export function briefDateFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get("brief");
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/** `?thread=<id>` (iPhone push notification deep link) or null. */
export function threadIdFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get("thread")?.trim();
  return value ? value : null;
}

/**
 * Show a pending brief until Luka gives a verdict or hides it for the session.
 * A brief opened from the push (`?brief=`) always shows, verdict or not.
 */
export function shouldShowBrief(
  brief: MorningBriefRecord | null,
  opts: { openedDate: string | null; dismissedDate: string | null }
): boolean {
  if (!brief) return false;
  if (opts.openedDate === brief.date) return true;
  return brief.status === "pending" && opts.dismissedDate !== brief.date;
}

export function readDismissedBrief(): string | null {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

export function writeDismissedBrief(date: string): void {
  try {
    window.sessionStorage.setItem(DISMISS_KEY, date);
  } catch {
    // Ignore storage errors; the card just shows again on reload.
  }
}

export function levelDotClass(level: BriefLevel): string {
  if (level === "fail") return "bg-danger";
  if (level === "warn") return "bg-attention";
  if (level === "ok") return "bg-success";
  return "bg-fg-3";
}

export function verdictLabel(brief: MorningBriefRecord): string | null {
  if (brief.status === "pending") return null;
  const word = brief.status === "approved" ? "Approved" : brief.status === "edited" ? "Edited" : "Rejected";
  return brief.reason ? `${word}: ${brief.reason}` : word;
}

/** Line marks the brief uses (✓ · ! ✗) mapped to a level, for the line colour. */
export function lineLevel(line: string): BriefLevel | null {
  const mark = line.charAt(0);
  if (mark === "✓") return "ok";
  if (mark === "!") return "warn";
  if (mark === "✗") return "fail";
  return null;
}

/** Generated ratings in archived briefs predate ADR 0065. Hide them when displaying a brief. */
export function isRetiredAutoRunLine(line: string): boolean {
  return line.startsWith("! Day-14 verdict for F") || line.startsWith("· Cohort K14:");
}
