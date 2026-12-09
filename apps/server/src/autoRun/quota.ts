import { parseAgyUsage, quotaGroupForModel } from "@luka-ai-hub/core";

/**
 * One Google account's quota for the auto-run model (ADR 0032 slice 3, report R5). Each of the
 * three accounts is its own pool, so headroom is read per account, from `agy usage --json`
 * run with that account's own HOME (read-only: no model turn, no quota spent).
 */

/** A slot with less than this share left in its limiting window does not start a run. */
export const MIN_QUOTA_HEADROOM = 0.2;

export interface QuotaWindowReading {
  window: "5h" | "week";
  /** 0-1, how much of the window is used. */
  usedFraction: number;
  resetsAt: string | null;
}

export interface QuotaReading {
  at: string;
  /** The quota group the model belongs to, e.g. "Gemini Models". */
  group: string;
  windows: QuotaWindowReading[];
  /** The smallest share left across the group's windows, 0-1. */
  headroom: number;
  /** The window that has the least left (the one that limits the account). */
  limiting: "5h" | "week" | null;
}

/** The reading for the auto-run model's quota group, or null when `agy usage` gave none. */
export function readingFromUsage(json: unknown, modelLabel: string, now: Date): QuotaReading | null {
  const groups = parseAgyUsage(json);
  const group = quotaGroupForModel(groups, modelLabel) ?? groups.find((g) => /gemini/i.test(g.name));
  if (!group || group.windows.length === 0) return null;
  let headroom = 1;
  let limiting: QuotaReading["limiting"] = null;
  for (const w of group.windows) {
    // Rounded: agy reports what is used, and 1 - (1 - 0.2) is 0.19999999999999996, which would
    // turn away an account with exactly the 20% a run needs.
    const left = Math.round((1 - w.usedFraction) * 10_000) / 10_000;
    if (limiting === null || left < headroom) {
      headroom = left;
      limiting = w.window;
    }
  }
  return {
    at: now.toISOString(),
    group: group.name,
    windows: group.windows.map((w) => ({ window: w.window, usedFraction: w.usedFraction, resetsAt: w.resetsAt })),
    headroom,
    limiting
  };
}

const WINDOW_WORDS = { "5h": "5-hour", week: "weekly" } as const;

/** Whether the account has room to start a run, and the plain reason when it does not. */
export function quotaRoom(reading: QuotaReading, min = MIN_QUOTA_HEADROOM): { ok: boolean; reason?: string } {
  if (reading.headroom >= min) return { ok: true };
  const left = Math.round(reading.headroom * 100);
  const window = reading.limiting ? WINDOW_WORDS[reading.limiting] : "quota";
  const resets = reading.windows.find((w) => w.window === reading.limiting)?.resetsAt;
  return { ok: false, reason: `the ${reading.group} ${window} window has ${left}% left (a run needs ${Math.round(min * 100)}%)${resets ? `, it resets ${resets}` : ""}` };
}

/** How much of each window a run used, from the readings before and after it (account-wide: other use shows up too). */
export function quotaSpent(before: QuotaReading | undefined, after: QuotaReading | undefined): { window: "5h" | "week"; points: number }[] {
  if (!before || !after) return [];
  const out: { window: "5h" | "week"; points: number }[] = [];
  for (const w of after.windows) {
    const b = before.windows.find((x) => x.window === w.window);
    // A window that reset in between has no honest difference.
    if (!b || w.usedFraction < b.usedFraction) continue;
    out.push({ window: w.window, points: Math.round((w.usedFraction - b.usedFraction) * 1000) / 10 });
  }
  return out;
}
