#!/usr/bin/env node
/* global console */
// The second brain's command line (ADR 0042, ADR 0051 decision 5).
//
//   npm run brain -- check                 cap, hidden characters, what each engine would get
//   npm run brain -- compile               write ~/luka-brain/generated/ (the hub also does this before turns)
//   npm run brain -- install [claude|codex|all]   put the core into the engines' own user files
//   npm run brain -- uninstall [claude|codex|all] take it out again
//   npm run brain -- search <words>        BM25 over generated/brain_fts.sqlite
//   npm run brain -- replay <step> ...     Decision Replay (see ops/brain/replay.mjs)
//   npm run brain -- health [--write <file>]   the Sunday 3-number health check (see ops/brain/health.mjs)
//
// BRAIN_DIR overrides ~/luka-brain; CLAUDE_CONFIG_DIR (default ~/.claude-personal) and
// CODEX_HOME (default ~/.codex) say where the engines' user files live.
import os from "node:os";
import path from "node:path";
import process from "node:process";
import {
  BRAIN_FTS_FILE,
  CORE_MAX_CHARS,
  CORE_MAX_LINES,
  CORE_MAX_TOKENS,
  compileBrain,
  installCompiledBrain,
  searchBrainFts,
  writeCompiledBrain
} from "../../packages/core/dist/index.js";
import { healthCommand } from "./health.mjs";
import { replayCommand } from "./replay.mjs";

const home = os.homedir();
const brainDir = path.resolve(process.env.BRAIN_DIR || path.join(home, "luka-brain"));
const claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude-personal");
const codexHome = process.env.CODEX_HOME || path.join(home, ".codex");

function targetsFor(which) {
  const claude = { rulesFile: path.join(claudeDir, "CLAUDE.md"), block: "claude/CLAUDE.md", skillsDir: path.join(claudeDir, "skills") };
  const codex = { rulesFile: path.join(codexHome, "AGENTS.md"), block: "agents/AGENTS.md", skillsDir: path.join(home, ".agents", "skills") };
  if (which === "claude") return [claude];
  if (which === "codex") return [codex];
  if (which === "all" || !which) return [claude, codex];
  throw new Error(`Unknown target "${which}". Use claude, codex or all.`);
}

function printIssues(issues) {
  for (const i of issues) console.log(`  ${i.level === "error" ? "✗" : "!"} ${i.title}: ${i.line}`);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "replay") {
  await replayCommand(rest);
  process.exit(0);
}
if (cmd === "health") {
  await healthCommand(rest, brainDir);
  process.exit(0);
}
const compiled = await compileBrain(brainDir);

if (cmd === "check" || !cmd) {
  const { cap } = compiled;
  console.log(`Brain: ${brainDir}`);
  console.log(`core.md: ${cap.chars}/${CORE_MAX_CHARS} chars, ${cap.lines}/${CORE_MAX_LINES} lines, ~${cap.tokens}/${CORE_MAX_TOKENS} tokens${compiled.core ? "" : " (not sent)"}`);
  console.log(`Topics (cloud-safe): ${compiled.topics.map((t) => t.slug).join(", ") || "none"}`);
  console.log(`Generated files: ${Object.keys(compiled.files).length}, source hash ${compiled.sourceHash}`);
  printIssues(compiled.issues);
  process.exit(compiled.issues.some((i) => i.level === "error") ? 1 : 0);
}

if (cmd === "compile") {
  const written = await writeCompiledBrain(brainDir, compiled);
  console.log(`Wrote ${written.length} files to ${path.join(brainDir, "generated")}`);
  printIssues(compiled.issues);
  process.exit(compiled.issues.some((i) => i.level === "error") ? 1 : 0);
}

if (cmd === "install" || cmd === "uninstall") {
  await writeCompiledBrain(brainDir, compiled);
  const source = cmd === "install" ? compiled : { ...compiled, files: {} };
  const written = await installCompiledBrain(source, targetsFor(rest[0]));
  console.log(written.length ? written.map((f) => `  ${f}`).join("\n") : "Nothing changed.");
  process.exit(0);
}

if (cmd === "search") {
  const query = rest.join(" ");
  const hits = searchBrainFts(path.join(brainDir, "generated", BRAIN_FTS_FILE), query, 5);
  if (hits.length === 0) console.log("No hits (run `npm run brain -- compile` first if the index is missing).");
  for (const h of hits) console.log(`${h.score.toFixed(2)}  ${h.path}  ${h.title}\n      ${h.snippet}`);
  process.exit(0);
}

console.error(`Unknown command "${cmd}". Use check, compile, install, uninstall, search, replay or health.`);
process.exit(2);
