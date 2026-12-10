import type { ThreadRecord } from "../types.ts";

export interface ThreadNameUpdateLike {
  threadId: string;
  title: string;
  titleSource?: ThreadRecord["titleSource"];
  worktreeBranch: string | null;
}

/**
 * Applies background names from the activity poll (ADR 0038). Returns the same array
 * when nothing changed, and never overwrites a title Luka just typed in this window.
 */
export function applyThreadNameUpdates(
  threads: ThreadRecord[],
  updates: readonly ThreadNameUpdateLike[]
): ThreadRecord[] {
  if (updates.length === 0) return threads;
  const byId = new Map(updates.map((u) => [u.threadId, u]));
  let changed = false;
  const next = threads.map((t) => {
    const u = byId.get(t.id);
    if (!u) return t;
    const title = t.titleSource === "manual" ? t.title : u.title;
    const titleSource = t.titleSource === "manual" ? t.titleSource : (u.titleSource ?? t.titleSource);
    const worktreeBranch = u.worktreeBranch ?? t.worktreeBranch;
    if (title === t.title && worktreeBranch === t.worktreeBranch && titleSource === t.titleSource) return t;
    changed = true;
    return { ...t, title, titleSource, worktreeBranch };
  });
  return changed ? next : threads;
}
