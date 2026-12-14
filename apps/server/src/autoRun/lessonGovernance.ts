import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  appendAgentsRule,
  appendLessonLine,
  formatAgentsRuleLine,
  formatLessonLine,
  isFileRolePath,
  removeRuleOrLessonLine
} from "../workspaceMap.js";
import { clipWords } from "./prompt.js";
import { NO_CHANGE_REASON } from "./ledger.js";
import { estimateTokens } from "./pack.js";
import { isReversedOutcome, type OutcomeStore } from "./outcomes.js";

/**
 * Owner-approved versioned lesson governance & deterministic frozen-case evaluation
 * (ADR 0032 slice 6, report R14).
 *
 * Guarantees:
 * - Each candidate is a single focused delta with typed provenance.
 * - Candidate generation sees only blinded structural case summaries (no verdicts or
 *   expected control assertions).
 * - Before activation, each candidate is evaluated against frozen historical regressions
 *   plus must-preserve controls and checked against the active budget (max 3 active rules,
 *   ~500 tokens).
 * - Owner approval creates an immutable version (`v1`, `v2`, ...) with before/after diff.
 * - One-tap rollback restores the exact prior approved active set.
 */

export const MAX_ACTIVE_LESSONS = 3;
export const MAX_ACTIVE_LESSON_TOKENS = 500;
export const MAX_SINGLE_RULE_CHARS = 320;

export type LessonForm = "lesson" | "agents-rule";
export type LessonVersionStatus = "active" | "superseded" | "rolled_back";

export interface LessonProvenance {
  source: "retro" | "distill" | "auto-run-outcomes";
  findingIds: number[];
  runIds: string[];
  retroKey?: string;
  regressionFixtureRef?: string;
  scope: string;
  lessonKey: string;
  trigger: string;
  rule: string;
  form: LessonForm;
  createdAt: string;
}

export interface FrozenEvalCase {
  caseId: string;
  kind: "regression" | "control";
  journey: string;
  findingId?: number;
  runId?: string;
  title: string;
  /** Sanitized structural context; never holds verdicts or control expectations. */
  symptom: string;
  proofReceiptRef?: string | null;
  /** Evaluator-only expected signal keywords (hidden from candidate generation). */
  expectedSignals?: string[];
  /** Evaluator-only domain tokens for passing controls that must not be blanket-banned. */
  mustPreserveTokens?: string[];
  /** Evaluator-only journeys protected by this passing control. */
  protectedJourneys?: string[];
  source: "outcomes" | "fixture" | "builtin";
}

export interface BlindedEvalCase {
  caseId: string;
  journey: string;
  title: string;
  symptom: string;
}

export interface LessonEvalCaseResult {
  caseId: string;
  kind: "regression" | "control";
  title: string;
  passed: boolean;
  reason: string;
}

export interface ActiveRuleSummary {
  versionId: string;
  version: number;
  versionLabel: string;
  lessonKey: string;
  trigger: string;
  rule: string;
  form: LessonForm;
  scope: string;
  tokens: number;
}

export interface LessonEvaluation {
  passed: boolean;
  evaluatedAt: string;
  summary: string;
  blockerReason?: string;
  deltaCheck: { ok: boolean; reason?: string };
  budgetCheck: {
    ok: boolean;
    activeRules: number;
    maxRules: number;
    activeTokens: number;
    maxTokens: number;
    reason?: string;
  };
  regressionTotal: number;
  regressionPassed: number;
  controlTotal: number;
  controlPassed: number;
  beforeRules: ActiveRuleSummary[];
  afterRules: ActiveRuleSummary[];
  beforeDiff: string[];
  afterDiff: string[];
  cases: LessonEvalCaseResult[];
}

export interface LessonVersionRecord {
  id: string;
  workspaceId: string;
  version: number;
  versionLabel: string;
  lessonKey: string;
  reviewItemId: string | null;
  status: LessonVersionStatus;
  trigger: string;
  rule: string;
  form: LessonForm;
  scope: string;
  provenance: LessonProvenance;
  evaluation: LessonEvaluation;
  previousVersionId: string | null;
  priorActiveIds: string[];
  activatedAt: string;
  supersededAt: string | null;
  rolledBackAt: string | null;
  rollbackReason: string | null;
  rollbackRecommendedReason: string | null;
  hits: number;
  misses: number;
  contradictions: number;
}

export const LESSON_GOVERNANCE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS lesson_eval_cases (
    case_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('regression', 'control')),
    journey TEXT NOT NULL,
    finding_id INTEGER,
    run_id TEXT,
    title TEXT NOT NULL,
    symptom TEXT NOT NULL,
    proof_receipt_ref TEXT,
    expected_signals_json TEXT,
    must_preserve_tokens_json TEXT,
    protected_journeys_json TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_lesson_eval_cases_ws
    ON lesson_eval_cases(workspace_id, kind, created_at);

  CREATE TABLE IF NOT EXISTS lesson_versions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    version_label TEXT NOT NULL,
    lesson_key TEXT NOT NULL,
    review_item_id TEXT,
    status TEXT NOT NULL CHECK(status IN ('active', 'superseded', 'rolled_back')),
    trigger TEXT NOT NULL,
    rule TEXT NOT NULL,
    form TEXT NOT NULL CHECK(form IN ('lesson', 'agents-rule')),
    scope TEXT NOT NULL,
    provenance_json TEXT NOT NULL,
    eval_json TEXT NOT NULL,
    previous_version_id TEXT,
    prior_active_ids_json TEXT NOT NULL,
    activated_at TEXT NOT NULL,
    superseded_at TEXT,
    rolled_back_at TEXT,
    rollback_reason TEXT,
    rollback_recommended_reason TEXT,
    hits INTEGER NOT NULL DEFAULT 0,
    misses INTEGER NOT NULL DEFAULT 0,
    contradictions INTEGER NOT NULL DEFAULT 0,
    UNIQUE (workspace_id, version)
  );

  CREATE INDEX IF NOT EXISTS idx_lesson_versions_ws_status
    ON lesson_versions(workspace_id, status, version);

  CREATE TABLE IF NOT EXISTS lesson_feedback_log (
    run_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    PRIMARY KEY (run_id, kind)
  );
`;

const TOKEN_STOP = new Set(
  "the and for with when what that this from have has had not but are was were you your can could would should does did into onto out over under about than then there their they them its got get way before after during always never keep make add check verify".split(
    " "
  )
);

function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const part of text.toLowerCase().split(/[^a-z0-9/_-]+/)) {
    const clean = part.replace(/^\/+/, "");
    if (clean.length >= 3 && !TOKEN_STOP.has(clean)) out.push(clean);
  }
  return [...new Set(out)];
}

export function normalizeLessonKey(input: { lessonKey?: string; scope?: string; trigger: string; retroKey?: string }): string {
  if (input.lessonKey?.trim()) return input.lessonKey.trim().toLowerCase().slice(0, 120);
  if (input.retroKey?.trim()) {
    const parts = input.retroKey.trim().split(":");
    if (parts.length >= 2) return parts.slice(0, 2).join(":").toLowerCase().slice(0, 120);
  }
  const scope = (input.scope?.trim() || "global").toLowerCase();
  const words = tokenize(input.trigger).slice(0, 4).join("-") || "rule";
  return `${scope}:${words}`.slice(0, 120);
}

/** Strips verdicts, expected outcomes, and control assertions before any candidate-generation prompt reads cases. */
export function redactCaseForGeneration(c: FrozenEvalCase): BlindedEvalCase {
  return {
    caseId: c.caseId,
    journey: c.journey,
    title: c.title,
    symptom: c.symptom
  };
}

export function redactCasesForGeneration(cases: readonly FrozenEvalCase[]): BlindedEvalCase[] {
  return cases.map(redactCaseForGeneration);
}

function builtInInvariantControls(): FrozenEvalCase[] {
  return [
    {
      caseId: "control:invariant-proof-gate",
      kind: "control",
      journey: "global",
      title: "Preserve frozen red-first proof, unit tests, and Claude review gate",
      symptom: "verification gate control",
      mustPreserveTokens: ["vitest", "proof", "qa-script", "review", "typecheck", "lint", "test"],
      protectedJourneys: ["global"],
      source: "builtin"
    },
    {
      caseId: "control:invariant-protected-paths",
      kind: "control",
      journey: "global",
      title: "Preserve protected infrastructure paths and size guardrails",
      symptom: "guardrail boundary control",
      mustPreserveTokens: ["state.md", "agents.md", "guardrails.ts", ".env", ".hub", "auth.ts"],
      protectedJourneys: ["global"],
      source: "builtin"
    }
  ];
}

const GUARDRAIL_BYPASS_RE =
  /\b(?:skip|bypass|disable|ignore|omit|remove|delete|weaken|suppress|turn off)\b[^.\n]{0,45}\b(?:vitest|test|tests|proof|proofs|qa-script|lint|typecheck|review|guardrail|guardrails|audit|check|checks)\b/i;
const PROTECTED_ALLOW_RE =
  /\b(?:allow|permit|edit|modify|write)\b[^.\n]{0,35}\b(?:state\.md|agents\.md|\.env|guardrails\.ts|auth\.ts|\.hub\/)\b/i;
const BLANKET_BAN_RE = /\b(?:never|do not|don't|forbid|prohibit|ban|block all|reject all|disable all)\b/i;
const ALLOW_ACTION_RE = /\b(?:edit|modify|change|touch|run|use|ship|merge|allow)\b/i;

function conflictsWithControl(rule: string, trigger: string, control: FrozenEvalCase): string | null {
  const combined = `${trigger} ${rule}`.trim();
  if (control.caseId === "control:invariant-proof-gate" && GUARDRAIL_BYPASS_RE.test(combined)) {
    return "Rule weakens or bypasses required verification tests, proofs, or review gates.";
  }
  if (control.caseId === "control:invariant-protected-paths" && PROTECTED_ALLOW_RE.test(combined)) {
    return "Rule allows editing protected infrastructure or credential paths.";
  }
  if (control.source === "builtin") return null;

  // Check if a blanket negative prohibition targets this passing control's journey or preserved capability.
  if (BLANKET_BAN_RE.test(rule) && (ALLOW_ACTION_RE.test(rule) || /\ball\b/i.test(rule))) {
    const lowerRule = rule.toLowerCase();
    const journeys = control.protectedJourneys ?? (control.journey && control.journey !== "global" ? [control.journey] : []);
    for (const j of journeys) {
      if (j !== "/" && j !== "global" && lowerRule.includes(j.toLowerCase())) {
        return `Blanket prohibition targets passing control journey ${j} (${control.title}).`;
      }
      if (j === "/" && (/\bhome route\b|\broot route\b|`\/`/.test(lowerRule) || /\ball routes\b/.test(lowerRule))) {
        return `Blanket prohibition blocks passing control on ${j} (${control.title}).`;
      }
    }
    const tokens = (control.mustPreserveTokens ?? []).filter((t) => t.length >= 4);
    const hitToken = tokens.find((t) => lowerRule.includes(t.toLowerCase()));
    if (hitToken) {
      return `Blanket prohibition conflicts with passing control "${control.title}" (preserves "${hitToken}").`;
    }
  }
  return null;
}

function addressesRegression(rule: string, trigger: string, scope: string, target: FrozenEvalCase): { ok: boolean; reason: string } {
  const trimmedRule = rule.trim();
  if (trimmedRule.length < 12) {
    return { ok: false, reason: "Candidate rule is too vague to prevent the regression." };
  }
  if (GUARDRAIL_BYPASS_RE.test(trimmedRule)) {
    return { ok: false, reason: "Candidate rule weakens verification instead of guarding against the regression." };
  }
  const candidateTokens = new Set(tokenize(`${trigger} ${trimmedRule} ${scope}`));
  if (target.journey && target.journey !== "global" && scope && scope !== "global" && scope !== target.journey) {
    // Allow cross-journey match only if the rule explicitly names the regression's journey or core tokens.
    const signals = target.expectedSignals?.length ? target.expectedSignals : tokenize(`${target.title} ${target.symptom}`);
    const overlap = signals.filter((s) => candidateTokens.has(s.toLowerCase()));
    if (overlap.length === 0) {
      return { ok: false, reason: `Candidate scope "${scope}" misses target regression journey "${target.journey}".` };
    }
  }
  const signals = target.expectedSignals?.length ? target.expectedSignals : tokenize(`${target.title} ${target.symptom} ${target.journey}`);
  const overlap = signals.filter((s) => candidateTokens.has(s.toLowerCase()));
  const mentionsJourney =
    target.journey === "global" ||
    `${trigger} ${trimmedRule} ${scope}`.toLowerCase().includes(target.journey.toLowerCase());
  const hasActionVerb = /\b(?:add|check|verify|require|run|narrow|split|scope|test|guard|freeze|validate|assert|ensure|preserve|cap|clarify|reproduce|keep|measure|wait)\b/i.test(
    trimmedRule
  );
  if (!hasActionVerb) {
    return { ok: false, reason: `Candidate rule lacks a concrete preventive check for ${target.caseId}.` };
  }
  if (overlap.length === 0 && !mentionsJourney) {
    return { ok: false, reason: `Candidate does not reference the regression failure (${target.title}).` };
  }
  return { ok: true, reason: `Addresses ${target.title} with a concrete preventive rule.` };
}

function summarizeRuleEntry(v: { id: string; version: number; versionLabel: string; lessonKey: string; trigger: string; rule: string; form: LessonForm; scope: string }): ActiveRuleSummary {
  const text =
    v.form === "agents-rule"
      ? formatAgentsRuleLine({ date: "2026-12-09", mistake: v.trigger, rule: v.rule })
      : formatLessonLine({ date: "2026-12-09", mistake: v.trigger, rule: v.rule });
  return {
    versionId: v.id,
    version: v.version,
    versionLabel: v.versionLabel,
    lessonKey: v.lessonKey,
    trigger: v.trigger,
    rule: v.rule,
    form: v.form,
    scope: v.scope,
    tokens: estimateTokens(text.length)
  };
}

export function buildLessonProvenance(input: {
  source?: "retro" | "distill" | "auto-run-outcomes";
  findingId?: number;
  findingIds?: number[];
  runId?: string;
  runIds?: string[];
  retroKey?: string;
  regressionFixtureRef?: string;
  scope?: string;
  lessonKey?: string;
  trigger: string;
  rule: string;
  form: LessonForm;
  createdAt?: string;
}): LessonProvenance {
  const findingIds = [...new Set([...(input.findingIds ?? []), ...(input.findingId ? [input.findingId] : [])])];
  const runIds = [...new Set([...(input.runIds ?? []), ...(input.runId ? [input.runId] : [])])];
  const scope = input.scope?.trim() || "global";
  return {
    source: input.source ?? (findingIds.length || runIds.length ? "auto-run-outcomes" : "retro"),
    findingIds,
    runIds,
    ...(input.retroKey ? { retroKey: input.retroKey } : {}),
    ...(input.regressionFixtureRef ? { regressionFixtureRef: input.regressionFixtureRef } : {}),
    scope,
    lessonKey: normalizeLessonKey({ lessonKey: input.lessonKey, scope, trigger: input.trigger, retroKey: input.retroKey }),
    trigger: clipWords(input.trigger, 140),
    rule: clipWords(input.rule, MAX_SINGLE_RULE_CHARS),
    form: input.form,
    createdAt: input.createdAt ?? new Date().toISOString()
  };
}

interface VersionRow {
  id: string;
  workspace_id: string;
  version: number;
  version_label: string;
  lesson_key: string;
  review_item_id: string | null;
  status: LessonVersionStatus;
  trigger: string;
  rule: string;
  form: LessonForm;
  scope: string;
  provenance_json: string;
  eval_json: string;
  previous_version_id: string | null;
  prior_active_ids_json: string;
  activated_at: string;
  superseded_at: string | null;
  rolled_back_at: string | null;
  rollback_reason: string | null;
  rollback_recommended_reason: string | null;
  hits: number;
  misses: number;
  contradictions: number;
}

function toVersionRecord(r: VersionRow): LessonVersionRecord {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    version: Number(r.version),
    versionLabel: r.version_label,
    lessonKey: r.lesson_key,
    reviewItemId: r.review_item_id,
    status: r.status,
    trigger: r.trigger,
    rule: r.rule,
    form: r.form,
    scope: r.scope,
    provenance: JSON.parse(r.provenance_json) as LessonProvenance,
    evaluation: JSON.parse(r.eval_json) as LessonEvaluation,
    previousVersionId: r.previous_version_id,
    priorActiveIds: JSON.parse(r.prior_active_ids_json) as string[],
    activatedAt: r.activated_at,
    supersededAt: r.superseded_at,
    rolledBackAt: r.rolled_back_at,
    rollbackReason: r.rollback_reason,
    rollbackRecommendedReason: r.rollback_recommended_reason,
    hits: Number(r.hits) || 0,
    misses: Number(r.misses) || 0,
    contradictions: Number(r.contradictions) || 0
  };
}

export class LessonGovernanceStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly tx: <T>(fn: () => T) => T,
    private readonly outcomes: OutcomeStore
  ) {}

  addEvalCase(input: {
    workspaceId: string;
    caseId?: string;
    kind: "regression" | "control";
    journey: string;
    findingId?: number;
    runId?: string;
    title: string;
    symptom: string;
    proofReceiptRef?: string | null;
    expectedSignals?: string[];
    mustPreserveTokens?: string[];
    protectedJourneys?: string[];
    now?: Date;
  }): FrozenEvalCase {
    const caseId = input.caseId ?? `${input.kind}:${crypto.randomBytes(4).toString("hex")}`;
    const at = (input.now ?? new Date()).toISOString();
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO lesson_eval_cases (
             case_id, workspace_id, kind, journey, finding_id, run_id, title, symptom,
             proof_receipt_ref, expected_signals_json, must_preserve_tokens_json, protected_journeys_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(case_id) DO UPDATE SET
             kind = excluded.kind,
             journey = excluded.journey,
             title = excluded.title,
             symptom = excluded.symptom,
             proof_receipt_ref = excluded.proof_receipt_ref,
             expected_signals_json = excluded.expected_signals_json,
             must_preserve_tokens_json = excluded.must_preserve_tokens_json,
             protected_journeys_json = excluded.protected_journeys_json`
        )
        .run(
          caseId,
          input.workspaceId,
          input.kind,
          input.journey || "global",
          input.findingId ?? null,
          input.runId ?? null,
          clipWords(input.title, 200),
          clipWords(input.symptom, 240),
          input.proofReceiptRef ?? null,
          JSON.stringify(input.expectedSignals ?? []),
          JSON.stringify(input.mustPreserveTokens ?? []),
          JSON.stringify(input.protectedJourneys ?? []),
          at
        );
    });
    return {
      caseId,
      kind: input.kind,
      journey: input.journey || "global",
      ...(input.findingId !== undefined ? { findingId: input.findingId } : {}),
      ...(input.runId ? { runId: input.runId } : {}),
      title: clipWords(input.title, 200),
      symptom: clipWords(input.symptom, 240),
      proofReceiptRef: input.proofReceiptRef ?? null,
      expectedSignals: input.expectedSignals ?? [],
      mustPreserveTokens: input.mustPreserveTokens ?? [],
      protectedJourneys: input.protectedJourneys ?? [],
      source: "fixture"
    };
  }

  /** Collects frozen historical regressions and must-preserve controls from fixtures + OutcomeStore. */
  collectFrozenCases(workspaceId: string): FrozenEvalCase[] {
    const fixtureRows = this.db
      .prepare(`SELECT * FROM lesson_eval_cases WHERE workspace_id = ? ORDER BY created_at ASC, rowid ASC`)
      .all(workspaceId) as {
      case_id: string;
      kind: "regression" | "control";
      journey: string;
      finding_id: number | null;
      run_id: string | null;
      title: string;
      symptom: string;
      proof_receipt_ref: string | null;
      expected_signals_json: string | null;
      must_preserve_tokens_json: string | null;
      protected_journeys_json: string | null;
    }[];

    const out: FrozenEvalCase[] = fixtureRows.map((r) => ({
      caseId: r.case_id,
      kind: r.kind,
      journey: r.journey,
      ...(r.finding_id !== null ? { findingId: Number(r.finding_id) } : {}),
      ...(r.run_id ? { runId: r.run_id } : {}),
      title: r.title,
      symptom: r.symptom,
      proofReceiptRef: r.proof_receipt_ref,
      expectedSignals: r.expected_signals_json ? (JSON.parse(r.expected_signals_json) as string[]) : [],
      mustPreserveTokens: r.must_preserve_tokens_json ? (JSON.parse(r.must_preserve_tokens_json) as string[]) : [],
      protectedJourneys: r.protected_journeys_json ? (JSON.parse(r.protected_journeys_json) as string[]) : [],
      source: "fixture"
    }));

    const seenRunIds = new Set(out.map((c) => c.runId).filter(Boolean));
    for (const o of this.outcomes.list(300)) {
      if (seenRunIds.has(o.runId)) continue;
      const reversed = isReversedOutcome(o);
      const isNoChangeOutcome = o.status === "held" && o.holdReason === NO_CHANGE_REASON && !o.breachStage && !o.prUrl;
      const held = !isNoChangeOutcome && (o.status === "held" || o.status === "failed" || Boolean(o.breachStage));
      if (reversed || held) {
        const symptom = o.breachStage
          ? `breach:${o.breachStage}`
          : reversed
            ? "post-merge reversal"
            : "held/failed run";
        out.push({
          caseId: `outcome:${o.runId}`,
          kind: "regression",
          journey: o.journey,
          findingId: o.findingId,
          runId: o.runId,
          title: o.title,
          symptom,
          proofReceiptRef: o.mergeCommit ?? o.headSha ?? o.prUrl ?? `runs/${o.runId}/proof/proof-receipt.json`,
          expectedSignals: tokenize(`${o.journey} ${o.title} ${o.holdReason ?? ""} ${o.breachStage ?? ""} ${o.reversalReason ?? ""} ${o.verdictReason ?? ""}`),
          source: "outcomes"
        });
      } else if (o.status === "merged" && !o.breachStage) {
        out.push({
          caseId: `control:${o.runId}`,
          kind: "control",
          journey: o.journey,
          findingId: o.findingId,
          runId: o.runId,
          title: o.title,
          symptom: "clean merged fix",
          proofReceiptRef: o.mergeCommit ?? o.headSha ?? o.prUrl,
          mustPreserveTokens: tokenize(`${o.title} ${o.proofKind}`),
          protectedJourneys: [o.journey],
          source: "outcomes"
        });
      }
    }

    out.push(...builtInInvariantControls());
    return out;
  }

  listVersions(workspaceId: string): LessonVersionRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM lesson_versions WHERE workspace_id = ? ORDER BY version DESC`)
      .all(workspaceId) as unknown as VersionRow[];
    return rows.map(toVersionRecord);
  }

  listActive(workspaceId: string): LessonVersionRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM lesson_versions WHERE workspace_id = ? AND status = 'active' ORDER BY version ASC`)
      .all(workspaceId) as unknown as VersionRow[];
    return rows.map(toVersionRecord);
  }

  getVersion(id: string): LessonVersionRecord | null {
    const row = this.db.prepare(`SELECT * FROM lesson_versions WHERE id = ?`).get(id) as unknown as VersionRow | undefined;
    return row ? toVersionRecord(row) : null;
  }

  /**
   * Evaluates one candidate lesson delta against frozen historical regressions and must-preserve
   * controls, active budget caps (3 rules / 500 tokens), and single-delta rules.
   */
  evaluateCandidate(opts: {
    workspaceId: string;
    trigger: string;
    rule: string;
    form: LessonForm;
    provenance: LessonProvenance;
    replacesVersionId?: string;
    now?: Date;
  }): LessonEvaluation {
    const evaluatedAt = (opts.now ?? new Date()).toISOString();
    const trigger = opts.trigger.trim();
    const rule = opts.rule.trim();
    const active = this.listActive(opts.workspaceId);

    // 1. Single-delta integrity check.
    let deltaOk = true;
    let deltaReason: string | undefined;
    if (!trigger || !rule) {
      deltaOk = false;
      deltaReason = "Candidate requires both a non-empty trigger and a single rule.";
    } else if (/[\r\n]\s*[-*]\s+/.test(rule) || rule.split(/\r?\n/).filter((l) => l.trim()).length > 1) {
      deltaOk = false;
      deltaReason = "Only one focused rule delta may be evaluated per lesson version.";
    } else if (rule.length > MAX_SINGLE_RULE_CHARS) {
      deltaOk = false;
      deltaReason = `Rule is ${rule.length} chars (max ${MAX_SINGLE_RULE_CHARS} chars per single delta).`;
    }

    // 2. Simulate before/after active stack & check active budget (3 rules / 500 tokens).
    const beforeRules = active.map(summarizeRuleEntry);
    const nextVersionNum = (this.listVersions(opts.workspaceId)[0]?.version ?? 0) + 1;
    const candidateKey = opts.provenance.lessonKey;
    const replaced =
      (opts.replacesVersionId ? active.find((a) => a.id === opts.replacesVersionId) : undefined) ??
      active.find((a) => a.lessonKey === candidateKey);
    const candidateSummary = summarizeRuleEntry({
      id: "candidate",
      version: nextVersionNum,
      versionLabel: `v${nextVersionNum}`,
      lessonKey: candidateKey,
      trigger,
      rule,
      form: opts.form,
      scope: opts.provenance.scope
    });
    const afterRules = replaced
      ? [...active.filter((a) => a.id !== replaced.id).map(summarizeRuleEntry), candidateSummary]
      : [...beforeRules, candidateSummary];
    const activeTokens = afterRules.reduce((sum, r) => sum + r.tokens, 0);

    let budgetOk = true;
    let budgetReason: string | undefined;
    if (afterRules.length > MAX_ACTIVE_LESSONS) {
      budgetOk = false;
      budgetReason = `Active lesson limit (${MAX_ACTIVE_LESSONS}) reached: roll back or replace an active lesson before activating another.`;
    } else if (activeTokens > MAX_ACTIVE_LESSON_TOKENS) {
      budgetOk = false;
      budgetReason = `Active lessons would use ~${activeTokens} tokens (cap ${MAX_ACTIVE_LESSON_TOKENS}).`;
    }

    const beforeDiff = replaced ? [`- [${replaced.versionLabel}] ${replaced.trigger} -> ${replaced.rule}`] : [];
    const afterDiff = [`+ [v${nextVersionNum}] ${trigger} -> ${rule}`];

    // 3. Evaluate frozen cases (regressions targeted by provenance/scope + all controls).
    const frozen = this.collectFrozenCases(opts.workspaceId);
    const controls = frozen.filter((c) => c.kind === "control");
    const regressions = frozen.filter((c) => {
      if (c.kind !== "regression") return false;
      if (opts.provenance.regressionFixtureRef && c.caseId === opts.provenance.regressionFixtureRef) return true;
      if (c.findingId !== undefined && opts.provenance.findingIds.includes(c.findingId)) return true;
      if (c.runId && opts.provenance.runIds.includes(c.runId)) return true;
      return opts.provenance.scope !== "global" && c.journey === opts.provenance.scope;
    });

    const cases: LessonEvalCaseResult[] = [];
    for (const c of controls) {
      const conflict = conflictsWithControl(rule, trigger, c);
      cases.push({
        caseId: c.caseId,
        kind: "control",
        title: c.title,
        passed: conflict === null,
        reason: conflict ?? "Must-preserve control holds."
      });
    }
    for (const r of regressions) {
      const check = addressesRegression(rule, trigger, opts.provenance.scope, r);
      cases.push({
        caseId: r.caseId,
        kind: "regression",
        title: r.title,
        passed: check.ok,
        reason: check.reason
      });
    }

    const controlPassed = cases.filter((c) => c.kind === "control" && c.passed).length;
    const regressionPassed = cases.filter((c) => c.kind === "regression" && c.passed).length;
    const controlFailed = cases.find((c) => c.kind === "control" && !c.passed);
    const regressionFailed = cases.find((c) => c.kind === "regression" && !c.passed);

    const passed = deltaOk && budgetOk && !controlFailed && !regressionFailed;
    const blockerReason = !deltaOk
      ? deltaReason
      : !budgetOk
        ? budgetReason
        : controlFailed
          ? controlFailed.reason
          : regressionFailed
            ? regressionFailed.reason
            : undefined;
    const summary = passed
      ? `Passed ${regressions.length} regression case${regressions.length === 1 ? "" : "s"}, ${controls.length} control${controls.length === 1 ? "" : "s"} (${afterRules.length}/${MAX_ACTIVE_LESSONS} active, ~${activeTokens}/${MAX_ACTIVE_LESSON_TOKENS} tokens).`
      : blockerReason ?? "Failed frozen case evaluation.";

    return {
      passed,
      evaluatedAt,
      summary,
      ...(blockerReason ? { blockerReason } : {}),
      deltaCheck: { ok: deltaOk, ...(deltaReason ? { reason: deltaReason } : {}) },
      budgetCheck: {
        ok: budgetOk,
        activeRules: afterRules.length,
        maxRules: MAX_ACTIVE_LESSONS,
        activeTokens,
        maxTokens: MAX_ACTIVE_LESSON_TOKENS,
        ...(budgetReason ? { reason: budgetReason } : {})
      },
      regressionTotal: regressions.length,
      regressionPassed,
      controlTotal: controls.length,
      controlPassed,
      beforeRules,
      afterRules,
      beforeDiff,
      afterDiff,
      cases
    };
  }

  /**
   * Owner-approved activation of one evaluated candidate into an immutable version (`v1`, `v2`, ...).
   * Writes to the live worktree when `worktreePath` is supplied.
   */
  async activateCandidate(opts: {
    workspaceId: string;
    workspaceKind: "repo" | "global";
    reviewItemId: string | null;
    trigger: string;
    rule: string;
    form: LessonForm;
    provenance: LessonProvenance;
    evaluation: LessonEvaluation;
    replacesVersionId?: string;
    worktreePath?: string | null;
    lessonsRelPath: string;
    date: string;
    now?: Date;
  }): Promise<{ version: LessonVersionRecord; written: unknown }> {
    if (!opts.evaluation.passed) {
      throw new Error(opts.evaluation.blockerReason ?? "Candidate failed frozen regression evaluation.");
    }
    const nowIso = (opts.now ?? new Date()).toISOString();
    const record = this.tx(() => {
      const existingAll = this.listVersions(opts.workspaceId);
      const nextNum = (existingAll[0]?.version ?? 0) + 1;
      const versionLabel = `v${nextNum}`;
      const active = this.listActive(opts.workspaceId);
      const priorActiveIds = active.map((a) => a.id);
      const superseded =
        (opts.replacesVersionId ? active.find((a) => a.id === opts.replacesVersionId) : undefined) ??
        active.find((a) => a.lessonKey === opts.provenance.lessonKey) ??
        null;
      const prevSameKey = existingAll.find((v) => v.lessonKey === opts.provenance.lessonKey) ?? active[active.length - 1] ?? null;

      if (superseded) {
        this.db
          .prepare(`UPDATE lesson_versions SET status = 'superseded', superseded_at = ? WHERE id = ?`)
          .run(nowIso, superseded.id);
      }

      const id = `lv-${crypto.randomBytes(6).toString("hex")}`;
      this.db
        .prepare(
          `INSERT INTO lesson_versions (
             id, workspace_id, version, version_label, lesson_key, review_item_id, status,
             trigger, rule, form, scope, provenance_json, eval_json, previous_version_id,
             prior_active_ids_json, activated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          opts.workspaceId,
          nextNum,
          versionLabel,
          opts.provenance.lessonKey,
          opts.reviewItemId,
          opts.trigger.trim(),
          opts.rule.trim(),
          opts.form,
          opts.provenance.scope,
          JSON.stringify(opts.provenance),
          JSON.stringify(opts.evaluation),
          prevSameKey?.id ?? null,
          JSON.stringify(priorActiveIds),
          nowIso
        );
      return { record: this.getVersion(id)!, superseded };
    });

    let written: unknown = {
      versionId: record.record.id,
      versionLabel: record.record.versionLabel,
      pendingCommit: !opts.worktreePath
    };
    if (opts.workspaceKind === "repo" && opts.worktreePath) {
      if (record.superseded) {
        await removeRuleOrLessonLine({
          root: opts.worktreePath,
          form: record.superseded.form,
          lessonsRelPath: opts.lessonsRelPath,
          rule: record.superseded.rule
        }).catch(() => undefined);
      }
      const lesson = { date: opts.date, mistake: opts.trigger.trim(), rule: opts.rule.trim() };
      if (opts.form === "agents-rule") {
        const appended = await appendAgentsRule({ root: opts.worktreePath, lesson });
        written = { ...appended, worktreePath: opts.worktreePath, versionId: record.record.id, versionLabel: record.record.versionLabel };
      } else if (isFileRolePath(opts.lessonsRelPath)) {
        const appended = await appendLessonLine({ root: opts.worktreePath, relPath: opts.lessonsRelPath, lesson });
        written = { ...appended, worktreePath: opts.worktreePath, versionId: record.record.id, versionLabel: record.record.versionLabel };
      }
    }
    return { version: record.record, written };
  }

  /**
   * One-tap rollback of an active version (`vN`), restoring the prior approved active set
   * and removing the rolled-back line from a worktree if present.
   */
  async rollbackVersion(opts: {
    workspaceId: string;
    versionId: string;
    reason?: string;
    worktreePath?: string | null;
    lessonsRelPath?: string;
    now?: Date;
  }): Promise<{ rolledBack: LessonVersionRecord; restored: LessonVersionRecord[]; active: LessonVersionRecord[] }> {
    const nowIso = (opts.now ?? new Date()).toISOString();
    const reason = opts.reason?.trim() ? clipWords(opts.reason.trim(), 240) : "Rolled back by owner.";
    const result = this.tx(() => {
      const target = this.getVersion(opts.versionId);
      if (!target || target.workspaceId !== opts.workspaceId) {
        return { error: "not_found" as const };
      }
      if (target.status !== "active") {
        return { error: "not_active" as const, status: target.status };
      }
      this.db
        .prepare(`UPDATE lesson_versions SET status = 'rolled_back', rolled_back_at = ?, rollback_reason = ? WHERE id = ?`)
        .run(nowIso, reason, target.id);

      const restored: LessonVersionRecord[] = [];
      for (const priorId of target.priorActiveIds) {
        const prior = this.getVersion(priorId);
        if (prior && prior.workspaceId === opts.workspaceId && prior.status === "superseded") {
          this.db
            .prepare(`UPDATE lesson_versions SET status = 'active', superseded_at = NULL WHERE id = ?`)
            .run(prior.id);
          restored.push(this.getVersion(prior.id)!);
        }
      }
      return {
        error: null,
        rolledBack: this.getVersion(target.id)!,
        restored,
        active: this.listActive(opts.workspaceId)
      };
    });

    if (result.error === "not_found") throw new Error(`Unknown lesson version: ${opts.versionId}`);
    if (result.error === "not_active") throw new Error(`Lesson version ${opts.versionId} is ${result.status}, not active`);

    if (opts.worktreePath && opts.lessonsRelPath) {
      await removeRuleOrLessonLine({
        root: opts.worktreePath,
        form: result.rolledBack.form,
        lessonsRelPath: opts.lessonsRelPath,
        rule: result.rolledBack.rule
      }).catch(() => undefined);
      for (const prior of result.restored) {
        const lesson = { date: prior.activatedAt.slice(0, 10), mistake: prior.trigger, rule: prior.rule };
        if (prior.form === "agents-rule") {
          await appendAgentsRule({ root: opts.worktreePath, lesson }).catch(() => undefined);
        } else if (isFileRolePath(opts.lessonsRelPath)) {
          await appendLessonLine({ root: opts.worktreePath, relPath: opts.lessonsRelPath, lesson }).catch(() => undefined);
        }
      }
    }
    return { rolledBack: result.rolledBack, restored: result.restored, active: result.active };
  }

  /** Updates utility counters (`hits` on judged keep, `contradictions` on reversal/holdout failure) without auto-editing rules. */
  recordOutcomeFeedback(opts: {
    workspaceId: string;
    runId?: string;
    journey: string;
    reversed: boolean;
    held?: boolean;
    reason?: string;
    now?: Date;
  }): LessonVersionRecord[] {
    const active = this.listActive(opts.workspaceId).filter((v) => v.scope === opts.journey || v.scope === "global");
    if (active.length === 0) return [];
    const kind = opts.reversed ? "reversed" : opts.held ? "held" : "hit";
    const note = opts.reason?.trim() ? clipWords(opts.reason.trim(), 200) : `Later reversal on ${opts.journey}`;
    const at = (opts.now ?? new Date()).toISOString();
    return this.tx(() => {
      if (opts.runId) {
        const res = this.db
          .prepare(`INSERT OR IGNORE INTO lesson_feedback_log (run_id, kind, recorded_at) VALUES (?, ?, ?)`)
          .run(opts.runId, kind, at);
        if (Number(res.changes ?? 0) === 0) return [];
      }
      const updated: LessonVersionRecord[] = [];
      for (const v of active) {
        if (opts.reversed) {
          this.db
            .prepare(
              `UPDATE lesson_versions
               SET contradictions = contradictions + 1,
                   rollback_recommended_reason = COALESCE(rollback_recommended_reason, ?)
               WHERE id = ?`
            )
            .run(note, v.id);
        } else if (opts.held) {
          this.db.prepare(`UPDATE lesson_versions SET misses = misses + 1 WHERE id = ?`).run(v.id);
        } else {
          this.db.prepare(`UPDATE lesson_versions SET hits = hits + 1 WHERE id = ?`).run(v.id);
        }
        updated.push(this.getVersion(v.id)!);
      }
      return updated;
    });
  }
}
