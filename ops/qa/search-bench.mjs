#!/usr/bin/env node
/* global console */
/**
 * Cold and warm local message search on a long synthetic history (ADR 0075 F29, audit 05
 * session 07). Builds the server first (`npm run build`). Everything is generated in a temp
 * folder and deleted again; no real hub, thread or message is read.
 *
 *   node ops/qa/search-bench.mjs [--threads 1000] [--messages 100] [--json]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";

process.removeAllListeners("warning");
const { values } = parseArgs({
  options: { threads: { type: "string", default: "1000" }, messages: { type: "string", default: "100" }, json: { type: "boolean", default: false } }
});
const THREADS = Number(values.threads);
const PER_THREAD = Number(values.messages);
const { HubDatabase } = await import("../../apps/server/dist/db.js");

const WORDS = ("tempo click woodblock rimshot lesson practice streak release checklist onboarding copy sync icloud log " +
  "metronome beat swing groove drum stick hand pattern week plan review change commit branch merge test build phone mac " +
  "layout sheet button colour theme dark light motion spring keyboard focus voice note project thread reply engine " +
  "usage quota limit account handoff tidy archive restore search palette").split(" ");
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = () => WORDS[Math.floor(rand() * WORDS.length)];
const sentence = (n) => Array.from({ length: n }, pick).join(" ") + ".";
const message = () => Array.from({ length: 1 + Math.floor(rand() * 4) }, () => sentence(10 + Math.floor(rand() * 30))).join("\n\n");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-search-bench-"));
const file = path.join(dir, "hub.db");
const ms = (t) => Math.round((performance.now() - t) * 10) / 10;
try {
  // An older hub: messages written before the index existed, so the first open builds it.
  let db = new HubDatabase(file);
  db.upsertWorkspace({ id: "rhythm", name: "Rhythm", path: path.join(dir, "rhythm"), kind: "repo" });
  db.upsertWorkspace({ id: "studio", name: "Studio", path: path.join(dir, "studio"), kind: "repo" });
  const raw = db.db;
  raw.exec("DROP TRIGGER IF EXISTS message_search_insert");
  const t0 = performance.now();
  db.withWriteTx(() => {
    for (let t = 0; t < THREADS; t++) {
      const thread = db.createThread({ workspaceId: t % 3 ? "rhythm" : "studio", title: `${pick()} ${pick()} ${t}` });
      for (let m = 0; m < PER_THREAD; m++) {
        db.addMessage({ threadId: thread.id, role: m % 2 ? "assistant" : "user", content: t === THREADS - 7 && m === 3 ? "It sounds harsh in headphones." : message() });
      }
    }
  });
  const seedMs = ms(t0);
  db.close();
  const bytes = fs.statSync(file).size;

  const t1 = performance.now();
  db = new HubDatabase(file);
  void db.messageSearch;
  const buildMs = ms(t1);
  db.close();

  const queries = ["headphones", "woodblock", "metro", "practice streak", "swing groove drum", "zzz"];
  const cold = {};
  for (const q of queries) {
    // Cold: a fresh connection, so no page of the index is in SQLite's cache.
    const fresh = new HubDatabase(file);
    const store = fresh.messageSearch;
    const t = performance.now();
    const n = store.search({ query: q }).hits.length;
    cold[q] = { ms: ms(t), hits: n };
    fresh.close();
  }
  db = new HubDatabase(file);
  const warm = {};
  for (const q of queries) {
    const times = [];
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      db.messageSearch.search({ query: q });
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    warm[q] = { p50: Math.round(times[10] * 10) / 10, p95: Math.round(times[18] * 10) / 10 };
  }
  db.close();
  const result = {
    threads: THREADS, messages: THREADS * PER_THREAD, dbMB: Math.round(bytes / 1e5) / 10,
    seedMs, buildIndexMs: buildMs, cold, warm, node: process.version
  };
  console.log(values.json ? JSON.stringify(result) : JSON.stringify(result, null, 2));
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
