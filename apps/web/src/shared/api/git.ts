import type { ChangesPublication, GitDiffResult, GitStatusResult, Uncommitted } from "../types/changes.ts";
import type { ThreadRecord } from "../types/workspace.ts";
import { ApiError, apiJson, buildHeaders, readErrorText } from "./client.ts";
import { CHANGES_STALL_MS, readSseFrames, sleep, waitUntilVisible } from "./stream.ts";

export async function fetchGitStatus(opts: {
  workspaceId?: string;
  threadId?: string;
}): Promise<GitStatusResult> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  return apiJson<GitStatusResult>(`/api/git/status?${params.toString()}`);
}

export async function fetchGitDiff(opts: {
  workspaceId?: string;
  threadId?: string;
  filePath?: string;
  staged?: boolean;
}): Promise<GitDiffResult> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  if (opts.filePath) params.set("filePath", opts.filePath);
  if (opts.staged) params.set("staged", "1");
  return apiJson<GitDiffResult>(`/api/git/diff?${params.toString()}`);
}

/** Where a publication stands in its folder's changes. Null when the hub can only poll that folder. */
export type ChangesMark = string | null;
export interface ChangesAnswer {
  /** Null when the hub answered "the same as you have". */
  changes: ChangesPublication | null;
  mark: ChangesMark;
  etag: string | null;
}

export async function fetchChanges(
  q: { workspaceId: string; threadId: string | null; branch: boolean; fresh: boolean; etag: string | null },
  signal: AbortSignal
): Promise<ChangesAnswer> {
  const params = new URLSearchParams({ workspaceId: q.workspaceId });
  if (q.threadId) params.set("threadId", q.threadId);
  if (q.branch) params.set("branch", "1");
  if (q.fresh) params.set("fresh", "1");
  const res = await fetch(`/api/git/changes?${params}`, {
    signal, cache: "no-store", headers: buildHeaders(q.etag ? { "if-none-match": q.etag } : undefined)
  });
  const mark = res.headers.get("x-changes-mark") || null;
  if (res.status === 304) return { changes: null, mark, etag: q.etag };
  if (!res.ok) throw new ApiError(res.status, (await readErrorText(res)) || `Request failed (${res.status})`);
  return { changes: (await res.json()) as ChangesPublication, mark, etag: res.headers.get("etag") };
}

/** Names the captures this page shows, so the hub keeps them readable. Survives the page going away. */
export function holdReviews(client: string, ids: string[], parked = false): Promise<{ missing: string[] }> {
  return apiJson("/api/git/changes/hold", { method: "POST", body: JSON.stringify({ client, ids, parked }), keepalive: true });
}

export interface ChangesEvents {
  /** The stream is up. Anything that happened before it is in the mark. */
  hello: (mark: ChangesMark) => void;
  /** `reread`: the hub only looks once more, in case it missed something. */
  dirty: (mark: ChangesMark, reread: boolean) => void;
  /** The newest moment of the thread's proof state (ADR 0081), said again with every heartbeat. */
  proof: (mark: string) => void;
  /** Whether events are arriving right now. While they are not, the page has to ask. */
  live: (on: boolean) => void;
}

/**
 * Follows what changes in the visible folder (ADR 0058, slice 4). It carries no content. The
 * connection is given up while the page is hidden, and replaced when its heartbeats stop.
 */
export async function followChanges(
  q: { workspaceId: string; threadId: string | null }, on: ChangesEvents, signal: AbortSignal
): Promise<void> {
  const params = new URLSearchParams({ workspaceId: q.workspaceId });
  if (q.threadId) params.set("threadId", q.threadId);
  let failures = 0;
  while (!signal.aborted) {
    await waitUntilVisible(signal);
    if (signal.aborted) return;
    const visit = new AbortController();
    const leave = () => visit.abort();
    const onVisibility = () => { if (document.visibilityState === "hidden") leave(); };
    signal.addEventListener("abort", leave, { once: true });
    document.addEventListener("visibilitychange", onVisibility);
    try {
      const res = await withDeadline(fetch(`/api/git/changes/stream?${params}`, { headers: buildHeaders(), signal: visit.signal, cache: "no-store" }), 10_000, leave);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      for await (const frame of readSseFrames(res, visit.signal, CHANGES_STALL_MS)) {
        const type = frame.type as string;
        if (typeof frame.data.proof === "string") on.proof(frame.data.proof);
        if (type === "hello") {
          failures = 0;
          on.live(true);
          on.hello((frame.data.mark as ChangesMark) ?? null);
        } else if (type === "git_dirty") on.dirty((frame.data.mark as ChangesMark) ?? null, frame.data.reread === true);
      }
    } catch {
      // Reconnect below. The page keeps what it shows and asks for the latest by itself.
    } finally {
      visit.abort();
      on.live(false);
      signal.removeEventListener("abort", leave);
      document.removeEventListener("visibilitychange", onVisibility);
    }
    if (signal.aborted) return;
    // Coming back to the page reconnects at once. A connection that just broke waits a little.
    if (document.visibilityState === "hidden") continue;
    failures += 1;
    await sleep(Math.min(15_000, 250 * 2 ** Math.min(failures, 6)), signal);
  }
}

async function withDeadline<T>(work: Promise<T>, ms: number, onLate: () => void): Promise<T> {
  const timer = setTimeout(onLate, ms);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
  }
}

/** Track from now, or Start fresh: This thread begins again at the files as they are. */
export function trackFromNow(threadId: string): Promise<{ ok: true }> {
  return apiJson("/api/git/track", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ threadId })
  });
}

/** Whose frozen capture a body is read from. */
export type BodySource = Pick<Uncommitted, "id" | "workspaceId" | "threadId">;

export function fetchReviewBody(summary: BodySource, key: string, whole: boolean, signal: AbortSignal) {
  const params = new URLSearchParams({ workspaceId: summary.workspaceId, id: summary.id, key });
  if (summary.threadId) params.set("threadId", summary.threadId);
  if (whole) params.set("whole", "1");
  return apiJson<{ id: string; key: string; diff: string; content?: string }>(`/api/git/body?${params}`, { signal, cache: "no-store" });
}

export async function applyGitHunk(payload: {
  id: string;
  key: string;
  workspaceId?: string;
  threadId: string;
  filePath: string;
  hunkIndex: number;
  hunkHeader: string;
  action: "stage" | "unstage" | "revert";
}): Promise<{ token?: string; expires?: number }> {
  return apiJson("/api/git/hunk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
}

/** Undo a hunk revert by applying its patch again. */
export async function undoGitHunkRevert(payload: {
  workspaceId?: string;
  threadId: string;
  token: string;
}): Promise<{ ok: true }> {
  return apiJson("/api/git/hunk/undo", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function fetchGitFile(opts: {
  workspaceId?: string;
  threadId?: string;
  filePath: string;
}): Promise<{ path: string; content: string; sizeBytes: number }> {
  const params = new URLSearchParams({ filePath: opts.filePath });
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  return apiJson<{ path: string; content: string; sizeBytes: number }>(
    `/api/git/file?${params.toString()}`
  );
}

export async function ensureWorktree(payload: {
  workspaceId?: string;
  threadId: string;
  prompt?: string;
  branch?: string;
}): Promise<{
  thread: ThreadRecord | null;
  worktreePath: string;
  worktreeBranch: string;
  baseBranch: string;
  created: boolean;
}> {
  return apiJson("/api/git/worktree", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function renameWorktreeBranch(payload: {
  workspaceId?: string;
  threadId: string;
  branch: string;
}): Promise<{
  ok: boolean;
  oldBranch: string;
  branch: string;
  renamed: boolean;
  thread: ThreadRecord | null;
}> {
  return apiJson("/api/git/branch/rename", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function discardGitChanges(payload: {
  id: string;
  workspaceId?: string;
  threadId?: string;
  paths?: string[];
  all?: boolean;
  includeUntracked?: boolean;
}): Promise<GitStatusResult> {
  return apiJson("/api/git/discard", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function commitGitChanges(payload: {
  id: string;
  workspaceId?: string;
  threadId?: string;
  message: string;
  paths?: string[];
  all?: boolean;
}): Promise<{ sha: string; branch: string; message: string; summary: string }> {
  return apiJson("/api/git/commit", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function mergeWorktreeToMain(payload: {
  workspaceId?: string;
  threadId: string;
  message?: string;
  cleanupWorktree?: boolean;
  /** The reviewed head and target branch: the hub refuses, merging nothing, when either changed. */
  expected?: { head: string; targetBranch: string };
}): Promise<{
  merged: boolean;
  targetBranch: string;
  sourceBranch: string;
  mergeSha: string;
  cleanedUp: boolean;
}> {
  return apiJson("/api/git/merge", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}
