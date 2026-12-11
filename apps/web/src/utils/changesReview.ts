/**
 * Changes review state (ADR 0048 D3): scopes, the "Viewed" marks and the split-view rule.
 */
import type { DiffFile } from "./diffParse.ts";

export type ChangesScope = "last" | "all" | "branch";

export const CHANGES_SCOPES: { id: ChangesScope; label: string }[] = [
  { id: "last", label: "Last turn" },
  { id: "all", label: "All" },
  { id: "branch", label: "Branch" }
];

/** Split view only when the pane itself is at least this wide (report 5.4). */
export const SPLIT_MIN_WIDTH = 900;

export function splitViewFor(paneWidth: number): boolean {
  return paneWidth >= SPLIT_MIN_WIDTH;
}

/**
 * Luka's choice (ADR 0048 decision 15): open on Last turn, or on All when the last turn left
 * nothing that is still uncommitted.
 */
export function initialScope(lastTurnPaths: readonly string[], changedPaths: readonly string[]): ChangesScope {
  const changed = new Set(changedPaths);
  return lastTurnPaths.some((p) => changed.has(p)) ? "last" : "all";
}

/** Last turn shows only files the latest turn touched; the others show everything. */
export function filesForScope<T extends { path: string }>(
  scope: ChangesScope,
  files: readonly T[],
  lastTurnPaths: readonly string[]
): T[] {
  if (scope !== "last") return [...files];
  const touched = new Set(lastTurnPaths);
  return files.filter((f) => touched.has(f.path));
}

/** A file's "Viewed" mark is kept with its diff's fingerprint, and lapses when the diff changes. */
export type ViewedMarks = Record<string, string>;

const VIEWED_PREFIX = "luka_hub_viewed:";

export function viewedKey(scope: ChangesScope, file: Pick<DiffFile, "path">, staged = false): string {
  return `${scope === "branch" ? "branch" : staged ? "staged" : "work"}:${file.path}`;
}

export function readViewed(threadId: string | null | undefined): ViewedMarks {
  if (!threadId) return {};
  try {
    const raw = localStorage.getItem(`${VIEWED_PREFIX}${threadId}`);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as ViewedMarks) : {};
  } catch {
    return {};
  }
}

export function writeViewed(threadId: string | null | undefined, marks: ViewedMarks): void {
  if (!threadId) return;
  try {
    localStorage.setItem(`${VIEWED_PREFIX}${threadId}`, JSON.stringify(marks));
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function isViewed(marks: ViewedMarks, key: string, fingerprint: string): boolean {
  return marks[key] === fingerprint;
}

export function viewedCount(
  marks: ViewedMarks,
  entries: readonly { key: string; fingerprint: string }[]
): { viewed: number; total: number } {
  return { viewed: entries.filter((e) => isViewed(marks, e.key, e.fingerprint)).length, total: entries.length };
}
