/**
 * What the hub really saw of a CI wait (ADR 0078). The server reads it, the thread shows it. It is
 * display evidence only: merging keeps its own check of the head commit.
 */
export type CiState = "queued" | "running" | "passed" | "skipped" | "cancelled" | "superseded" | "failed" | "unknown";

export interface CiCheck {
  /** GitHub's own ids (`job` or `job:step`), so the same check keeps its place between reads. */
  id: string;
  label: string;
  state: CiState;
}

export interface CiEvidence {
  /** The tool call that waits. */
  toolId: string;
  /** Counts up within one wait. An older read that arrives late is dropped. */
  seq: number;
  /** Repo, commit, workflow runs and attempts these checks belong to. Absent: nothing verified. */
  key?: string;
  state: CiState;
  checks: CiCheck[];
  /** Last successful read (ms), for the update age. */
  observedAt: number;
  /** The wait is over; nothing will read again. */
  ended?: boolean;
}

export interface CiWait {
  repo?: string;
  pr?: number;
  runId?: number;
  /** The command changes folder first, so the turn's own folder says nothing about the repo. */
  elsewhere?: boolean;
}

export const MAX_CI_CHECKS = 24;

/** The command waits for CI, and which PR or run it names. Anything else is an ordinary command. */
export function ciWait(command: string | undefined): CiWait | undefined {
  if (!command || command.length > 4000) return;
  const elsewhere = /(?:^|[\s;&|(])(?:cd|pushd)\s/.test(command);
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().replace(/^(?:\w+=\S*\s+)*/, "");
    const call = /^gh (pr checks|run watch|event listen)\b(.*)$/.exec(words);
    if (!call) continue;
    const [, verb, rest = ""] = call;
    const url = /github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull\/(\d+)|actions\/runs\/(\d+))/.exec(rest);
    const repo = /(?:^|\s)(?:-R|--repo)[ =](?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)(?:\s|$)/.exec(rest)?.[1] ?? url?.[1];
    const number = Number(/^\s+(\d+)(?:\s|$)/.exec(rest)?.[1] ?? (verb === "run watch" ? url?.[3] : url?.[2]) ?? NaN);
    const found = { ...(repo ? { repo } : {}), ...(elsewhere && !repo ? { elsewhere } : {}) };
    if (verb === "pr checks" && /\s--watch\b/.test(rest)) return { ...found, ...(number ? { pr: number } : {}) };
    if (verb === "run watch") return { ...found, ...(number ? { runId: number } : {}) };
    if (verb === "event listen" && url?.[2]) return { ...found, pr: number };
  }
}

/** One line of plain text. Job and step names come from a workflow file, so they are bounded. */
export function ciLabel(value: unknown): string {
  const line = typeof value === "string" ? value.replace(/[\p{C}\p{Z}]+/gu, " ").trim() : "";
  return line.length > 40 ? `${line.slice(0, 39).trimEnd()}…` : line || "Check";
}

/** GitHub's status and conclusion. Only a real success is "passed"; a skip never is. */
export function ciState(status: unknown, conclusion: unknown): CiState {
  if (status === "queued" || status === "pending" || status === "waiting" || status === "requested") return "queued";
  if (status === "in_progress") return "running";
  if (status !== "completed") return "unknown";
  switch (conclusion) {
    case "success": return "passed";
    case "skipped":
    case "neutral": return "skipped";
    case "cancelled": return "cancelled";
    case "stale": return "superseded";
    case "failure":
    case "timed_out":
    case "startup_failure":
    case "action_required": return "failed";
    default: return "unknown";
  }
}

/** The state of several runs at once: the worst news first, "passed" only when nothing is open. */
export function combineCi(states: readonly CiState[]): CiState {
  const has = (state: CiState) => states.includes(state);
  if (has("failed")) return "failed";
  if (has("running")) return "running";
  if (has("queued")) return has("passed") ? "running" : "queued";
  for (const state of ["unknown", "cancelled", "superseded", "passed", "skipped"] as const) if (has(state)) return state;
  return "unknown";
}

/** The newer read wins. A late answer of the same wait, or of one already over, changes nothing. */
export function acceptCi(previous: CiEvidence | undefined, next: CiEvidence): CiEvidence {
  return previous && previous.toolId === next.toolId && next.seq <= previous.seq ? previous : next;
}

const STATES: readonly string[] = ["queued", "running", "passed", "skipped", "cancelled", "superseded", "failed", "unknown"];
const isState = (value: unknown): value is CiState => typeof value === "string" && STATES.includes(value);

/** Evidence from the stream or a saved message, bounded again before anything shows it. */
export function parseCi(raw: unknown): CiEvidence | undefined {
  if (!raw || typeof raw !== "object") return;
  const ci = raw as Partial<Record<keyof CiEvidence, unknown>>;
  if (typeof ci.toolId !== "string" || typeof ci.seq !== "number" || typeof ci.observedAt !== "number" || !isState(ci.state)) return;
  const checks = (Array.isArray(ci.checks) ? ci.checks : []).slice(0, MAX_CI_CHECKS).flatMap((check: Partial<CiCheck> | null) =>
    check && typeof check.id === "string" && isState(check.state) ? [{ id: check.id, label: ciLabel(check.label), state: check.state }] : []);
  return {
    toolId: ci.toolId, seq: ci.seq, observedAt: ci.observedAt, state: ci.state, checks,
    ...(typeof ci.key === "string" ? { key: ci.key } : {}),
    ...(ci.ended === true ? { ended: true } : {})
  };
}

/** The one line for a CI wait and its quieter second line. Says only what was observed. */
export function ciPhrase(ci: CiEvidence): { action: string; note: string } {
  const of = (state: CiState) => ci.checks.filter((check) => check.state === state);
  const passed = of("passed").length;
  const skipped = of("skipped").length;
  const named = (state: CiState, word: string) => {
    const found = of(state);
    return found.length === 1 ? `CI · ${found[0]!.label} ${word}` : found.length ? `CI · ${found.length} checks ${word}` : `CI ${word}`;
  };
  const note = ci.checks.length
    ? [passed ? `${passed} passed` : "", skipped ? `${skipped} skipped` : ""].filter(Boolean).join(" · ")
    : ci.state === "passed" ? "" : "No step details";
  switch (ci.state) {
    case "failed": return { action: named("failed", "failed"), note };
    case "passed": return { action: "CI passed", note };
    case "skipped": return { action: "CI skipped", note };
    case "cancelled": return { action: "CI cancelled", note };
    case "superseded": return { action: "CI superseded by a newer commit", note };
    case "queued": return { action: ci.ended ? "CI still queued" : "CI queued", note };
    case "running": return ci.ended ? { action: "CI not finished", note } : { action: named("running", "running"), note };
    default: return { action: ci.ended ? "CI result unknown" : "Waiting for CI", note };
  }
}
