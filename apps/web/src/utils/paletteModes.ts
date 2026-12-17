/** Session 10: classify before querying. Scoped commands never send text to message search. */
type PaletteMode = "all" | "commands" | "work" | "slash";

export function parsePaletteMode(raw: string): { mode: PaletteMode; text: string } {
  const query = raw.trim();
  const mode: PaletteMode = ({ ">": "commands", "@": "work", "/": "slash" } as Record<string, PaletteMode | undefined>)[query[0] ?? ""] ?? "all";
  return { mode, text: (mode === "all" ? query : query.slice(1)).trim() };
}

type RangePair = [number, number];
const normalized = (ch: string) => ch.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** Return original UTF-16 offsets (never half of a surrogate). Prefer one contiguous span,
 * otherwise the tightest ordered match. Word initials beat equally compact interior matches. */
export function fuzzyMatch(label: string, query: string): { ranges: RangePair[]; cost: number } | null {
  const needle = [...normalized(query.trim())].filter(c => !/\s/u.test(c));
  if (!needle.length || needle.length > 160) return null;
  const chars: Array<{ ch: string; start: number; end: number; boundary: boolean }> = [];
  let at = 0, boundary = true;
  for (const c of label) {
    for (const ch of normalized(c)) chars.push({ ch, start: at, end: at + c.length, boundary });
    boundary = /[^\p{L}\p{N}]/u.test(c);
    at += c.length;
  }
  let best: { ranges: RangePair[]; cost: number } | null = null;
  for (let i = 0; i < chars.length; i++) {
    if (chars[i]!.ch !== needle[0]) continue;
    const indices = [i];
    let j = i + 1;
    for (let k = 1; k < needle.length; k++) {
      while (j < chars.length && chars[j]!.ch !== needle[k]) j++;
      if (j === chars.length) break;
      indices.push(j++);
    }
    if (indices.length !== needle.length) continue;
    const span = indices[indices.length - 1]! - i + 1;
    const cost = (span - needle.length) * 2 + (chars[i]!.boundary ? 0 : 7)
      + indices.slice(1).filter((n, k) => n > indices[k]! + 1 && !chars[n]!.boundary).length * 3 + i / (1 + chars.length);
    if (best && best.cost <= cost) continue;
    const ranges: RangePair[] = [];
    for (const n of indices) {
      const { start, end } = chars[n]!;
      const last = ranges[ranges.length - 1];
      if (last && last[1] >= start) last[1] = end;
      else ranges.push([start, end]);
    }
    best = { ranges, cost };
  }
  return best;
}

// Only these fixed, non-content-bearing ids get a local usage score. Never persist dynamic
// ids (projects, threads, passages), labels, snippets or queries. Scores age by half weekly.
const QUICK_IDS = ["tidy-prompt", "hand-off", "transcript-detail", "usage", "settings", "new-thread", "diff-drawer", "open-outputs", "open-context", "open-health", "next-needs-you", "auto-runs", "home"];
export const slashAction = (id: string) => QUICK_IDS.includes(id);
export type HistoryEntry = { id: string; weight: number; at: number };
const HISTORY_KEY = "luka_palette_action_usage_v1";

export function readHistory(): HistoryEntry[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((e): e is HistoryEntry => !!e && QUICK_IDS.includes(e.id) && Number.isFinite(e.at) && Number.isFinite(e.weight) && e.weight > 0 && e.weight <= 32).slice(0, QUICK_IDS.length) : [];
  } catch { return []; }
}
export function historyScore(h: readonly HistoryEntry[], id: string, now: number): number {
  const e = h.find(v => v.id === id);
  return e ? e.weight * 2 ** (-Math.max(0, now - e.at) / 604_800_000) : 0;
}
export function recordChoice(h: readonly HistoryEntry[], id: string, now: number): HistoryEntry[] {
  if (!QUICK_IDS.includes(id)) return [...h];
  return [{ id, weight: Math.min(32, 1 + historyScore(h, id, now)), at: now }, ...h.filter(e => e.id !== id)].slice(0, QUICK_IDS.length);
}
export function rememberChoice(id: string) {
  if (!QUICK_IDS.includes(id)) return;
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(recordChoice(readHistory(), id, Date.now()))); } catch { /* storage unavailable */ }
}
