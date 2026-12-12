/* global console */
// The Sunday 3-number health check from the command line (ADR 0042 decision 14). No model runs.
//
//   npm run brain -- health [--db <hub.sqlite>] [--repo <dir>] [--write <file>]
//
// Reads the hub database read only (a hub from before Slice 5 just has no flags or hits yet),
// the brain's core, topics and replay grades, and the repo's docs/LESSONS.md. Prints the report;
// writes it only to a path given with --write. The live hub writes review/health.md itself with
// the Sunday lint.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import {
  EVAL_RESULTS_DIR,
  buildHealth,
  countLessons,
  healthLine,
  listCloudSafeTopics,
  loadBrainCore,
  parseGradesJsonl,
  renderHealthReport
} from "../../packages/core/dist/index.js";

function hasColumn(db, table, column) {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((c) => c.name === column);
}

function hasTable(db, table) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

function readDb(dbPath) {
  if (!fs.existsSync(dbPath)) return { sessions: [], hits: [], weeks: [] };
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    // A hub from before Slice 5 has no flag yet: no data, not "never corrected".
    const sessions = !hasColumn(db, "threads", "preference_correction_at") ? [] : db
      .prepare(
        `SELECT t.preference_correction_at AS flag FROM threads t
         WHERE t.auto_run_id IS NULL AND EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.role = 'user')
         ORDER BY t.created_at DESC, t.rowid DESC LIMIT 15`
      )
      .all()
      .reverse()
      .map((r) => ({ corrected: Boolean(r.flag) }));
    const hits = hasTable(db, "brain_hits")
      ? db.prepare("SELECT id, cited_count, last_cited_at FROM brain_hits").all().map((r) => ({ id: r.id, citedCount: r.cited_count, lastCitedAt: r.last_cited_at }))
      : [];
    const weeks = hasTable(db, "brain_digest_weeks")
      ? db
          .prepare("SELECT * FROM brain_digest_weeks ORDER BY week DESC LIMIT 4")
          .all()
          .map((w) => {
            const acts = db.prepare("SELECT action FROM brain_digest_actions WHERE week = ? AND undone_at IS NULL").all(w.week);
            return {
              week: w.week,
              ...(w.opened_at ? { openedAt: w.opened_at } : {}),
              ...(w.finished_at ? { finishedAt: w.finished_at } : {}),
              shown: w.shown,
              accepted: acts.filter((a) => a.action === "accept" || a.action === "edit").length,
              dropped: acts.filter((a) => a.action === "drop").length
            };
          })
      : [];
    return { sessions, hits, weeks };
  } finally {
    db.close();
  }
}

function readGrades(brainDir) {
  const root = path.join(brainDir, EVAL_RESULTS_DIR);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).flatMap((run) => {
    const file = path.join(root, run, "grades.jsonl");
    return fs.existsSync(file) ? parseGradesJsonl(fs.readFileSync(file, "utf8")) : [];
  });
}

export async function healthCommand(argv, brainDir) {
  const f = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) f[argv[i].slice(2)] = argv[i + 1];
  const dbPath = path.resolve(f.db ?? path.join(os.homedir(), "projects", "luka-ai-hub", ".hub", "hub.sqlite"));
  const repo = path.resolve(f.repo ?? process.cwd());
  const [core, topics] = await Promise.all([loadBrainCore(brainDir), listCloudSafeTopics(brainDir)]);
  const lessonsFile = path.join(repo, "docs", "LESSONS.md");
  let repoName = path.basename(repo);
  try {
    repoName = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8")).name || repoName;
  } catch {
    // No package.json: the folder name will do.
  }
  const health = buildHealth({
    now: new Date(),
    ...readDb(dbPath),
    grades: readGrades(brainDir),
    brainTexts: [core.text, ...topics.topics.map((t) => t.body)],
    lessons: fs.existsSync(lessonsFile) ? [{ repo: repoName, count: countLessons(fs.readFileSync(lessonsFile, "utf8")) }] : []
  });
  const report = renderHealthReport(health);
  if (f.write) {
    fs.mkdirSync(path.dirname(path.resolve(f.write)), { recursive: true });
    fs.writeFileSync(path.resolve(f.write), report);
  }
  console.log(report);
  console.log(`Home line: Brain health · ${healthLine(health)}`);
}
