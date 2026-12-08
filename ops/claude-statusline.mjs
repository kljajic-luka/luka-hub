#!/usr/bin/env node
/* global console, process, setTimeout */
// Claude Code statusLine command (ADR 0024 Phase 1): prints a short status line and
// saves the subscription `rate_limits` Claude Code passes on stdin to a local JSON
// file the hub reads for the morning brief and the dispatch gate. This is the only
// quota source besides the hub's own runs; never poll /api/oauth/usage.
//
// In ~/.claude-personal/settings.json:
//   "statusLine": { "type": "command", "command": "node /path/to/luka-ai-hub/ops/claude-statusline.mjs" }
//
// Output file: $HUB_STATUSLINE_FILE, or <this repo>/.hub/claude-statusline.json.
// It holds only usage numbers and reset times, no tokens or prompts. The script
// must never fail or hang: on any error it still prints a line and exits 0.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outFile = process.env.HUB_STATUSLINE_FILE || path.join(repoRoot, ".hub", "claude-statusline.json");

function readStdin(timeoutMs = 1500) {
  return new Promise((resolve) => {
    let data = "";
    const done = () => resolve(data);
    setTimeout(done, timeoutMs).unref();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}

function pct(win) {
  if (!win || typeof win !== "object") return null;
  if (typeof win.used_percentage === "number") return win.used_percentage;
  if (typeof win.utilization === "number") return win.utilization <= 1 ? win.utilization * 100 : win.utilization;
  return null;
}

/** Rewrites the file only when the numbers changed or it is over a minute old. */
function save(rateLimits, model) {
  const body = { rate_limits: rateLimits, model: model ?? null };
  try {
    const prev = JSON.parse(fs.readFileSync(outFile, "utf8"));
    const fresh = Date.now() - Date.parse(prev.written_at) < 60_000;
    if (fresh && JSON.stringify({ rate_limits: prev.rate_limits, model: prev.model }) === JSON.stringify(body)) return;
  } catch {
    // No previous file, or unreadable: write a new one.
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true, mode: 0o700 });
  const tmp = `${outFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ written_at: new Date().toISOString(), source: "statusline", ...body }, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, outFile);
}

async function main() {
  let input = {};
  try {
    input = JSON.parse((await readStdin()) || "{}");
  } catch {
    input = {};
  }
  const model = input?.model?.display_name ?? input?.model?.id ?? "Claude";
  const limits = input?.rate_limits;
  const parts = [model];
  if (limits && typeof limits === "object") {
    try {
      save(limits, input?.model?.id ?? null);
    } catch {
      // Saving is best effort; the status line still prints.
    }
    const five = pct(limits.five_hour);
    const week = pct(limits.seven_day);
    if (five !== null) parts.push(`5h ${Math.round(five)}%`);
    if (week !== null) parts.push(`wk ${Math.round(week)}%`);
  }
  console.log(parts.join(" · "));
}

main().catch(() => console.log("Claude"));
