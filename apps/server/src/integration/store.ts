import { DatabaseSync } from "node:sqlite";
import type { ObservationReport, QueueEntry } from "./model.js";
import { VERIFY } from "./model.js";
import { checkEvidence } from "./policy.js";

interface Payload {
  payload: string;
}

interface Cursor extends Payload {
  id: number;
}

/** Shared by observers on one machine. Transactions are synchronous and never span network reads. */
export class ObservationStore {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS observer_polls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo TEXT NOT NULL,
        branch TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS observer_current (
        repo TEXT NOT NULL,
        branch TEXT NOT NULL,
        id INTEGER NOT NULL,
        payload TEXT NOT NULL,
        PRIMARY KEY (repo, branch)
      );
      CREATE TABLE IF NOT EXISTS observer_candidates (
        repo TEXT NOT NULL,
        branch TEXT NOT NULL,
        number INTEGER NOT NULL,
        state TEXT NOT NULL,
        PRIMARY KEY (repo, branch, number)
      );
      CREATE INDEX IF NOT EXISTS observer_tracked ON observer_candidates (repo, branch, state);
      CREATE TABLE IF NOT EXISTS observer_decisions (
        poll INTEGER NOT NULL,
        repo TEXT NOT NULL,
        branch TEXT NOT NULL,
        number INTEGER NOT NULL,
        head TEXT,
        base TEXT,
        at TEXT NOT NULL,
        payload TEXT NOT NULL,
        PRIMARY KEY (poll, number)
      );
      CREATE INDEX IF NOT EXISTS observer_decision_lookup
        ON observer_decisions (repo, branch, number, head, base, at, poll);
    `);
  }

  close(): void {
    this.db.close();
  }

  beginPoll(repo: string, branch: string): number {
    return Number(this.db.prepare("INSERT INTO observer_polls (repo, branch) VALUES (?, ?)").run(repo, branch).lastInsertRowid);
  }

  latest(repo: string, branch: string): ObservationReport | null {
    const row = this.db.prepare("SELECT payload FROM observer_current WHERE repo = ? AND branch = ?")
      .get(repo, branch) as Payload | undefined;
    return row ? JSON.parse(row.payload) as ObservationReport : null;
  }

  trackedOpen(repo: string, branch: string): number[] {
    const rows = this.db.prepare(
      "SELECT number FROM observer_candidates WHERE repo = ? AND branch = ? AND state IN ('open', 'unknown') ORDER BY number"
    ).all(repo, branch) as { number: number }[];
    return rows.map((row) => row.number);
  }

  /** A late result cannot supersede an already published, newer reconciliation. */
  publish(id: number, report: ObservationReport): boolean {
    const { repo, branch } = report;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const ticket = this.db.prepare("SELECT id FROM observer_polls WHERE id = ? AND repo = ? AND branch = ?")
        .get(id, repo, branch) as { id: number } | undefined;
      const current = this.db.prepare("SELECT id, payload FROM observer_current WHERE repo = ? AND branch = ?")
        .get(repo, branch) as Cursor | undefined;
      if (!ticket || (current && current.id >= id)) {
        this.db.exec("ROLLBACK");
        return false;
      }
      this.db.prepare(
        `INSERT INTO observer_current VALUES (?, ?, ?, ?)
         ON CONFLICT(repo, branch) DO UPDATE SET id = excluded.id, payload = excluded.payload`
      ).run(repo, branch, id, JSON.stringify(report));
      const previous = current ? JSON.parse(current.payload) as ObservationReport : null;
      const prev = new Map(previous?.entries.map((entry) => [entry.number, JSON.stringify(entry)]));
      const insert = this.db.prepare("INSERT INTO observer_decisions VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
      const update = this.db.prepare(
        `INSERT INTO observer_candidates VALUES (?, ?, ?, ?)
         ON CONFLICT(repo, branch, number) DO UPDATE SET state = excluded.state`
      );
      for (const entry of report.entries) {
        update.run(repo, branch, entry.number, entry.state);
        const payload = JSON.stringify(entry);
        if (prev.get(entry.number) !== payload || (entry.state === "open" && previous?.baseSha !== report.baseSha)) {
          insert.run(id, repo, branch, entry.number, entry.headSha, report.baseSha, report.observedAt, payload);
        }
      }
      // The watermark also fences tickets allocated by an earlier crashed process.
      this.db.prepare("DELETE FROM observer_polls WHERE repo = ? AND branch = ? AND id <= ?").run(repo, branch, id);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  compare(report: ObservationReport) {
    const { repo, branch } = report;
    const beforeMerge = this.db.prepare(
      `SELECT payload, at FROM observer_decisions
       WHERE repo = ? AND branch = ? AND number = ? AND head = ? AND base = ? AND at < ?
       ORDER BY at DESC, poll DESC LIMIT 1`
    );
    return report.entries.flatMap((entry) => {
      if (entry.state !== "merged" || !entry.mergedAt) return [];
      const prior = beforeMerge.get(repo, branch, entry.number, entry.headSha, entry.mergeBaseSha, entry.mergedAt) as
        (Payload & { at: string }) | undefined;
      const decision = prior ? JSON.parse(prior.payload) as QueueEntry : null;
      const preMergeChecks = entry.checks.filter((check) =>
        check.completedAt && entry.mergedAt && check.completedAt < entry.mergedAt);
      return [{
        number: entry.number, headSha: entry.headSha, mergeBaseSha: entry.mergeBaseSha,
        mergedAt: entry.mergedAt, mergeSha: entry.mergeSha,
        postMergeState: entry.queueState,
        preMergeBaseCheck: checkEvidence(preMergeChecks, entry.mergeBaseSha, [VERIFY], true),
        reportedHeadChecksBeforeMerge: preMergeChecks.filter((check) => check.sha === entry.headSha),
        observedDecision: decision?.state === "open" ? decision.decision : null,
        observedReason: decision?.state === "open" ? decision.reason : "No pre-merge observation for the exact head and squash parent.",
        decisionAt: decision?.state === "open" ? prior?.at : null
      }];
    }).sort((a, b) => b.mergedAt.localeCompare(a.mergedAt) || a.number - b.number);
  }
}
