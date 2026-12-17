/**
 * Local message search (ADR 0075 F29, audit 05 session 07). A derived SQLite FTS5 index of what
 * Luka and the engines said in his threads, so "headphones" finds the Metronome thread although
 * only a message says it. Nothing leaves the hub: no model sees a query, nothing is embedded, and
 * neither queries nor hits are logged.
 *
 * The index is contentless (`content=''`): it keeps only the tokens, never a second copy of a
 * message. Triggers on `messages` keep it in step, so a deleted thread (its messages cascade)
 * takes its hits, snippets and counts with it in the same transaction. A version bump or a count
 * that no longer agrees (an older hub wrote messages, or a table rebuild dropped the triggers)
 * rebuilds it from `messages` when the store opens.
 */
import type { DatabaseSync } from "node:sqlite";

/** Bump when the tokenizer, the rows indexed or the tables change. */
const VERSION = "1";
/** Only what the transcript shows as a turn. System rows carry notices and hub context. */
const INDEXED = `('user', 'assistant')`;
const MAX_QUERY = 200;
const MAX_TERMS = 8;
/** Matching messages read at most, newest first, before the threads in view are ranked. */
const SCAN = 5_000;
/** The newest matches of a thread that compete for its passage. */
const PER_THREAD = 3;
const SNIPPET = 140;
/** Characters kept before the first match. */
const LEAD = 20;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS message_search_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS message_search_rows (rowid INTEGER PRIMARY KEY, message_id TEXT NOT NULL UNIQUE) STRICT;
  CREATE VIRTUAL TABLE IF NOT EXISTS message_search USING fts5(
    body, content = '', contentless_delete = 1, prefix = '2 3', tokenize = 'unicode61 remove_diacritics 2'
  );
`;

const INDEX_ROW = (row: "new") => `
    INSERT INTO message_search_rows (message_id) VALUES (${row}.id);
    INSERT INTO message_search (rowid, body)
      VALUES ((SELECT rowid FROM message_search_rows WHERE message_id = ${row}.id), ${row}.content);`;
const DROP_ROW = (row: "old") => `
    DELETE FROM message_search WHERE rowid = (SELECT rowid FROM message_search_rows WHERE message_id = ${row}.id);
    DELETE FROM message_search_rows WHERE message_id = ${row}.id;`;

const TRIGGERS = `
  CREATE TRIGGER IF NOT EXISTS message_search_insert AFTER INSERT ON messages
    WHEN new.role IN ${INDEXED} BEGIN ${INDEX_ROW("new")}
  END;
  CREATE TRIGGER IF NOT EXISTS message_search_delete AFTER DELETE ON messages
    WHEN old.role IN ${INDEXED} BEGIN ${DROP_ROW("old")}
  END;
  CREATE TRIGGER IF NOT EXISTS message_search_update_out AFTER UPDATE OF content, role ON messages
    WHEN old.role IN ${INDEXED} BEGIN ${DROP_ROW("old")}
  END;
  CREATE TRIGGER IF NOT EXISTS message_search_update_in AFTER UPDATE OF content, role ON messages
    WHEN new.role IN ${INDEXED} BEGIN ${INDEX_ROW("new")}
  END;
`;

export interface MessageSearchOptions {
  query: string;
  /** Only this project's threads. */
  workspaceId?: string;
  /** Threads returned, most relevant first (default 20, at most 50). */
  limit?: number;
}

/** The best passage of one thread. */
interface MessageSearchHit {
  threadId: string;
  workspaceId: string;
  messageId: string;
  /** Paragraph index in the message, counted on blank lines. Messages never change, so it is stable. */
  passage: number;
  /** `<messageId>:<passage>`: what the app jumps to. */
  passageId: string;
  role: "user" | "assistant";
  /** Plain text around the first match, markdown removed. */
  snippet: string;
  /** `[start, end)` of each matched word in `snippet`. */
  ranges: Array<[number, number]>;
  /** Messages in this thread that match (a lower bound when the result is not `complete`). */
  matches: number;
  createdAt: string;
}

export interface MessageSearchResult {
  /** The words searched for, normalized: the app looks for them in the opened message. */
  terms: string[];
  hits: MessageSearchHit[];
  /** False when more messages matched than one search reads: counts are then at least these. */
  complete: boolean;
}

interface CandidateRow {
  id: string;
  thread_id: string;
  workspace_id: string;
  role: string;
  content: string;
  created_at: string;
  /** Insertion order: messages written in the same millisecond still have an order. */
  seq: number;
}

/**
 * Lower case without accents, as the index's tokenizer folds them, so "setnja" finds "Šetnja".
 * "đ" is a letter of its own there, not a d with a mark. Keeps one character per code unit.
 */
function foldText(text: string): string {
  let out = "";
  for (const ch of text) {
    const folded = ch.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    // Keep offsets: a character that folds to nothing or several stays one wide.
    const one = folded.length === ch.length ? folded : ch.length === 1 ? (folded[0] ?? " ") : ch;
    out += one;
  }
  return out;
}

export function searchTerms(query: string): string[] {
  const words = foldText(query.slice(0, MAX_QUERY)).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return [...new Set(words)].slice(0, MAX_TERMS);
}

/** Every term as a quoted prefix: FTS5 syntax in a query can't reach the parser. */
function matchExpression(terms: readonly string[]): string {
  return terms.map((t) => `"${t.replace(/"/g, '""')}"*`).join(" ");
}

/** Readable text of a passage: no fences, markers, emphasis or link targets. */
function plain(text: string): string {
  return text
    .replace(/^\s*```.*$/gm, " ")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`|~~)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function wordStarts(folded: string, term: string): number[] {
  const at: number[] = [];
  for (let i = folded.indexOf(term); i !== -1; i = folded.indexOf(term, i + 1)) {
    const before = i === 0 ? "" : folded[i - 1]!;
    if (!before || !/[\p{L}\p{N}]/u.test(before)) at.push(i);
  }
  return at;
}

/** The paragraph that matches best, and a snippet around its first match. */
export function bestPassage(content: string, terms: readonly string[]) {
  const passages = content.split(/\n\s*\n/);
  let best = { index: 0, text: plain(passages[0] ?? ""), found: -1 };
  for (const [index, raw] of passages.entries()) {
    const text = plain(raw);
    const folded = foldText(text);
    const found = terms.filter((t) => wordStarts(folded, t).length > 0).length;
    if (found > best.found) best = { index, text, found };
    if (found === terms.length) break;
  }
  const folded = foldText(best.text);
  const hits = terms.flatMap((t) => wordStarts(folded, t).map((start) => [start, start + t.length] as [number, number]));
  hits.sort((a, b) => a[0] - b[0]);
  const first = hits[0]?.[0] ?? 0;
  // A short lead-in, so the matched word still shows on a phone row that truncates the rest.
  let start = first <= LEAD ? 0 : first - LEAD;
  if (start > 0) {
    const space = best.text.indexOf(" ", start);
    start = space !== -1 && space < first ? space + 1 : start;
  }
  let end = Math.min(best.text.length, start + SNIPPET);
  if (end < best.text.length) {
    const space = best.text.lastIndexOf(" ", end);
    end = space > first ? space : end;
  }
  const lead = start > 0 ? "…" : "";
  const snippet = lead + best.text.slice(start, end) + (end < best.text.length ? "…" : "");
  const ranges = hits
    .filter(([s, e]) => s >= start && e <= end)
    .map(([s, e]) => [s - start + lead.length, e - start + lead.length] as [number, number]);
  return { passage: best.index, snippet, ranges };
}

export class MessageSearchStore {
  constructor(private readonly db: DatabaseSync, private readonly withWriteTx: <T>(fn: () => T) => T) {
    this.db.exec(SCHEMA);
    this.db.exec(TRIGGERS);
    if (this.stale()) this.rebuild();
  }

  private stale(): boolean {
    const version = this.db.prepare(`SELECT value FROM message_search_meta WHERE key = 'version'`).get() as { value: string } | undefined;
    if (version?.value !== VERSION) return true;
    const { indexed } = this.db.prepare(`SELECT count(*) AS indexed FROM message_search_rows`).get() as { indexed: number };
    const { messages } = this.db.prepare(`SELECT count(*) AS messages FROM messages WHERE role IN ${INDEXED}`).get() as { messages: number };
    return indexed !== messages;
  }

  /** Builds the index again from `messages`. Safe at any time: it holds nothing of its own. */
  rebuild(): void {
    this.withWriteTx(() => {
      this.db.exec(`DELETE FROM message_search; DELETE FROM message_search_rows;`);
      this.db.exec(`
        INSERT INTO message_search_rows (message_id) SELECT id FROM messages WHERE role IN ${INDEXED} ORDER BY rowid;
        INSERT INTO message_search (rowid, body)
          SELECT r.rowid, m.content FROM message_search_rows r JOIN messages m ON m.id = r.message_id;
      `);
      this.db.prepare(`INSERT INTO message_search_meta (key, value) VALUES ('version', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(VERSION);
    });
  }

  search({ query, workspaceId, limit = 20 }: MessageSearchOptions): MessageSearchResult {
    const terms = searchTerms(query);
    if (terms.length === 0) return { terms, hits: [], complete: true };
    const size = Math.max(1, Math.min(50, limit));
    const match = matchExpression(terms);
    const scope = workspaceId ? "AND t.workspace_id = ?" : "";
    const args = workspaceId ? [match, workspaceId] : [match];
    // Hidden auto-run threads are not Luka's conversations (ADR 0027); the app lists none of them.
    const from = `FROM message_search s
      JOIN message_search_rows r ON r.rowid = s.rowid
      JOIN messages m ON m.id = r.message_id
      JOIN threads t ON t.id = m.thread_id
      WHERE message_search MATCH ? AND t.auto_run_id IS NULL ${scope}`;

    // Newest first, ids only, up to SCAN matches: a word in every message costs about what a rare
    // one does (`ops/qa/search-bench.mjs`). Counts are exact unless the scan stopped early.
    const pool = new Map<string, { ids: string[]; matches: number }>();
    let scanned = 0;
    for (const row of this.db.prepare(`SELECT m.id AS id, m.thread_id AS thread ${from} ORDER BY s.rowid DESC`).iterate(...args)) {
      if (scanned++ >= SCAN) break;
      const { id, thread } = row as { id: string; thread: string };
      const seen = pool.get(thread);
      if (seen) {
        seen.matches += 1;
        if (seen.ids.length < PER_THREAD) seen.ids.push(id);
      } else if (pool.size < size * 2) pool.set(thread, { ids: [id], matches: 1 });
    }
    const complete = scanned <= SCAN;
    if (pool.size === 0) return { terms, hits: [], complete };

    const ids = [...pool.values()].flatMap((t) => t.ids);
    const rows = new Map(
      (this.db.prepare(`SELECT m.id, m.thread_id, t.workspace_id, m.role, m.content, m.created_at, r.rowid AS seq
        FROM messages m JOIN threads t ON t.id = m.thread_id JOIN message_search_rows r ON r.message_id = m.id
        WHERE m.id IN (${ids.map(() => "?").join(",")})`).all(...ids) as unknown as CandidateRow[]).map((row) => [row.id, row])
    );
    // A whole word, or the whole phrase, beats a word that only starts the same way.
    const phrase = ` ${terms.join(" ")} `;
    const rank = (content: string) => {
      const words = ` ${foldText(content).replace(/[^\p{L}\p{N}]+/gu, " ")} `;
      return words.includes(phrase) ? 0 : terms.every((t) => words.includes(` ${t} `)) ? 1 : 2;
    };
    const best = [...pool.values()].flatMap(({ ids: threadIds }) => {
      const ranked = threadIds.flatMap((id) => (rows.has(id) ? [{ row: rows.get(id)!, rank: rank(rows.get(id)!.content) }] : []));
      ranked.sort((a, b) => a.rank - b.rank || b.row.seq - a.row.seq);
      return ranked.slice(0, 1);
    });
    best.sort((a, b) => a.rank - b.rank || b.row.seq - a.row.seq);
    const chosen = best.slice(0, size);

    const hits = chosen.map(({ row }): MessageSearchHit => {
      const { passage, snippet, ranges } = bestPassage(row.content, terms);
      return {
        threadId: row.thread_id,
        workspaceId: row.workspace_id,
        messageId: row.id,
        passage,
        passageId: `${row.id}:${passage}`,
        role: row.role === "user" ? "user" : "assistant",
        snippet,
        ranges,
        matches: pool.get(row.thread_id)?.matches ?? 1,
        createdAt: row.created_at
      };
    });
    return { terms, hits, complete };
  }
}
