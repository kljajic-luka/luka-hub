#!/usr/bin/env node
/* global console, performance, AbortController */
/**
 * Tidy up evaluation (ADR 0038). The set holds Luka's real raw prompts, so it lives in
 * the gitignored `.hub/tidy-eval/` folder and is never committed.
 *
 *   node ops/eval-tidy.mjs --live [--set <set.json>] [--repo <path>] [--only id,id]
 *     Runs the old voice tidy (Haiku, low) and the new Tidy up (Sonnet, medium) on each
 *     prompt with the real Claude CLI on the personal login, and writes results.json and
 *     report.md next to the set.
 *   node ops/eval-tidy.mjs [--set <set.json>]
 *     Regression check without a model: re-checks the saved new results with today's
 *     rules and fails if one invents a file or loses a number, code span or link.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
let setPath = path.join(root, ".hub/tidy-eval/set.json");
let repo = root;
let live = false;
let only = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--live") live = true;
  else if (args[i] === "--set") setPath = path.resolve(args[++i]);
  else if (args[i] === "--repo") repo = path.resolve(args[++i]);
  else if (args[i] === "--only") only = new Set(args[++i].split(","));
  else if (args[i] === "--help") {
    console.log("node ops/eval-tidy.mjs [--live] [--set .hub/tidy-eval/set.json] [--repo <path>] [--only id,id]");
    process.exit(0);
  } else throw new Error(`Unknown option ${args[i]}`);
}
if (live && process.env.CI) throw new Error("The live Tidy up eval is manual only.");
if (!existsSync(setPath)) {
  console.log(`No eval set at ${setPath}; nothing to check (the set is private and never committed).`);
  process.exit(0);
}

execFileSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"), "-b", "packages/core", "apps/server"], {
  cwd: root,
  stdio: "inherit"
});
const tidy = await import("../apps/server/dist/promptTidy.js");
const { buildVoiceTidyPrompt, cleanTidyOutput } = await import("../apps/server/dist/voiceTidy.js");

const dir = path.dirname(setPath);
const set = JSON.parse(await readFile(setPath, "utf8")).filter((c) => !only || only.has(c.id));
const repoFiles = await tidy.listRepoFiles(repo);
const readOr = async (p) => readFile(p, "utf8").catch(() => "");
const rules = await readOr(path.join(repo, "AGENTS.md"));
const state = await readOr(path.join(repo, "STATE.md"));

function claude(prompt, model, effort) {
  return new Promise((resolve) => {
    const started = performance.now();
    const child = spawn(
      "claude",
      ["-p", "--model", model, "--effort", effort, "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--output-format", "text"],
      { cwd: repo, env: process.env, stdio: ["pipe", "pipe", "pipe"] }
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) =>
      resolve({ text: out, ...(code ? { error: err.trim() || `exit ${code}` } : {}), ms: Math.round(performance.now() - started) })
    );
    child.stdin.end(prompt);
  });
}

function runnerFor(log) {
  return {
    id: "claude",
    name: "Claude Sonnet",
    async run(prompt) {
      const res = await claude(prompt, "sonnet", "medium");
      log.push({ ms: res.ms, chars: prompt.length, ...(res.error ? { error: res.error } : {}) });
      return res;
    }
  };
}

function check(c, output, answers) {
  const context = tidy.assembleTidyContext({ text: c.text, workspaceName: "luka-ai-hub", rules, state, repoFiles, thread: c.thread });
  return tidy.checkTidyResult({ original: c.text, answers, output, repoFiles, contextBlock: context.block, repoRoot: repo });
}

if (!live) {
  const results = JSON.parse(await readFile(path.join(dir, "results.json"), "utf8"));
  let failed = 0;
  for (const r of results.filter((x) => !only || only.has(x.id))) {
    const c = set.find((x) => x.id === r.id);
    if (!c) continue;
    const res = check(c, r.new.text, r.new.answers);
    const ok = res.invented.length === 0 && res.dropped.length === 0;
    if (!ok) failed += 1;
    console.log(`${ok ? "ok  " : "FAIL"} ${r.id}${ok ? "" : `  invented: ${res.invented.join(", ") || "-"}  lost: ${res.dropped.join(", ") || "-"}`}`);
  }
  if (failed) {
    console.error(`${failed} result(s) invent a file or lose a detail.`);
    process.exit(1);
  }
  process.exit(0);
}

const results = [];
for (const c of set) {
  process.stdout.write(`${c.id} (${c.text.length} chars) … `);
  const oldRes = await claude(buildVoiceTidyPrompt(c.text, "luka-ai-hub"), "haiku", "low");
  const oldText = cleanTidyOutput(oldRes.text);

  const context = tidy.assembleTidyContext({ text: c.text, workspaceName: "luka-ai-hub", rules, state, repoFiles, thread: c.thread });
  const log = [];
  const started = performance.now();
  let questions = null;
  let answers;
  let outcome = await tidy.runPromptTidy({ text: c.text, context, repoFiles, repoRoot: repo, runners: [runnerFor(log)], signal: new AbortController().signal });
  const firstMs = Math.round(performance.now() - started);
  if (outcome.status === "questions") {
    questions = outcome.questions;
    // The eval taps the recommended answer, the way "Fill recommended" would.
    answers = questions.map((q) => ({ question: q.question, answer: (q.options.find((o) => o.recommended) ?? q.options[0]).label }));
    outcome = await tidy.runPromptTidy({ text: c.text, context, repoFiles, repoRoot: repo, answers, runners: [runnerFor(log)], signal: new AbortController().signal });
  }
  const totalMs = Math.round(performance.now() - started);
  const newText = outcome.status === "done" ? outcome.text : "";
  results.push({
    id: c.id,
    chars: c.text.length,
    contextChars: context.block.length,
    old: { text: oldText, ms: oldRes.ms, check: check(c, oldText), ...(oldRes.error ? { error: oldRes.error } : {}) },
    new: {
      text: newText,
      questions,
      answers,
      warnings: outcome.status === "done" ? outcome.warnings : [],
      firstMs,
      totalMs,
      calls: log,
      check: check(c, newText, answers)
    }
  });
  console.log(`old ${oldRes.ms} ms, new ${totalMs} ms${questions ? `, asked ${questions.length}` : ""}`);
}
// With --only, the other prompts keep their earlier results.
const previous = only ? JSON.parse(await readFile(path.join(dir, "results.json"), "utf8").catch(() => "[]")) : [];
const fullSet = JSON.parse(await readFile(setPath, "utf8"));
const merged = fullSet
  .map((c) => results.find((r) => r.id === c.id) ?? previous.find((r) => r.id === c.id))
  .filter(Boolean);
results.splice(0, results.length, ...merged);
await writeFile(path.join(dir, "results.json"), JSON.stringify(results, null, 1));

const quote = (t) => (t || "(empty)").split("\n").map((l) => `> ${l}`).join("\n");
const lines = [
  "# Tidy up: old vs new on your real prompts",
  "",
  `Run ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. Old: the voice tidy (Claude Haiku, low; it only knew the project name). New: Tidy up (Claude Sonnet, medium) with project rules, STATE.md, matching file names and the recent thread. When the new one asked questions, the eval picked the recommended answers.`,
  "",
  "Rate each new result 1-5 in the table at the end (5 = I'd send it as is).",
  ""
];
for (const r of results) {
  const c = fullSet.find((x) => x.id === r.id);
  lines.push(`## ${r.id} (${r.chars} characters)`, "", "**Your original**", "", quote(c.text), "");
  lines.push(`**Old tidy** (${(r.old.ms / 1000).toFixed(1)} s)`, "", quote(r.old.text), "");
  if (r.new.questions) {
    lines.push("**New: questions it asked first**", "");
    r.new.questions.forEach((q, i) => {
      lines.push(`${i + 1}. ${q.question}`);
      for (const o of q.options) lines.push(`   - ${o.label}${o.recommended ? " (recommended)" : ""}${o.reason ? `: ${o.reason}` : ""}`);
    });
    lines.push("");
  }
  lines.push(`**New Tidy up** (${(r.new.totalMs / 1000).toFixed(1)} s${r.new.questions ? ", after answers" : ""})`, "", quote(r.new.text), "");
  const flag = (k) => {
    const x = r[k].check;
    return x.invented.length || x.dropped.length ? `invented: ${x.invented.join(", ") || "none"}; lost: ${x.dropped.join(", ") || "none"}` : "no invented files, nothing lost";
  };
  lines.push(`Automatic check — old: ${flag("old")}. New: ${flag("new")}.`, "");
}
lines.push("## Your ratings", "", "| Prompt | Old (1-5) | New (1-5) | Notes |", "|---|---|---|---|");
for (const r of results) lines.push(`| ${r.id} |  |  |  |`);
await writeFile(path.join(dir, "report.md"), `${lines.join("\n")}\n`);
console.log(`Wrote ${path.join(dir, "report.md")}`);
