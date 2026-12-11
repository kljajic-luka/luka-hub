/**
 * "What needs me, what's running" (ADR 0048 B2, report 5.2 and 5.6). One source for the
 * sidebar's Needs you and Running rows, Home, ⌘⌥A and the app badges: the hub's five-state
 * status (`threadStatuses`) plus live runs, never a status derived in the client.
 */
import type { ThreadStatusView } from "../api.ts";
import type { RunSnapshot, ThreadRecord } from "../types.ts";
import { classifySidebarRow, type SidebarRow, type SidebarSignals } from "./sidebarGroups.ts";

export interface StatusQueues {
  /** Threads waiting on Luka (a question or a plan), oldest wait first. */
  needsYou: SidebarRow[];
  /** Threads with a live run, longest-running first. */
  running: SidebarRow[];
}

function sinceMs(row: SidebarRow): number {
  return Date.parse(row.since) || 0;
}

export function statusQueues(threads: readonly ThreadRecord[], s: SidebarSignals): StatusQueues {
  const needsYou: SidebarRow[] = [];
  const running: SidebarRow[] = [];
  for (const thread of threads) {
    // Archived threads leave every list, as on the hub's badge (ADR 0048 B4).
    if (thread.autoRunId || thread.archivedAt) continue;
    const row = classifySidebarRow(thread, s);
    if (row.state === "needs-you") needsYou.push(row);
    else if (row.state === "working") running.push(row);
  }
  const oldestFirst = (a: SidebarRow, b: SidebarRow) => sinceMs(a) - sinceMs(b) || a.thread.id.localeCompare(b.thread.id);
  needsYou.sort(oldestFirst);
  running.sort(oldestFirst);
  return { needsYou, running };
}

/**
 * ⌘⌥A: the next thread that needs Luka, oldest wait first, after the one on screen.
 * Wraps around; returns null when nothing waits (or only the current thread does).
 */
export function nextNeedsYou(queue: readonly SidebarRow[], currentThreadId: string | null): ThreadRecord | null {
  if (queue.length === 0) return null;
  const at = currentThreadId ? queue.findIndex((r) => r.thread.id === currentThreadId) : -1;
  if (at === -1) return queue[0]!.thread;
  if (queue.length === 1) return null;
  return queue[(at + 1) % queue.length]!.thread;
}

/** The Needs-you count for the Dock and app icon badges ("" hides the badge). */
export function badgeLabel(count: number): string {
  if (count <= 0) return "";
  return count > 99 ? "99+" : String(count);
}

/** Convenience for callers holding the raw poll data. */
export function needsYouCount(
  threads: readonly ThreadRecord[],
  running: ReadonlyMap<string, RunSnapshot>,
  statuses: ReadonlyMap<string, ThreadStatusView>
): number {
  return statusQueues(threads, { running, statuses }).needsYou.length;
}

interface MessageHandler {
  postMessage: (message: unknown) => unknown;
}
type WebkitWindow = Window & { webkit?: { messageHandlers?: Record<string, MessageHandler | undefined> } };

/**
 * Tells the native shell the Needs-you count: the Mac app sets the Dock badge and the menu
 * bar count, the iPhone app sets the app icon badge. A browser has no bridge: a no-op.
 */
export function postNeedsYouBadge(count: number, win: Window | undefined = typeof window === "undefined" ? undefined : window): void {
  const handlers = (win as WebkitWindow | undefined)?.webkit?.messageHandlers;
  if (!handlers) return;
  for (const name of ["lukaMac", "lukaApp"]) {
    try {
      void handlers[name]?.postMessage({ cmd: "needsYou", count: Math.max(0, Math.floor(count)) });
    } catch {
      // A shell without this command ignores it.
    }
  }
}
