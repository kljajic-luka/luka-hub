import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchReviewBody, fetchUncommitted } from "../api.ts";
import type { ReviewRow, Uncommitted } from "../types.ts";

interface View {
  selection: string;
  summary: Uncommitted | null;
  error?: string;
}

/** One publication for every consumer. Mask the previous selection during render,
 * before effects run, even when two threads belong to the same project. */
export function useUncommitted(workspaceId: string, threadId: string | null, checkout: string | null, enabled: boolean) {
  const selection = JSON.stringify([workspaceId, threadId, checkout, enabled]);
  const [view, setView] = useState<View>();
  const reloadRef = useRef<() => Promise<void>>(async () => {});
  const reload = useCallback(() => reloadRef.current(), []);
  useLayoutEffect(() => {
    if (!enabled) return;
    let serial = 0;
    let identity: string | undefined;
    let current: AbortController | undefined;
    setView({ selection, summary: null });
    const refresh = async () => {
      const ticket = ++serial;
      current?.abort();
      current = new AbortController();
      try {
        const summary = await fetchUncommitted(workspaceId, threadId, current.signal);
        if (ticket !== serial) return;
        if (summary.workspaceId !== workspaceId || summary.threadId !== threadId || summary.scope !== "Uncommitted" ||
            !summary.id || summary.files.length !== summary.changedCount ||
            summary.files.reduce((n, f) => n + f.additions, 0) !== summary.totalAdditions ||
            summary.files.reduce((n, f) => n + f.deletions, 0) !== summary.totalDeletions) {
          throw new Error("Invalid checkout summary. Retry.");
        }
        if (identity && identity !== summary.checkout) throw new Error("Checkout changed. Reopen this thread.");
        identity = summary.checkout;
        setView(prev => {
          const old = prev?.selection === selection ? prev.summary : null;
          if (old?.generation === summary.generation && old.revision > summary.revision) return prev;
          if (old?.id === summary.id && old.aheadCommits === summary.aheadCommits && !prev?.error) return prev;
          return { selection, summary };
        });
      } catch (error) {
        if (ticket !== serial) return;
        const message = !navigator.onLine ? "Offline" : error instanceof Error ? error.message : "Changes unavailable";
        setView(prev => ({ selection, summary: prev?.selection === selection ? prev.summary : null, error: message }));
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
  const active = view?.selection === selection ? view : null;
  return { gitStatus: active?.summary ?? null, gitError: active?.error, reload };
}

type Body = Awaited<ReturnType<typeof fetchReviewBody>>;
const pending = new Map<string, { readers: number; request: Promise<Body>; controller: AbortController }>();

/** Only mounted disclosures hold a body. The drawer can share a running request. */
export function useReviewBody(summary: Uncommitted | null, row?: ReviewRow, whole = false) {
  const id = summary?.id;
  const key = row?.bodyKey;
  const [result, setResult] = useState<{ tag: string; body?: Body; error?: string }>();
  const tag = JSON.stringify([id, key, whole]);
  useEffect(() => {
    if (!summary || !id || !key) {
      setResult(undefined);
      return;
    }
    let entry = pending.get(tag);
    if (!entry) {
      const controller = new AbortController();
      entry = { readers: 0, request: fetchReviewBody(summary, key, whole, controller.signal), controller };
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
  }, [summary, id, key, tag, whole]);
  return result?.tag === tag ? result : undefined;
}
