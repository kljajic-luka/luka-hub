/**
 * Status-first sidebar (ADR 0038, decision 6). Every thread row lands in one group:
 * Needs you, Working, Done or Earlier. Rows carry only real data: the run's live step
 * and plan, the open question, the unseen result, the worktree's changes.
 */
import type { PendingReviewSummary, PlanTodoItem, RunSnapshot, ThreadRecord, ThreadWorktreeSummary } from "../types.ts";
import type { ThreadStatusView } from "../api.ts";
import { formatPendingReviewHeadline } from "./resumableThreads.ts";

export type SidebarGroupId = "needs" | "working" | "done" | "earlier";

export const SIDEBAR_GROUP_LABELS: Record<SidebarGroupId, string> = {
  needs: "Needs you",
  working: "Working",
  done: "Done",
  earlier: "Earlier"
};

const GROUP_ORDER: SidebarGroupId[] = ["needs", "working", "done", "earlier"];

export type SidebarRowState = "asks" | "stopped" | "review" | "working" | "finished" | "changes" | "ready" | "idle";

export interface SidebarRow {
  thread: ThreadRecord;
  group: SidebarGroupId;
  state: SidebarRowState;
  /** Words for the state, read by screen readers and shown in tooltips. */
  stateLabel: string;
  /** Second line; absent for Earlier rows. */
  line?: string;
  /** When the state began (ISO): question asked, run started, turn finished. */
  since: string;
  /** Working rows count up live from `since`. */
  live?: boolean;
  progress?: { done: number; total: number };
  agent?: string;
  diff?: { additions: number; deletions: number };
  /** The agent may read but not change files (Ask mode). */
  readOnly: boolean;
}

export interface SidebarGroup {
  id: SidebarGroupId;
  label: string;
  rows: SidebarRow[];
}

export interface SidebarSignals {
  running: ReadonlyMap<string, RunSnapshot>;
  needsYou: ReadonlySet<string>;
  /** The hub's five-state status (ADR 0048 A5); it wins over the older client-side signals. */
  statuses?: ReadonlyMap<string, ThreadStatusView>;
  questions?: ReadonlyMap<string, { question: string; askedAt: string }>;
  unseen?: ReadonlyMap<string, { kind: "review" | "stopped"; headline: string; finishedAt?: string }>;
  unreadDone?: ReadonlySet<string>;
  reviews?: ReadonlyMap<string, readonly PendingReviewSummary[]>;
  worktrees?: ReadonlyMap<string, ThreadWorktreeSummary>;
  now?: number;
  /** Earlier rows beyond this many are left out (Home shows recent threads only). */
  earlierLimit?: number;
}

/** A branch with commits but no recent activity is probably merged already (squash merges keep it "ahead"). */
export const READY_TO_MERGE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

export function planProgress(todos: readonly PlanTodoItem[] | undefined): { done: number; total: number } | undefined {
  if (!todos || todos.length === 0) return undefined;
  return { done: todos.filter((t) => t.status === "completed").length, total: todos.length };
}

function clean(text: string | undefined | null): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

export function liveStepLine(run: RunSnapshot): string {
  const inProgress = run.todos?.find((t) => t.status === "in_progress");
  return (
    clean(run.latestNarration?.text) ||
    clean(inProgress?.activeForm || inProgress?.content) ||
    clean(run.latestStep?.title) ||
    "Starting"
  );
}

export function classifySidebarRow(thread: ThreadRecord, s: SidebarSignals): SidebarRow {
  const id = thread.id;
  const now = s.now ?? Date.now();
  const readOnly = thread.mode === "ask";
  const base = { thread, readOnly };
  const run = s.running.get(id);
  if (run) {
    const progress = planProgress(run.todos);
    return {
      ...base,
      group: "working",
      state: "working",
      stateLabel: "Working",
      line: liveStepLine(run),
      since: run.startedAt,
      live: true,
      ...(progress ? { progress } : {}),
      agent: run.agent
    };
  }
  const status = s.statuses?.get(id);
  if (status?.status === "needs-you" && status.reason === "plan" && !s.needsYou.has(id)) {
    return {
      ...base,
      group: "needs",
      state: "asks",
      stateLabel: "Needs you",
      line: "Plan waiting for your approval",
      since: status.since
    };
  }
  if (status?.status === "error") {
    return {
      ...base,
      group: "needs",
      state: "stopped",
      stateLabel: "Error",
      line: clean(status.reason) || "The run failed",
      since: status.since
    };
  }
  if (s.needsYou.has(id) || status?.status === "needs-you") {
    const q = s.questions?.get(id);
    return {
      ...base,
      group: "needs",
      state: "asks",
      stateLabel: "Needs you",
      line: q?.question ? `Asks: ${clean(q.question)}` : "Asks you a question",
      since: q?.askedAt ?? thread.updatedAt
    };
  }
  const unseen = s.unseen?.get(id);
  if (unseen?.kind === "stopped") {
    return {
      ...base,
      group: "needs",
      state: "stopped",
      stateLabel: "Stopped",
      line: clean(unseen.headline) || "Stopped before finishing",
      since: unseen.finishedAt ?? thread.updatedAt
    };
  }
  const reviews = s.reviews?.get(id);
  if (reviews && reviews.length > 0) {
    return {
      ...base,
      group: "needs",
      state: "review",
      stateLabel: "To review",
      line: formatPendingReviewHeadline(reviews),
      since: reviews[0]!.createdAt ?? thread.updatedAt
    };
  }
  const wt = s.worktrees?.get(id);
  const diff =
    wt && wt.changedCount > 0 && (wt.totalAdditions > 0 || wt.totalDeletions > 0)
      ? { additions: wt.totalAdditions, deletions: wt.totalDeletions }
      : undefined;
  if (unseen?.kind === "review" || s.unreadDone?.has(id) || status?.status === "done-unreviewed") {
    return {
      ...base,
      group: "done",
      state: "finished",
      stateLabel: "Done",
      line: clean(unseen?.headline) || "Not opened yet",
      since: unseen?.finishedAt ?? (status?.status === "done-unreviewed" ? status.since : thread.updatedAt),
      ...(diff ? { diff } : {})
    };
  }
  if (wt && wt.changedCount > 0) {
    const files = `${wt.changedCount} ${wt.changedCount === 1 ? "file" : "files"}`;
    return {
      ...base,
      group: "done",
      state: "changes",
      stateLabel: "Done",
      line: `Changes to commit · ${files}`,
      since: thread.updatedAt,
      ...(diff ? { diff } : {})
    };
  }
  const updatedMs = Date.parse(thread.updatedAt);
  if (wt && wt.aheadCommits > 0 && Number.isFinite(updatedMs) && now - updatedMs <= READY_TO_MERGE_WINDOW_MS) {
    return {
      ...base,
      group: "done",
      state: "ready",
      stateLabel: "Done",
      line: `Ready to merge · ${wt.aheadCommits} ${wt.aheadCommits === 1 ? "commit" : "commits"}`,
      since: thread.updatedAt
    };
  }
  return { ...base, group: "earlier", state: "idle", stateLabel: "Earlier", since: thread.updatedAt };
}

function byRecent(a: SidebarRow, b: SidebarRow): number {
  return (Date.parse(b.since) || 0) - (Date.parse(a.since) || 0) || b.thread.updatedAt.localeCompare(a.thread.updatedAt);
}

/** Groups in a fixed order, newest first inside each, empty groups left out. */
export function buildSidebarGroups(threads: readonly ThreadRecord[], s: SidebarSignals): SidebarGroup[] {
  const buckets: Record<SidebarGroupId, SidebarRow[]> = { needs: [], working: [], done: [], earlier: [] };
  for (const thread of threads) {
    if (thread.autoRunId) continue;
    const row = classifySidebarRow(thread, s);
    buckets[row.group].push(row);
  }
  for (const id of GROUP_ORDER) buckets[id].sort(byRecent);
  if (s.earlierLimit !== undefined) buckets.earlier = buckets.earlier.slice(0, s.earlierLimit);
  return GROUP_ORDER.filter((id) => buckets[id].length > 0).map((id) => ({
    id,
    label: SIDEBAR_GROUP_LABELS[id],
    rows: buckets[id]
  }));
}

/** Where each row sat when the pointer or keyboard focus entered the list. */
export interface SidebarPlacement {
  order: string[];
  groupOf: Record<string, SidebarGroupId>;
}

export function placementOf(groups: readonly SidebarGroup[]): SidebarPlacement {
  const order: string[] = [];
  const groupOf: Record<string, SidebarGroupId> = {};
  for (const g of groups) {
    for (const r of g.rows) {
      order.push(r.thread.id);
      groupOf[r.thread.id] = g.id;
    }
  }
  return { order, groupOf };
}

/**
 * While Luka points at the list, rows keep their place: a row stays in the group and
 * position it had (its contents still update live), new rows go to the end of their
 * group, and rows that are gone leave. The real order returns when the pointer leaves.
 */
export function holdSidebarPlacement(held: SidebarPlacement, next: readonly SidebarGroup[]): SidebarGroup[] {
  const rows = new Map<string, SidebarRow>();
  for (const g of next) for (const r of g.rows) rows.set(r.thread.id, r);
  const buckets: Record<SidebarGroupId, SidebarRow[]> = { needs: [], working: [], done: [], earlier: [] };
  const placed = new Set<string>();
  for (const id of held.order) {
    const row = rows.get(id);
    const group = held.groupOf[id];
    if (!row || !group) continue;
    buckets[group].push(row);
    placed.add(id);
  }
  for (const g of next) {
    for (const r of g.rows) {
      if (!placed.has(r.thread.id)) buckets[g.id].push(r);
    }
  }
  return GROUP_ORDER.filter((id) => buckets[id].length > 0).map((id) => ({
    id,
    label: SIDEBAR_GROUP_LABELS[id],
    rows: buckets[id]
  }));
}

/** "2m", "1h", "3d"; under a minute "now". */
export function formatShortAge(iso: string, now = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts) || ts < 86_400_000) return "";
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return "now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)}h`;
  if (sec < 86_400 * 30) return `${Math.floor(sec / 86_400)}d`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "42s", "1m 42s", "1h 05m". */
export function formatElapsed(iso: string, now = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${sec % 60}s`;
  return `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`;
}

/** Two-letter agent mark for tight rows. */
export function agentShortName(agent: string | undefined): { short: string; name: string } | undefined {
  if (!agent) return undefined;
  const id = agent.toLowerCase();
  if (id === "antigravity") return { short: "AG", name: "Antigravity" };
  if (id === "claude") return { short: "CL", name: "Claude Code" };
  if (id === "grok" || id === "grok-model") return { short: "GK", name: "Grok" };
  return { short: agent.slice(0, 2).toUpperCase(), name: agent };
}
