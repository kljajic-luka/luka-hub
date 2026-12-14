/**
 * The "Finished 4 min ago · 14:32" line under an agent reply.
 *
 * A saved reply is written when its turn ends, so its `createdAt` is the finish time.
 * While the reply is still the live, unsaved copy, `createdAt` is the start time and
 * `lastEventAt` (ms) is the last stream event, so the later of the two is used.
 */

export function finishedAtMs(createdAt: string | null | undefined, lastEventAt?: number | null): number | null {
  const created = createdAt ? Date.parse(createdAt) : Number.NaN;
  const candidates = [created, typeof lastEventAt === "number" ? lastEventAt : Number.NaN].filter(
    (n) => Number.isFinite(n) && n > 86_400_000
  );
  return candidates.length ? Math.max(...candidates) : null;
}

/** "just now", "1 min ago", "1 h 12 min ago", then by calendar day: "yesterday", "3 days ago". */
export function formatAgo(thenMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - thenMs) / 1000));
  if (sec < 45) return "just now";
  const min = Math.max(1, Math.round(sec / 60));
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `${h} h ${m} min ago` : `${h} h ago`;
  const days = Math.max(1, calendarDaysBetween(thenMs, nowMs));
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/** Whole calendar days from the day of `thenMs` to the day of `nowMs` (local time, DST-safe). */
function calendarDaysBetween(thenMs: number, nowMs: number): number {
  const a = new Date(thenMs);
  const b = new Date(nowMs);
  const dayA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const dayB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((dayB - dayA) / 86_400_000);
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Clock time, with the date in front once it is not today: "14:32" or "Dec 10, 14:32". */
export function formatClock(thenMs: number, nowMs: number, locale?: string): string {
  const then = new Date(thenMs);
  const time = then.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (sameDay(then, new Date(nowMs))) return time;
  const sameYear = then.getFullYear() === new Date(nowMs).getFullYear();
  const date = then.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" })
  });
  return `${date}, ${time}`;
}

export type FinishKind = "finished" | "stopped" | "failed";

export function finishKind(meta: { error?: string; interrupted?: unknown } | null | undefined): FinishKind {
  if (!meta) return "finished";
  if (meta.interrupted || meta.error === "Aborted") return "stopped";
  if (meta.error) return "failed";
  return "finished";
}

const LABEL: Record<FinishKind, string> = { finished: "Finished", stopped: "Stopped", failed: "Failed" };

export function finishedLine(kind: FinishKind, thenMs: number, nowMs: number, locale?: string): string {
  return `${LABEL[kind]} ${formatAgo(thenMs, nowMs)} · ${formatClock(thenMs, nowMs, locale)}`;
}
