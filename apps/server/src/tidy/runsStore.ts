import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { medianOf } from "./evalGate.js";
import type { TidyCleanResult, TidyRunMode } from "./stream.js";

/**
 * `tidy_runs` (ADR 0061 decision 8, "log now, learn later"): one row per Tidy up press, kept
 * only in the hub's local database. The texts are stored with secrets masked. Nothing here is
 * fed back to a model; slice 5 reads it for the eval set and the weekly numbers.
 */
export const TIDY_RUNS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS tidy_runs (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    workspace_id TEXT,
    thread_id TEXT,
    status TEXT NOT NULL CHECK(status IN ('done', 'failed_open', 'cancelled')),
    raw_text TEXT NOT NULL,
    cleaned_text TEXT,
    sent_text TEXT,
    masked_count INTEGER NOT NULL DEFAULT 0,
    agent TEXT,
    model TEXT,
    kind TEXT,
    ambition TEXT,
    trailer_parsed INTEGER NOT NULL DEFAULT 0,
    refs_json TEXT NOT NULL DEFAULT '[]',
    questions_json TEXT NOT NULL DEFAULT '[]',
    guard_json TEXT NOT NULL DEFAULT '[]',
    attempts_json TEXT NOT NULL DEFAULT '[]',
    first_word_ms INTEGER,
    total_ms INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    outcome TEXT CHECK(outcome IS NULL OR outcome IN ('sent_as_is', 'edited', 'undone')),
    outcome_json TEXT,
    outcome_at TEXT,
    mode TEXT NOT NULL DEFAULT 'clean',
    choices_json TEXT NOT NULL DEFAULT '[]',
    clashes_json TEXT NOT NULL DEFAULT '[]'
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_tidy_runs_created ON tidy_runs(created_at);
`;

export const TIDY_OUTCOMES = ["sent_as_is", "edited", "undone"] as const;
export type TidyRunOutcome = (typeof TIDY_OUTCOMES)[number];

/** What the composer reports once Luka has sent, edited or undone a tidy (slice 2 sends it). */
export interface TidyOutcomeReport {
  outcome: TidyRunOutcome;
  /** The text that went to the agent, secrets already masked by the caller. */
  sentText?: string;
  /** Chips shown and dropped, restores tapped, answers picked: free-form, size-capped JSON. */
  detail?: Record<string, unknown>;
}

export interface TidyRunRow {
  id: string;
  createdAt: string;
  workspaceId: string | null;
  threadId: string | null;
  status: TidyCleanResult["status"];
  rawText: string;
  cleanedText: string | null;
  sentText: string | null;
  maskedCount: number;
  agent: string | null;
  model: string | null;
  kind: string | null;
  ambition: string | null;
  mode: TidyRunMode;
  choices: unknown[];
  clashes: unknown[];
  trailerParsed: boolean;
  refs: unknown[];
  questions: unknown[];
  guard: unknown[];
  attempts: unknown[];
  firstWordMs: number | null;
  totalMs: number;
  error: string | null;
  outcome: TidyRunOutcome | null;
  outcomeDetail: Record<string, unknown> | null;
  outcomeAt: string | null;
}

/** One week of Tidy up in numbers, for the line on Home (ADR 0061 decision 8). */
export interface TidyWeek {
  /** Finished tidies; `settled` of them were sent, edited or undone. */
  runs: number;
  settled: number;
  sentAsIs: number;
  undone: number;
  firstWordMs: number | null;
  questions: { answered: number; open: number; dismissed: number };
  clashes: { shown: number; dismissed: number };
}

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const part = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

const percent = (n: number, of: number) => `${Math.round((n / of) * 100)}%`;

/** "12 tidied · 75% sent as is · 8% undone · first words 0.7 s · questions 4 answered, 6 left open". */
export function tidyWeekLine(week: TidyWeek): string | null {
  if (week.runs === 0) return null;
  const { answered, open, dismissed } = week.questions;
  const asked = [answered ? `${answered} answered` : "", open ? `${open} left open` : "", dismissed ? `${dismissed} dismissed` : ""].filter(Boolean);
  return [
    `${week.runs} tidied`,
    ...(week.settled ? [`${percent(week.sentAsIs, week.settled)} sent as is`, `${percent(week.undone, week.settled)} undone`] : []),
    ...(week.firstWordMs === null ? [] : [`first words ${(week.firstWordMs / 1000).toFixed(1)} s`]),
    ...(asked.length ? [`questions ${asked.join(", ")}`] : []),
    ...(week.clashes.shown ? [`clashes ${week.clashes.shown} shown, ${week.clashes.dismissed} dismissed`] : [])
  ].join(" · ");
}

const OUTCOME_DETAIL_MAX = 8_000;

function parseJson<T>(text: unknown, fallback: T): T {
  if (typeof text !== "string") return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export class TidyRunsStore {
  constructor(private readonly db: DatabaseSync) {}

  /** Writes the row for one finished run and returns its id. */
  record(result: TidyCleanResult, where: { workspaceId?: string | null; threadId?: string | null; at?: string } = {}): string {
    const id = randomUUID();
    // A restructure has no kind of its own: it regroups a text whose run already has one.
    const done = result.status === "done" && result.mode === "clean";
    this.db
      .prepare(
        `INSERT INTO tidy_runs (
           id, created_at, workspace_id, thread_id, status, raw_text, cleaned_text, masked_count, agent, model,
           kind, ambition, trailer_parsed, refs_json, questions_json, guard_json, attempts_json, first_word_ms, total_ms, error,
           mode, choices_json, clashes_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        where.at ?? new Date().toISOString(),
        where.workspaceId ?? null,
        where.threadId ?? null,
        result.status,
        result.rawMasked,
        result.cleanedMasked,
        result.maskedCount,
        result.agent ?? null,
        result.model ?? null,
        done ? result.trailer.kind : null,
        done ? result.trailer.ambition : null,
        result.trailer.parsed ? 1 : 0,
        JSON.stringify(result.trailer.refs),
        JSON.stringify(result.trailer.questions),
        JSON.stringify(result.hitsMasked),
        JSON.stringify(result.attempts),
        result.firstWordMs ?? null,
        Math.round(result.totalMs),
        result.error ?? null,
        result.mode,
        JSON.stringify(result.choices),
        JSON.stringify(result.clashes)
      );
    return id;
  }

  /** Records what Luka did with a tidy. The first report wins; false when the id is unknown or already settled. */
  setOutcome(id: string, report: TidyOutcomeReport, at = new Date().toISOString()): boolean {
    const detail = report.detail ? JSON.stringify(report.detail) : null;
    const res = this.db
      .prepare(`UPDATE tidy_runs SET outcome = ?, sent_text = ?, outcome_json = ?, outcome_at = ? WHERE id = ? AND outcome IS NULL`)
      .run(report.outcome, report.sentText ?? null, detail && detail.length <= OUTCOME_DETAIL_MAX ? detail : null, at, id);
    return Number(res.changes) > 0;
  }

  get(id: string): TidyRunRow | null {
    const r = this.db.prepare(`SELECT * FROM tidy_runs WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      createdAt: String(r.created_at),
      workspaceId: (r.workspace_id as string | null) ?? null,
      threadId: (r.thread_id as string | null) ?? null,
      status: r.status as TidyCleanResult["status"],
      rawText: String(r.raw_text),
      cleanedText: (r.cleaned_text as string | null) ?? null,
      sentText: (r.sent_text as string | null) ?? null,
      maskedCount: Number(r.masked_count),
      agent: (r.agent as string | null) ?? null,
      model: (r.model as string | null) ?? null,
      kind: (r.kind as string | null) ?? null,
      ambition: (r.ambition as string | null) ?? null,
      mode: (r.mode as TidyRunMode | null) ?? "clean",
      choices: parseJson(r.choices_json, []),
      clashes: parseJson(r.clashes_json, []),
      trailerParsed: Number(r.trailer_parsed) === 1,
      refs: parseJson(r.refs_json, []),
      questions: parseJson(r.questions_json, []),
      guard: parseJson(r.guard_json, []),
      attempts: parseJson(r.attempts_json, []),
      firstWordMs: r.first_word_ms === null || r.first_word_ms === undefined ? null : Number(r.first_word_ms),
      totalMs: Number(r.total_ms),
      error: (r.error as string | null) ?? null,
      outcome: (r.outcome as TidyRunOutcome | null) ?? null,
      outcomeDetail: parseJson<Record<string, unknown> | null>(r.outcome_json, null),
      outcomeAt: (r.outcome_at as string | null) ?? null
    };
  }

  /** The numbers since a moment. Restructure runs are left out: each one belongs to a tidy already counted. */
  week(since: string): TidyWeek {
    const rows = this.db
      .prepare(`SELECT first_word_ms, outcome, outcome_json FROM tidy_runs WHERE created_at >= ? AND status = 'done' AND mode = 'clean'`)
      .all(since) as { first_word_ms: number | null; outcome: TidyRunOutcome | null; outcome_json: string | null }[];
    const week: TidyWeek = {
      runs: rows.length,
      settled: 0,
      sentAsIs: 0,
      undone: 0,
      firstWordMs: medianOf(rows.flatMap((r) => (r.first_word_ms === null ? [] : [Number(r.first_word_ms)]))),
      questions: { answered: 0, open: 0, dismissed: 0 },
      clashes: { shown: 0, dismissed: 0 }
    };
    for (const r of rows) {
      if (!r.outcome) continue;
      week.settled += 1;
      if (r.outcome === "sent_as_is") week.sentAsIs += 1;
      if (r.outcome === "undone") week.undone += 1;
      // The detail is what a browser reported: read only as counts.
      const detail = part(parseJson<unknown>(r.outcome_json, null));
      const questions = part(detail.questions);
      const clashes = part(detail.clashes);
      week.questions.answered += count(questions.answered);
      week.questions.open += count(questions.open);
      week.questions.dismissed += count(questions.dropped);
      week.clashes.shown += count(clashes.shown);
      week.clashes.dismissed += count(clashes.dismissed);
    }
    return week;
  }

  count(): number {
    return Number((this.db.prepare(`SELECT COUNT(*) AS n FROM tidy_runs`).get() as { n: number }).n);
  }
}
