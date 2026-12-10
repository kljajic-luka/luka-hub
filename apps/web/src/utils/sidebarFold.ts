/**
 * Which sidebar status groups Luka has folded (Needs you, Working, Done, Earlier).
 * Kept in localStorage so the choice survives reloads and applies in every project.
 */
import type { SidebarGroupId } from "./sidebarGroups.ts";

export const SIDEBAR_FOLDED_KEY = "luka_hub_sidebar_folded_groups";

const GROUP_IDS: readonly SidebarGroupId[] = ["needs", "working", "done", "earlier"];

export type FoldStorage = Pick<Storage, "getItem" | "setItem">;

function storageOrNull(storage?: FoldStorage | null): FoldStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readFoldedGroups(storage?: FoldStorage | null): Set<SidebarGroupId> {
  const store = storageOrNull(storage);
  if (!store) return new Set();
  try {
    const parsed: unknown = JSON.parse(store.getItem(SIDEBAR_FOLDED_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is SidebarGroupId => GROUP_IDS.includes(id as SidebarGroupId)));
  } catch {
    return new Set();
  }
}

export function writeFoldedGroups(folded: Set<SidebarGroupId>, storage?: FoldStorage | null): void {
  const store = storageOrNull(storage);
  if (!store) return;
  try {
    store.setItem(SIDEBAR_FOLDED_KEY, JSON.stringify(GROUP_IDS.filter((id) => folded.has(id))));
  } catch {
    // Private mode or a full quota: folding still works for this visit.
  }
}

export function toggleFolded(folded: Set<SidebarGroupId>, id: SidebarGroupId): Set<SidebarGroupId> {
  const next = new Set(folded);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
