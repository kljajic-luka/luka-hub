#!/usr/bin/env node
/* global AbortController, console, process */
/**
 * The gate for Tidy up (ADR 0061 decision 9). Any change to the clean prompt, the Restructure
 * prompt, the model or its effort has to pass it:
 *
 *   npm run eval:tidy                     run the gate on the prompts in the code
 *   npm run eval:tidy -- --accept         the same, and record them as the accepted version
 *
 *   --candidate <engine.json>   gate other prompts than the ones in the code (a draft, or a
 *                               deliberately bad one); never accepted
 *   --baseline <engine.json>    compare with this version instead of the accepted one;
 *                               "raw" compares with the untouched text
 *   --only id,id                a few cases: prints what they do, never passes
 *   --clashes tune|check        only the made-up clash cases of that half: how often a chip is
 *                               wrong or missing. The full gate runs both halves itself: a
 *                               share of ten chips would swing too much
 *   --judge                     planted failures only: does the judge still see them?
 *   --offline                   no model call: check the saved texts of the last run again
 *   --set <folder>              the private set (default: .hub/tidy-eval of the main checkout)
 *
 * The bar: no lost literal or negation and no other failed check, no net loss in a pairwise
 * judge against the accepted version (both orders, a flip is a tie), and a median first word
 * within 1.5 s. Exit code 0 passed, 1 blocked, 2 did not finish.
 *
 * The set is `ops/tidy-eval/cases.json` (made up, in git) plus Luka's own prompts in
 * `.hub/tidy-eval/` (gitignored). For his own this prints ids and the kind of finding, never a
 * word; the texts are in `.hub/tidy-eval/gate/` for reading on this Mac. Every call is a real
 * one on his personal Claude subscription, and the last line says how many there were.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { personalClaudeEmail } from "./qa/rehearsals/personal-claude.mjs";

const root = path.resolve(import.meta.dirname, "..");
const ACCEPTED = path.join(root, "ops/tidy-eval/accepted.json");
const argv = process.argv.slice(2);
const options = { candidate: null, baseline: null, only: null, set: null, clashes: null, judge: false, accept: false, offline: false };
for (let i = 0; i < argv.length; i += 1) {
  const name = argv[i].replace(/^--/, "");
  if (name === "help") {
    console.log("npm run eval:tidy -- [--accept] [--candidate engine.json] [--baseline engine.json|raw] [--only id,id] [--offline] [--clashes tune|check] [--judge] [--set folder]");
    process.exit(0);
  }
  if (!(name in options)) throw new Error(`Unknown option ${argv[i]}`);
  options[name] = typeof options[name] === "boolean" ? true : argv[++i];
}
if (process.env.CI && !options.offline) throw new Error("The Tidy up gate makes real calls and is manual only.");
assert.ok(!(options.accept && (options.candidate || options.only || options.offline || options.clashes || options.judge)), "--accept only goes with a full run on the prompts in the code");

execFileSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"), "-b", "packages/core", "apps/server"], { cwd: root, stdio: "inherit" });
const load = (file) => import(path.join(root, file));
const { ClaudeCodeAdapter } = await load("packages/core/dist/index.js");
const gate = await load("apps/server/dist/tidy/evalGate.js");
const { TIDY_ENGINE, tidyVersion } = await load("apps/server/dist/tidy/engine.js");
const { adapterTidyRunner, runTidyClean } = await load("apps/server/dist/tidy/stream.js");
const { groundTidy } = await load("apps/server/dist/tidy/grounding.js");
const { groundTidyClashes } = await load("apps/server/dist/tidy/clashes.js");
const { TidyIndex } = await load("apps/server/dist/tidy/tidyIndex.js");

const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback);
const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);
const words = (text) => text.split(/\s+/).filter(Boolean).length;
const secs = (ms) => (ms === null ? "n/a" : `${(ms / 1000).toFixed(2)} s`);

/* ---------- The set ---------- */

/** A worktree has no `.hub`: the private set lives with the main checkout. */
const mainCheckout = path.dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim());
const setDir = options.set ? path.resolve(options.set) : path.join(mainCheckout, ".hub/tidy-eval");
const gateDir = path.join(setDir, "gate");
const GH_TOKEN = `ghp_${"a1B2".repeat(9)}`;
const madeUp = JSON.parse(fs.readFileSync(path.join(root, "ops/tidy-eval/cases.json"), "utf8").replaceAll("{{GH_TOKEN}}", GH_TOKEN)).cases.map((c) => ({ ...c, madeUp: true }));
const sent = ["set.json", "set-sent.json"].flatMap((name) => readJson(path.join(setDir, name), [])).filter((c) => c.text?.trim());
const own = sent.flatMap((c) => {
  const base = { id: c.id, text: c.text, ...(c.thread?.length ? { thread: c.thread } : {}) };
  // Long ones are also what Restructure is offered on.
  return [{ ...base, mode: "clean" }, ...(words(c.text) >= 150 ? [{ id: `${c.id}-r`, text: c.text, mode: "restructure" }] : [])];
});
const only = options.only ? new Set(options.only.split(",")) : null;
const set = [...own, ...madeUp].filter((c) => !only || only.has(c.id));
const keyOf = (c) => `${c.id}:${hash(JSON.stringify([c.mode === "restructure" ? "restructure after clean" : c.mode, c.text, c.thread ?? []]))}`;
console.log(`Set: ${own.length} from his own ${sent.length} prompts, ${madeUp.length} made up${only ? `; this run takes ${set.length}` : ""}.`);
if (!sent.length) console.log(`No private prompts in ${setDir}: this run cannot pass.`);
assert.ok(set.length, "no case to run");

const index = new TidyIndex(root, path.join(fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-tidy-gate-")), "index.sqlite"));
process.on("exit", () => fs.rmSync(path.dirname(index.dbPath), { recursive: true, force: true }));
await index.refresh();
const project = { files: index.files(), root };

/* ---------- Offline: the saved texts again ---------- */

const lastRun = path.join(gateDir, "last-run.json");
if (options.offline) {
  const saved = readJson(lastRun, null);
  if (!saved) {
    console.log("Nothing saved yet: run the gate once without --offline.");
    process.exit(2);
  }
  let failed = 0;
  for (const c of set) {
    const out = saved.outputs[keyOf(c)];
    if (!out) continue;
    const failures = gate.checkTidyEval(c, out, project);
    if (failures.length) failed += 1;
    console.log(line(c, failures));
  }
  console.log(`${failed ? `${failed} saved texts fail a check` : "Every saved text passes the checks"} (version ${saved.version}).`);
  process.exit(failed ? 1 : 0);
}

function line(c, failures, extra = "") {
  // His own words stay off the screen: only the kind of finding is named.
  const found = failures.map((f) => (c.madeUp && f.detail ? `${f.check} (${f.detail})` : f.check)).join(", ");
  return `${failures.length ? "FAIL" : "ok  "} ${c.id}${extra}${found ? `  ${found}` : ""}`;
}

/* ---------- Real calls ---------- */

const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".claude-personal");
const email = personalClaudeEmail(CLAUDE_CONFIG_DIR);
assert.ok(email, "a personal Claude account is signed in");
const claude = new ClaudeCodeAdapter({ claudeConfigDir: CLAUDE_CONFIG_DIR, personalAnthropicApiKey: "", cwd: os.tmpdir() });
const neutral = path.join(os.tmpdir(), "luka-hub-tidy");
fs.mkdirSync(neutral, { recursive: true });
const calls = { clean: 0, restructure: 0, clash: 0, judge: 0 };

/** Few notes are long enough for Restructure, and one timing each swings by seconds: take three. */
const RESTRUCTURE_RUNS = 3;
const cleanedFirst = new Map();

/** Restructure groups a text that was already tidied, as in the app; his own words stay the measure. */
async function tidyOnce(engine, c) {
  if (c.mode !== "restructure") return oneCall(engine, c, {});
  const key = `${tidyVersion(engine, "clean")}:${keyOf(c)}`;
  const cleaned = cleanedFirst.get(key) ?? (await tidy(engine, { id: c.id, text: c.text, mode: "clean" }));
  cleanedFirst.set(key, cleaned);
  return cleaned.text === null ? cleaned : oneCall(engine, { ...c, text: cleaned.text }, { source: c.text });
}

async function oneCall(engine, c, { source }) {
  calls[c.clash ? "clash" : c.mode] += 1;
  const runner = adapterTidyRunner({ adapter: claude, name: "Claude", model: engine.model, effort: engine.effort[c.mode], cwd: neutral });
  const startedAt = Date.now();
  const grounding = c.mode === "clean" ? groundTidy(index, c.text) : undefined;
  const clashes = c.mode === "clean" ? groundTidyClashes(index, c.text) : undefined;
  const result = await runTidyClean({
    text: c.text,
    mode: c.mode,
    ...(source ? { source } : {}),
    thread: c.thread ?? [],
    prompts: engine.prompts,
    runners: [runner],
    signal: new AbortController().signal,
    emit: () => undefined,
    startedAt,
    ...(grounding ? { grounding } : {}),
    ...(clashes ? { clashes } : {}),
    repoFiles: index.files(),
    repoRoot: root
  });
  return {
    text: result.status === "done" ? result.text : null,
    trailerParsed: result.trailer.parsed,
    kind: result.trailer.kind,
    clashes: result.clashes,
    questions: result.trailer.questions.map(({ question, options: o }) => ({ question, options: o })),
    firstWordMs: result.firstWordMs ?? null,
    totalMs: result.totalMs,
    ...(result.attempts.at(-1)?.error ? { error: result.attempts.at(-1).error } : {})
  };
}

/** A call that failed outright says nothing about the prompt, so it is made once more. */
async function tidy(engine, c) {
  const first = await tidyOnce(engine, c);
  return first.text === null ? tidyOnce(engine, c) : first;
}

async function inParallel(items, width, run) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(width, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
  }));
}

/** A negation that went when Restructure joined a repeated point is no loss: Opus reads both texts. */
async function confirmed(c, out, failures) {
  if (c.mode !== "restructure") return failures;
  const kept = [];
  for (const f of failures) {
    if (f.check !== "negation" || !f.sentence) continue;
    calls.judge += 1;
    const reply = await claude.send({
      prompt: gate.buildTidyKeptTurn(f.sentence, c.text, out.text),
      systemPrompt: gate.TIDY_KEPT_PROMPT,
      sideQuestion: true,
      executionMode: "ask",
      cwd: neutral,
      model: "opus",
      effort: "medium"
    });
    if (gate.parseTidyKept(reply.text ?? "")) kept.push(f);
  }
  return failures.filter((f) => !kept.includes(f));
}

const JUDGE = { model: "sonnet", effort: "medium" };
async function judgeOnce(original, first, second) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    calls.judge += 1;
    const reply = await claude.send({
      prompt: gate.buildTidyJudgeTurn(original, first, second),
      systemPrompt: gate.TIDY_JUDGE_SYSTEM_PROMPT,
      sideQuestion: true,
      executionMode: "ask",
      cwd: neutral,
      ...JUDGE
    });
    const answer = reply.error ? null : gate.parseTidyJudge(reply.text ?? "", { original, first, second });
    if (answer) return answer;
  }
  return null;
}

/** The made-up clash cases, against this repository's own records. Returns a row per case. */
async function runClashCases(engine, split, show) {
  const cases = JSON.parse(fs.readFileSync(path.join(root, "ops/tidy-eval/clash-cases.json"), "utf8")).cases.filter((c) => !split || c.split === split);
  const found = [];
  await inParallel(cases, 3, async (c) => {
    const out = await tidy(engine, { ...c, mode: "clean" });
    const row = gate.scoreTidyClashes(c, (out.clashes ?? []).map((k) => index.get(k.ref.path)?.adr ?? null));
    found.push(row);
    const wrong = row.chips.filter((k) => !k.right);
    if (wrong.length) console.log(`WRONG ${c.id}  ${wrong.map((k) => `ADR ${k.adr}`).join(", ")}: "${out.clashes.find((k) => index.get(k.ref.path)?.adr === wrong[0].adr)?.said}"`);
    else if (row.due && !row.chips.length) console.log(`none  ${c.id}  no chip, one of ADR ${c.clash.join(", ")} was due`);
    else if (show) console.log(`ok    ${c.id}${row.chips.length ? `  ADR ${row.chips.map((k) => k.adr).join(", ")}` : ""}`);
  });
  return found;
}

function clashLine(rows) {
  const s = gate.tidyClashShare(rows);
  return `Clash chips: ${s.shown} shown, ${s.wrong} wrong; ${s.found} of ${s.due} clashes found.`;
}

/* ---------- The versions ---------- */

const accepted = readJson(ACCEPTED, null);
const candidate = options.candidate ? JSON.parse(fs.readFileSync(path.resolve(options.candidate), "utf8")) : TIDY_ENGINE;
if (options.judge) {
  const cases = JSON.parse(fs.readFileSync(path.join(root, "ops/tidy-eval/judge-cases.json"), "utf8")).cases;
  let wrong = 0;
  await inParallel(cases, 4, async (c) => {
    const [first, second] = await Promise.all([judgeOnce(c.original, c.good, c.bad), judgeOnce(c.original, c.bad, c.good)]);
    const pair = first && second ? gate.judgeTidyPair(first, second) : null;
    // The good text wins on the planted mode, and an equal pair is a tie on all of them.
    const ok = pair && (c.mode ? pair.modes[c.mode] === "win" && pair.result === "win" : pair.result === "tie");
    if (!ok) wrong += 1;
    console.log(`${ok ? "ok  " : "MISS"} ${c.id}  ${pair ? Object.entries(pair.modes).map(([m, r]) => `${m} ${r}`).join(", ") : "no answer"}`);
  });
  console.log(`\nThe judge was right on ${cases.length - wrong} of ${cases.length}. ${calls.judge} real calls on the personal subscription.`);
  process.exit(wrong ? 1 : 0);
}
if (options.clashes) {
  const found = await runClashCases(candidate, options.clashes, true);
  console.log(`\n${clashLine(found)} ${calls.clash} real calls on the personal subscription.`);
  process.exit(gate.tidyClashShare(found).share > gate.TIDY_CLASH_WRONG_MAX ? 1 : 0);
}
const RAW = { prompts: { clean: null, restructure: null }, model: "raw", effort: {} };
const baseline = options.baseline === "raw" ? RAW : options.baseline ? JSON.parse(fs.readFileSync(path.resolve(options.baseline), "utf8")) : (accepted?.engine ?? RAW);
const version = tidyVersion(candidate);
const versionOf = (engine, mode) => (engine.prompts[mode] ? tidyVersion(engine, mode) : "raw");
console.log(`Gating version ${version} (${candidate.model}) against ${options.baseline ?? (accepted ? `accepted ${accepted.version}` : "raw text: nothing is accepted yet")}.\n`);

fs.mkdirSync(gateDir, { recursive: true, mode: 0o700 });
const cacheFile = (engine, mode) => path.join(gateDir, `texts-${mode}-${versionOf(engine, mode)}.json`);
const save = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });

const outputs = {};
const rows = [];
// One at a time: the first words are measured here.
for (const c of set) {
  // Every run is checked, the first that failed is kept, and the middle first-word time counts.
  let out = null;
  let failures = [];
  const times = [];
  for (let run = 0; run < (c.mode === "restructure" ? RESTRUCTURE_RUNS : 1); run += 1) {
    const next = await tidy(candidate, c);
    const failed = await confirmed(c, next, gate.checkTidyEval(c, next, project));
    if (next.text !== null && next.firstWordMs !== null) times.push(next.firstWordMs);
    if (!out || (failed.length && !failures.length)) [out, failures] = [next, failed];
  }
  const firstWordMs = gate.medianOf(times);
  outputs[keyOf(c)] = out;
  rows.push({ id: c.id, mode: c.mode, failures, firstWordMs: out.text === null ? null : firstWordMs, case: c });
  console.log(line(c, failures, `  ${secs(firstWordMs)}${out.text === null && out.error ? `  ${out.error.slice(0, 120)}` : ""}`));
  if (c.madeUp && failures.length) console.log(`     ${JSON.stringify(out.text)}`);
}
if (!only) save(lastRun, { version, at: new Date().toISOString(), outputs });

const before = {};
for (const mode of ["clean", "restructure"]) {
  const cases = set.filter((c) => c.mode === mode);
  if (!baseline.prompts[mode]) {
    for (const c of cases) before[keyOf(c)] = { text: c.text };
    continue;
  }
  const file = cacheFile(baseline, mode);
  const cached = readJson(file, {});
  const missing = cases.filter((c) => typeof cached[keyOf(c)]?.text !== "string");
  if (missing.length) console.log(`\n${missing.length} ${mode} texts of the previous version are not saved yet; making them.`);
  await inParallel(missing, 3, async (c) => {
    cached[keyOf(c)] = await tidy(baseline, c);
  });
  if (missing.length) save(file, cached);
  Object.assign(before, cached);
}

const toJudge = [];
for (const row of rows) {
  const now = outputs[keyOf(row.case)].text;
  const then = before[keyOf(row.case)]?.text;
  if (typeof now !== "string" || typeof then !== "string") continue;
  if (gate.sameTidyWords(now, then)) row.pair = "tie";
  else toJudge.push({ row, now, then });
}
console.log(`\nJudging ${toJudge.length} pairs in both orders; ${rows.filter((r) => r.pair).length} have the same words.`);
let flips = 0;
await inParallel(toJudge, 4, async ({ row, now, then }) => {
  const original = row.case.text;
  const [first, second] = await Promise.all([judgeOnce(original, now, then), judgeOnce(original, then, now)]);
  if (!first || !second) return;
  const pair = gate.judgeTidyPair(first, second);
  flips += pair.flips;
  row.pair = pair.result;
  row.judged = pair.modes;
  const named = Object.entries(pair.modes).filter(([, r]) => r !== "tie").map(([m, r]) => `${r} on ${m}`);
  if (named.length) console.log(`${pair.result.padEnd(4)} ${row.id}  ${named.join(", ")}`);
});

/* ---------- Clash chips ---------- */

const clashRows = [];
if (candidate.prompts.clean.decisions && !only) {
  console.log("");
  clashRows.push(...(await runClashCases(candidate, null, false)));
}
for (const { case: c } of rows) {
  const chips = [];
  for (const clash of outputs[keyOf(c)].clashes ?? []) {
    const record = index.get(clash.ref.path);
    calls.judge += 1;
    const reply = await claude.send({
      prompt: gate.buildTidyClashJudgeTurn(c.text, clash.said, fs.readFileSync(path.join(root, record.file), "utf8")),
      systemPrompt: gate.TIDY_CLASH_JUDGE_PROMPT,
      sideQuestion: true,
      executionMode: "ask",
      cwd: neutral,
      model: "opus",
      effort: "medium"
    });
    const right = gate.parseTidyClashJudge(reply.text ?? "");
    if (right !== null) chips.push({ adr: record.adr, right });
    console.log(`${right ? "right" : right === null ? "?    " : "WRONG"} ${c.id}  clash with ${record.label}`);
  }
  if (chips.length) clashRows.push({ id: c.id, chips });
}

/* ---------- The verdict ---------- */

const verdict = gate.tidyGateVerdict(rows, { judged: true, clashes: clashRows });
const partial = Boolean(only) || !sent.length;
const status = verdict.status === "passed" && partial ? "incomplete" : verdict.status;
const total = Object.values(calls).reduce((a, b) => a + b, 0);
console.log("");
for (const mode of ["clean", "restructure"]) {
  const p = verdict.pairs[mode];
  console.log(`${mode}: ${rows.filter((r) => r.mode === mode).length} cases, median first words ${secs(verdict.firstWordMs[mode])}, ${p.wins} wins, ${p.losses} losses, ${p.ties} ties${p.unjudged ? `, ${p.unjudged} not judged` : ""}`);
}
if (clashRows.length) console.log(clashLine(clashRows));
const ownChips = rows.filter((r) => !r.case.madeUp).flatMap((r) => outputs[keyOf(r.case)].clashes ?? []).length;
if (candidate.prompts.clean.decisions) console.log(`Clash chips on his own prompts: ${ownChips}.`);
console.log(`Judge flips: ${flips}.`);
for (const reason of verdict.reasons) console.log(`- ${reason}`);
const report = [
  `# Tidy up gate, version ${version}: ${status}`,
  "",
  "Private: his own prompts are in here. Never commit or quote it.",
  ...rows.flatMap((r) => [
    "",
    `## ${r.id} (${r.mode}) ${r.failures.length ? `FAIL ${r.failures.map((f) => `${f.check} ${f.detail}`).join("; ")}` : "ok"} ${r.pair ?? "not judged"} ${JSON.stringify(r.judged ?? {})}`,
    "### His",
    r.case.text,
    "### This version",
    outputs[keyOf(r.case)].text ?? "(none)",
    ...(r.judged ? ["### Previous version", before[keyOf(r.case)].text] : [])
  ])
].join("\n");
if (!only) fs.writeFileSync(path.join(gateDir, `report-${version}.md`), `${report}\n`, { mode: 0o600 });

if (options.accept && status === "passed") {
  for (const mode of ["clean", "restructure"]) save(cacheFile(candidate, mode), Object.fromEntries(set.filter((c) => c.mode === mode).map((c) => [keyOf(c), outputs[keyOf(c)]])));
  const record = {
    about: "The version of Tidy up that passed the gate (npm run eval:tidy -- --accept). apps/server/test/tidyGate.test.ts fails when the prompts, the model or the effort in the code are another version. Texts are the made-up cases only.",
    version,
    at: new Date().toISOString().slice(0, 10),
    against: baseline === RAW ? "raw" : (accepted?.version ?? path.basename(options.baseline ?? "")),
    cases: { own: own.length, madeUp: madeUp.length },
    pairs: verdict.pairs,
    firstWordMs: verdict.firstWordMs,
    clashes: verdict.clashes,
    calls: total,
    engine: candidate,
    texts: Object.fromEntries(madeUp.map((c) => [c.id, { text: outputs[keyOf(c)].text.replaceAll(GH_TOKEN, "{{GH_TOKEN}}"), trailerParsed: outputs[keyOf(c)].trailerParsed, questions: outputs[keyOf(c)].questions }]))
  };
  fs.writeFileSync(ACCEPTED, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`Accepted: ${path.relative(root, ACCEPTED)} now names version ${version}. Commit it with the prompt change.`);
}
console.log(`\n${status.toUpperCase()}${status === "incomplete" ? (only ? " (a partial run never passes)" : " (a call failed or the private set is missing: run it again)") : ""}. ${total} real calls on the personal subscription: ${calls.clean} clean, ${calls.restructure} Restructure, ${calls.clash} clash cases, ${calls.judge} judge.`);
process.exit(status === "passed" ? 0 : status === "blocked" ? 1 : 2);
