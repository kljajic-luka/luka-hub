import type { DatabaseSync } from "node:sqlite";
import { extractBrainCitations, type BrainHit } from "@luka-ai-hub/core";

/**
 * `brain_hits` (ADR 0042 decision 14, ledger P14): how often an agent's reply cited each brain id
 * (`go-`, `pr-`, `ki-` ids and `[Brain tension: <id>, ...]` callouts), and when it last did. The
 * Sunday health check turns it into the Brain Hygiene Ratio; ids nobody cites are prune candidates.
 */
export const BRAIN_HITS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS brain_hits (
    id TEXT PRIMARY KEY,
    cited_count INTEGER NOT NULL DEFAULT 0,
    first_cited_at TEXT NOT NULL,
    last_cited_at TEXT NOT NULL
  ) STRICT;
`;

interface HitRow {
  id: string;
  cited_count: number;
  last_cited_at: string;
}

export class BrainHitsStore {
  constructor(private readonly db: DatabaseSync) {}

  /** Counts each id once per reply. Returns the ids it counted. */
  recordReply(text: string, at: string): string[] {
    const ids = extractBrainCitations(text);
    const stmt = this.db.prepare(
      `INSERT INTO brain_hits (id, cited_count, first_cited_at, last_cited_at) VALUES (?, 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET cited_count = cited_count + 1, last_cited_at = MAX(last_cited_at, excluded.last_cited_at)`
    );
    for (const id of ids) stmt.run(id, at, at);
    return ids;
  }

  list(): BrainHit[] {
    return (this.db.prepare(`SELECT id, cited_count, last_cited_at FROM brain_hits ORDER BY id`).all() as unknown as HitRow[]).map((r) => ({
      id: r.id,
      citedCount: r.cited_count,
      lastCitedAt: r.last_cited_at
    }));
  }
}
