/**
 * Sidebar behaviours (ADR 0048 B4, report slice 8): pinned threads, archive, Scratch last,
 * and the filter field. Pure functions, so the rules are tested apart from the component.
 */
import type { ThreadRecord, WorkspaceWithMeta } from "../types.ts";

/** Threads the sidebar shows: not archived, not an auto-run's hidden thread. */
export function sidebarThreads(threads: readonly ThreadRecord[]): ThreadRecord[] {
  return threads.filter((t) => !t.archivedAt && !t.autoRunId);
}

/** The Pinned section, in the order Luka pinned them. */
export function pinnedThreads(threads: readonly ThreadRecord[]): ThreadRecord[] {
  return sidebarThreads(threads)
    .filter((t) => t.pinnedAt)
    .sort((a, b) => (a.pinnedAt ?? "").localeCompare(b.pinnedAt ?? "") || a.id.localeCompare(b.id));
}

/** Projects in the tree: Scratch sits last (report 5.2: "▸ Scratch, projectless threads"). */
export function orderProjects<T extends Pick<WorkspaceWithMeta, "kind">>(workspaces: readonly T[]): T[] {
  return [...workspaces.filter((w) => w.kind !== "scratch"), ...workspaces.filter((w) => w.kind === "scratch")];
}

/** Folds case and accents, so "cafe" finds "Café". */
export function foldForFilter(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * The filter field: every thread whose title holds each word of the query, archived ones
 * included (archive stays searchable). Live threads first, newest first; archived after.
 */
export function filterThreads(threads: readonly ThreadRecord[], query: string): ThreadRecord[] {
  const words = foldForFilter(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hits = threads.filter((t) => {
    if (t.autoRunId) return false;
    const title = foldForFilter(t.title);
    return words.every((w) => title.includes(w));
  });
  return hits.sort(
    (a, b) =>
      Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)) ||
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.id.localeCompare(b.id)
  );
}
