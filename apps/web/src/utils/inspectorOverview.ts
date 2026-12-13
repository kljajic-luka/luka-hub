/**
 * The Session overview's four headlines (ADR 0048 D2, report 5.4): Changes, Files, Context and
 * Health. Pure functions over data the app already has, so each line is testable.
 */
import type { AgentTelemetry, ChangesPublication, PersonalToolsSnapshot } from "../types.ts";
import type { ScopeSelection } from "./changesReview.ts";
import { isPartial, totalsText } from "./reviewRows.ts";

export interface ChangesSummary {
  additions: number;
  deletions: number;
  files: number;
  /** Files in the saved Last turn comparison. */
  inLastTurn: number;
  /** Commits on the thread's branch that main doesn't have yet. */
  aheadCommits: number;
  /** "+120 −34", or null when nothing is changed. */
  counts: string | null;
  /** Some files were not read, so the counts leave them out. */
  partial: boolean;
  /** "This thread · 6 files · 2 in last turn", "Uncommitted · No changes · 3 commits to merge". */
  line: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The Changes card and badge read the selected comparison, so both say what opens on a click.
 * Null while the first publication loads. Staging and commits to merge stay separate facts.
 */
export function changesSummary(selected: ScopeSelection | null, changes: ChangesPublication | null): ChangesSummary | null {
  if (selected?.status === "loading") return null;
  const u = changes?.uncommitted;
  const files = selected?.view?.files.length ?? 0;
  const additions = selected?.view?.totalAdditions ?? 0;
  const deletions = selected?.view?.totalDeletions ?? 0;
  const inLastTurn = selected?.scope !== "last" && changes?.last?.state === "ready" ? changes.last.view?.files.length ?? 0 : 0;
  const aheadCommits = u?.isWorktree ? changes?.aheadCommits ?? 0 : 0;
  const staged = selected?.scope === "uncommitted" ? u?.staged.length ?? 0 : 0;
  const parts = selected && changes?.threadId ? [selected.label] : [];
  if (selected?.status === "stale") parts.push("Stale");
  if (selected?.status === "held") parts.push("Base changed");
  if (selected?.status === "unavailable") parts.push("Unavailable");
  else if (files || selected?.status !== "held") parts.push(files ? plural(files, "file") : staged ? "No net changes" : "No changes");
  else if (selected.preview) parts.push(`${plural(selected.preview.files.length, "file")} in preview`);
  if (staged) parts.push(`${staged} staged`);
  if (inLastTurn) parts.push(`${inLastTurn} in last turn`);
  if (aheadCommits) parts.push(`${plural(aheadCommits, "commit")} to merge`);
  return { additions, deletions, files, inLastTurn, aheadCommits, partial: isPartial(selected?.view?.files ?? []),
    counts: files ? totalsText(selected!.view!.files, additions, deletions) : null, line: parts.join(" · ") };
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
