#!/usr/bin/env node
/* global process */
/**
 * A stand-in for `claude` that forces a usage limit in the middle of one real turn, for the
 * rehearsal in guards.mjs. Every call goes to the real, unmodified `claude` on the PATH with
 * the same arguments, input and environment. Nothing is read from or written to its sign-in.
 *
 * While the file named by CLAUDE_WALL_FILE exists and holds `{ "after": "<text>", "resetInSec": n }`,
 * the first turn that finishes a command containing <text> is stopped right there: the real
 * child is killed, and this script prints what Claude Code 2.1.340 prints at the limit in
 * `-p` mode (a `rate_limit_event` with a rejected 5-hour window, then an error result with
 * "You've hit your session limit · resets 3:45pm") and exits with code 1, without waiting.
 * The file is removed first, so the wall happens once.
 *
 * `{ "when": "wip", "resetInSec": n }` stops the turn at the first tool result after which
 * the working folder's branch has a commit of its own (past `origin/main`) and uncommitted
 * changes: an auto run caught between its red test and its fix (auto-run-failover.mjs).
 * `{ "when": "tool" }` stops it at its first tool result of any kind.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
const wallFile = process.env.CLAUDE_WALL_FILE;
const real = process.env.CLAUDE_WALL_REAL || "claude";

let wall = null;
if (wallFile && args.includes("stream-json") && fs.existsSync(wallFile)) {
  try {
    wall = JSON.parse(fs.readFileSync(wallFile, "utf8"));
  } catch {
    wall = null;
  }
}

const child = spawn(real, args, { stdio: ["inherit", wall ? "pipe" : "inherit", "inherit"] });
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => child.kill(sig));

if (!wall) {
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
} else {
  const watched = new Set();
  let sessionId;
  let hit = false;
  const clock = (date) => {
    const h = date.getHours();
    return `${h % 12 || 12}:${String(date.getMinutes()).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
  };
  const git = (args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const midWork = () => {
    try {
      return Number(git(["rev-list", "--count", "origin/main..HEAD"])) >= 1 && git(["status", "--porcelain"]) !== "";
    } catch {
      return false;
    }
  };
  const lines = readline.createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    if (hit) return;
    process.stdout.write(`${line}\n`);
    let data;
    try {
      data = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof data.session_id === "string") sessionId = data.session_id;
    const blocks = Array.isArray(data.message?.content) ? data.message.content : [];
    for (const block of blocks) {
      if (block.type === "tool_use" && typeof wall.after === "string" && typeof block.input?.command === "string" && block.input.command.includes(wall.after)) {
        watched.add(block.id);
      }
      if (block.type === "tool_result" && (watched.has(block.tool_use_id) || wall.when === "tool" || (wall.when === "wip" && midWork()))) hit = true;
    }
    if (!hit) return;
    fs.rmSync(wallFile, { force: true });
    child.kill("SIGKILL");
    const reset = new Date(Date.now() + (wall.resetInSec ?? 120) * 1000);
    const resetsAt = Math.floor(reset.getTime() / 1000);
    const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
    out({
      type: "rate_limit_event",
      session_id: sessionId,
      rate_limit_info: {
        status: "rejected",
        unifiedWindows: {
          five_hour: { utilization: 1, resetsAt, status: "rejected" },
          seven_day: { utilization: 0.41, resetsAt: resetsAt + 4 * 86_400, status: "allowed" }
        }
      }
    });
    out({
      type: "result",
      subtype: "success",
      is_error: true,
      session_id: sessionId,
      result: `You've hit your session limit · resets ${clock(reset)}`
    });
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    if (!hit) process.exit(code ?? (signal ? 1 : 0));
  });
}
