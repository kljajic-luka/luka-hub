#!/usr/bin/env node
/* global process, setTimeout */
/**
 * A stub `agy` for the rehearsals in this folder: no model and no network. By default it
 * changes nothing. A rehearsal can give it a plan for the next turn: `AGY_STUB_PLAN` names a
 * JSON file `{ turnMs?, result?, proof?, test?: { path, content, message }, when? }`. The stub
 * then writes `result.json` and `proof.json` into the run folder (the first `--add-dir`) and
 * commits the test in the worktree, the way a real agent would. `when` is a list of
 * `{ has, ...plan }`: the first entry whose `has` is in the run's own `prompt.md` replaces
 * the plan, so jobs that start by themselves one after another each get their own ending.
 * `AGY_STUB_LOG` names a file that gets one line per agent turn: its folder, the conversation
 * it resumes and its prompt.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (o) => process.stdout.write(`${typeof o === "string" ? o : JSON.stringify(o)}\n`);

if (args.includes("--help") || args.includes("-h")) {
  out(
    [
      "agy stub (rehearsal)",
      "  -p, --prompt <text>         run one non-interactive prompt",
      "  --model <id>                model id",
      "  --effort <level>            thinking effort",
      "  --mode <mode>               plan | accept-edits",
      "  --dangerously-skip-permissions",
      "  --output-format <fmt>       text | json | stream-json",
      "  --conversation <id>         resume conversation",
      "  --add-dir <dir>             extra workspace dir"
    ].join("\n")
  );
  process.exit(0);
}
if (args.includes("--version")) {
  out("1.5.30");
  process.exit(0);
}
if (args[0] === "models") {
  out("gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)");
  process.exit(0);
}
if (args[0] === "usage") {
  // A real `agy usage` takes about a second: the checklist must show while it runs.
  await sleep(Number(process.env.AGY_STUB_USAGE_MS ?? 1200));
  const soon = new Date(Date.now() + 3 * 3_600_000).toISOString();
  const week = new Date(Date.now() + 4 * 86_400_000).toISOString();
  out({
    command: {
      data: {
        groups: [
          {
            name: "Gemini Models",
            description: "Models within this group: Gemini 4 Hydrogen, Gemini 4 Neon",
            buckets: [
              { window: "weekly", remaining_fraction: 0.62, reset_time: week },
              { window: "5h", remaining_fraction: 0.81, reset_time: soon }
            ]
          }
        ]
      }
    }
  });
  process.exit(0);
}
if (!args.includes("-p") && !args.includes("--prompt")) process.exit(0);
if (!args.includes("stream-json")) {
  out({ conversation_id: "conv-narrator", status: "SUCCESS", response: "Reading the finding.", usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } });
  process.exit(0);
}
if (process.env.AGY_STUB_LOG) {
  const valueOf = (...flags) => args[args.findIndex((a) => flags.includes(a)) + 1];
  fs.appendFileSync(process.env.AGY_STUB_LOG, `${JSON.stringify({ cwd: process.cwd(), conversation: args.includes("--conversation") ? valueOf("--conversation") : null, prompt: valueOf("-p", "--prompt") })}\n`);
}
const conv = "conv-rehearsal-1";
const usage = { input_tokens: 900, output_tokens: 24, thinking_tokens: 8, cache_read_tokens: 1200, total_tokens: 924 };
out({ event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "accept-edits" } });
out({ event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } });
let plan = {};
try {
  plan = process.env.AGY_STUB_PLAN ? JSON.parse(fs.readFileSync(process.env.AGY_STUB_PLAN, "utf8")) : {};
} catch {
  plan = {};
}
const runDir = args[args.indexOf("--add-dir") + 1];
if (Array.isArray(plan.when) && args.includes("--add-dir") && runDir) {
  let prompt = "";
  try {
    prompt = fs.readFileSync(path.join(runDir, "prompt.md"), "utf8");
  } catch {
    // No prompt file: the plan stays as it is.
  }
  const mine = plan.when.find((w) => typeof w.has === "string" && prompt.includes(w.has));
  if (mine) plan = mine;
}
await sleep(Number(plan.turnMs ?? process.env.AGY_STUB_TURN_MS ?? 30_000));
if (args.includes("--add-dir") && runDir && fs.existsSync(runDir)) {
  if (plan.test) {
    const file = path.join(process.cwd(), plan.test.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, plan.test.content);
    const git = (...a) => execFileSync("git", ["-c", "user.name=QA Kit", "-c", "user.email=qa@example.invalid", ...a], { cwd: process.cwd(), stdio: "ignore" });
    git("add", plan.test.path);
    git("commit", "-q", "--no-verify", "-m", plan.test.message ?? "test: rehearsal");
  }
  if (plan.proof) fs.writeFileSync(path.join(runDir, "proof.json"), JSON.stringify(plan.proof));
  if (plan.result) fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(plan.result));
}
out({ event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "DONE", step_type: "agent_response", text_delta: "Rehearsal: nothing to change.", usage } });
out({ event: "result", result: { conversation_id: conv, status: "SUCCESS", response: "Rehearsal: nothing to change.", duration_seconds: 30, num_turns: 1, usage } });
