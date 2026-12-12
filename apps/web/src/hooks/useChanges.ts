import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fetchChanges, fetchReviewBody, type BodySource } from "../api.ts";
import type { ChangesPublication, ReviewRow, Uncommitted } from "../types.ts";

interface View {
  selection: string;
  changes: ChangesPublication | null;
  error?: string;
}

const sums = (v: Pick<Uncommitted, "files" | "totalAdditions" | "totalDeletions">) =>
  v.files.reduce((n, f) => n + f.additions, 0) === v.totalAdditions && v.files.reduce((n, f) => n + f.deletions, 0) === v.totalDeletions;

/** A publication is used whole or not at all: every comparison's totals must match its rows. */
export function validPublication(p: ChangesPublication, workspaceId: string, threadId: string | null): boolean {
  const u = p.uncommitted;
  return p.workspaceId === workspaceId && p.threadId === threadId && Boolean(p.generation) &&
    (!u || (Boolean(u.id) && u.workspaceId === workspaceId && u.threadId === threadId && u.files.length === u.changedCount && sums(u))) &&
    [p.thread?.view, p.thread?.preview, p.last?.view, p.branch?.view].every((v) => !v || sums(v));
}

/**
 * One publication for every consumer (ADR 0058). Mask the previous selection during render, before
 * effects run, even when two threads belong to the same project. `branch` adds the Branch
 * comparison to the same publication; switching it never swaps in another checkout's data.
 */
export function useChanges(workspaceId: string, threadId: string | null, checkout: string | null, enabled: boolean, branch = false) {
  const selection = JSON.stringify([workspaceId, threadId, checkout, enabled]);
  const [view, setView] = useState<View>();
  const reloadRef = useRef<() => Promise<void>>(async () => {});
  const reload = useCallback(() => reloadRef.current(), []);
  const branchRef = useRef(branch);
  branchRef.current = branch;
  useLayoutEffect(() => {
    if (!enabled) return;
    let serial = 0;
    let identity: { checkout: string; since?: number } | undefined;
    let current: AbortController | undefined;
    setView({ selection, changes: null });
    const refresh = async () => {
      const ticket = ++serial;
      current?.abort();
      current = new AbortController();
      try {
        const changes = await fetchChanges(workspaceId, threadId, branchRef.current, current.signal);
        if (ticket !== serial) return;
        if (!validPublication(changes, workspaceId, threadId)) throw new Error("Invalid checkout summary. Retry.");
        const next = changes.uncommitted && { checkout: changes.uncommitted.checkout, since: changes.thread?.since };
        // A folder may only change under an open review when the server says the thread moved with it.
        if (next && identity && identity.checkout !== next.checkout && identity.since === next.since && changes.thread?.state !== "replaced") {
          throw new Error("Checkout changed. Reopen this thread.");
        }
        identity = next ?? identity;
        setView(prev => {
          const old = prev?.selection === selection ? prev.changes : null;
          if (old?.generation === changes.generation && old.revision > changes.revision) return prev;
          if (old?.generation === changes.generation && old.revision === changes.revision && !prev?.error &&
              old.aheadCommits === changes.aheadCommits && old.writer?.label === changes.writer?.label) return prev;
          return { selection, changes };
        });
      } catch (error) {
        if (ticket !== serial) return;
        const message = !navigator.onLine ? "Offline" : error instanceof Error ? error.message : "Changes unavailable";
        setView(prev => ({ selection, changes: prev?.selection === selection ? prev.changes : null, error: message }));
      } finally {
        if (ticket === serial) current = undefined;
      }
    };
    reloadRef.current = refresh;
    void refresh();
    const timer = window.setInterval(() => {
      if (!current && !document.hidden) void refresh();
    }, 3000);
    return () => {
      ++serial;
      current?.abort();
      clearInterval(timer);
      reloadRef.current = async () => {};
    };
  }, [selection, workspaceId, threadId, enabled]);
  // Branch is only computed while someone looks at it.
  useEffect(() => {
    if (enabled && branch) void reloadRef.current();
  }, [enabled, branch, selection]);
  const active = view?.selection === selection ? view : null;
  const changes = active?.changes ?? null;
  const gitStatus = useMemo<Uncommitted | null>(() => changes?.uncommitted
    ? { ...changes.uncommitted, ...(changes.targetBranch ? { targetBranch: changes.targetBranch, aheadCommits: changes.aheadCommits ?? 0 } : {}) }
    : null, [changes]);
  return { changes, gitStatus, error: active?.error, gitError: active?.error ?? changes?.error ?? undefined, reload };
}

type Body = Awaited<ReturnType<typeof fetchReviewBody>>;
const pending = new Map<string, { readers: number; request: Promise<Body>; controller: AbortController }>();

/** Only mounted disclosures hold a body. The drawer can share a running request. */
export function useReviewBody(source: BodySource | null, row?: ReviewRow, whole = false) {
  const id = source?.id;
  const workspaceId = source?.workspaceId;
  const threadId = source?.threadId ?? null;
  const key = row?.bodyKey;
  const [result, setResult] = useState<{ tag: string; body?: Body; error?: string }>();
  const tag = JSON.stringify([workspaceId, threadId, id, key, whole]);
  useEffect(() => {
    if (!workspaceId || !id || !key) {
      setResult(undefined);
      return;
    }
    let entry = pending.get(tag);
    if (!entry) {
      const controller = new AbortController();
      entry = { readers: 0, request: fetchReviewBody({ workspaceId, threadId, id }, key, whole, controller.signal), controller };
      pending.set(tag, entry);
    }
    entry.readers++;
    let live = true;
    void entry.request.then(body => {
      if (body.id !== id || body.key !== key) throw new Error("Review expired. Reload Changes.");
      if (live) setResult({ tag, body });
    }).catch(e => {
      if (live) setResult({ tag, error: e instanceof Error ? e.message : "Detail unavailable" });
    });
    return () => {
      live = false;
      if (--entry.readers === 0) {
        entry.controller.abort();
        pending.delete(tag);
      }
    };
  }, [workspaceId, threadId, id, key, tag, whole]);
  return result?.tag === tag ? result : undefined;
}
