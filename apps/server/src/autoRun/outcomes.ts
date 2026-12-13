import type { DatabaseSync } from "node:sqlite";
import { clipWords } from "./prompt.js";
import { findingLabel, normalizePath, type Finding, type FindingSource, type ProofKind } from "./findings.js";
import type { AutoRunRecord } from "./ledger.js";
import { CLAUDE_SLOT, CODEX_SLOT } from "./lanes.js";
import { quotaDelta, type QuotaDeltaStatus } from "./quota.js";
import { summarizeThroughput, type AutoRunThroughputSummary } from "./throughput.js";

export type { AutoRunThroughputSummary };

/**
 * End-to-end auto-run outcomes & measurement (ADR 0032 slice 5, reports R11 & R12).
 *
 * Joins each finding's attempts (`AutoRunRecord`), merge SHAs, reverts (`AutoRunRevert`),
 * stage breaches (`AutoRunBreach`), Claude reviews, provider quota deltas (`QG` / `QC`),
 * active owner attention (`A`), post-merge exposures, and Luka's day-14 verdict into
 * durable SQLite tables (`finding_outcomes`, `finding_outcome_events`,
 * `auto_run_slot_requests`).
 *
 * Key invariants:
 * - Distinct findings are the unit of value (`K14`): retries, repairs or bundled fixes never
 *   earn double credit.
 * - Censored (< 14 days since merge) and unseen (`not_seen` or unrated) merges stay
 *   separate from confirmed negatives in `K14` and smoothed precision.
 * - Quota reset boundaries and missing snapshots stay `reset` / `unknown` (never guessed).
 * - Zero denominators yield `null` (undefined), never `Infinity` or `NaN`.
 */

export const MATURITY_DAYS = 14;
export const MATURITY_MS = MATURITY_DAYS * 86_400_000;
const EXPOSURE_COOLDOWN_MS = 30 * 60_000;
const MAX_ACTIVE_OWNER_DELTA_MS = 30 * 60_000;

export const OUTCOME_VERDICTS = ["kept_noticed", "kept_unnoticed", "undo_dislike", "not_seen"] as const;
export type OutcomeVerdict = (typeof OUTCOME_VERDICTS)[number];

export const VERDICT_LABELS: Record<OutcomeVerdict, string> = {
  kept_noticed: "kept & noticed",
  kept_unnoticed: "kept, no difference noticed",
  undo_dislike: "undo / dislike",
  not_seen: "haven't seen yet"
};

export type OutcomeStage =
  | "selected"
  | "reproduced"
  | "fixed"
  | "proved"
  | "reviewed"
  | "merged"
  | "held"
  | "failed"
  | "stopped"
  | "reverted"
  | "kept_noticed";

export interface FindingOutcomeRecord {
  runId: string;
  findingId: number;
  batchId: string | null;
  slot: number;
  source: FindingSource;
  journey: string;
  route: string | null;
  title: string;
  proofKind: ProofKind;
  model: string | null;
  effort: string | null;
  status: string;
  stage: OutcomeStage;
  baseSha: string | null;
  headSha: string | null;
  mergeCommit: string | null;
  prUrl: string | null;
  revertStatus: string | null;
  revertCommit: string | null;
  revertPrUrl: string | null;
  partialReversal: boolean;
  reversalReason: string | null;
  breachStage: string | null;
  breachLimit: string | null;
  breachTriage: string | null;
  breachWhy: string | null;
  holdReason: string | null;
  filesChanged: number | null;
  linesChanged: number | null;
  productionLines: number | null;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cacheReadTokens: number;
  toolCalls: number;
  claudeReviewed: boolean;
  claudeInputTokens: number;
  claudeOutputTokens: number;
  claudeCacheReadTokens: number;
  claudeDurationMs: number;
  activeOwnerMs: number;
  fixMs: number;
  proofMs: number;
  proofRuns: number;
  trainWaitMs: number;
  trainServiceMs: number;
  ciWaitMs: number;
  ciExecutions: number;
  mainCiExecutions: number;
  ciWallMs: number;
  ciBilledMinutes: number;
  publishAttempts: number;
  maxQueueDepth: number;
  qgPoints: number | null;
  qg5hPoints: number | null;
  qgStatus: QuotaDeltaStatus;
  qcPoints: number | null;
  qc5hPoints: number | null;
  qcStatus: QuotaDeltaStatus;
  exposures: number;
  lastExposedAt: string | null;
  verdict: OutcomeVerdict | null;
  verdictReason: string | null;
  verdictAt: string | null;
  verdictVia: "receipt" | "brief" | "override" | null;
  retroCandidateId: string | null;
  startedAt: string;
  finishedAt: string | null;
  mergedAt: string | null;
  updatedAt: string;
}

export interface FindingOutcomeEvent {
  runId: string;
  eventId: string;
  findingId: number;
  stage: string;
  detail: string | null;
  occurredAt: string;
}

export interface VerdictCandidate {
  findingId: number;
  label: string;
  runId: string;
  title: string;
  route: string | null;
  prUrl: string | null;
  mergeCommit: string | null;
  mergedAt: string;
  ageDays: number;
  mature: boolean;
  exposures: number;
  verdict: OutcomeVerdict | null;
  verdictLabel: string | null;
  verdictAt: string | null;
}

export interface SourceCohortSummary {
  source: FindingSource;
  observed: number;
  declined: number;
  sourceCorrectness: number | null;
  attempts: number;
  merged: number;
  held: number;
  failed: number;
  reverted: number;
  confirmedK14: number;
  unknownMature: number;
  smoothedPrecision: number;
  medianInputTokens: number;
  medianOutputTokens: number;
}

export interface AutoRunCohortSummary {
  at: string;
  maturityDays: number;
  k14: {
    confirmed: number;
    matureLabeled: number;
    unknownMature: number;
    lowerBound: number;
    upperBound: number;
    pendingCensored: number;
    earlyNoticed: number;
    revertedOrDisliked: number;
    keptNoDifference: number;
    notSeenMature: number;
    smoothedPrecision: number;
    smoothedNumerator: number;
    smoothedDenominator: number;
  };
  slots: {
    requested: number;
    started: number;
    emptyQueue: number;
    skipped: number;
  };
  yield: {
    k14PerRequestedSlot: number | null;
    k14PerDay: number | null;
    cohortDays: number;
  };
  costs: {
    activeOwnerMinutes: number;
    activeMinutesPerK14: number | null;
    qgKnownPoints: number;
    qgStatus: "measured" | "partial" | "unknown";
    qgPerK14: number | null;
    qg5hPoints: number;
    qcKnownPoints: number;
    qcStatus: "measured" | "partial" | "unknown";
    qcPerK14: number | null;
    qc5hPoints: number;
    googleTokens: { input: number; output: number; thinking: number; cacheRead: number };
    claudeTokens: { input: number; output: number; cacheRead: number };
    /** Runs that ended on the Codex seat (ADR 0057, slice e). A run that moved seats counts for the seat it ended on. */
    codexTokens: { input: number; output: number; cacheRead: number };
  };
  bySource: SourceCohortSummary[];
  throughput: AutoRunThroughputSummary;
}

export const OUTCOMES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS finding_outcomes (
    run_id TEXT PRIMARY KEY,
    finding_id INTEGER NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
    batch_id TEXT,
    slot INTEGER NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('luka', 'qa-kit')),
    journey TEXT NOT NULL,
    route TEXT,
    title TEXT NOT NULL,
    proof_kind TEXT NOT NULL CHECK(proof_kind IN ('vitest', 'browser')),
    model TEXT,
    effort TEXT,
    status TEXT NOT NULL DEFAULT 'running',
    stage TEXT NOT NULL DEFAULT 'selected',
    base_sha TEXT,
    head_sha TEXT,
    merge_commit TEXT,
    pr_url TEXT,
    revert_status TEXT,
    revert_commit TEXT,
    revert_pr_url TEXT,
    partial_reversal INTEGER NOT NULL DEFAULT 0,
    reversal_reason TEXT,
    breach_stage TEXT,
    breach_limit TEXT,
    breach_triage TEXT,
    breach_why TEXT,
    hold_reason TEXT,
    files_changed INTEGER,
    lines_changed INTEGER,
    production_lines INTEGER,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    thinking_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    tool_calls INTEGER NOT NULL DEFAULT 0,
    claude_reviewed INTEGER NOT NULL DEFAULT 0,
    claude_input_tokens INTEGER NOT NULL DEFAULT 0,
    claude_output_tokens INTEGER NOT NULL DEFAULT 0,
    claude_cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    claude_duration_ms INTEGER NOT NULL DEFAULT 0,
    active_owner_ms INTEGER NOT NULL DEFAULT 0,
    fix_ms INTEGER NOT NULL DEFAULT 0,
    proof_ms INTEGER NOT NULL DEFAULT 0,
    proof_runs INTEGER NOT NULL DEFAULT 0,
    train_wait_ms INTEGER NOT NULL DEFAULT 0,
    train_service_ms INTEGER NOT NULL DEFAULT 0,
    ci_wait_ms INTEGER NOT NULL DEFAULT 0,
    ci_executions INTEGER NOT NULL DEFAULT 0,
    main_ci_executions INTEGER NOT NULL DEFAULT 0,
    ci_wall_ms INTEGER NOT NULL DEFAULT 0,
    ci_billed_minutes INTEGER NOT NULL DEFAULT 0,
    publish_attempts INTEGER NOT NULL DEFAULT 0,
    max_queue_depth INTEGER NOT NULL DEFAULT 0,
    qg_points REAL,
    qg_5h_points REAL,
    qg_status TEXT NOT NULL DEFAULT 'unknown' CHECK(qg_status IN ('measured', 'reset', 'unknown')),
    qc_points REAL,
    qc_5h_points REAL,
    qc_status TEXT NOT NULL DEFAULT 'unknown' CHECK(qc_status IN ('measured', 'reset', 'unknown')),
    exposures INTEGER NOT NULL DEFAULT 0,
    last_exposed_at TEXT,
    verdict TEXT CHECK(verdict IN ('kept_noticed', 'kept_unnoticed', 'undo_dislike', 'not_seen')),
    verdict_reason TEXT,
    verdict_at TEXT,
    verdict_via TEXT CHECK(verdict_via IN ('receipt', 'brief', 'override')),
    retro_candidate_id TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    merged_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_finding_outcomes_finding
    ON finding_outcomes(finding_id, started_at);
  CREATE INDEX IF NOT EXISTS idx_finding_outcomes_merge_commit
    ON finding_outcomes(merge_commit);
  CREATE INDEX IF NOT EXISTS idx_finding_outcomes_merged_at
    ON finding_outcomes(merged_at);

  CREATE TABLE IF NOT EXISTS finding_outcome_events (
    run_id TEXT NOT NULL REFERENCES finding_outcomes(run_id) ON DELETE CASCADE,
    event_id TEXT NOT NULL,
    finding_id INTEGER NOT NULL,
    stage TEXT NOT NULL,
    detail TEXT,
    occurred_at TEXT NOT NULL,
    PRIMARY KEY (run_id, event_id)
  );

  CREATE INDEX IF NOT EXISTS idx_finding_outcome_events_finding
    ON finding_outcome_events(finding_id, occurred_at);

  CREATE TABLE IF NOT EXISTS auto_run_slot_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT NOT NULL,
    slot INTEGER NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('started', 'empty_queue', 'skipped')),
    run_id TEXT,
    reason TEXT,
    requested_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_slot_requests_at
    ON auto_run_slot_requests(requested_at);
`;

interface OutcomeRow {
  run_id: string;
  finding_id: number;
  batch_id: string | null;
  slot: number;
  source: string;
  journey: string;
  route: string | null;
  title: string;
  proof_kind: string;
  model: string | null;
  effort: string | null;
  status: string;
  stage: string;
  base_sha: string | null;
  head_sha: string | null;
  merge_commit: string | null;
  pr_url: string | null;
  revert_status: string | null;
  revert_commit: string | null;
  revert_pr_url: string | null;
  partial_reversal: number;
  reversal_reason: string | null;
  breach_stage: string | null;
  breach_limit: string | null;
  breach_triage: string | null;
  breach_why: string | null;
  hold_reason: string | null;
  files_changed: number | null;
  lines_changed: number | null;
  production_lines: number | null;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  cache_read_tokens: number;
  tool_calls: number;
  claude_reviewed: number;
  claude_input_tokens: number;
  claude_output_tokens: number;
  claude_cache_read_tokens: number;
  claude_duration_ms: number;
  active_owner_ms: number;
  fix_ms?: number;
  proof_ms?: number;
  proof_runs?: number;
  train_wait_ms?: number;
  train_service_ms?: number;
  ci_wait_ms?: number;
  ci_executions?: number;
  main_ci_executions?: number;
  ci_wall_ms?: number;
  ci_billed_minutes?: number;
  publish_attempts?: number;
  max_queue_depth?: number;
  qg_points: number | null;
  qg_5h_points: number | null;
  qg_status: string;
  qc_points: number | null;
  qc_5h_points: number | null;
  qc_status: string;
  exposures: number;
  last_exposed_at: string | null;
  verdict: string | null;
  verdict_reason: string | null;
  verdict_at: string | null;
  verdict_via: string | null;
  retro_candidate_id: string | null;
  started_at: string;
  finished_at: string | null;
  merged_at: string | null;
  updated_at: string;
}

function toOutcome(r: OutcomeRow): FindingOutcomeRecord {
  return {
    runId: r.run_id,
    findingId: Number(r.finding_id),
    batchId: r.batch_id,
    slot: Number(r.slot),
    source: r.source as FindingSource,
    journey: r.journey,
    route: r.route,
    title: r.title,
    proofKind: r.proof_kind as ProofKind,
    model: r.model,
    effort: r.effort,
    status: r.status,
    stage: r.stage as OutcomeStage,
    baseSha: r.base_sha,
    headSha: r.head_sha,
    mergeCommit: r.merge_commit,
    prUrl: r.pr_url,
    revertStatus: r.revert_status,
    revertCommit: r.revert_commit,
    revertPrUrl: r.revert_pr_url,
    partialReversal: Boolean(r.partial_reversal),
    reversalReason: r.reversal_reason,
    breachStage: r.breach_stage,
    breachLimit: r.breach_limit,
    breachTriage: r.breach_triage,
    breachWhy: r.breach_why,
    holdReason: r.hold_reason,
    filesChanged: r.files_changed === null ? null : Number(r.files_changed),
    linesChanged: r.lines_changed === null ? null : Number(r.lines_changed),
    productionLines: r.production_lines === null ? null : Number(r.production_lines),
    inputTokens: Number(r.input_tokens) || 0,
    outputTokens: Number(r.output_tokens) || 0,
    thinkingTokens: Number(r.thinking_tokens) || 0,
    cacheReadTokens: Number(r.cache_read_tokens) || 0,
    toolCalls: Number(r.tool_calls) || 0,
    claudeReviewed: Boolean(r.claude_reviewed),
    claudeInputTokens: Number(r.claude_input_tokens) || 0,
    claudeOutputTokens: Number(r.claude_output_tokens) || 0,
    claudeCacheReadTokens: Number(r.claude_cache_read_tokens) || 0,
    claudeDurationMs: Number(r.claude_duration_ms) || 0,
    activeOwnerMs: Number(r.active_owner_ms) || 0,
    fixMs: Number(r.fix_ms) || 0,
    proofMs: Number(r.proof_ms) || 0,
    proofRuns: Number(r.proof_runs) || 0,
    trainWaitMs: Number(r.train_wait_ms) || 0,
    trainServiceMs: Number(r.train_service_ms) || 0,
    ciWaitMs: Number(r.ci_wait_ms) || 0,
    ciExecutions: Number(r.ci_executions) || 0,
    mainCiExecutions: Number(r.main_ci_executions) || 0,
    ciWallMs: Number(r.ci_wall_ms) || 0,
    ciBilledMinutes: Number(r.ci_billed_minutes) || 0,
    publishAttempts: Number(r.publish_attempts) || 0,
    maxQueueDepth: Number(r.max_queue_depth) || 0,
    qgPoints: r.qg_points === null ? null : Number(r.qg_points),
    qg5hPoints: r.qg_5h_points === null ? null : Number(r.qg_5h_points),
    qgStatus: r.qg_status as QuotaDeltaStatus,
    qcPoints: r.qc_points === null ? null : Number(r.qc_points),
    qc5hPoints: r.qc_5h_points === null ? null : Number(r.qc_5h_points),
    qcStatus: r.qc_status as QuotaDeltaStatus,
    exposures: Number(r.exposures) || 0,
    lastExposedAt: r.last_exposed_at,
    verdict: r.verdict as OutcomeVerdict | null,
    verdictReason: r.verdict_reason,
    verdictAt: r.verdict_at,
    verdictVia: r.verdict_via as FindingOutcomeRecord["verdictVia"],
    retroCandidateId: r.retro_candidate_id,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    mergedAt: r.merged_at,
    updatedAt: r.updated_at
  };
}

function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

export function ageDaysSince(iso: string | null | undefined, now: Date): number {
  if (!iso) return 0;
  const ms = now.getTime() - Date.parse(iso);
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 86_400_000) : 0;
}

export function isMatureMerge(mergedAt: string | null | undefined, now: Date): boolean {
  if (!mergedAt) return false;
  const ms = now.getTime() - Date.parse(mergedAt);
  return Number.isFinite(ms) && ms >= MATURITY_MS;
}

export function isReversedOutcome(o: Pick<FindingOutcomeRecord, "revertStatus" | "partialReversal" | "verdict">): boolean {
  return o.revertStatus === "merged" || o.partialReversal || o.verdict === "undo_dislike";
}

export function matchesExposure(
  outcome: Pick<FindingOutcomeRecord, "journey" | "route">,
  event: { route: string; surface?: string }
): boolean {
  const eventRoute = event.route || "/";
  const eventJourney = normalizePath(eventRoute);
  const wantsAutoRuns = Boolean(outcome.route && /[?&]autoRuns=1\b/.test(outcome.route));
  if (wantsAutoRuns) {
    return event.surface === "auto-runs" || /[?&]autoRuns=1\b/.test(eventRoute);
  }
  const wantsBrief = Boolean(outcome.route && /[?&]brief=/.test(outcome.route));
  if (wantsBrief) {
    return event.surface === "brief" || /[?&]brief=/.test(eventRoute);
  }
  return eventJourney === outcome.journey;
}

function deriveStage(rec: AutoRunRecord, existing?: FindingOutcomeRecord | null): OutcomeStage {
  if (rec.revert?.status === "merged" || existing?.partialReversal || existing?.verdict === "undo_dislike") return "reverted";
  if (existing?.verdict === "kept_noticed" && rec.status === "merged") return "kept_noticed";
  if (rec.status === "merged") return "merged";
  if (rec.status === "held" || rec.status === "failed" || rec.status === "stopped") return rec.status;
  if (rec.review?.status === "approved" || rec.review?.status === "blocked") return "reviewed";
  if (rec.proof?.status === "proved") return "proved";
  if (rec.proof?.status === "head-failed" || rec.proof?.status === "frozen-edited") return "reproduced";
  if ((rec.diff?.lines ?? 0) > 0 || (rec.filesTouched?.length ?? 0) > 0) return "fixed";
  return "selected";
}

function poolStatus(statuses: QuotaDeltaStatus[]): "measured" | "partial" | "unknown" {
  if (statuses.length === 0) return "unknown";
  const measured = statuses.filter((s) => s === "measured").length;
  if (measured === statuses.length) return "measured";
  if (measured > 0) return "partial";
  return "unknown";
}

function clampActiveMs(ms: unknown): number {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_ACTIVE_OWNER_DELTA_MS, Math.round(n));
}

function safeDate(iso: string | undefined, fallback: Date): Date {
  if (!iso) return fallback;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms) : fallback;
}

export class OutcomeStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly tx: <T>(fn: () => T) => T
  ) {}

  get(runId: string): FindingOutcomeRecord | null {
    const row = this.db.prepare(`SELECT * FROM finding_outcomes WHERE run_id = ?`).get(runId) as OutcomeRow | undefined;
    return row ? toOutcome(row) : null;
  }

  forFinding(findingId: number): FindingOutcomeRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM finding_outcomes WHERE finding_id = ? ORDER BY started_at DESC, rowid DESC`)
      .all(findingId) as unknown as OutcomeRow[];
    return rows.map(toOutcome);
  }

  list(limit = 500): FindingOutcomeRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM finding_outcomes ORDER BY started_at DESC, rowid DESC LIMIT ?`)
      .all(limit) as unknown as OutcomeRow[];
    return rows.map(toOutcome);
  }

  events(runId: string): FindingOutcomeEvent[] {
    const rows = this.db
      .prepare(`SELECT * FROM finding_outcome_events WHERE run_id = ? ORDER BY occurred_at ASC, rowid ASC`)
      .all(runId) as { run_id: string; event_id: string; finding_id: number; stage: string; detail: string | null; occurred_at: string }[];
    return rows.map((r) => ({
      runId: r.run_id,
      eventId: r.event_id,
      findingId: Number(r.finding_id),
      stage: r.stage,
      detail: r.detail,
      occurredAt: r.occurred_at
    }));
  }

  recordEvent(runId: string, eventId: string, findingId: number, stage: string, detail: string | null, at: Date): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO finding_outcome_events (run_id, event_id, finding_id, stage, detail, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(runId, eventId, findingId, stage, detail ? clipWords(detail, 300) : null, at.toISOString());
  }

  recordSlotRequest(input: {
    batchId: string;
    slot: number;
    outcome: "started" | "empty_queue" | "skipped";
    runId?: string;
    reason?: string;
    at: Date;
  }): void {
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO auto_run_slot_requests (batch_id, slot, outcome, run_id, reason, requested_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(input.batchId, input.slot, input.outcome, input.runId ?? null, input.reason ? clipWords(input.reason, 240) : null, input.at.toISOString());
    });
  }

  /**
   * Inserts or refreshes a run's outcome record from its ledger record + finding metadata,
   * recording idempotent lifecycle events (`selected`, `reproduced`, `fixed`, `proved`,
   * `reviewed`, `merged`, `held`, `failed`, `stopped`, `reverted`).
   */
  syncRun(rec: AutoRunRecord, findingMeta?: Pick<Finding, "id" | "source" | "journey" | "route" | "title" | "proofKind">, now: Date = new Date()): FindingOutcomeRecord | null {
    const findingId = rec.finding?.id ?? findingMeta?.id;
    if (!findingId) return null;
    const atIso = now.toISOString();
    return this.tx(() => {
      const existing = this.get(rec.id);
      const foundRow =
        findingMeta ??
        (this.db.prepare(`SELECT id, source, journey, route, title, proof_kind FROM findings WHERE id = ?`).get(findingId) as
          | { id: number; source: FindingSource; journey: string; route: string | null; title: string; proof_kind: ProofKind }
          | undefined);
      const source = (findingMeta?.source ?? foundRow?.source ?? existing?.source ?? "qa-kit") as FindingSource;
      const journey = findingMeta?.journey ?? foundRow?.journey ?? existing?.journey ?? normalizePath(rec.finding?.route ?? "/");
      const route = findingMeta?.route ?? foundRow?.route ?? existing?.route ?? rec.finding?.route ?? null;
      const title = rec.title ?? rec.claim?.topic ?? rec.finding?.title ?? findingMeta?.title ?? foundRow?.title ?? existing?.title ?? rec.id;
      const proofKind = (findingMeta?.proofKind ?? (foundRow && "proofKind" in foundRow ? foundRow.proofKind : foundRow?.proof_kind) ?? existing?.proofKind ?? "vitest") as ProofKind;

      const stage = deriveStage(rec, existing);
      // A Claude-lane run spends Claude's pool from start to finish, its review included (ADR 0053).
      const onClaude = rec.slot === CLAUDE_SLOT;
      // Only a Google seat's own reading is Google quota; a Codex run has none.
      const qg = onClaude || rec.slot === CODEX_SLOT ? quotaDelta(undefined, undefined) : quotaDelta(rec.quota?.before, rec.quota?.after);
      const qc = onClaude ? quotaDelta(rec.quota?.before, rec.quota?.after) : quotaDelta(rec.claudeQuota?.before, rec.claudeQuota?.after);
      const mergedAt =
        existing?.mergedAt ??
        (rec.status === "merged" ? rec.finishedAt ?? atIso : null);
      const baseSha = rec.proof?.receipt?.base ?? rec.proof?.base ?? existing?.baseSha ?? null;
      const headSha = rec.proof?.receipt?.head ?? rec.proof?.head ?? existing?.headSha ?? null;
      const holdReason =
        rec.status === "held" || rec.status === "failed" || rec.status === "ready"
          ? rec.reasons?.join(" ") || rec.breach?.why || existing?.holdReason || null
          : existing?.holdReason ?? null;
      const claudeReviewed = Boolean(
        existing?.claudeReviewed ||
          rec.review?.usage ||
          rec.claudeQuota?.before ||
          rec.review?.status === "approved" ||
          rec.review?.status === "blocked"
      );

      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO finding_outcomes (
               run_id, finding_id, batch_id, slot, source, journey, route, title, proof_kind,
               model, effort, status, stage, base_sha, head_sha, merge_commit, pr_url,
               revert_status, revert_commit, revert_pr_url,
               breach_stage, breach_limit, breach_triage, breach_why, hold_reason,
               files_changed, lines_changed, production_lines,
               input_tokens, output_tokens, thinking_tokens, cache_read_tokens, tool_calls,
               claude_reviewed, claude_input_tokens, claude_output_tokens, claude_cache_read_tokens, claude_duration_ms,
               fix_ms, proof_ms, proof_runs, train_wait_ms, train_service_ms, ci_wait_ms,
               ci_executions, main_ci_executions, ci_wall_ms, ci_billed_minutes, publish_attempts, max_queue_depth,
               qg_points, qg_5h_points, qg_status, qc_points, qc_5h_points, qc_status,
               started_at, finished_at, merged_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            rec.id,
            findingId,
            rec.batchId ?? null,
            rec.slot,
            source,
            journey,
            route,
            clipWords(title, 200),
            proofKind,
            rec.model ?? null,
            rec.effort ?? null,
            rec.status,
            stage,
            baseSha,
            headSha,
            rec.mergeCommit ?? null,
            rec.prUrl ?? null,
            rec.revert?.status ?? null,
            rec.revert?.mergeCommit ?? null,
            rec.revert?.prUrl ?? null,
            rec.breach?.stage ?? null,
            rec.breach?.limit ?? null,
            rec.breach?.triage ?? null,
            rec.breach?.why ? clipWords(rec.breach.why, 240) : null,
            holdReason ? clipWords(holdReason, 300) : null,
            rec.diff?.files ?? null,
            rec.diff?.lines ?? null,
            rec.diff?.productionLines ?? null,
            rec.usage?.total.input ?? 0,
            rec.usage?.total.output ?? 0,
            rec.usage?.total.thinking ?? 0,
            rec.usage?.total.cacheRead ?? 0,
            rec.usage?.toolCalls ?? 0,
            claudeReviewed ? 1 : 0,
            rec.review?.usage?.input ?? 0,
            rec.review?.usage?.output ?? 0,
            rec.review?.usage?.cacheRead ?? 0,
            rec.review?.usage?.durationMs ?? 0,
            rec.timing?.fixMs ?? 0,
            rec.timing?.proofMs ?? 0,
            rec.timing?.proofRuns ?? 0,
            rec.timing?.trainWaitMs ?? 0,
            rec.timing?.trainServiceMs ?? 0,
            rec.timing?.ciWaitMs ?? 0,
            rec.timing?.ciExecutions ?? 0,
            rec.timing?.mainCiExecutions ?? 0,
            rec.timing?.ciWallMs ?? 0,
            rec.timing?.ciBilledMinutes ?? 0,
            rec.timing?.publishAttempts ?? 0,
            rec.timing?.maxQueueDepth ?? 0,
            qg.weeklyPoints,
            qg.fiveHourPoints,
            qg.status,
            qc.weeklyPoints,
            qc.fiveHourPoints,
            qc.status,
            rec.startedAt,
            rec.finishedAt ?? null,
            mergedAt,
            atIso
          );
      } else {
        this.db
          .prepare(
            `UPDATE finding_outcomes SET
               title = ?, model = COALESCE(?, model), effort = COALESCE(?, effort),
               status = ?, stage = ?, base_sha = COALESCE(?, base_sha), head_sha = COALESCE(?, head_sha),
               merge_commit = COALESCE(?, merge_commit), pr_url = COALESCE(?, pr_url),
               revert_status = COALESCE(?, revert_status), revert_commit = COALESCE(?, revert_commit), revert_pr_url = COALESCE(?, revert_pr_url),
               breach_stage = COALESCE(?, breach_stage), breach_limit = COALESCE(?, breach_limit),
               breach_triage = COALESCE(?, breach_triage), breach_why = COALESCE(?, breach_why),
               hold_reason = COALESCE(?, hold_reason),
               files_changed = COALESCE(?, files_changed), lines_changed = COALESCE(?, lines_changed), production_lines = COALESCE(?, production_lines),
               input_tokens = ?, output_tokens = ?, thinking_tokens = ?, cache_read_tokens = ?, tool_calls = ?,
               claude_reviewed = ?, claude_input_tokens = MAX(claude_input_tokens, ?),
               claude_output_tokens = MAX(claude_output_tokens, ?), claude_cache_read_tokens = MAX(claude_cache_read_tokens, ?),
               claude_duration_ms = MAX(claude_duration_ms, ?),
               fix_ms = MAX(fix_ms, ?), proof_ms = MAX(proof_ms, ?), proof_runs = MAX(proof_runs, ?),
               train_wait_ms = MAX(train_wait_ms, ?), train_service_ms = MAX(train_service_ms, ?), ci_wait_ms = MAX(ci_wait_ms, ?),
               ci_executions = MAX(ci_executions, ?), main_ci_executions = MAX(main_ci_executions, ?),
               ci_wall_ms = MAX(ci_wall_ms, ?), ci_billed_minutes = MAX(ci_billed_minutes, ?),
               publish_attempts = MAX(publish_attempts, ?), max_queue_depth = MAX(max_queue_depth, ?),
               qg_points = ?, qg_5h_points = ?, qg_status = ?,
               qc_points = ?, qc_5h_points = ?, qc_status = ?,
               finished_at = COALESCE(?, finished_at), merged_at = COALESCE(?, merged_at), updated_at = ?
             WHERE run_id = ?`
          )
          .run(
            clipWords(title, 200),
            rec.model ?? null,
            rec.effort ?? null,
            rec.status,
            stage,
            baseSha,
            headSha,
            rec.mergeCommit ?? null,
            rec.prUrl ?? null,
            rec.revert?.status ?? null,
            rec.revert?.mergeCommit ?? null,
            rec.revert?.prUrl ?? null,
            rec.breach?.stage ?? null,
            rec.breach?.limit ?? null,
            rec.breach?.triage ?? null,
            rec.breach?.why ? clipWords(rec.breach.why, 240) : null,
            holdReason ? clipWords(holdReason, 300) : null,
            rec.diff?.files ?? null,
            rec.diff?.lines ?? null,
            rec.diff?.productionLines ?? null,
            rec.usage?.total.input ?? 0,
            rec.usage?.total.output ?? 0,
            rec.usage?.total.thinking ?? 0,
            rec.usage?.total.cacheRead ?? 0,
            rec.usage?.toolCalls ?? 0,
            claudeReviewed ? 1 : 0,
            rec.review?.usage?.input ?? 0,
            rec.review?.usage?.output ?? 0,
            rec.review?.usage?.cacheRead ?? 0,
            rec.review?.usage?.durationMs ?? 0,
            rec.timing?.fixMs ?? 0,
            rec.timing?.proofMs ?? 0,
            rec.timing?.proofRuns ?? 0,
            rec.timing?.trainWaitMs ?? 0,
            rec.timing?.trainServiceMs ?? 0,
            rec.timing?.ciWaitMs ?? 0,
            rec.timing?.ciExecutions ?? 0,
            rec.timing?.mainCiExecutions ?? 0,
            rec.timing?.ciWallMs ?? 0,
            rec.timing?.ciBilledMinutes ?? 0,
            rec.timing?.publishAttempts ?? 0,
            rec.timing?.maxQueueDepth ?? 0,
            qg.weeklyPoints,
            qg.fiveHourPoints,
            qg.status,
            qc.weeklyPoints,
            qc.fiveHourPoints,
            qc.status,
            rec.finishedAt ?? null,
            mergedAt,
            atIso,
            rec.id
          );
      }

      // Append idempotent lifecycle events (`selected -> reproduced -> fixed -> proved -> reviewed -> merged`).
      this.recordEvent(rec.id, "stage:selected", findingId, "selected", `${findingLabel(findingId)}: ${title}`, safeDate(rec.startedAt, now));
      if (rec.proof?.status === "proved" || rec.proof?.status === "head-failed" || rec.proof?.status === "frozen-edited") {
        this.recordEvent(rec.id, "stage:reproduced", findingId, "reproduced", rec.proof.receipt?.redCommit ?? rec.proof.reason ?? "red test on base", safeDate(rec.proof.at, now));
      }
      if ((rec.diff?.lines ?? 0) > 0 || rec.proof?.status === "proved") {
        this.recordEvent(rec.id, "stage:fixed", findingId, "fixed", rec.diff ? `${rec.diff.lines} lines in ${rec.diff.files} files` : "committed fix", safeDate(rec.proof?.at ?? rec.finishedAt, now));
      }
      if (rec.proof?.status === "proved") {
        const key = `stage:proved:${rec.proof.receipt?.head ?? rec.proof.head ?? "ok"}`;
        this.recordEvent(rec.id, key, findingId, "proved", rec.proof.receipt?.invariant ?? "proof verified", safeDate(rec.proof.at, now));
      }
      if (rec.review?.status === "approved" || rec.review?.status === "blocked") {
        this.recordEvent(rec.id, `stage:reviewed:${rec.review.head}`, findingId, "reviewed", `review ${rec.review.status}`, safeDate(rec.review.at, now));
      }
      if (rec.status === "merged") {
        this.recordEvent(rec.id, "stage:merged", findingId, "merged", rec.mergeCommit ?? rec.prUrl ?? "merged", safeDate(mergedAt ?? undefined, now));
      } else if (rec.status === "held" || rec.status === "failed" || rec.status === "stopped") {
        this.recordEvent(rec.id, `stage:${rec.status}:${rec.finishedAt ?? atIso}`, findingId, rec.status, rec.reasons?.[0] ?? rec.breach?.why ?? rec.status, safeDate(rec.finishedAt, now));
      }
      if (rec.revert?.status === "merged") {
        this.recordEvent(rec.id, "stage:reverted", findingId, "reverted", rec.revert.mergeCommit ?? rec.revert.prUrl ?? "reverted", safeDate(rec.revert.at, now));
      }

      return this.get(rec.id);
    });
  }

  /**
   * Records Luka's day-14 (or receipt/brief) verdict or partial-reversal override on a
   * finding's merged outcome. Never erases exposure counts, and updates `findings` tombstone
   * to `reverted` when `undo_dislike` or `partialReversal` is set.
   */
  recordVerdict(input: {
    findingId: number;
    runId?: string;
    verdict: OutcomeVerdict;
    reason?: string;
    via: "receipt" | "brief" | "override";
    partialReversal?: boolean;
    activeMs?: number;
    now?: Date;
  }): FindingOutcomeRecord | null {
    const at = (input.now ?? new Date()).toISOString();
    const activeDelta = clampActiveMs(input.activeMs);
    return this.tx(() => {
      const mergedRow = input.runId
        ? undefined
        : (this.db
            .prepare(`SELECT * FROM finding_outcomes WHERE finding_id = ? AND status = 'merged' ORDER BY merged_at DESC, rowid DESC LIMIT 1`)
            .get(input.findingId) as unknown as OutcomeRow | undefined);
      const target = input.runId ? this.get(input.runId) : mergedRow ? toOutcome(mergedRow) : (this.forFinding(input.findingId)[0] ?? null);
      if (!target || target.findingId !== input.findingId) return null;

      const reversed = input.partialReversal === true || input.verdict === "undo_dislike" || target.revertStatus === "merged" || target.partialReversal;
      const nextStage: OutcomeStage = reversed
        ? "reverted"
        : input.verdict === "kept_noticed" && target.status === "merged"
          ? "kept_noticed"
          : target.stage;
      const reason = input.reason?.trim() ? clipWords(input.reason.trim(), 300) : null;

      this.db
        .prepare(
          `UPDATE finding_outcomes SET
             verdict = ?, verdict_reason = COALESCE(?, verdict_reason), verdict_at = ?, verdict_via = ?,
             partial_reversal = CASE WHEN ? THEN 1 ELSE partial_reversal END,
             reversal_reason = COALESCE(?, reversal_reason),
             active_owner_ms = active_owner_ms + ?,
             stage = ?, updated_at = ?
           WHERE run_id = ?`
        )
        .run(
          input.verdict,
          reason,
          at,
          input.via,
          input.partialReversal ? 1 : 0,
          input.partialReversal ? reason ?? "Owner marked partial reversal" : null,
          activeDelta,
          nextStage,
          at,
          target.runId
        );

      this.recordEvent(
        target.runId,
        `verdict:${input.verdict}:${at}`,
        target.findingId,
        input.verdict === "kept_noticed" ? "kept_noticed" : reversed ? "reverted" : "verdict",
        `${VERDICT_LABELS[input.verdict]} (${input.via})${reason ? `: ${reason}` : ""}`,
        new Date(at)
      );

      if (input.verdict === "undo_dislike" || input.partialReversal) {
        const why = input.partialReversal
          ? `Partial reversal recorded by Luka${reason ? `: ${reason}` : ""}.`
          : `Disliked by Luka${reason ? `: ${reason}` : ""}.`;
        this.db
          .prepare(`UPDATE findings SET status = 'reverted', outcome = ?, updated_at = ?, closed_at = COALESCE(closed_at, ?) WHERE id = ?`)
          .run(clipWords(why, 300), at, at, target.findingId);
      }

      return this.get(target.runId);
    });
  }

  /** Attributes active owner attention time (`A`, excluding CI wait) to a run. */
  recordAttention(runId: string, activeMs: number, now: Date = new Date()): FindingOutcomeRecord | null {
    const delta = clampActiveMs(activeMs);
    if (delta <= 0) return this.get(runId);
    return this.tx(() => {
      const existing = this.get(runId);
      if (!existing) return null;
      this.db
        .prepare(`UPDATE finding_outcomes SET active_owner_ms = active_owner_ms + ?, updated_at = ? WHERE run_id = ?`)
        .run(delta, now.toISOString(), runId);
      return this.get(runId);
    });
  }

  /**
   * Records an exposure/opportunity when Luka views a route/surface where a merged fix lives.
   * Deduplicates rapid revisits within `cooldownMs` so reloads never inflate exposure counts.
   */
  recordExposure(event: { route: string; surface?: string }, now: Date = new Date(), cooldownMs = EXPOSURE_COOLDOWN_MS): number {
    const atMs = now.getTime();
    const atIso = now.toISOString();
    return this.tx(() => {
      const rows = this.db
        .prepare(
          `SELECT * FROM finding_outcomes
           WHERE status = 'merged' AND merged_at IS NOT NULL AND merged_at <= ?
             AND (revert_status IS NULL OR revert_status != 'merged')
             AND partial_reversal = 0
             AND (verdict IS NULL OR verdict != 'undo_dislike')`
        )
        .all(atIso) as unknown as OutcomeRow[];
      let updated = 0;
      const seenFindings = new Set<number>();
      for (const row of rows) {
        const rec = toOutcome(row);
        if (seenFindings.has(rec.findingId)) continue;
        if (!matchesExposure(rec, event)) continue;
        if (rec.lastExposedAt && cooldownMs > 0) {
          const lastMs = Date.parse(rec.lastExposedAt);
          if (Number.isFinite(lastMs) && atMs - lastMs < cooldownMs) continue;
        }
        seenFindings.add(rec.findingId);
        this.db
          .prepare(`UPDATE finding_outcomes SET exposures = exposures + 1, last_exposed_at = ?, updated_at = ? WHERE run_id = ?`)
          .run(atIso, atIso, rec.runId);
        const bucket = cooldownMs > 0 ? Math.floor(atMs / cooldownMs) : `${atIso}:${rec.exposures + 1}`;
        this.recordEvent(rec.runId, `exposure:${bucket}`, rec.findingId, "exposure", `Viewed ${event.route}`, now);
        updated += 1;
      }
      return updated;
    });
  }

  setRetroCandidate(runId: string, reviewItemId: string): void {
    this.tx(() => {
      this.db.prepare(`UPDATE finding_outcomes SET retro_candidate_id = ? WHERE run_id = ?`).run(reviewItemId, runId);
    });
  }

  /**
   * Merged outcomes waiting for Luka's verdict. When `onlyMature` is true (used by the
   * 07:15 Morning Brief at maturity), returns findings >= 14 days after merge that have not
   * been reverted and are unrated or marked `haven't seen yet`.
   */
  verdictCandidates(now: Date = new Date(), opts: { onlyMature?: boolean; limit?: number } = {}): VerdictCandidate[] {
    const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
    const rows = this.db
      .prepare(
        `SELECT * FROM finding_outcomes
         WHERE status = 'merged' AND merged_at IS NOT NULL
           AND (revert_status IS NULL OR revert_status != 'merged')
           AND partial_reversal = 0
           AND (verdict IS NULL OR verdict = 'not_seen')
         ORDER BY merged_at ASC, rowid ASC`
      )
      .all() as unknown as OutcomeRow[];
    const seen = new Set<number>();
    const out: VerdictCandidate[] = [];
    for (const row of rows) {
      const o = toOutcome(row);
      if (seen.has(o.findingId)) continue;
      seen.add(o.findingId);
      const mature = isMatureMerge(o.mergedAt, now);
      if (opts.onlyMature && !mature) continue;
      out.push({
        findingId: o.findingId,
        label: findingLabel(o.findingId),
        runId: o.runId,
        title: o.title,
        route: o.route,
        prUrl: o.prUrl,
        mergeCommit: o.mergeCommit,
        mergedAt: o.mergedAt!,
        ageDays: ageDaysSince(o.mergedAt, now),
        mature,
        exposures: o.exposures,
        verdict: o.verdict,
        verdictLabel: o.verdict ? VERDICT_LABELS[o.verdict] : null,
        verdictAt: o.verdictAt
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * Computes kept-and-noticed yield (`K14`), lower/upper bounds, smoothed precision,
   * active owner minutes (`A`), provider pool quota denominators (`QG`, `QC`), and per-source
   * delivery vs source correctness.
   */
  cohortSummary(now: Date = new Date()): AutoRunCohortSummary {
    const outcomes = this.list(2000);
    const findingsRows = this.db.prepare(`SELECT id, source, status FROM findings`).all() as { id: number; source: FindingSource; status: string }[];
    const slotRows = this.db.prepare(`SELECT outcome, requested_at FROM auto_run_slot_requests`).all() as { outcome: string; requested_at: string }[];

    // Group outcomes by distinct finding_id (`COUNT(DISTINCT finding_id)` value unit).
    const byFinding = new Map<number, FindingOutcomeRecord[]>();
    for (const o of outcomes) {
      const list = byFinding.get(o.findingId) ?? [];
      list.push(o);
      byFinding.set(o.findingId, list);
    }

    let confirmed = 0;
    let matureLabeled = 0;
    let unknownMature = 0;
    let pendingCensored = 0;
    let earlyNoticed = 0;
    let revertedOrDisliked = 0;
    let keptNoDifference = 0;
    let notSeenMature = 0;

    type FindingClass = "confirmed" | "negative" | "unknown_mature" | "censored" | "unmerged";
    const findingClass = new Map<number, FindingClass>();

    for (const [findingId, attempts] of byFinding.entries()) {
      const merged = attempts.find((a) => a.status === "merged" && a.mergedAt);
      const anyReversed = attempts.some((a) => isReversedOutcome(a));
      if (anyReversed) {
        revertedOrDisliked += 1;
        matureLabeled += 1;
        findingClass.set(findingId, "negative");
        continue;
      }
      if (!merged) {
        findingClass.set(findingId, "unmerged");
        continue;
      }
      const mature = isMatureMerge(merged.mergedAt, now);
      if (!mature) {
        pendingCensored += 1;
        if (merged.verdict === "kept_noticed") earlyNoticed += 1;
        findingClass.set(findingId, "censored");
        continue;
      }
      if (merged.verdict === "kept_noticed") {
        confirmed += 1;
        matureLabeled += 1;
        findingClass.set(findingId, "confirmed");
      } else if (merged.verdict === "kept_unnoticed") {
        keptNoDifference += 1;
        matureLabeled += 1;
        findingClass.set(findingId, "negative");
      } else {
        unknownMature += 1;
        if (merged.verdict === "not_seen") notSeenMature += 1;
        findingClass.set(findingId, "unknown_mature");
      }
    }

    const smoothedNumerator = confirmed + 1;
    const smoothedDenominator = matureLabeled + 2;
    const smoothedPrecision = round(smoothedNumerator / smoothedDenominator, 4);

    // Slot request denominators (requested = started + empty_queue; empty slots count as 0 yield).
    const startedSlots = slotRows.filter((s) => s.outcome === "started").length;
    const emptyQueueSlots = slotRows.filter((s) => s.outcome === "empty_queue").length;
    const skippedSlots = slotRows.filter((s) => s.outcome === "skipped").length;
    const requestedSlots = startedSlots + emptyQueueSlots > 0 ? startedSlots + emptyQueueSlots : outcomes.length;

    const allDates = [
      ...outcomes.map((o) => Date.parse(o.startedAt)),
      ...slotRows.map((s) => Date.parse(s.requested_at))
    ].filter((t) => Number.isFinite(t));
    const earliest = allDates.length ? Math.min(...allDates) : now.getTime();
    const cohortDays = allDates.length ? Math.max(1, round((now.getTime() - earliest) / 86_400_000, 2)) : 0;

    // Attributable costs summed across ALL attempts in the cohort (holds, failures, repairs, reviews, merges).
    let activeOwnerMs = 0;
    let qgKnownPoints = 0;
    let qg5hPoints = 0;
    const qgStatuses: QuotaDeltaStatus[] = [];
    let qcKnownPoints = 0;
    let qc5hPoints = 0;
    const qcStatuses: QuotaDeltaStatus[] = [];
    const googleTokens = { input: 0, output: 0, thinking: 0, cacheRead: 0 };
    const claudeTokens = { input: 0, output: 0, cacheRead: 0 };
    const codexTokens = { input: 0, output: 0, cacheRead: 0 };

    for (const o of outcomes) {
      activeOwnerMs += o.activeOwnerMs;
      const onClaude = o.slot === CLAUDE_SLOT;
      if (onClaude) {
        claudeTokens.input += o.inputTokens;
        claudeTokens.output += o.outputTokens;
        claudeTokens.cacheRead += o.cacheReadTokens;
      } else if (o.slot === CODEX_SLOT) {
        codexTokens.input += o.inputTokens;
        codexTokens.output += o.outputTokens;
        codexTokens.cacheRead += o.cacheReadTokens;
      } else {
        googleTokens.input += o.inputTokens;
        googleTokens.output += o.outputTokens;
        googleTokens.thinking += o.thinkingTokens;
        googleTokens.cacheRead += o.cacheReadTokens;
      }
      claudeTokens.input += o.claudeInputTokens;
      claudeTokens.output += o.claudeOutputTokens;
      claudeTokens.cacheRead += o.claudeCacheReadTokens;

      const ran = o.inputTokens > 0 || o.outputTokens > 0 || o.toolCalls > 0 || o.qgStatus !== "unknown";
      if (ran && !onClaude) {
        qgStatuses.push(o.qgStatus);
        if (o.qgStatus === "measured" && o.qgPoints !== null) qgKnownPoints += o.qgPoints;
        if (o.qg5hPoints !== null) qg5hPoints += o.qg5hPoints;
      }

      if (o.claudeReviewed || (ran && onClaude)) {
        qcStatuses.push(o.qcStatus);
        if (o.qcStatus === "measured" && o.qcPoints !== null) qcKnownPoints += o.qcPoints;
        if (o.qc5hPoints !== null) qc5hPoints += o.qc5hPoints;
      }
    }

    const activeOwnerMinutes = round(activeOwnerMs / 60_000, 1);
    const qgStatus = poolStatus(qgStatuses);
    const qcStatus = claudeTokens.input === 0 && claudeTokens.output === 0 && qcStatuses.length === 0 ? "unknown" : poolStatus(qcStatuses);
    qgKnownPoints = round(qgKnownPoints, 1);
    qg5hPoints = round(qg5hPoints, 1);
    qcKnownPoints = round(qcKnownPoints, 1);
    qc5hPoints = round(qc5hPoints, 1);

    const bySource: SourceCohortSummary[] = (["luka", "qa-kit"] as const).map((src) => {
      const fRows = findingsRows.filter((f) => f.source === src);
      const observed = fRows.length;
      const declined = fRows.filter((f) => f.status === "declined").length;
      const srcOutcomes = outcomes.filter((o) => o.source === src);
      const srcFindings = new Set(srcOutcomes.map((o) => o.findingId));
      let srcConfirmed = 0;
      let srcLabeled = 0;
      let srcUnknown = 0;
      for (const fid of srcFindings) {
        const cls = findingClass.get(fid);
        if (cls === "confirmed") {
          srcConfirmed += 1;
          srcLabeled += 1;
        } else if (cls === "negative") {
          srcLabeled += 1;
        } else if (cls === "unknown_mature") {
          srcUnknown += 1;
        }
      }
      const withTokens = srcOutcomes.filter((o) => o.inputTokens > 0 || o.outputTokens > 0);
      return {
        source: src,
        observed,
        declined,
        sourceCorrectness: observed > 0 ? round((observed - declined) / observed, 4) : null,
        attempts: srcOutcomes.length,
        merged: srcOutcomes.filter((o) => o.status === "merged").length,
        held: srcOutcomes.filter((o) => o.status === "held").length,
        failed: srcOutcomes.filter((o) => o.status === "failed").length,
        reverted: srcOutcomes.filter((o) => isReversedOutcome(o)).length,
        confirmedK14: srcConfirmed,
        unknownMature: srcUnknown,
        smoothedPrecision: round((srcConfirmed + 1) / (srcLabeled + 2), 4),
        medianInputTokens: median(withTokens.map((o) => o.inputTokens)),
        medianOutputTokens: median(withTokens.map((o) => o.outputTokens))
      };
    });

    return {
      at: now.toISOString(),
      maturityDays: MATURITY_DAYS,
      k14: {
        confirmed,
        matureLabeled,
        unknownMature,
        lowerBound: confirmed,
        upperBound: confirmed + unknownMature,
        pendingCensored,
        earlyNoticed,
        revertedOrDisliked,
        keptNoDifference,
        notSeenMature,
        smoothedPrecision,
        smoothedNumerator,
        smoothedDenominator
      },
      slots: {
        requested: requestedSlots,
        started: startedSlots,
        emptyQueue: emptyQueueSlots,
        skipped: skippedSlots
      },
      yield: {
        k14PerRequestedSlot: requestedSlots > 0 ? round(confirmed / requestedSlots, 4) : null,
        k14PerDay: cohortDays > 0 ? round(confirmed / cohortDays, 4) : null,
        cohortDays
      },
      costs: {
        activeOwnerMinutes,
        activeMinutesPerK14: confirmed > 0 ? round(activeOwnerMinutes / confirmed, 2) : null,
        qgKnownPoints,
        qgStatus,
        qgPerK14: confirmed > 0 && qgStatus === "measured" ? round(qgKnownPoints / confirmed, 2) : null,
        qg5hPoints,
        qcKnownPoints,
        qcStatus,
        qcPerK14: confirmed > 0 && qcStatus === "measured" ? round(qcKnownPoints / confirmed, 2) : null,
        qc5hPoints,
        googleTokens,
        claudeTokens,
        codexTokens
      },
      bySource,
      throughput: summarizeThroughput(outcomes, cohortDays)
    };
  }
}
