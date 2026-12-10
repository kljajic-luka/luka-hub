import type { DatabaseSync } from "node:sqlite";
import { applyTurn, emptyThreadState, type ThreadStateData } from "./threadState.js";
import { normalizeBatonSpeaker, type TurnStateOp } from "./turnCard.js";

export const THREAD_STATE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS thread_state_versions (
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    message_id TEXT,
    speaker TEXT NOT NULL,
    ops_json TEXT NOT NULL,
    state_json TEXT NOT NULL,
    rewound_from INTEGER,
    created_at TEXT NOT NULL,
    PRIMARY KEY (thread_id, version)
  ) STRICT;
`;

export interface ThreadStateVersion {
  threadId: string;
  version: number;
  messageId: string | null;
  speaker: string;
  ops: TurnStateOp[];
  state: ThreadStateData;
  /** Set when this version was made by rewinding to an earlier one. */
  rewoundFrom: number | null;
  createdAt: string;
}

interface VersionRow {
  thread_id: string;
  version: number;
  message_id: string | null;
  speaker: string;
  ops_json: string;
  state_json: string;
  rewound_from: number | null;
  created_at: string;
}

/** The parts of a saved message that decide how it changes the thread state. */
export interface TurnMessage {
  id: string;
  threadId: string;
  role: string;
  agent?: string | null;
  metadata?: Record<string, unknown> | null;
}

function mapVersion(row: VersionRow): ThreadStateVersion {
  return {
    threadId: row.thread_id,
    version: Number(row.version),
    messageId: row.message_id,
    speaker: row.speaker,
    ops: JSON.parse(row.ops_json) as TurnStateOp[],
    state: JSON.parse(row.state_json) as ThreadStateData,
    rewoundFrom: row.rewound_from === null ? null : Number(row.rewound_from),
    createdAt: row.created_at
  };
}

/** Every version of every thread's state is kept, so a thread can be rewound. */
export class ThreadStateStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly write: <T>(fn: () => T) => T
  ) {}

  latest(threadId: string): ThreadStateVersion | null {
    const row = this.db
      .prepare(`SELECT * FROM thread_state_versions WHERE thread_id = ? ORDER BY version DESC LIMIT 1`)
      .get(threadId) as unknown as VersionRow | undefined;
    return row ? mapVersion(row) : null;
  }

  get(threadId: string, version: number): ThreadStateVersion | null {
    const row = this.db
      .prepare(`SELECT * FROM thread_state_versions WHERE thread_id = ? AND version = ?`)
      .get(threadId, version) as unknown as VersionRow | undefined;
    return row ? mapVersion(row) : null;
  }

  /** Oldest first. */
  versions(threadId: string): ThreadStateVersion[] {
    const rows = this.db
      .prepare(`SELECT * FROM thread_state_versions WHERE thread_id = ? ORDER BY version ASC`)
      .all(threadId) as unknown as VersionRow[];
    return rows.map(mapVersion);
  }

  /**
   * Applies the turn card on a saved agent message. Returns the new version, or
   * null when the message has no card or the card changed nothing.
   */
  recordMessage(message: TurnMessage, createdAt = new Date().toISOString()): ThreadStateVersion | null {
    if (message.role !== "assistant") return null;
    const card = message.metadata?.baton as { next?: unknown; stateOps?: unknown } | undefined;
    if (!card || typeof card !== "object") return null;

    const personaId = message.metadata?.personaId;
    const speaker = normalizeBatonSpeaker(
      message.agent === "grok" && typeof personaId === "string" ? personaId : message.agent
    );
    const asksLuka = Array.isArray(message.metadata?.questions) && message.metadata.questions.length > 0;
    const next = asksLuka ? "luka" : normalizeBatonSpeaker(typeof card.next === "string" ? card.next : "") || null;
    const ops = Array.isArray(card.stateOps) ? (card.stateOps as TurnStateOp[]) : [];

    return this.write(() => {
      const previous = this.latest(message.threadId);
      const before = previous?.state ?? emptyThreadState();
      const state = applyTurn(before, { speaker: speaker || "hub", next, ops });
      if (JSON.stringify(state) === JSON.stringify(before)) return null;
      return this.insert({
        threadId: message.threadId,
        version: (previous?.version ?? 0) + 1,
        messageId: message.id,
        speaker: speaker || "hub",
        ops,
        state,
        rewoundFrom: null,
        createdAt
      });
    });
  }

  /**
   * Makes an earlier version current again by appending a copy of it. Nothing is
   * deleted, so a rewind can itself be undone. Returns null for an unknown version.
   */
  rewind(threadId: string, version: number): ThreadStateVersion | null {
    return this.write(() => {
      const target = this.get(threadId, version);
      const current = this.latest(threadId);
      if (!target || !current) return null;
      return this.insert({
        threadId,
        version: current.version + 1,
        messageId: null,
        speaker: "luka",
        ops: [],
        state: target.state,
        rewoundFrom: target.version,
        createdAt: new Date().toISOString()
      });
    });
  }

  private insert(entry: ThreadStateVersion): ThreadStateVersion {
    this.db
      .prepare(
        `INSERT INTO thread_state_versions
           (thread_id, version, message_id, speaker, ops_json, state_json, rewound_from, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.threadId,
        entry.version,
        entry.messageId,
        entry.speaker,
        JSON.stringify(entry.ops),
        JSON.stringify(entry.state),
        entry.rewoundFrom,
        entry.createdAt
      );
    return entry;
  }
}
