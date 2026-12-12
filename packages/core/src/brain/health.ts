/**
 * The Sunday 3-number health check (ADR 0042 decision 14, ledger P13, P14, B13). No model runs:
 *
 * 1. Re-explanation: a Bernoulli CUSUM over the `had_preference_correction` flag of the newest
 *    15 sessions, so a run of "I had to explain myself again" shows within a week or two.
 * 2. The rolling replay score: the with-brain hit rate over the newest 20 graded replay cases.
 * 3. The Brain Hygiene Ratio: how many of the brain's ids a turn cited in the last 30 days.
 *
 * Plus the Sunday digest's own stop gate (review under 4 minutes, 40% or more accepted), read
 * from `brain_digest_weeks`, and the size of each repo's `docs/LESSONS.md` against its cap.
 */

export const CUSUM_WINDOW = 15;
/** The stop gate: live re-explanation at or under 15%. */
export const CUSUM_P0 = 0.15;
/** The drift CUSUM watches for: re-explanation at 35%. */
export const CUSUM_P1 = 0.35;
/** About three corrections close together. */
export const CUSUM_H = 2;
export const HYGIENE_DAYS = 30;
export const REPLAY_WINDOW = 20;
export const REPLAY_TARGET = 0.75;
export const DIGEST_MAX_MINUTES = 4;
export const DIGEST_MIN_ACCEPT = 0.4;
/** ADR 0042 decision 14 / B13: the on-disk lessons file keeps at most 40 lessons. */
export const LESSONS_MAX = 40;

// ---- citations ----------------------------------------------------------------------------------

const BRAIN_ID = /\b(?:go|pr|ki)-\d{4}-\d{3}\b/g;
const TENSION = /\[Brain tension:\s*([^,\]]+?)\s*(?:,[^\]]*)?\]/g;

/**
 * The brain ids a reply cites: `go-`, `pr-` and `ki-` ids anywhere, and the id inside each
 * `[Brain tension: <id>, <date>]` callout (which may be any record id). Unique, in order.
 */
export function extractBrainCitations(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(TENSION)) {
    const id = m[1].trim().replace(/^`|`$/g, "");
    if (id && id.length <= 80) out.add(id);
  }
  for (const m of text.matchAll(BRAIN_ID)) out.add(m[0]);
  return [...out];
}

/** Every `go-`, `pr-` and `ki-` id the brain defines, from `core.md` and the topic files. */
export function brainRecordIds(texts: string[]): string[] {
  const out = new Set<string>();
  for (const text of texts) for (const m of text.matchAll(BRAIN_ID)) out.add(m[0]);
  return [...out].sort();
}

// ---- 1. re-explanation CUSUM --------------------------------------------------------------------

export interface CusumResult {
  /** Sessions in the window, oldest first. */
  n: number;
  corrections: number;
  rate: number | null;
  /** The CUSUM statistic after the newest session. */
  s: number;
  /** The highest the statistic reached in the window. */
  peak: number;
  alarm: boolean;
}

/**
 * Upper Bernoulli CUSUM (log-likelihood ratio of p1 against p0), run over the newest `window`
 * sessions, oldest first. Each correction adds ln(p1/p0) (about +0.85), each clean session adds
 * ln((1-p1)/(1-p0)) (about -0.27); the statistic never goes below 0, and reaching h raises the alarm.
 */
export function preferenceCusum(
  flags: boolean[],
  opts: { window?: number; p0?: number; p1?: number; h?: number } = {}
): CusumResult {
  const window = opts.window ?? CUSUM_WINDOW;
  const p0 = opts.p0 ?? CUSUM_P0;
  const p1 = opts.p1 ?? CUSUM_P1;
  const h = opts.h ?? CUSUM_H;
  const recent = flags.slice(-window);
  const up = Math.log(p1 / p0);
  const down = Math.log((1 - p1) / (1 - p0));
  let s = 0;
  let peak = 0;
  for (const hit of recent) {
    s = Math.max(0, s + (hit ? up : down));
    peak = Math.max(peak, s);
  }
  const corrections = recent.filter(Boolean).length;
  return { n: recent.length, corrections, rate: recent.length ? corrections / recent.length : null, s, peak, alarm: peak >= h };
}

// ---- 3. hygiene ratio ---------------------------------------------------------------------------

export interface BrainHit {
  id: string;
  citedCount: number;
  lastCitedAt: string;
}

export interface HygieneResult {
  ids: number;
  citedRecently: number;
  ratio: number | null;
  /** Ids nobody cited in the window, oldest-cited first (never-cited first of all). */
  cold: string[];
}

export function hygieneRatio(ids: string[], hits: BrainHit[], now: Date, days = HYGIENE_DAYS): HygieneResult {
  const since = now.getTime() - days * 24 * 60 * 60 * 1000;
  const byId = new Map(hits.map((h) => [h.id, h]));
  const recent = ids.filter((id) => {
    const h = byId.get(id);
    return h && Date.parse(h.lastCitedAt) >= since;
  });
  const cold = ids
    .filter((id) => !recent.includes(id))
    .sort((a, b) => (byId.get(a)?.lastCitedAt ?? "").localeCompare(byId.get(b)?.lastCitedAt ?? "") || a.localeCompare(b));
  return { ids: ids.length, citedRecently: recent.length, ratio: ids.length ? recent.length / ids.length : null, cold };
}

// ---- digest gate --------------------------------------------------------------------------------

export interface DigestWeekTally {
  week: string;
  openedAt?: string;
  finishedAt?: string;
  shown: number;
  accepted: number;
  dropped: number;
}

export interface DigestGateWeek {
  week: string;
  minutes: number | null;
  acceptRate: number | null;
  over: boolean;
}

export interface DigestGateResult {
  weeks: DigestGateWeek[];
  /** Two weeks running over 4 minutes or under 40% accepted (Slice 3's stop gate). */
  tripped: boolean;
}

export function digestGate(weeks: DigestWeekTally[]): DigestGateResult {
  const rows = weeks
    .filter((w) => w.shown > 0)
    .map((w) => {
      const minutes =
        w.openedAt && w.finishedAt ? Math.max(0, (Date.parse(w.finishedAt) - Date.parse(w.openedAt)) / 60_000) : null;
      const acceptRate = w.shown ? w.accepted / w.shown : null;
      const over = (minutes !== null && minutes > DIGEST_MAX_MINUTES) || (acceptRate !== null && acceptRate < DIGEST_MIN_ACCEPT);
      return { week: w.week, minutes, acceptRate, over };
    })
    .sort((a, b) => b.week.localeCompare(a.week));
  return { weeks: rows, tripped: rows.length >= 2 && rows[0].over && rows[1].over };
}

// ---- lessons cap --------------------------------------------------------------------------------

const LESSON_LINE = /^-\s*\d{4}-\d{2}-\d{2}:/;

export function countLessons(text: string): number {
  return text.split(/\r?\n/).filter((l) => LESSON_LINE.test(l.trim())).length;
}

export interface LessonsCapResult {
  /** The lessons file with the oldest lessons past the cap taken out. */
  kept: string;
  /** The lesson lines moved, in their original order. */
  moved: string[];
}

/**
 * Keeps the newest `max` lessons (newest are at the bottom) and returns the older ones, word for
 * word, for `docs/archive/lessons-log.md`. Headings and other lines stay where they are.
 */
export function capLessons(text: string, max = LESSONS_MAX): LessonsCapResult {
  const lines = text.split("\n");
  const lessonIdx = lines.flatMap((l, i) => (LESSON_LINE.test(l.trim()) ? [i] : []));
  const extra = lessonIdx.length - max;
  if (extra <= 0) return { kept: text, moved: [] };
  const drop = new Set(lessonIdx.slice(0, extra));
  return { kept: lines.filter((_, i) => !drop.has(i)).join("\n"), moved: lessonIdx.slice(0, extra).map((i) => lines[i]) };
}

export const LESSONS_LOG_HEADER =
  "# Lessons log\n\nOlder lessons moved out of `docs/LESSONS.md` when it went over 40 (ADR 0042 decision 14, ledger B13). Newest moves on top; each block keeps the lessons word for word.\n";

/** Puts a block of moved lessons at the top of the archive (under its header). */
export function prependLessonsLog(existing: string, moved: string[], date: string): string {
  if (moved.length === 0) return existing;
  const body = existing.startsWith("# Lessons log") ? existing.slice(LESSONS_LOG_HEADER.length).replace(/^\n+/, "") : existing.trim();
  const block = `## Moved ${date}\n\n${moved.join("\n")}\n`;
  return `${LESSONS_LOG_HEADER}\n${block}${body ? `\n${body.replace(/\n*$/, "\n")}` : ""}`;
}

// ---- report -------------------------------------------------------------------------------------

export interface HealthInput {
  now: Date;
  cusum: CusumResult;
  replay: { n: number; rate: number | null };
  hygiene: HygieneResult;
  digest: DigestGateResult;
  lessons: Array<{ repo: string; count: number }>;
}

const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);

/** The one line on Home. */
export function healthLine(h: HealthInput): string {
  const parts = [
    `Re-explained ${h.cusum.n ? `${h.cusum.corrections}/${h.cusum.n}` : "n/a"}${h.cusum.alarm ? " (drifting)" : ""}`,
    `replay ${pct(h.replay.rate)}${h.replay.n ? ` of ${h.replay.n}` : ""}`,
    `hygiene ${pct(h.hygiene.ratio)}`
  ];
  if (h.digest.tripped) parts.push("digest over budget 2 weeks");
  return parts.join(" · ");
}

export function renderHealthReport(h: HealthInput): string {
  const date = h.now.toISOString().slice(0, 10);
  const status = (ok: boolean | null, miss = "over") => (ok === null ? "no data yet" : ok ? "ok" : miss);
  const reOk = h.cusum.n === 0 ? null : !h.cusum.alarm && (h.cusum.rate ?? 0) <= CUSUM_P0;
  const replayOk = h.replay.rate === null ? null : h.replay.rate >= REPLAY_TARGET;
  const lines = [
    `# Brain health (${date})`,
    "",
    "Zero-LLM Sunday check (ADR 0042 decision 14). Stop building when all three hold: re-explanation at or under 15%, replay at or over 75%, digest under 4 minutes.",
    "",
    "| Number | Value | Target | Status |",
    "|---|---|---|---|",
    `| Re-explanation (newest ${CUSUM_WINDOW} sessions) | ${h.cusum.n ? `${h.cusum.corrections}/${h.cusum.n} (${pct(h.cusum.rate)}), CUSUM ${h.cusum.s.toFixed(2)} (peak ${h.cusum.peak.toFixed(2)}, alarm at ${CUSUM_H})` : "no sessions"} | <= 15%, no alarm | ${status(reOk)} |`,
    `| Replay (newest ${REPLAY_WINDOW} graded cases, with brain) | ${h.replay.n ? `${pct(h.replay.rate)} of ${h.replay.n}` : "not graded"} | >= 75% | ${status(replayOk, "below")} |`,
    `| Hygiene (ids cited in ${HYGIENE_DAYS} days) | ${h.hygiene.ids ? `${h.hygiene.citedRecently}/${h.hygiene.ids} (${pct(h.hygiene.ratio)})` : "no ids"} | rising | ${h.hygiene.ids ? "watch" : "no data yet"} |`,
    "",
    "## Sunday digest",
    "",
    h.digest.weeks.length
      ? h.digest.weeks
          .slice(0, 4)
          .map(
            (w) =>
              `- ${w.week}: ${w.minutes === null ? "review not finished" : `${w.minutes.toFixed(1)} min`}, ${pct(w.acceptRate)} accepted${w.over ? " (over budget)" : ""}`
          )
          .join("\n")
      : "- No digest shown yet.",
    h.digest.tripped ? "\nTwo weeks running over budget: tighten the capture gate (Slice 3 stop gate)." : "",
    "",
    "## Cold ids",
    "",
    h.hygiene.cold.length ? `Not cited in ${HYGIENE_DAYS} days: ${h.hygiene.cold.join(", ")}. Prune or reword at the next review.` : "Every id was cited.",
    "",
    "## Lessons files",
    "",
    h.lessons.length ? h.lessons.map((l) => `- ${l.repo}: ${l.count}/${LESSONS_MAX}${l.count > LESSONS_MAX ? " (over the cap)" : ""}`).join("\n") : "- No repo lessons.",
    ""
  ];
  return lines.filter((l, i, all) => !(l === "" && all[i - 1] === "")).join("\n");
}

export interface HealthSources {
  now: Date;
  /** Newest sessions, oldest first, with the correction flag. */
  sessions: Array<{ corrected: boolean }>;
  /** Every graded replay case (any run). */
  grades: Array<{ brain: boolean; at: string }>;
  /** `core.md` and the cloud-safe topic files, for the ids the brain defines. */
  brainTexts: string[];
  hits: BrainHit[];
  weeks: DigestWeekTally[];
  lessons: Array<{ repo: string; count: number }>;
}

/**
 * The newest `window` grades, but a run graded in one sitting (one timestamp) is never split:
 * the window grows to take the whole of the oldest run it reaches.
 */
export function newestGrades<T extends { at: string }>(grades: T[], window = REPLAY_WINDOW): T[] {
  const sorted = [...grades].sort((a, b) => b.at.localeCompare(a.at));
  if (sorted.length <= window) return sorted;
  const edge = sorted[window - 1].at;
  return sorted.filter((g, i) => i < window || g.at === edge);
}

/** Puts the three numbers together from what the hub (or the CLI) read. */
export function buildHealth(src: HealthSources): HealthInput {
  const recent = newestGrades(src.grades, REPLAY_WINDOW);
  return {
    now: src.now,
    cusum: preferenceCusum(src.sessions.map((s) => s.corrected)),
    replay: { n: recent.length, rate: recent.length ? recent.filter((g) => g.brain).length / recent.length : null },
    hygiene: hygieneRatio(brainRecordIds(src.brainTexts), src.hits, src.now),
    digest: digestGate(src.weeks),
    lessons: src.lessons
  };
}

/** Reads `grades.jsonl` text (one JSON grade per line), skipping lines that do not parse. */
export function parseGradesJsonl(text: string): Array<{ caseId: string; brain: boolean; none: boolean; at: string }> {
  const out: Array<{ caseId: string; brain: boolean; none: boolean; at: string }> = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const g = JSON.parse(line) as { caseId?: unknown; brain?: unknown; none?: unknown; at?: unknown };
      if (typeof g.caseId === "string" && typeof g.brain === "boolean" && typeof g.none === "boolean" && typeof g.at === "string") {
        out.push({ caseId: g.caseId, brain: g.brain, none: g.none, at: g.at });
      }
    } catch {
      // A torn line is skipped; the rest still count.
    }
  }
  return out;
}

export const HEALTH_REPORT_PATH = "review/health.md";
export const EVAL_RESULTS_DIR = "review/eval-results";
