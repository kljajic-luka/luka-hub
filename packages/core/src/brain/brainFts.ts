import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BrainTopic } from "./brainCore.js";
import type { ProvisionalRecord } from "./provisional.js";

/**
 * `brain_fts` (ADR 0042 decision 10, ledger M15): a derived SQLite FTS5 index over the
 * cloud-safe brain, rebuilt from scratch on every compile. Title and tags weigh 4x the body.
 * It holds nothing that isn't in the Markdown, so deleting the file loses nothing.
 */

export interface BrainFtsDoc {
  /** Path inside the brain, e.g. `core.md` or `topics/product-taste.md`. */
  path: string;
  title: string;
  tags: string;
  body: string;
}

export interface BrainFtsHit {
  path: string;
  title: string;
  snippet: string;
  score: number;
}

export function brainFtsDocs(
  core: string,
  topics: BrainTopic[],
  provisional: Array<Pick<ProvisionalRecord, "relPath" | "title" | "type" | "sensitivity" | "status"> & { body: string }> = []
): BrainFtsDoc[] {
  const docs: BrainFtsDoc[] = [];
  if (core.trim()) docs.push({ path: "core.md", title: "Core", tags: "core", body: core });
  for (const t of topics) docs.push({ path: t.relPath, title: t.title, tags: t.tags.join(" "), body: t.body });
  // Cloud-safe provisional records only; the caller never passes `private/` ones, and this
  // check makes sure of it.
  for (const p of provisional) {
    if (p.sensitivity !== "cloud_safe" || !p.relPath.startsWith("topics/")) continue;
    docs.push({ path: p.relPath, title: p.title, tags: `${p.status ?? "provisional"} ${p.type.replace("_", " ")}`, body: p.body });
  }
  return docs;
}

/** Writes a fresh index to `dbPath` (replacing any old one atomically). */
export function writeBrainFts(dbPath: string, docs: BrainFtsDoc[]): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const tmp = `${dbPath}.tmp-${process.pid}`;
  fs.rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  try {
    db.exec(
      "CREATE VIRTUAL TABLE brain_fts USING fts5(path UNINDEXED, title, tags, body, tokenize = 'porter unicode61 remove_diacritics 2')"
    );
    const insert = db.prepare("INSERT INTO brain_fts (path, title, tags, body) VALUES (?, ?, ?, ?)");
    db.exec("BEGIN");
    for (const d of [...docs].sort((a, b) => a.path.localeCompare(b.path))) {
      insert.run(d.path, d.title, d.tags, d.body);
    }
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  fs.renameSync(tmp, dbPath);
}

/** Turns free text into an FTS5 query of quoted terms joined by OR, so no syntax leaks in. */
export function toFtsQuery(text: string): string {
  const terms = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1)
    .slice(0, 12);
  return [...new Set(terms)].map((t) => `"${t}"`).join(" OR ");
}

/** BM25 search with title and tags weighted 4x. Returns [] when the index is missing. */
export function searchBrainFts(dbPath: string, query: string, limit = 5): BrainFtsHit[] {
  const match = toFtsQuery(query);
  if (!match || !fs.existsSync(dbPath)) return [];
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db
      .prepare(
        "SELECT path, title, snippet(brain_fts, 3, '[', ']', ' … ', 16) AS snippet, bm25(brain_fts, 0.0, 4.0, 4.0, 1.0) AS score FROM brain_fts WHERE brain_fts MATCH ? ORDER BY score LIMIT ?"
      )
      .all(match, limit) as Array<{ path: string; title: string; snippet: string; score: number }>;
    return rows.map((r) => ({ path: r.path, title: r.title, snippet: r.snippet, score: r.score }));
  } finally {
    db.close();
  }
}
