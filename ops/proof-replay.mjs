#!/usr/bin/env node
/* global console, process */
// Replays the auto-run proof verifier (ADR 0032) on two real trees of this repo, outside
// any run: the same verifyProof, the same dependency preparation, the same Vitest JSON
// reporter the runner uses. Use it to check the gate on a historical fix, or a negative
// control. It never touches the live hub or its .hub folder.
//
//   npm run build
//   node ops/proof-replay.mjs --base <rev> --head <rev> --proof <proof.json> [--red <rev>] [--out <dir>]
//
// Without --red, the red commit is made from the base plus the proof files as the head
// has them (a historical fix had no red commit of its own). Prints the verdict and the
// size check as JSON; exits 0 only when the proof holds.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(repoDir, "apps/server/dist/autoRun");
if (!fs.existsSync(path.join(dist, "proof.js"))) {
  console.error("Build first: npm run build");
  process.exit(2);
}
const { verifyProof, parseProofSpec } = await import(path.join(dist, "proof.js"));
const { AutoRunner, realShell } = await import(path.join(dist, "runner.js"));
const { checkDiffGuardrails, measureDiff, parseNumstat } = await import(path.join(dist, "guardrails.js"));
const { killStrays } = await import(path.join(dist, "strays.js"));

const args = process.argv.slice(2);
const opt = (name) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};
if (args.includes("--help") || !opt("base") || !opt("head") || !opt("proof")) {
  console.log("node ops/proof-replay.mjs --base <rev> --head <rev> --proof <proof.json> [--red <rev>] [--out <dir>]");
  process.exit(args.includes("--help") ? 0 : 2);
}

const git = (gitArgs, env = {}) => execFileSync("git", gitArgs, { cwd: repoDir, encoding: "utf8", env: { ...process.env, ...env } }).trim();
const base = git(["rev-parse", "--verify", `${opt("base")}^{commit}`]);
const head = git(["rev-parse", "--verify", `${opt("head")}^{commit}`]);
const parsed = parseProofSpec(JSON.parse(fs.readFileSync(opt("proof"), "utf8")));
if (!parsed.spec) {
  console.error(parsed.error ?? `untestable: ${parsed.untestable}`);
  process.exit(2);
}
const spec = parsed.spec;
const specFiles = spec.kind === "qa-script" ? [spec.script] : spec.files;
// Mirrors a run: the checkouts live under a .hub folder, as they do in .hub/auto-run.
const out = path.resolve(opt("out") ?? fs.mkdtempSync(path.join(os.tmpdir(), "proof-replay-")));
fs.mkdirSync(out, { recursive: true });

let red = opt("red") ? git(["rev-parse", "--verify", `${opt("red")}^{commit}`]) : "";
if (!red) {
  // base + the proof files from head, as one commit with base as its parent (no branch).
  const index = path.join(out, "red.index");
  const env = { GIT_INDEX_FILE: index };
  git(["read-tree", base], env);
  for (const f of specFiles) git(["update-index", "--add", "--cacheinfo", `100644,${git(["rev-parse", `${head}:${f}`])},${f}`], env);
  const tree = git(["write-tree"], env);
  red = git(["commit-tree", tree, "-p", base, "-m", "test: red commit for the proof replay"], { ...env, GIT_AUTHOR_NAME: "proof-replay", GIT_AUTHOR_EMAIL: "proof-replay@localhost", GIT_COMMITTER_NAME: "proof-replay", GIT_COMMITTER_EMAIL: "proof-replay@localhost" });
  fs.rmSync(index, { force: true });
}

const stateDir = path.join(out, ".hub");
const runner = new AutoRunner({ repoDir, stateDir, agyBin: "/usr/bin/false", gitIdentity: { name: "", email: "" } });
const logs = path.join(out, "logs");
fs.mkdirSync(logs, { recursive: true });
const env = {
  repoDir,
  treesDir: path.join(stateDir, "auto-run", "proof-trees", "replay"),
  outDir: path.join(out, "proof"),
  git: (a, cwd) => realShell("git", a, { cwd: cwd ?? repoDir }),
  run: (cmd, a, cwd) => realShell(cmd, a, { cwd, logFile: path.join(logs, "proof.log"), timeoutMs: 10 * 60_000 }),
  prepareDeps: (tree) => runner.prepareDeps(tree, logs),
  sweep: (dirs) => killStrays(dirs)
};
const started = Date.now();
const verdict = await verifyProof(env, { spec, base, head, redCommit: red });
const files = parseNumstat(git(["diff", "--numstat", base, head]));
// What the runner's diff guardrails would say about the whole change (size policy and protected paths).
const guardrails = { size: measureDiff(files), ...checkDiffGuardrails(files, 1) };
console.log(JSON.stringify({ base, head, red, seconds: Math.round((Date.now() - started) / 100) / 10, verdict, guardrails, out }, null, 2));
process.exit(verdict.status === "proved" ? 0 : 1);
