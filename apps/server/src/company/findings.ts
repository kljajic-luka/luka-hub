import type { DatabaseSync } from "node:sqlite";
import { findingScore } from "../autoRun/findings.js";
import { clipWords } from "../autoRun/prompt.js";

/**
 * Project company findings (ADR 0045). A project's team proposes; Luka says Go, Later or
 * Never; only a Go is ever built (decision 3). This is its own table, apart from the hub's
 * auto-run queue (`autoRun/findings.ts`), so the hub's runner can never claim a project
 * finding and the hub's queue keeps its constraints.
 *
 * A finding is keyed per project like the hub's (journey, action, state class, invariant):
 * a second sighting adds an observation. "Never" is a tombstone and never comes back.
 * A resolved finding seen again is a regression and is proposed again, and so is a "Later"
 * that is still seen a week on.
 */

export const COMPANY_FINDING_STATUSES = ["proposed", "approved", "later", "never", "building", "resolved"] as const;
export type CompanyFindingStatus = (typeof COMPANY_FINDING_STATUSES)[number];
/** Luka's three answers on the morning card (ADR 0045, decision 7). */
export type CompanyDecision = "approved" | "later" | "never";
export type CompanyFindingSource = "ios-sweep" | "luka" | "pm";

const MAX_EVIDENCE = 1500;
const MAX_OBSERVATIONS_KEPT = 30;
/** "Later" comes back after this long if the sweep still sees it. */
export const LATER_MS = 7 * 24 * 60 * 60_000;

export interface CompanyFindingInput {
  source: CompanyFindingSource;
  /** Where it happens: a screen, flow or test class. */
  journey: string;
  /** What was being done, normalized. */
  action: string;
  stateClass: string;
  /** Which invariant breaks: `build`, `test-failure`, `accessibility`... */
  invariant: string;
  title: string;
  evidence: string;
  impact: number;
  confidence: number;
  effort: number;
}

export interface CompanyFinding {
  id: number;
  project: string;
  journey: string;
  action: string;
  stateClass: string;
  invariant: string;
  title: string;
  source: CompanyFindingSource;
  status: CompanyFindingStatus;
  impact: number;
  frequency: number;
  confidence: number;
  effort: number;
  score: number;
  outcome: string | null;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
  decidedAt: string | null;
  /** When it last became a proposal: first seen, or came back after being resolved. */
  proposedAt: string;
}

export interface CompanyObservation {
  findingId: number;
  source: string;
  observedAt: string;
  evidence: string;
  /** The commit the sweep looked at, when there is one. */
  sha: string | null;
}

export const COMPANY_FINDINGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS company_findings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project TEXT NOT NULL,
    journey TEXT NOT NULL,
    action TEXT NOT NULL,
    state_class TEXT NOT NULL,
    invariant TEXT NOT NULL,
    title TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL,
    impact INTEGER NOT NULL,
    frequency INTEGER NOT NULL DEFAULT 1,
    confidence INTEGER NOT NULL,
    effort INTEGER NOT NULL,
    score REAL NOT NULL,
    outcome TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    decided_at TEXT,
    proposed_at TEXT
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_company_findings_key
    ON company_findings(project, journey, action, state_class, invariant);
  CREATE INDEX IF NOT EXISTS idx_company_findings_status
    ON company_findings(project, status, score);

  CREATE TABLE IF NOT EXISTS company_finding_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    finding_id INTEGER NOT NULL REFERENCES company_findings(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    evidence TEXT NOT NULL,
    sha TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_company_finding_observations_finding
    ON company_finding_observations(finding_id, id);
`;

interface Row {
  id: number;
  project: string;
  journey: string;
  action: string;
  state_class: string;
  invariant: string;
  title: string;
  source: string;
  status: string;
  impact: number;
  frequency: number;
  confidence: number;
  effort: number;
  score: number;
  outcome: string | null;
  created_at: string;
  updated_at: string;
  last_seen_at: string;
  decided_at: string | null;
  proposed_at: string | null;
}

function toFinding(r: Row): CompanyFinding {
  return {
    id: Number(r.id),
    project: r.project,
    journey: r.journey,
    action: r.action,
    stateClass: r.state_class,
    invariant: r.invariant,
    title: r.title,
    source: r.source as CompanyFindingSource,
    status: r.status as CompanyFindingStatus,
    impact: Number(r.impact),
    frequency: Number(r.frequency),
    confidence: Number(r.confidence),
    effort: Number(r.effort),
    score: Number(r.score),
    outcome: r.outcome,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastSeenAt: r.last_seen_at,
    decidedAt: r.decided_at,
    proposedAt: r.proposed_at ?? r.created_at
  };
}

function clamp(n: number, fallback: number): number {
  return Number.isFinite(n) ? Math.min(5, Math.max(1, Math.round(n))) : fallback;
}

export class CompanyFindingStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly tx: <T>(fn: () => T) => T
  ) {}

  get(id: number): CompanyFinding | null {
    const row = this.db.prepare(`SELECT * FROM company_findings WHERE id = ?`).get(id) as Row | undefined;
    return row ? toFinding(row) : null;
  }

  /** Highest score first. */
  list(project: string, o: { statuses?: CompanyFindingStatus[]; limit?: number } = {}): CompanyFinding[] {
    const limit = Math.min(Math.max(o.limit ?? 100, 1), 500);
    const statuses = o.statuses ?? [];
    const where = statuses.length ? `AND status IN (${statuses.map(() => "?").join(", ")})` : "";
    const rows = this.db
      .prepare(`SELECT * FROM company_findings WHERE project = ? ${where} ORDER BY score DESC, created_at ASC, id ASC LIMIT ?`)
      .all(project, ...statuses, limit) as unknown as Row[];
    return rows.map(toFinding);
  }

  counts(project: string): Record<CompanyFindingStatus, number> {
    const out = Object.fromEntries(COMPANY_FINDING_STATUSES.map((s) => [s, 0])) as Record<CompanyFindingStatus, number>;
    const rows = this.db.prepare(`SELECT status, COUNT(*) AS n FROM company_findings WHERE project = ? GROUP BY status`).all(project) as {
      status: CompanyFindingStatus;
      n: number;
    }[];
    for (const r of rows) out[r.status] = Number(r.n);
    return out;
  }

  observations(findingId: number, limit = 5): CompanyObservation[] {
    const rows = this.db
      .prepare(`SELECT finding_id, source, observed_at, evidence, sha FROM company_finding_observations WHERE finding_id = ? ORDER BY id DESC LIMIT ?`)
      .all(findingId, limit) as { finding_id: number; source: string; observed_at: string; evidence: string; sha: string | null }[];
    return rows.map((r) => ({ findingId: Number(r.finding_id), source: r.source, observedAt: r.observed_at, evidence: r.evidence, sha: r.sha }));
  }

  /** One sighting in a project. Returns the finding and whether it is new (or proposed again). */
  observe(project: string, input: CompanyFindingInput, now: Date, sha?: string): { finding: CompanyFinding; created: boolean; reopened: boolean } {
    const at = now.toISOString();
    const evidence = input.evidence.slice(0, MAX_EVIDENCE);
    return this.tx(() => {
      const existing = this.db
        .prepare(`SELECT * FROM company_findings WHERE project = ? AND journey = ? AND action = ? AND state_class = ? AND invariant = ?`)
        .get(project, input.journey, input.action, input.stateClass, input.invariant) as Row | undefined;
      if (existing) {
        const f = toFinding(existing);
        const frequency = f.frequency + 1;
        const score = findingScore({ impact: f.impact, frequency, confidence: f.confidence, effort: f.effort });
        const reopened = f.status === "resolved" || (f.status === "later" && !!f.decidedAt && now.getTime() - Date.parse(f.decidedAt) >= LATER_MS);
        if (reopened) {
          this.db
            .prepare(`UPDATE company_findings SET status = 'proposed', outcome = ?, decided_at = NULL, frequency = ?, score = ?, updated_at = ?, last_seen_at = ?, proposed_at = ? WHERE id = ?`)
            .run(f.status === "later" ? "Still there a week after Later." : "Seen again after it was resolved.", frequency, score, at, at, at, f.id);
        } else {
          this.db.prepare(`UPDATE company_findings SET frequency = ?, score = ?, updated_at = ?, last_seen_at = ? WHERE id = ?`).run(frequency, score, at, at, f.id);
        }
        this.addObservation(f.id, input.source, at, evidence, sha);
        return { finding: this.get(f.id) as CompanyFinding, created: false, reopened };
      }
      const impact = clamp(input.impact, 3);
      const confidence = clamp(input.confidence, 3);
      const effort = clamp(input.effort, 3);
      const score = findingScore({ impact, frequency: 1, confidence, effort });
      const res = this.db
        .prepare(
          `INSERT INTO company_findings (project, journey, action, state_class, invariant, title, source, status, impact, frequency, confidence, effort, score, created_at, updated_at, last_seen_at, proposed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, 1, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(project, input.journey, input.action, input.stateClass, input.invariant, clipWords(input.title, 160), input.source, impact, confidence, effort, score, at, at, at, at);
      const id = Number(res.lastInsertRowid);
      this.addObservation(id, input.source, at, evidence, sha);
      return { finding: this.get(id) as CompanyFinding, created: true, reopened: false };
    });
  }

  /**
   * Luka's Go, Later or Never. A finding being built or already resolved keeps its status;
   * Never is final unless Luka himself answers again.
   */
  decide(id: number, decision: CompanyDecision, now: Date, note = ""): CompanyFinding | null {
    const at = now.toISOString();
    const words = decision === "approved" ? "Go from Luka" : decision === "later" ? "Later, said Luka" : "Never, said Luka";
    return this.tx(() => {
      const f = this.get(id);
      if (!f) return null;
      if (f.status === "building" || f.status === "resolved") return f;
      this.db
        .prepare(`UPDATE company_findings SET status = ?, outcome = ?, decided_at = ?, updated_at = ? WHERE id = ?`)
        .run(decision, clipWords(note.trim() ? `${words}: ${note.trim()}` : `${words}.`, 300), at, at, id);
      return this.get(id);
    });
  }

  /** The run's moves: a Go being built, and how it ended. */
  mark(id: number, status: CompanyFindingStatus, outcome: string, now: Date): CompanyFinding | null {
    this.db.prepare(`UPDATE company_findings SET status = ?, outcome = ?, updated_at = ? WHERE id = ?`).run(status, clipWords(outcome, 300), now.toISOString(), id);
    return this.get(id);
  }

  private addObservation(findingId: number, source: string, at: string, evidence: string, sha: string | undefined): void {
    this.db
      .prepare(`INSERT INTO company_finding_observations (finding_id, source, observed_at, evidence, sha) VALUES (?, ?, ?, ?, ?)`)
      .run(findingId, source, at, evidence, sha ?? null);
    this.db
      .prepare(
        `DELETE FROM company_finding_observations WHERE finding_id = ? AND id NOT IN (SELECT id FROM company_finding_observations WHERE finding_id = ? ORDER BY id DESC LIMIT ?)`
      )
      .run(findingId, findingId, MAX_OBSERVATIONS_KEPT);
  }
}
