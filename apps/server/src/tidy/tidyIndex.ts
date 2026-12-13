/**
 * `tidy_index` (ADR 0061 decision 3): a derived SQLite FTS5 index of a workspace's tracked
 * files, in the style of `packages/core/src/brain/brainFts.ts`. One row per file (a decision
 * log also gets one per record), rebuilt by content hash when files change. It holds nothing
 * that isn't in the repository, so deleting it loses nothing. Nothing is embedded.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { parseMarkdown, stripInvisible, type ParsedRecord } from "./indexParse.js";

const execFileAsync = promisify(execFile);

export interface TidyDoc {
  /** Repo-relative; a record inside a decision log is `ios/DECISIONS.md#ADR-032`. */
  path: string;
  /** The file on disk. */
  file: string;
  title: string;
  adr: number | null;
  /** How he would name it: "ADR 0061", "ADR-032", "promptTidy.ts", "tidy-up/ledger.md". */
  label: string;
  status: string;
  superseded: boolean;
  /** The path of the record that replaced it, when one is known. */
  replacedBy: string | null;
  markdown: boolean;
}

/** One thing an accepted record decided. */
export interface TidyDecision {
  doc: TidyDoc;
  text: string;
}

export interface TidyHit {
  doc: TidyDoc;
  score: number;
}

/** Bump when the parsing or the tables change: the index is then rebuilt from the files. */
const SCHEMA_VERSION = 2;
const MAX_FILES = 20_000;
const MAX_MARKDOWN_BYTES = 512 * 1024;
const MARKDOWN = /\.mdx?$/i;
/** Never a candidate for a vague mention (typing the name still finds it). */
const ASSETS = /\.(png|jpe?g|gif|webp|heic|heif|avif|svg|ico|icns|wav|mp3|m4a|mp4|mov|pdf|gz|zip|jsonl|lock|riv|ttf|otf|woff2?)$|(^|\/)package-lock\.json$/i;
/** Local notes and environment files stay out: their names could reach a cloud engine. */
const PRIVATE = /(^|\/)(private\/|\.env(?!\.example$))/i;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS tidy_files (path TEXT PRIMARY KEY, mtime_ms REAL NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS tidy_docs (
    path TEXT PRIMARY KEY, file TEXT NOT NULL, title TEXT NOT NULL, adr INTEGER, status TEXT NOT NULL,
    superseded INTEGER NOT NULL, superseded_by INTEGER, supersedes TEXT NOT NULL, paragraph TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS idx_tidy_docs_file ON tidy_docs(file);
  CREATE TABLE IF NOT EXISTS tidy_decision_rows (id INTEGER PRIMARY KEY, path TEXT NOT NULL, file TEXT NOT NULL, n TEXT NOT NULL, text TEXT NOT NULL) STRICT;
  CREATE INDEX IF NOT EXISTS idx_tidy_decision_rows_file ON tidy_decision_rows(file);
  CREATE TABLE IF NOT EXISTS tidy_decision_changes (file TEXT NOT NULL, path TEXT NOT NULL, adr INTEGER NOT NULL, n TEXT NOT NULL) STRICT;
  CREATE VIRTUAL TABLE IF NOT EXISTS tidy_decisions USING fts5(title, text, tokenize = 'porter unicode61 remove_diacritics 2');
  CREATE VIRTUAL TABLE IF NOT EXISTS tidy_index USING fts5(path UNINDEXED, name, title, paragraph, tokenize = 'porter unicode61 remove_diacritics 2');
`;

async function trackedFiles(root: string): Promise<string[] | null> {
  try {
    const { stdout } = await execFileAsync("git", ["ls-files", "-z"], { cwd: root, maxBuffer: 16 * 1024 * 1024, timeout: 5_000 });
    return stdout
      .split("\0")
      .filter((f) => f && stripInvisible(f) === f && !/[\n\r\t]/.test(f) && !PRIVATE.test(f))
      .slice(0, MAX_FILES);
  } catch {
    return null;
  }
}

/** "composer/TidyRow.tsx" is findable as TidyRow, and as "tidy row". */
function nameWords(file: string): string {
  const tail = file.split("/").slice(-3).join(" ");
  const split = tail.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2");
  return split === tail ? tail : `${tail} ${split}`;
}

const baseName = (file: string) => file.slice(file.lastIndexOf("/") + 1);
const stemOf = (file: string) => baseName(file).replace(/\.[^.]+$/, "");

interface DocRow {
  path: string;
  file: string;
  title: string;
  adr: number | null;
  status: string;
  superseded: number;
  superseded_by: number | null;
  supersedes: string;
}

export class TidyIndex {
  private docs = new Map<string, TidyDoc>();
  private byBase = new Map<string, string[]>();
  private fileList: string[] = [];
  private refreshing: Promise<void> | null = null;
  private loaded = false;
  /** "path:n" of single decisions a newer record changed. */
  private changedDecisions = new Set<string>();

  constructor(
    readonly root: string,
    private readonly dbPath: string
  ) {}

  /** Brings the index up to date with the files. Cheap when nothing changed. */
  refresh(): Promise<void> {
    this.refreshing ??= this.refreshNow().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private open(): DatabaseSync {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const db = new DatabaseSync(this.dbPath);
    const version = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
    if (version !== SCHEMA_VERSION) {
      db.exec("DROP TABLE IF EXISTS tidy_files; DROP TABLE IF EXISTS tidy_docs; DROP TABLE IF EXISTS tidy_index; DROP TABLE IF EXISTS tidy_decision_rows; DROP TABLE IF EXISTS tidy_decision_changes; DROP TABLE IF EXISTS tidy_decisions;");
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    }
    db.exec(SCHEMA);
    return db;
  }

  private async refreshNow(): Promise<void> {
    const files = await trackedFiles(this.root);
    // Git did not answer: what was indexed before is better than nothing.
    if (!files) return;
    const db = this.open();
    try {
      const known = new Map(
        (db.prepare("SELECT path, mtime_ms, size, hash FROM tidy_files").all() as { path: string; mtime_ms: number; size: number; hash: string }[]).map(
          (r) => [r.path, r]
        )
      );
      const changed: { file: string; mtime: number; size: number; hash: string; records: ParsedRecord[] | null }[] = [];
      await Promise.all(
        files.map(async (file) => {
          const before = known.get(file);
          if (!MARKDOWN.test(file)) {
            if (!before) changed.push({ file, mtime: 0, size: 0, hash: "", records: null });
            return;
          }
          const full = path.join(this.root, file);
          let stat: fs.Stats;
          try {
            stat = await fs.promises.lstat(full);
          } catch {
            return;
          }
          if (before && before.mtime_ms === stat.mtimeMs && before.size === stat.size) return;
          // Symlinks (which may point outside the repo) and huge files are listed by name only.
          const readable = stat.isFile() && stat.size <= MAX_MARKDOWN_BYTES;
          const content = readable ? await fs.promises.readFile(full, "utf8").catch(() => "") : "";
          const hash = createHash("sha1").update(content).digest("hex");
          changed.push({ file, mtime: stat.mtimeMs, size: stat.size, hash, records: before?.hash === hash ? null : parseMarkdown(file, content) });
        })
      );
      const present = new Set(files);
      const gone = [...known.keys()].filter((f) => !present.has(f));
      if (changed.length || gone.length) this.write(db, changed, gone, known);
      if (changed.length || gone.length || !this.loaded) this.load(db, files);
    } finally {
      db.close();
    }
  }

  private write(
    db: DatabaseSync,
    changed: { file: string; mtime: number; size: number; hash: string; records: ParsedRecord[] | null }[],
    gone: string[],
    known: ReadonlyMap<string, unknown>
  ): void {
    const dropFts = db.prepare("DELETE FROM tidy_index WHERE path IN (SELECT path FROM tidy_docs WHERE file = ?)");
    const dropDocs = db.prepare("DELETE FROM tidy_docs WHERE file = ?");
    const dropFile = db.prepare("DELETE FROM tidy_files WHERE path = ?");
    const putFile = db.prepare("INSERT OR REPLACE INTO tidy_files (path, mtime_ms, size, hash) VALUES (?, ?, ?, ?)");
    const putDoc = db.prepare(
      "INSERT OR REPLACE INTO tidy_docs (path, file, title, adr, status, superseded, superseded_by, supersedes, paragraph) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    const putFts = db.prepare("INSERT INTO tidy_index (path, name, title, paragraph) VALUES (?, ?, ?, ?)");
    const dropDecisionFts = db.prepare("DELETE FROM tidy_decisions WHERE rowid IN (SELECT id FROM tidy_decision_rows WHERE file = ?)");
    const dropDecisions = db.prepare("DELETE FROM tidy_decision_rows WHERE file = ?");
    const dropChanges = db.prepare("DELETE FROM tidy_decision_changes WHERE file = ?");
    const putDecision = db.prepare("INSERT INTO tidy_decision_rows (path, file, n, text) VALUES (?, ?, ?, ?)");
    const putDecisionFts = db.prepare("INSERT INTO tidy_decisions (rowid, title, text) VALUES (?, ?, ?)");
    const putChange = db.prepare("INSERT INTO tidy_decision_changes (file, path, adr, n) VALUES (?, ?, ?, ?)");
    const drop = (file: string) => {
      // A new file has no rows, and looking for them would scan the whole search table.
      if (!known.has(file)) return;
      dropDecisionFts.run(file);
      dropDecisions.run(file);
      dropChanges.run(file);
      dropFts.run(file);
      dropDocs.run(file);
    };
    db.exec("BEGIN");
    try {
      for (const file of gone) {
        drop(file);
        dropFile.run(file);
      }
      for (const c of changed) {
        putFile.run(c.file, c.mtime, c.size, c.hash);
        // Touched but not changed (a checkout, a `touch`): the rows stand.
        if (!c.records && MARKDOWN.test(c.file)) continue;
        drop(c.file);
        const records: ParsedRecord[] = c.records ?? [
          { title: baseName(c.file), adr: null, status: "", superseded: false, supersededBy: null, supersedes: [], paragraph: "", decisions: [], changes: [] }
        ];
        for (const r of records) {
          const key = r.anchor ? `${c.file}#${r.anchor}` : c.file;
          putDoc.run(key, c.file, r.title, r.adr, r.status, r.superseded ? 1 : 0, r.supersededBy, JSON.stringify(r.supersedes), r.paragraph);
          putFts.run(key, r.anchor ? r.anchor : nameWords(c.file), r.title, r.paragraph);
          for (const d of r.decisions) putDecisionFts.run(putDecision.run(key, c.file, d.n, d.text).lastInsertRowid, r.title, d.text);
          for (const change of r.changes) for (const n of change.decisions) putChange.run(c.file, key, change.adr, n);
        }
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  /** The rows as objects, with what only the whole set can tell: who replaced whom. */
  private load(db: DatabaseSync, files: string[]): void {
    const rows = db.prepare("SELECT path, file, title, adr, status, superseded, superseded_by, supersedes FROM tidy_docs ORDER BY path").all() as unknown as DocRow[];
    // Record numbers only mean something next to each other: one folder of ADRs, or one log.
    const collection = (r: DocRow) => (r.path !== r.file ? r.file : r.file.slice(0, r.file.lastIndexOf("/") + 1));
    const numbered = new Map<string, DocRow>();
    for (const r of rows) if (r.adr !== null) numbered.set(`${collection(r)}:${r.adr}`, r);
    const replaced = new Map<string, string>();
    for (const r of rows) {
      if (r.adr === null) continue;
      for (const n of JSON.parse(r.supersedes) as number[]) replaced.set(`${collection(r)}:${n}`, r.path);
    }
    const bases = new Map<string, number>();
    for (const file of files) bases.set(baseName(file), (bases.get(baseName(file)) ?? 0) + 1);

    this.docs = new Map();
    for (const r of rows) {
      const key = r.adr === null ? "" : `${collection(r)}:${r.adr}`;
      const newer = r.superseded_by === null ? undefined : numbered.get(`${collection(r)}:${r.superseded_by}`);
      const replacedBy = newer?.path ?? replaced.get(key) ?? null;
      const parts = r.file.split("/");
      const fileLabel = (bases.get(baseName(r.file)) ?? 0) > 1 ? parts.slice(-2).join("/") : baseName(r.file);
      this.docs.set(r.path, {
        path: r.path,
        file: r.file,
        title: r.title,
        adr: r.adr,
        label: r.path !== r.file ? r.path.slice(r.file.length + 1) : r.adr !== null ? `ADR ${String(r.adr).padStart(4, "0")}` : fileLabel,
        status: r.status,
        superseded: r.superseded === 1 || replaced.has(key),
        replacedBy,
        markdown: MARKDOWN.test(r.file)
      });
    }
    this.changedDecisions = new Set();
    const changes = db.prepare("SELECT path, file, adr, n FROM tidy_decision_changes").all() as { path: string; file: string; adr: number; n: string }[];
    for (const c of changes) {
      const changed = numbered.get(`${collection(c as unknown as DocRow)}:${c.adr}`);
      if (changed && changed.path !== c.path) this.changedDecisions.add(`${changed.path}:${c.n}`);
    }
    this.fileList = files;
    this.byBase = new Map();
    for (const file of files) {
      const base = baseName(file).toLowerCase();
      this.byBase.set(base, [...(this.byBase.get(base) ?? []), file]);
    }
    this.loaded = true;
  }

  /** Every tracked file, for the guard's unknown-path check. */
  files(): readonly string[] {
    return this.fileList;
  }

  get(key: string): TidyDoc | null {
    return this.docs.get(key) ?? null;
  }

  /** The records with this number. The fullest set of records comes first. */
  byAdr(n: number): TidyDoc[] {
    const found = [...this.docs.values()].filter((d) => d.adr === n);
    if (found.length < 2) return found;
    const size = new Map<string, number>();
    const set = (d: TidyDoc) => (d.path !== d.file ? d.file : d.file.slice(0, d.file.lastIndexOf("/") + 1));
    for (const d of this.docs.values()) if (d.adr !== null) size.set(set(d), (size.get(set(d)) ?? 0) + 1);
    const best = Math.max(...found.map((d) => size.get(set(d)) ?? 0));
    return found.filter((d) => size.get(set(d)) === best);
  }

  /** A file name or path as he typed it. An exact path wins over files that merely end in it. */
  byName(token: string): TidyDoc[] {
    const wanted = token.replace(/^\.\//, "").toLowerCase();
    const base = wanted.slice(wanted.lastIndexOf("/") + 1);
    const candidates = this.byBase.get(base) ?? [];
    const exact = candidates.filter((f) => f.toLowerCase() === wanted);
    const found = exact.length ? exact : candidates.filter((f) => f.toLowerCase().endsWith(`/${wanted}`));
    return found.flatMap((f) => this.get(f) ?? []);
  }

  /** `TidyRow` typed without its extension. Only code and documents, never assets. */
  byStem(identifier: string): TidyDoc[] {
    const wanted = identifier.toLowerCase();
    return this.fileList.filter((f) => !ASSETS.test(f) && stemOf(f).toLowerCase() === wanted).flatMap((f) => this.get(f) ?? []);
  }

  /** BM25 over name, title and first paragraph; the title weighs most. Assets never match. */
  search(terms: readonly string[], opts: { limit: number; where?: (doc: TidyDoc) => boolean }): TidyHit[] {
    const match = matchAny(terms);
    if (!match || !this.loaded || !fs.existsSync(this.dbPath)) return [];
    const db = new DatabaseSync(this.dbPath, { readOnly: true });
    try {
      const rows = db
        .prepare("SELECT path, bm25(tidy_index, 0.0, 3.0, 6.0, 1.0) AS score FROM tidy_index WHERE tidy_index MATCH ? ORDER BY score LIMIT 200")
        .all(match) as { path: string; score: number }[];
      const out: TidyHit[] = [];
      for (const r of rows) {
        const doc = this.docs.get(r.path);
        if (!doc || ASSETS.test(doc.file) || (opts.where && !opts.where(doc))) continue;
        out.push({ doc, score: -r.score });
        if (out.length >= opts.limit) break;
      }
      return out;
    } finally {
      db.close();
    }
  }

  /** Decisions in force that share words with each list of terms, best first per list. */
  searchDecisions(lists: readonly (readonly string[])[], limit: number): TidyDecision[][] {
    if (!this.loaded || !fs.existsSync(this.dbPath)) return lists.map(() => []);
    const db = new DatabaseSync(this.dbPath, { readOnly: true });
    try {
      const find = db.prepare(
        "SELECT r.path, r.n, r.text FROM tidy_decisions JOIN tidy_decision_rows r ON r.id = tidy_decisions.rowid WHERE tidy_decisions MATCH ? ORDER BY bm25(tidy_decisions, 2.0, 1.0) LIMIT 40"
      );
      return lists.map((terms) => {
        const match = matchAny(terms);
        if (!match) return [];
        const out: TidyDecision[] = [];
        for (const r of find.all(match) as { path: string; n: string; text: string }[]) {
          const doc = this.docs.get(r.path);
          if (!doc || doc.superseded || this.changedDecisions.has(`${r.path}:${r.n}`)) continue;
          out.push({ doc, text: r.text });
          if (out.length >= limit) break;
        }
        return out;
      });
    } finally {
      db.close();
    }
  }
}

/** Any of the words, quoted, so nothing he typed reads as search syntax. */
function matchAny(terms: readonly string[]): string {
  return [...new Set(terms.map((t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")).filter((t) => t.length > 1))].map((t) => `"${t}"`).join(" OR ");
}

/** One index per workspace, kept in the hub's own folder. */
export class TidyIndexes {
  private readonly byWorkspace = new Map<string, TidyIndex>();

  constructor(private readonly dir: string) {}

  for(workspaceId: string, root: string): TidyIndex {
    let index = this.byWorkspace.get(workspaceId);
    if (!index || index.root !== root) {
      const name = createHash("sha1").update(`${workspaceId}\0${root}`).digest("hex").slice(0, 16);
      index = new TidyIndex(root, path.join(this.dir, `${name}.sqlite`));
      this.byWorkspace.set(workspaceId, index);
    }
    return index;
  }
}
