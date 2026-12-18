/**
 * Status-first sidebar (ADR 0038, decision 6; rows v2 in ADR 0048 B1). Every thread row is in
 * one of the hub's five states (`threadStatuses` from `GET /api/runs/active`, ADR 0048 A5)
 * and lands in one group: Needs you, Running, Done or Earlier. The client never derives a
 * status itself: only a live run (same endpoint) beats a stored status. Everything else
 * (the live step, the question, worktree changes, proposals) is detail for the tooltip.
 */
import type { PendingReviewSummary, PlanTodoItem, RunSnapshot, ThreadRecord, ThreadWorktreeSummary } from "../types.ts";
import type { ThreadStatus, ThreadStatusView } from "../api.ts";
import { formatPendingReviewHeadline } from "./resumableThreads.ts";

export type SidebarGroupId = "needs" | "working" | "done" | "earlier";

export const SIDEBAR_GROUP_LABELS: Record<SidebarGroupId, string> = {
  needs: "Needs you",
  working: "Running",
  done: "Done",
  earlier: "Earlier"
};

const GROUP_ORDER: SidebarGroupId[] = ["needs", "working", "done", "earlier"];

/** The row's state is the thread's five-state status (report 5.2). */
export type SidebarRowState = ThreadStatus;

export const STATE_LABELS: Record<SidebarRowState, string> = {
  working: "Working",
  "needs-you": "Needs you",
  "done-unreviewed": "Done, not reviewed",
  error: "Error",
  idle: "Idle"
};

const GROUP_OF: Record<SidebarRowState, SidebarGroupId> = {
  "needs-you": "needs",
  error: "needs",
  working: "working",
  "done-unreviewed": "done",
  idle: "earlier"
};

/** Most urgent first: what a collapsed project or a badge shows. */
export const STATE_URGENCY: readonly SidebarRowState[] = ["needs-you", "error", "working", "done-unreviewed", "idle"];

export interface SidebarRow {
  thread: ThreadRecord;
  group: SidebarGroupId;
  state: SidebarRowState;
  /** Words for the state, read by screen readers and shown in tooltips. */
  stateLabel: string;
  /** Detail for the tooltip and screen readers: the live step, the question, the error. */
  line?: string;
  /** When the state began (ISO): question asked, run started, turn finished. */
  since: string;
  /** Working rows count up live from `since`. */
  live?: boolean;
  progress?: { done: number; total: number };
  agent?: string;
  diff?: { additions: number; deletions: number; partial?: boolean };
  /** The agent may read but not change files (Ask mode). */
  readOnly: boolean;
  /** A question waits for an answer (ADR 0079 decision 3): Reply stands where the age was. Not a plan. */
  reply?: true;
}

export interface SidebarGroup {
  /** A status group (`needs`, `working`, …) or a project (`project:<id>`). */
  id: string;
  label: string;
  rows: SidebarRow[];
}

export interface SidebarSignals {
  running: ReadonlyMap<string, RunSnapshot>;
  /** The hub's five-state status (ADR 0048 A5). Idle threads are left out. */
  statuses?: ReadonlyMap<string, ThreadStatusView>;
  questions?: ReadonlyMap<string, { question: string; askedAt: string }>;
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

/** The thread's state: a live run, else the hub's stored status, else idle. */
export function threadStateOf(
  threadId: string,
  running: ReadonlyMap<string, RunSnapshot> | undefined,
  statuses: ReadonlyMap<string, ThreadStatusView> | undefined
): SidebarRowState {
  if (running?.has(threadId)) return "working";
  return statuses?.get(threadId)?.status ?? "idle";
}

function worktreeLine(wt: ThreadWorktreeSummary | undefined, updatedAt: string, now: number): string | undefined {
  if (!wt) return undefined;
  if (wt.changedCount > 0) return `Changes to commit · ${wt.changedCount} ${wt.changedCount === 1 ? "file" : "files"}`;
  const updatedMs = Date.parse(updatedAt);
  if (wt.aheadCommits > 0 && Number.isFinite(updatedMs) && now - updatedMs <= READY_TO_MERGE_WINDOW_MS) {
    return `Ready to merge · ${wt.aheadCommits} ${wt.aheadCommits === 1 ? "commit" : "commits"}`;
  }
  return undefined;
}

export function classifySidebarRow(thread: ThreadRecord, s: SidebarSignals): SidebarRow {
  const id = thread.id;
  const now = s.now ?? Date.now();
  const readOnly = thread.mode === "ask";
  const run = s.running.get(id);
  const status = s.statuses?.get(id);
  const state = threadStateOf(id, s.running, s.statuses);
  const base = { thread, readOnly, state, group: GROUP_OF[state], stateLabel: STATE_LABELS[state] };
  const wt = s.worktrees?.get(id);
  const diff =
    wt && wt.changedCount > 0 && (wt.totalAdditions > 0 || wt.totalDeletions > 0)
      ? { additions: wt.totalAdditions, deletions: wt.totalDeletions, ...(wt.partial ? { partial: true } : {}) }
      : undefined;
  const reviews = s.reviews?.get(id);
  const extras = [worktreeLine(wt, thread.updatedAt, now), reviews?.length ? formatPendingReviewHeadline(reviews) : undefined].filter(
    (x): x is string => Boolean(x)
  );
  const withExtras = (line: string | undefined) => [line, ...extras].filter(Boolean).join(" · ") || undefined;

  switch (state) {
    case "working": {
      const progress = planProgress(run?.todos);
      return {
        ...base,
        line: run ? liveStepLine(run) : "Working",
        since: run?.startedAt ?? status?.since ?? thread.updatedAt,
        live: true,
        ...(progress ? { progress } : {}),
        ...(run?.agent ? { agent: run.agent } : {})
      };
    }
    case "needs-you": {
      const q = s.questions?.get(id);
      const line =
        status?.reason === "plan"
          ? "Plan waiting for your approval"
          : q?.question
            ? `Asks: ${clean(q.question)}`
            : "Asks you a question";
      const reply = status?.reason !== "plan" && (status?.reason === "question" || Boolean(q));
      return { ...base, line, since: status?.since ?? q?.askedAt ?? thread.updatedAt, ...(reply ? { reply: true as const } : {}) };
    }
    case "error":
      return { ...base, line: withExtras(clean(status?.reason) || "The run failed"), since: status?.since ?? thread.updatedAt };
    case "done-unreviewed":
      return {
        ...base,
        line: withExtras("Finished, not opened yet"),
        since: status?.since ?? thread.updatedAt,
        ...(diff ? { diff } : {})
      };
    default:
      return { ...base, line: withExtras(undefined), since: thread.updatedAt, ...(diff ? { diff } : {}) };
  }
}

/** Counts of every state across threads (Needs you, Running, badges). */
export function countStates(threads: readonly ThreadRecord[], s: Pick<SidebarSignals, "running" | "statuses">): Record<SidebarRowState, number> {
  const out: Record<SidebarRowState, number> = { working: 0, "needs-you": 0, "done-unreviewed": 0, error: 0, idle: 0 };
  for (const t of threads) {
    if (t.autoRunId) continue;
    out[threadStateOf(t.id, s.running, s.statuses)] += 1;
  }
  return out;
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
  groupOf: Record<string, string>;
  groups: Array<{ id: string; label: string }>;
}

export function placementOf(groups: readonly SidebarGroup[]): SidebarPlacement {
  const order: string[] = [];
  const groupOf: Record<string, string> = {};
  for (const g of groups) {
    for (const r of g.rows) {
      order.push(r.thread.id);
      groupOf[r.thread.id] = g.id;
    }
  }
  return { order, groupOf, groups: groups.map((g) => ({ id: g.id, label: g.label })) };
}

/**
 * While Luka points at the list, rows keep their place: a row stays in the group and
 * position it had (its contents still update live), new rows go to the end of their
 * group, and rows that are gone leave. The real order returns when the pointer leaves.
 */
export function holdSidebarPlacement(held: SidebarPlacement, next: readonly SidebarGroup[]): SidebarGroup[] {
  const rows = new Map<string, SidebarRow>();
  for (const g of next) for (const r of g.rows) rows.set(r.thread.id, r);
  const labels = new Map<string, string>();
  for (const g of held.groups) labels.set(g.id, g.label);
  for (const g of next) labels.set(g.id, g.label);
  const order = [...held.groups.map((g) => g.id), ...next.map((g) => g.id).filter((id) => !held.groups.some((h) => h.id === id))];
  const buckets = new Map<string, SidebarRow[]>(order.map((id) => [id, []]));
  const placed = new Set<string>();
  for (const id of held.order) {
    const row = rows.get(id);
    const group = held.groupOf[id];
    if (!row || !group) continue;
    buckets.get(group)!.push(row);
    placed.add(id);
  }
  for (const g of next) {
    for (const r of g.rows) {
      if (!placed.has(r.thread.id)) buckets.get(g.id)!.push(r);
    }
  }
  return order.filter((id) => buckets.get(id)!.length > 0).map((id) => ({ id, label: labels.get(id) ?? id, rows: buckets.get(id)! }));
}

/** Newest first, for a project's own thread list. */
export function sortByRecent(rows: SidebarRow[]): SidebarRow[] {
  return rows.sort(byRecent);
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
  if (id === "codex") return { short: "CX", name: "Codex" };
  if (id === "grok" || id === "grok-model") return { short: "GK", name: "Grok" };
  return { short: agent.slice(0, 2).toUpperCase(), name: agent };
}
