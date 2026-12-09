import fs from "node:fs";
import path from "node:path";
import { REPORT_TARGETS } from "./budget.js";
import type { AutoRunRecord } from "./ledger.js";
import { NO_TOKENS, addTokens, compactCount, tokensOf, type TokenCounts } from "./usage.js";

/**
 * What past runs cost, read from their `agy.log` files (ADR 0032 slice 3). Read-only: it
 * never writes to a run folder or the ledger. It is how the runs of 2026-12-08, which were
 * logged before the runner kept token counts, are measured: the last `result` event of a log
 * carries agy's cumulative counters, and the step events add up to the same figures.
 */

export interface LogUsage {
  /** Sum of every step's usage in the log (all turns of the conversation). */
  tokens: TokenCounts;
  /** Tool steps that started. */
  toolSteps: number;
  /** `result` events: one per agent turn. 0 means the log has no usage event at all. */
  results: number;
  /** agy's own final counters (cumulative), to cross-check the sum of steps. */
  reported: TokenCounts | null;
  /** Seconds reported by the last `result` event (cumulative). */
  durationSeconds: number | null;
  /** The log's stream agrees with itself: the steps add up to the reported counters. */
  agrees: boolean | null;
}

/** Reads one agy log. Lines that are not JSON (stderr, the runner's notes) are skipped. */
export function readLogUsage(text: string): LogUsage {
  let tokens: TokenCounts = { ...NO_TOKENS };
  let toolSteps = 0;
  let results = 0;
  let reported: TokenCounts | null = null;
  let durationSeconds: number | null = null;
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (data.event === "step_update" && data.step_update && typeof data.step_update === "object") {
      const step = data.step_update as Record<string, unknown>;
      const usage = tokensOf(step.usage);
      if (usage) tokens = addTokens(tokens, usage);
      if (step.step_type === "tool" && step.state === "ACTIVE") toolSteps += 1;
    } else if (data.event === "result" && data.result && typeof data.result === "object") {
      results += 1;
      const result = data.result as Record<string, unknown>;
      reported = tokensOf(result.usage) ?? reported;
      if (typeof result.duration_seconds === "number") durationSeconds = result.duration_seconds;
    }
  }
  const agrees = reported ? reported.input === tokens.input && reported.output === tokens.output : null;
  return { tokens, toolSteps, results, reported, durationSeconds, agrees };
}

export interface RunUsageRow {
  id: string;
  slot: number;
  status: string;
  /** The first reason a run gives, shortened. */
  why: string;
  repairs: number;
  steers: number;
  log: LogUsage | null;
}

/** One row per run in the ledger that has a run folder under `runsDir`. */
export function collectRunUsage(runsDir: string, runs: readonly AutoRunRecord[]): RunUsageRow[] {
  const rows: RunUsageRow[] = [];
  for (const r of runs) {
    let text: string | null = null;
    try {
      text = fs.readFileSync(path.join(runsDir, r.id, "agy.log"), "utf8");
    } catch {
      text = null;
    }
    rows.push({
      id: r.id,
      slot: r.slot,
      status: r.status,
      why: (r.reasons?.[0] ?? "").replace(/\s+/g, " ").slice(0, 70),
      repairs: r.repairs?.length ?? 0,
      steers: r.steers?.length ?? 0,
      log: text === null ? null : readLogUsage(text)
    });
  }
  return rows;
}

const mins = (s: number | null) => (s === null ? "-" : `${Math.round(s / 60)} min`);
const times = (n: number, target: number) => `${Math.round((n / target) * 10) / 10}x`;

/** A markdown table: tokens, time, repairs and outcome per run, with the report's targets as the yardstick. */
export function usageTable(rows: readonly RunUsageRow[]): string {
  const head = [
    "| Run | Outcome | Turns | Tool steps | Time | Uncached input | Output (thinking) | Cache read | Input vs 160k | Output vs 24k |",
    "|---|---|---|---|---|---|---|---|---|---|"
  ];
  const body = rows.map((r) => {
    const outcome = r.why ? `${r.status} (${r.why})` : r.status;
    if (!r.log || r.log.results === 0) return `| ${r.id} | ${outcome} | - | - | - | no usage event in its log | | | | |`;
    const l = r.log;
    const turns = `${l.results}${r.repairs + r.steers ? ` (${r.repairs} repairs, ${r.steers} steers)` : ""}`;
    const agree = l.agrees === false ? " (steps differ from the final counters)" : "";
    return `| ${r.id} | ${outcome} | ${turns} | ${l.toolSteps} | ${mins(l.durationSeconds)} | ${compactCount(l.tokens.input)} | ${compactCount(l.tokens.output)} (${compactCount(l.tokens.thinking)}) | ${compactCount(l.tokens.cacheRead)}${agree} | ${times(l.tokens.input, REPORT_TARGETS.attempt.inputTokens)} | ${times(l.tokens.output, REPORT_TARGETS.attempt.outputTokens)} |`;
  });
  return [...head, ...body].join("\n");
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/** Min, median and max of the runs that have a usage event, one line each for input and output. */
export function usageSummary(rows: readonly RunUsageRow[]): string {
  const withUsage = rows.filter((r) => r.log && r.log.results > 0).map((r) => r.log as LogUsage);
  if (withUsage.length === 0) return "No run in this folder has a usage event.";
  const line = (label: string, xs: number[]) => `${label}: ${compactCount(Math.min(...xs))} to ${compactCount(Math.max(...xs))}, median ${compactCount(median(xs))}`;
  return [
    `${withUsage.length} runs with a usage event (${rows.length - withUsage.length} without).`,
    line("Uncached input", withUsage.map((l) => l.tokens.input)),
    line("Output", withUsage.map((l) => l.tokens.output)),
    line("Tool steps", withUsage.map((l) => l.toolSteps))
  ].join("\n");
}
