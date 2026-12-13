#!/usr/bin/env node
/* global console, fetch, performance, TextDecoder */
/**
 * Tidy up v3 timing (ADR 0061, slice 1). Streams each prompt of the private set through a
 * running hub's `/api/prompt/tidy/stream` and prints the time to the first cleaned word, the
 * total time and what the guard found. The set holds Luka's real prompts: it lives in the
 * gitignored `.hub/tidy-eval/` folder, and this script never prints a prompt or a cleaned text.
 *
 *   node ops/tidy-timing.mjs --hub http://127.0.0.1:3001 [--set <set.json>] [--only id,id]
 *                            [--runs 1] [--out <results.json>]
 *
 * Every run spends a little of the Claude 5-hour window and adds a row to that hub's
 * `tidy_runs`. `--out` writes the cleaned texts and guard hits to a file for reading on this
 * Mac; keep it out of git. Exit code 1 means the median first word was over the 1.5 s budget.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const FIRST_WORD_BUDGET_MS = 1_500;
const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
let hub = process.env.HUB_URL || "http://127.0.0.1:3001";
let setPath = path.join(root, ".hub/tidy-eval/set.json");
let only = null;
let runs = 1;
let out = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--hub") hub = args[++i];
  else if (args[i] === "--set") setPath = path.resolve(args[++i]);
  else if (args[i] === "--only") only = new Set(args[++i].split(","));
  else if (args[i] === "--runs") runs = Math.max(1, Number.parseInt(args[++i], 10) || 1);
  else if (args[i] === "--out") out = path.resolve(args[++i]);
  else if (args[i] === "--help") {
    console.log("node ops/tidy-timing.mjs --hub <url> [--set .hub/tidy-eval/set.json] [--only id,id] [--runs 1] [--out results.json]");
    process.exit(0);
  } else throw new Error(`Unknown option ${args[i]}`);
}
if (process.env.CI) throw new Error("The Tidy up timing run is manual only.");
if (!existsSync(setPath)) {
  console.log(`No set at ${setPath}; nothing to time (the set is private and never committed).`);
  process.exit(0);
}
hub = hub.replace(/\/+$/, "");
const set = JSON.parse(await readFile(setPath, "utf8")).filter((c) => typeof c.text === "string" && c.text.trim() && (!only || only.has(c.id)));

async function tidy(text) {
  const started = performance.now();
  const res = await fetch(`${hub}/api/prompt/tidy/stream`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(process.env.HUB_TOKEN ? { authorization: `Bearer ${process.env.HUB_TOKEN}` } : {}) },
    body: JSON.stringify({ text })
  });
  if (!res.ok || !res.body) throw new Error(`The hub answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const run = { firstMs: null, totalMs: null, runners: [], trailer: null, hits: [], done: null, shown: "" };
  const decoder = new TextDecoder();
  let buffer = "";
  const handle = (block) => {
    const event = /^event: (.+)$/m.exec(block)?.[1];
    const raw = /^data: (.+)$/m.exec(block)?.[1];
    if (!event || !raw) return;
    const data = JSON.parse(raw);
    if (event === "runner") {
      run.runners.push(data.modelLabel ? `${data.agentName} (${data.modelLabel})` : data.agentName);
      run.shown = "";
      run.firstMs = null;
    } else if (event === "delta") {
      if (run.firstMs === null) run.firstMs = performance.now() - started;
      run.shown += data.text;
    } else if (event === "trailer") run.trailer = data;
    else if (event === "guard") run.hits = data.hits;
    else if (event === "done") run.done = data;
  };
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let at;
    while ((at = buffer.indexOf("\n\n")) >= 0) {
      handle(buffer.slice(0, at));
      buffer = buffer.slice(at + 2);
    }
  }
  run.totalMs = performance.now() - started;
  if (!run.done) throw new Error("The stream ended without a done event.");
  return run;
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const secs = (ms) => (ms === null || ms === undefined ? "  -  " : `${(ms / 1000).toFixed(2)} s`);
const hitLabel = (h) => (h.kind === "shortened" ? `shortened to ${Math.round(h.ratio * 100)}%` : h.kind);

console.log(`Tidy up timing through ${hub}: ${set.length} prompts, ${runs} run${runs === 1 ? "" : "s"} each.\n`);
console.log("id        chars  first word  total    status       kind        guard");
const results = [];
for (const c of set) {
  for (let n = 0; n < runs; n += 1) {
    let run;
    try {
      run = await tidy(c.text);
    } catch (err) {
      console.log(`${c.id.padEnd(9)} ${String(c.text.length).padStart(5)}  failed: ${err.message}`);
      results.push({ id: c.id, chars: c.text.length, error: err.message });
      continue;
    }
    const done = run.done;
    const ok = done.status === "done";
    const guard = run.hits.length === 0 ? "clean" : run.hits.map(hitLabel).join(", ");
    console.log(
      `${c.id.padEnd(9)} ${String(c.text.length).padStart(5)}  ${secs(ok ? run.firstMs : null).padEnd(10)}  ${secs(run.totalMs).padEnd(7)}  ${done.status.padEnd(11)}  ${(run.trailer?.kind ?? "-").padEnd(10)}  ${ok ? guard : done.error ?? ""}` +
        (run.runners.length > 1 ? `  [${run.runners.join(" -> ")}]` : "")
    );
    results.push({
      id: c.id,
      chars: c.text.length,
      status: done.status,
      firstMs: ok ? Math.round(run.firstMs) : null,
      serverFirstMs: done.firstWordMs ?? null,
      totalMs: Math.round(run.totalMs),
      runners: run.runners,
      agent: done.agentName ?? null,
      trailer: run.trailer,
      hits: run.hits,
      cleaned: ok ? done.text : null,
      streamedMatchesFinal: ok ? run.shown === done.text : null
    });
  }
}

const done = results.filter((r) => r.status === "done");
const firstMedian = median(done.map((r) => r.firstMs));
const withHits = new Set(done.filter((r) => r.hits.length > 0).map((r) => r.id));
const firsts = done.map((r) => r.firstMs);
console.log("");
console.log(`Cleaned ${done.length} of ${results.length}. Failed open or errored: ${results.length - done.length}.`);
if (done.length > 0) {
  console.log(`First word: median ${secs(firstMedian)}, fastest ${secs(Math.min(...firsts))}, slowest ${secs(Math.max(...firsts))} (budget ${secs(FIRST_WORD_BUDGET_MS)} median).`);
  console.log(`Total: median ${secs(median(done.map((r) => r.totalMs)))}, slowest ${secs(Math.max(...done.map((r) => r.totalMs)))}.`);
  console.log(`Guard fired on ${withHits.size} of ${new Set(done.map((r) => r.id)).size} prompts${withHits.size ? ` (${[...withHits].join(", ")})` : ""}. Read the cleaned texts to tell a real loss from a false hit.`);
  const mismatched = done.filter((r) => r.streamedMatchesFinal === false).length;
  if (mismatched) console.log(`Warning: on ${mismatched} run(s) the streamed words did not add up to the final text.`);
}
if (out) {
  await writeFile(out, `${JSON.stringify({ hub, at: new Date().toISOString(), results }, null, 2)}\n`);
  console.log(`Details (private, keep out of git): ${out}`);
}
if (done.length === 0 || firstMedian > FIRST_WORD_BUDGET_MS) {
  console.log(done.length === 0 ? "\nNothing was cleaned." : `\nOver budget: median first word ${secs(firstMedian)} is above ${secs(FIRST_WORD_BUDGET_MS)}.`);
  process.exit(1);
}
