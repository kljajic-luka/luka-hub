/**
 * The calm sidebar's rules (ADR 0066 decisions 1 and 3, slice 11). Pure: no DOM, no timers.
 *
 * One row per thread, always under its project. Needs you, Running and Pinned are no longer
 * lists of their own, so no thread shows twice. A row that needs attention is never folded
 * behind "Show N older", and a closed project shows what its most urgent thread is doing.
 */
import type { ThreadRecord, WorkspaceWithMeta } from "../types.ts";
import {
  classifySidebarRow,
  formatElapsed,
  formatShortAge,
  sortByRecent,
  STATE_URGENCY,
  type SidebarRow,
  type SidebarRowState,
  type SidebarSignals
} from "./sidebarGroups.ts";
import { orderProjects, sidebarThreads } from "./sidebarSections.ts";

export interface CalmProject {
  workspace: WorkspaceWithMeta;
  /** Pinned threads first, in pin order; then what needs attention, most urgent first; then the rest, newest first. Each thread once. */
  rows: SidebarRow[];
  /** The most urgent state among its threads: what the closed project shows. */
  state: SidebarRowState;
  /** A thread in it failed. A closed project says so even when another thread is more urgent. */
  failed: boolean;
}

const pinOrder = (a: ThreadRecord, b: ThreadRecord) => (a.pinnedAt ?? "").localeCompare(b.pinnedAt ?? "") || a.id.localeCompare(b.id);

export function calmProjects(
  workspaces: readonly WorkspaceWithMeta[],
  threads: readonly ThreadRecord[],
  signals: SidebarSignals
): CalmProject[] {
  const byProject = new Map<string, ThreadRecord[]>();
  const seen = new Set<string>();
  for (const thread of sidebarThreads(threads)) {
    // The hub can send a thread twice while a move is in flight: the first copy wins.
    if (seen.has(thread.id)) continue;
    seen.add(thread.id);
    const list = byProject.get(thread.workspaceId) ?? [];
    list.push(thread);
    byProject.set(thread.workspaceId, list);
  }
  return orderProjects(workspaces).map((workspace) => {
    const own = byProject.get(workspace.id) ?? [];
    const pinned = own.filter((t) => t.pinnedAt).sort(pinOrder).map((t) => classifySidebarRow(t, signals));
    const loose = sortByRecent(own.filter((t) => !t.pinnedAt).map((t) => classifySidebarRow(t, signals)));
    // A stable sort: recency holds inside each state.
    const rest = STATE_URGENCY.flatMap((state) => loose.filter((row) => row.state === state));
    const rows = [...pinned, ...rest];
    const state = STATE_URGENCY.find((s) => rows.some((r) => r.state === s)) ?? "idle";
    return { workspace, rows, state, failed: rows.some((r) => r.state === "error") };
  });
}

/**
 * The projects the calm sidebar lists (ADR 0066 decision 1: nine controls on the sample).
 * A repo is always listed. Global Brain and Scratch are listed once they hold a thread, or
 * while one of them is the open project; empty, they stay in ⌘K and the Go menu.
 */
export function listedCalmProjects(projects: readonly CalmProject[], openProjectId: string | null): CalmProject[] {
  return projects.filter((p) => p.workspace.kind === "repo" || p.rows.length > 0 || p.workspace.id === openProjectId);
}

/**
 * A project's rows before "Show N older": the first `limit`, plus every row further down that
 * is pinned, open, or in any state but idle. Order is kept.
 */
export function visibleCalmRows(
  rows: readonly SidebarRow[],
  limit: number,
  activeThreadId: string | null
): { visible: SidebarRow[]; hidden: number } {
  const visible = rows.filter((row, i) => i < limit || row.state !== "idle" || Boolean(row.thread.pinnedAt) || row.thread.id === activeThreadId);
  return { visible, hidden: rows.length - visible.length };
}

/** The state in words, for the row's accessible name. On screen the pose carries it. */
export const CALM_STATE_WORD: Record<SidebarRowState, string> = {
  working: "Working",
  "needs-you": "Needs you",
  "done-unreviewed": "Done",
  error: "Failed",
  idle: ""
};

/** The row's trailing text: a running clock, or how long ago the row's state began. */
export function calmRowMeta(row: SidebarRow, now: number): string {
  return row.state === "working" ? formatElapsed(row.since, now) : formatShortAge(row.since, now);
}

/**
 * What a folded project shows: its most urgent state, and a failure that a more urgent thread
 * would hide (slice 11's stop condition). Nothing when every thread rests.
 */
export function calmProjectStates(state: SidebarRowState, failed: boolean): SidebarRowState[] {
  if (state === "idle") return [];
  return failed && state !== "error" ? [state, "error"] : [state];
}
