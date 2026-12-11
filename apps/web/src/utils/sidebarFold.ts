/**
 * Which sidebar sections Luka has folded (Needs you, Running, …) and which projects he
 * has opened. Kept in localStorage so the choice survives reloads.
 */
export const SIDEBAR_FOLDED_KEY = "luka_hub_sidebar_folded_groups";
export const SIDEBAR_OPEN_PROJECTS_KEY = "luka_hub_sidebar_open_projects";

const GROUP_IDS: readonly string[] = ["needs", "working", "done", "earlier"];

export type FoldStorage = Pick<Storage, "getItem" | "setItem">;

function storageOrNull(storage?: FoldStorage | null): FoldStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readFoldedGroups(storage?: FoldStorage | null): Set<string> {
  const store = storageOrNull(storage);
  if (!store) return new Set();
  try {
    const parsed: unknown = JSON.parse(store.getItem(SIDEBAR_FOLDED_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string" && GROUP_IDS.includes(id)));
  } catch {
    return new Set();
  }
}

export function writeFoldedGroups(folded: Set<string>, storage?: FoldStorage | null): void {
  const store = storageOrNull(storage);
  if (!store) return;
  try {
    store.setItem(SIDEBAR_FOLDED_KEY, JSON.stringify(GROUP_IDS.filter((id) => folded.has(id))));
  } catch {
    // Private mode or a full quota: folding still works for this visit.
  }
}

export function toggleFolded(folded: Set<string>, id: string): Set<string> {
  const next = new Set(folded);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Projects open in the sidebar tree (B2); null when Luka never chose, so the caller opens the active one. */
export function readOpenProjects(storage?: FoldStorage | null): Set<string> | null {
  const store = storageOrNull(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(SIDEBAR_OPEN_PROJECTS_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((id): id is string => typeof id === "string")) : null;
  } catch {
    return null;
  }
}

export function writeOpenProjects(open: Set<string>, storage?: FoldStorage | null): void {
  const store = storageOrNull(storage);
  if (!store) return;
  try {
    store.setItem(SIDEBAR_OPEN_PROJECTS_KEY, JSON.stringify([...open]));
  } catch {
    // Private mode or a full quota: the tree still opens for this visit.
  }
}
