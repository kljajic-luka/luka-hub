/**
 * The Session overview's four headlines (ADR 0048 D2, report 5.4): Changes, Files, Context and
 * Health. Pure functions over data the app already has, so each line is testable.
 */
import type { AgentTelemetry, FileChangeSummary, GitStatusResult, PersonalToolsSnapshot, ThreadMessage } from "../types.ts";

/** Files the latest finished agent turn changed (its `changedFiles`), newest turn only. */
export function lastTurnChangedFiles(messages: readonly ThreadMessage[]): FileChangeSummary[] {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.role !== "assistant" || m.metadata?.pending) continue;
    return m.metadata?.changedFiles ?? [];
  }
  return [];
}

export interface ChangesSummary {
  additions: number;
  deletions: number;
  files: number;
  /** Changed files that the latest turn touched. */
  inLastTurn: number;
  /** Commits on the thread's branch that main doesn't have yet. */
  aheadCommits: number;
  /** "+120 −34", or null when nothing is changed. */
  counts: string | null;
  /** "6 files · 2 in last turn", "Clean · 3 commits to merge", "No changes". */
  line: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Only net rows contribute to totals. Staging stays separate.
 */
export function changesSummary(
  status: GitStatusResult | null,
  lastTurn: readonly FileChangeSummary[] = [],
  error?: string
): ChangesSummary {
  const files = status?.files ?? [];
  const additions = files.reduce((a, f) => a + (f.additions ?? 0), 0);
  const deletions = files.reduce((a, f) => a + (f.deletions ?? 0), 0);
  const touched = new Set(lastTurn.map((f) => f.path));
  const inLastTurn = files.filter((f) => touched.has(f.path)).length;
  const aheadCommits = status?.isWorktree ? (status.aheadCommits ?? 0) : 0;
  const staged = status && "staged" in status && Array.isArray(status.staged) ? status.staged.length : 0;
  if (files.length === 0) {
    return {
      additions: 0,
      deletions: 0,
      files: 0,
      inLastTurn: 0,
      aheadCommits,
      counts: null,
      line: error ? (status ? "Stale · Retry" : "Unavailable · Retry") : staged ? `No net changes · ${staged} staged` : aheadCommits > 0 ? `Clean · ${plural(aheadCommits, "commit")} to merge` : "No changes"
    };
  }
  const parts = [plural(files.length, "file")];
  if (error) parts.unshift("Stale");
  if (staged) parts.push(`${staged} staged`);
  if (inLastTurn > 0) parts.push(`${inLastTurn} in last turn`);
  if (aheadCommits > 0) parts.push(`${plural(aheadCommits, "commit")} to merge`);
  return {
    additions,
    deletions,
    files: files.length,
    inLastTurn,
    aheadCommits,
    counts: `+${additions} −${deletions}`,
    line: parts.join(" · ")
  };
}

export function formatTokenCount(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 1_000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

export interface ContextSummary {
  /** 0–100, or null when the thread has no usage yet. */
  percent: number | null;
  line: string;
}

/** "84K of 200K · 3 memory files"; the % matches the composer's context ring. */
export function contextSummary(input: {
  usedTokens: number | null;
  windowTokens: number | null;
  fraction: number;
  memoryFiles: number;
}): ContextSummary {
  const files = input.memoryFiles > 0 ? plural(input.memoryFiles, "memory file") : null;
  if (!input.usedTokens || input.usedTokens <= 0) {
    return { percent: null, line: ["Nothing loaded yet", files].filter(Boolean).join(" · ") };
  }
  const percent = Math.round(Math.min(1, Math.max(0, input.fraction)) * 100);
  const used = input.windowTokens
    ? `${formatTokenCount(input.usedTokens)} of ${formatTokenCount(input.windowTokens)}`
    : `${formatTokenCount(input.usedTokens)} tokens`;
  return { percent, line: [used, files].filter(Boolean).join(" · ") };
}

export type HealthTone = "ok" | "warn" | "error";

export interface HealthSummary {
  tone: HealthTone;
  /** One line: "All OK · 2 agents running", or the first problem in plain words. */
  line: string;
  problems: { tone: Exclude<HealthTone, "ok">; text: string }[];
}

/**
 * Health is quiet when everything works (report 5.4): accounts and limits appear only when an
 * agent this thread uses is unavailable, a limit is active, the context is over 80% or a run
 * failed. Agents the thread doesn't use don't count as problems.
 */
export function healthSummary(input: {
  agents: readonly AgentTelemetry[];
  tools?: PersonalToolsSnapshot | null;
  activeAgentId?: string | null;
  runningCount: number;
  threadError?: string | null;
  contextPercent?: number | null;
  now?: number;
}): HealthSummary {
  const now = input.now ?? Date.now();
  const problems: HealthSummary["problems"] = [];
  if (input.threadError) problems.push({ tone: "error", text: `Last run failed: ${input.threadError}` });
  if (input.tools?.gh.status === "blocked") problems.push({ tone: "error", text: `${input.tools.gh.name}: ${input.tools.gh.detail || "blocked"}` });
  // Guard alarms count for every agent, used here or not: they change how the hub signs in.
  for (const a of input.agents) {
    for (const alert of a.alerts ?? []) problems.push({ tone: alert.level, text: `${alert.title}. ${alert.line}` });
  }
  const active = input.agents.find((a) => a.id === input.activeAgentId);
  if (active && !active.available) {
    problems.push({ tone: "warn", text: `${active.displayName} is unavailable${active.unavailableReason ? `: ${active.unavailableReason}` : ""}` });
  }
  for (const a of input.agents) {
    const until = a.lastCooldownUntil ? Date.parse(a.lastCooldownUntil) : NaN;
    if (a.lastStatus === "rate_limited" && Number.isFinite(until) && until > now) {
      const at = new Date(until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      problems.push({ tone: "warn", text: `${a.displayName} is rate-limited until ${at}` });
    }
  }
  if ((input.contextPercent ?? 0) >= 80) problems.push({ tone: "warn", text: `Context is ${input.contextPercent}% full` });

  if (problems.length > 0) {
    const tone: HealthTone = problems.some((p) => p.tone === "error") ? "error" : "warn";
    const first = problems.find((p) => p.tone === tone)!;
    return { tone, line: first.text, problems };
  }
  const running = input.runningCount > 0 ? ` · ${plural(input.runningCount, "agent")} running` : "";
  return { tone: "ok", line: `All OK${running}`, problems };
}
