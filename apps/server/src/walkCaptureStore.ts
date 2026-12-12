import type { DatabaseSync } from "node:sqlite";
import type { RecordResolution, RecordType, Sensitivity } from "@luka-ai-hub/core";

/**
 * The End-of-Walk Say-Back card of each brainstorm thread (ADR 0042 decision 8), one row per
 * thread: the latest run replaces the previous one. Quotes are Luka's own words and stay in the
 * hub's local database; only filed cloud-safe records reach `~/luka-brain`.
 */
export const WALK_CAPTURE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS walk_captures (
    thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    up_to_message_id TEXT,
    card_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;
`;

export type SayBackStatus = "running" | "ready" | "empty" | "failed";

export interface SayBackFiled {
  id: string;
  relPath: string;
  expires: string;
  /** The filing commit in `~/luka-brain`; absent for `local_only` records (never committed). */
  commit?: string;
  revertedAt?: string;
}

export interface SayBackItem {
  key: string;
  type: RecordType;
  stance: "confirmed" | "exploring";
  title: string;
  statement: string;
  yes?: string;
  no?: string;
  quote: string;
  matchScore: number;
  confidence: number;
  sensitivity: Sensitivity;
  provenance: "owner_voice" | "owner_text";
  turnId: string;
  filed?: SayBackFiled;
  /** Stage 5 (BELIEFMEM): how it relates to the brain. DUP and DROP are not filed by themselves. */
  resolution?: RecordResolution;
}

export interface SayBackCard {
  threadId: string;
  status: SayBackStatus;
  upToMessageId: string | null;
  startedAt: string;
  finishedAt?: string;
  model?: string;
  items: SayBackItem[];
  stats: {
    ownerTurns: number;
    words: number;
    voiceMinutes: number;
    chunks: number;
    localOnlyChunks: number;
    rejected: Partial<Record<string, number>>;
    seconds?: number;
  };
  /** Set when the local model failed and this walk may go to `claude -p` (not wired yet). */
  escalationEligible?: boolean;
  error?: string;
}

interface Row {
  thread_id: string;
  status: string;
  up_to_message_id: string | null;
  card_json: string;
  updated_at: string;
}

export class WalkCaptureStore {
  constructor(private readonly db: DatabaseSync) {}

  get(threadId: string): SayBackCard | null {
    const row = this.db
      .prepare(`SELECT thread_id, status, up_to_message_id, card_json, updated_at FROM walk_captures WHERE thread_id = ?`)
      .get(threadId) as unknown as Row | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.card_json) as SayBackCard;
    } catch {
      return null;
    }
  }

  save(card: SayBackCard): SayBackCard {
    this.db
      .prepare(
        `INSERT INTO walk_captures (thread_id, status, up_to_message_id, card_json, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET status = excluded.status, up_to_message_id = excluded.up_to_message_id,
           card_json = excluded.card_json, updated_at = excluded.updated_at`
      )
      .run(card.threadId, card.status, card.upToMessageId, JSON.stringify(card), new Date().toISOString());
    return card;
  }

  /** A run the server never finished (it restarted mid-run) reads as failed, not running forever. */
  failStaleRuns(): void {
    for (const row of this.db.prepare(`SELECT thread_id FROM walk_captures WHERE status = 'running'`).all() as unknown as Array<{ thread_id: string }>) {
      const card = this.get(row.thread_id);
      if (card) this.save({ ...card, status: "failed", error: "The hub restarted during this Say-Back. Run it again." });
    }
  }
}
