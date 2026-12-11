/** Times of day for the hub's own nightly work: the quiet-hour update and the project sweeps. */

export interface ClockTime {
  hour: number;
  minute: number;
}

/** `HH:MM`, else the fallback. */
export function parseClock(value: string | undefined, fallback: ClockTime): ClockTime {
  const m = (value ?? "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (m && Number(m[1]) < 24 && Number(m[2]) < 60) return { hour: Number(m[1]), minute: Number(m[2]) };
  return fallback;
}

export function formatClock(t: ClockTime): string {
  return `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;
}

/** The night `now` belongs to (the date its window opened), or null outside the window. */
export function nightWindow(now: Date, time: ClockTime, windowMs: number): string | null {
  const pad = (n: number) => String(n).padStart(2, "0");
  for (const daysBack of [0, 1]) {
    const opened = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack, time.hour, time.minute);
    const since = now.getTime() - opened.getTime();
    if (since >= 0 && since < windowMs) return `${opened.getFullYear()}-${pad(opened.getMonth() + 1)}-${pad(opened.getDate())}`;
  }
  return null;
}
