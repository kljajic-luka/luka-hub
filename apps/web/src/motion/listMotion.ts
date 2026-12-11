/**
 * List insert and remove (ADR 0048 E1, report 4.6): a row grows in or collapses out over
 * `--dur-list` (220 ms); rows that arrive together start `--stagger-list` (40 ms) apart, and
 * only the first five are staggered. Pure bookkeeping here; `MotionList.tsx` renders it.
 */

export type ListPhase = "idle" | "in" | "out";

export interface ListEntry<T> {
  key: string;
  item: T;
  phase: ListPhase;
  /** Position among the rows that arrived in the same change (drives the stagger). */
  order: number;
}

/** At most this many rows get their own delay; later ones start with the fifth. */
export const STAGGER_CAP = 5;

export function staggerIndex(order: number): number {
  return Math.min(Math.max(0, order), STAGGER_CAP - 1);
}

/**
 * The next list to render: `next` in order, with rows that just left kept in their old place
 * as "out" until `settle` drops them. `animate` false (first render, a key press, a whole
 * new list) gives plain idle rows.
 */
export function reconcileList<T>(prev: ListEntry<T>[], next: T[], keyOf: (item: T) => string, animate: boolean): ListEntry<T>[] {
  const nextKeys = new Set(next.map(keyOf));
  const before = new Map(prev.filter((e) => e.phase !== "out").map((e) => [e.key, e]));
  const survives = [...before.keys()].some((k) => nextKeys.has(k));
  // Nothing in common: the list was replaced (another project, another filter), not edited.
  if (!animate || (before.size > 0 && !survives)) {
    return next.map((item) => ({ key: keyOf(item), item, phase: "idle", order: 0 }));
  }
  let entering = 0;
  const out: ListEntry<T>[] = next.map((item) => {
    const key = keyOf(item);
    const was = before.get(key);
    if (was) return { key, item, phase: was.phase, order: was.order };
    const entry: ListEntry<T> = { key, item, phase: "in", order: entering };
    entering += 1;
    return entry;
  });
  // Leaving rows go back in after the row they used to follow.
  let anchor: string | null = null;
  for (const e of prev) {
    if (nextKeys.has(e.key)) {
      if (e.phase !== "out") anchor = e.key;
      continue;
    }
    const at: number = anchor === null ? 0 : out.findIndex((o) => o.key === anchor && o.phase !== "out") + 1;
    let insertAt = at;
    while (insertAt < out.length && out[insertAt].phase === "out") insertAt += 1;
    out.splice(insertAt, 0, { key: e.key, item: e.item, phase: "out", order: 0 });
  }
  return out;
}

/** After the motion: "in" rows are plain rows, "out" rows are gone. */
export function settleList<T>(entries: ListEntry<T>[]): ListEntry<T>[] {
  return entries.filter((e) => e.phase !== "out").map((e) => (e.phase === "idle" ? e : { ...e, phase: "idle", order: 0 }));
}
