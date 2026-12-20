/**
 * Changes review state (ADR 0048 D3, ADR 0058): scopes and the "Viewed" marks.
 */
import type { ChangesPublication, ComparisonView, ReviewRow, ThreadScope } from "../types.ts";
import { isMarkdownPath } from "./markdownFile.ts";
import { totalsLabel } from "./reviewRows.ts";

export type ChangesScope = "thread" | "uncommitted" | "last" | "branch";

/** This thread and Uncommitted stay in view; the other two sit under More (ADR 0058, slice 3). */
export const PRIMARY_SCOPES: readonly ChangesScope[] = ["thread", "uncommitted"];
export const MORE_SCOPES: readonly ChangesScope[] = ["last", "branch"];
export const SCOPE_LABELS: Record<ChangesScope, string> = {
  thread: "This thread",
  uncommitted: "Uncommitted",
  last: "Last turn",
  branch: "Branch"
};

/** This thread is the default. Without a thread only the main folder's Uncommitted exists. */
export function activeScope(choice: ChangesScope | undefined, threadId: string | null): ChangesScope {
  return threadId ? choice ?? "thread" : "uncommitted";
}

/** What one scope shows, from one publication. Nothing here reads another scope's files. */
export interface ScopeSelection {
  scope: ChangesScope;
  label: string;
  /** Null while the comparison is loading or does not exist. */
  view: ComparisonView | null;
  /** Loading, or a short word for a comparison that is missing or not current. */
  status: "loading" | "ready" | "empty" | "unavailable" | "held" | "stale";
  note?: string;
  /** Held revisions: what the comparison would show if the movement were accepted. */
  preview?: ComparisonView | null;
  /** Track from now or Start fresh would help here. */
  track?: "Track from now" | "Start fresh";
}

const THREAD_NOTES: Partial<Record<ThreadScope["state"], string>> = {
  none: "No editing turn yet. This fills in when a turn first edits files here.",
  moved: "Base changed.",
  replaced: "Folder replaced."
};

export function selectScope(scope: ChangesScope, changes: ChangesPublication | null, error?: string): ScopeSelection {
  const base = { scope, label: SCOPE_LABELS[scope] };
  if (!changes) return { ...base, view: null, status: error ? "unavailable" : "loading", ...(error ? { note: error } : {}) };
  if (scope === "uncommitted") {
    const u = changes.uncommitted;
    const note = changes.error ?? error;
    if (!u) return { ...base, view: null, status: "unavailable", note };
    const view = { id: u.id, capturedAt: u.capturedAt, files: u.files, totalAdditions: u.totalAdditions ?? 0, totalDeletions: u.totalDeletions ?? 0 };
    return { ...base, view, status: error ? "stale" : "ready", ...(error ? { note: error } : {}) };
  }
  if (scope === "thread") {
    const t = changes.thread;
    if (!t) return { ...base, view: null, status: "empty" };
    const note = t.reason && t.state !== "moved" && t.state !== "replaced" ? t.reason : THREAD_NOTES[t.state];
    if (t.state === "ready") return { ...base, view: t.view, status: error ? "stale" : "ready", ...(error ? { note: error } : {}) };
    if (t.state === "none" || t.state === "armed") return { ...base, view: null, status: "empty", note };
    if (t.state === "stale") return { ...base, view: t.view, status: "stale", note };
    if (t.state === "moved" || t.state === "replaced") {
      const trusted = t.view?.files.length ? t.view : null;
      const details = [THREAD_NOTES[t.state], trusted && "Showing the last trusted version.", t.reason,
        t.preview && `Preview including incoming changes (${totalsLabel(t.preview)}).`];
      return { ...base, view: trusted, status: "held", note: details.filter(Boolean).join(" "), preview: t.preview, track: "Start fresh" };
    }
    return { ...base, view: null, status: "unavailable", note, track: "Track from now" };
  }
  if (scope === "last") {
    const l = changes.last;
    if (!l || l.state === "none") return { ...base, view: null, status: "empty", note: l?.interrupted ? CUT_OFF : "No finished turn yet." };
    if (l.state === "unavailable") return { ...base, view: null, status: "unavailable", note: l.reason };
    const notes = [
      l.status === "cancelled" ? "Stopped before it finished." : l.status === "error" ? "Ended with an error." : "",
      l.moved ? "The base moved during this turn, so it can include other people's commits." : "",
      l.interrupted ? CUT_OFF : ""
    ].filter(Boolean);
    return { ...base, view: l.view, status: "ready", ...(notes.length ? { note: notes.join(" ") } : {}) };
  }
  const b = changes.branch;
  if (!b) return { ...base, view: null, status: error ? "unavailable" : "loading", ...(error ? { note: error } : {}) };
  if (b.state === "unavailable") return { ...base, view: null, status: "unavailable", note: b.reason };
  return { ...base, view: b.view, status: error ? "stale" : "ready", note: error ?? `Committed since ${b.target}` };
}

const CUT_OFF = "A later turn was cut off by a hub restart before its end was saved.";

/**
 * Whether a finished turn's own saved comparison can still be read. When it cannot, its message
 * opens an explanation: current files never stand in for a past turn.
 */
export function turnSaved(runId: string | null, changes: ChangesPublication | null): boolean {
  return Boolean(runId) && changes?.last?.state === "ready" && changes.last.runId === runId;
}

/**
 * Same check, also bound to the active thread so a stale publication from another thread
 * or the main folder never satisfies a reply's turn lookup.
 */
export function turnSavedForThread(
  runId: string | null | undefined,
  changes: ChangesPublication | null,
  threadId: string | null
): boolean {
  if (!runId || !threadId || !changes) return false;
  if (changes.threadId !== threadId || changes.folder === "main") return false;
  return turnSaved(runId, changes);
}

/** Plain checkout label for buttons and notices (F49). */
export function checkoutLabel(changes: ChangesPublication | null, main = false): string {
  if (main || changes?.folder === "main" || !changes?.uncommitted?.isWorktree) return "Main folder";
  return "this thread's folder";
}

export const ALL_SCOPES: readonly ChangesScope[] = ["thread", "uncommitted", "last", "branch"];

interface FoundFileInScope<S extends ChangesScope = Extract<ChangesScope, "thread" | "uncommitted">> {
  scope: S;
  row: ReviewRow;
  renamedFrom: string | null;
}

function rowsForScope(changes: ChangesPublication, scope: ChangesScope): readonly ReviewRow[] | null {
  if (scope === "thread") return changes.thread?.state === "ready" ? changes.thread.view?.files ?? null : null;
  if (scope === "uncommitted") return changes.uncommitted?.files ?? null;
  if (scope === "last") return changes.last?.state === "ready" ? changes.last.view?.files ?? null : null;
  return changes.branch?.state === "ready" ? changes.branch.view?.files ?? null : null;
}

/**
 * Finds an exact path (or a file renamed away from that exact path) across the given scopes
 * in priority order. Never matches by basename or suffix. Reused by F49 and S16 comment routing.
 */
export function findFileInScopes<S extends ChangesScope>(
  path: string,
  changes: ChangesPublication | null,
  scopes: readonly S[]
): FoundFileInScope<S> | null {
  if (!changes) return null;
  const candidates: Array<{ scope: S; files: readonly ReviewRow[] }> = [];
  for (const scope of scopes) {
    const files = rowsForScope(changes, scope);
    if (files) candidates.push({ scope, files });
  }
  for (const c of candidates) {
    const exact = c.files.find((f) => f.path === path);
    if (exact) return { scope: c.scope, row: exact, renamedFrom: null };
  }
  for (const c of candidates) {
    const renamed = c.files.find((f) => f.oldPath === path);
    if (renamed) return { scope: c.scope, row: renamed, renamedFrom: path };
  }
  return null;
}

/**
 * Finds an exact path (or a file renamed away from that exact path) in This thread first,
 * then Uncommitted. Never matches by basename or suffix.
 */
export function findFileInScope(path: string, changes: ChangesPublication | null): FoundFileInScope | null {
  return findFileInScopes(path, changes, PRIMARY_SCOPES as readonly Extract<ChangesScope, "thread" | "uncommitted">[]);
}

/** The comparison that holds a file as it is now: This thread first, then Uncommitted. */
export function scopeWithFile(path: string, changes: ChangesPublication | null): ChangesScope | null {
  if (changes?.thread?.state === "ready" && changes.thread.view?.files.some((f) => f.path === path)) return "thread";
  return changes?.uncommitted?.files.some((f) => f.path === path) ? "uncommitted" : null;
}

function firstNonEmptyScope(changes: ChangesPublication): Extract<ChangesScope, "thread" | "uncommitted"> | null {
  if (changes.thread?.state === "ready" && (changes.thread.view?.files.length ?? 0) > 0) return "thread";
  if ((changes.uncommitted?.files.length ?? 0) > 0) return "uncommitted";
  return null;
}

type CurrentFileTarget =
  | { kind: "loading" }
  | { kind: "unavailable"; checkout: string; reason: string }
  | {
      kind: "diff";
      checkout: string;
      branch?: string;
      scope: Extract<ChangesScope, "thread" | "uncommitted">;
      path: string;
      renamedFrom: string | null;
    }
  | {
      kind: "blocked";
      checkout: string;
      scope: Extract<ChangesScope, "thread" | "uncommitted">;
      path: string;
      renamedFrom: string | null;
      label: "Protected" | "Too large";
      reason: string;
    }
  | {
      kind: "absent";
      checkout: string;
      path: string | null;
      canOpenMarkdown: boolean;
      fallbackScope: Extract<ChangesScope, "thread" | "uncommitted"> | null;
    }
  | {
      kind: "list";
      checkout: string;
      scope: Extract<ChangesScope, "thread" | "uncommitted">;
    };

export function blockedRowInfo(row: Pick<ReviewRow, "label">): { label: "Protected" | "Too large"; reason: string } | null {
  if (row.label === "Protected") return { label: "Protected", reason: "Content of protected and ignored files is never shown." };
  if (row.label === "Too large") return { label: "Too large", reason: "This file is too large to review here, so its lines were not counted." };
  return null;
}

/**
 * Resolves what "Open current file" may offer when a past turn's diff is missing (F49).
 * Refuses stale cross-thread publications, never bypasses protected/too-large rows, and
 * never claims a clean file has current diff changes.
 */
export function resolveCurrentTarget(
  focusFile: string | null,
  changes: ChangesPublication | null,
  main = false,
  threadId: string | null = null
): CurrentFileTarget {
  if (!changes) return { kind: "loading" };
  if (threadId && !main && changes.threadId !== threadId) return { kind: "loading" };

  const checkout = checkoutLabel(changes, main);
  const branch = !main && changes.uncommitted?.isWorktree && changes.uncommitted.branch
    ? changes.uncommitted.branch
    : undefined;
  if (!changes.uncommitted && changes.thread?.state !== "ready") {
    return {
      kind: "unavailable",
      checkout,
      reason: changes.error ?? changes.thread?.reason ?? "The checkout isn't available right now."
    };
  }

  const fallbackScope = firstNonEmptyScope(changes);
  if (!focusFile) {
    if (fallbackScope) return { kind: "list", checkout, scope: fallbackScope };
    return { kind: "absent", checkout, path: null, canOpenMarkdown: false, fallbackScope: null };
  }

  const found = findFileInScope(focusFile, changes);
  if (found) {
    const blocked = blockedRowInfo(found.row);
    if (blocked) {
      return {
        kind: "blocked",
        checkout,
        scope: found.scope,
        path: found.row.path,
        renamedFrom: found.renamedFrom,
        ...blocked
      };
    }
    return {
      kind: "diff",
      checkout,
      ...(branch ? { branch } : {}),
      scope: found.scope,
      path: found.row.path,
      renamedFrom: found.renamedFrom
    };
  }

  return {
    kind: "absent",
    checkout,
    path: focusFile,
    canOpenMarkdown: Boolean(changes.uncommitted && isMarkdownPath(focusFile)),
    fallbackScope
  };
}

/** Plain, jargon-free footer for the More comparisons menu (S18). */
export function scopeFactsText(changes: ChangesPublication, formatTime: (ms: number) => string): string {
  const start = changes.thread?.since
    ? `Tracking since ${formatTime(changes.thread.since)}`
    : changes.thread?.state === "legacy"
      ? "Not tracked from the start"
      : changes.thread?.state === "expired"
        ? "Earlier history expired"
        : changes.thread?.state === "failed"
          ? "Start wasn't saved"
          : "Starts tracking on first edit";
  return `${start} · Updated ${formatTime(changes.capturedAt)}`;
}

/** While a turn runs, its files are part of This thread, or of Uncommitted when the start is unknown. */
export function liveScope(changes: ChangesPublication | null): ChangesScope {
  return changes?.thread?.state === "ready" ? "thread" : "uncommitted";
}

/** A file's "Viewed" mark is kept with its diff's fingerprint, and lapses when the diff changes. */
export type ViewedMarks = Record<string, string>;

const VIEWED_PREFIX = "luka_hub_viewed:";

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
