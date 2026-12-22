import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fetchChanges, fetchReviewBody, followChanges, holdReviews, type BodySource } from "../api.ts";
import type { ChangesPublication, ReviewRow, Uncommitted } from "../types.ts";
import { ChangesFeed, type FeedState } from "../utils/changesFeed.ts";

const sums = (v: Pick<Uncommitted, "files" | "totalAdditions" | "totalDeletions">) =>
  v.files.reduce((n, f) => n + f.additions, 0) === v.totalAdditions && v.files.reduce((n, f) => n + f.deletions, 0) === v.totalDeletions;

/** A publication is used whole or not at all: every comparison's totals must match its rows. */
export function validPublication(p: ChangesPublication, workspaceId: string, threadId: string | null): boolean {
  const u = p.uncommitted;
  return p.workspaceId === workspaceId && p.threadId === threadId && Boolean(p.generation) &&
    (!u || (Boolean(u.id) && u.workspaceId === workspaceId && u.threadId === threadId && u.files.length === u.changedCount && sums(u))) &&
    [p.thread?.view, p.thread?.preview, p.last?.view, p.branch?.view].every((v) => !v || sums(v));
}

/** How often a page says which captures it still shows. The hub keeps them for 60 s after that. */
const HOLD_MS = 20_000;
/** While no events arrive, ask this often. */
const ASK_MS = 5000;

/**
 * One publication for every consumer (ADR 0058). Mask the previous selection during render, before
 * effects run, even when two threads belong to the same project. `branch` adds the Branch
 * comparison to the same publication; switching it never swaps in another checkout's data.
 */
export function useChanges(workspaceId: string, threadId: string | null, checkout: string | null, enabled: boolean, branch = false) {
  const selection = JSON.stringify([workspaceId, threadId, checkout, enabled]);
  const [view, setView] = useState<{ selection: string; state: FeedState }>();
  const [proof, setProof] = useState<{ selection: string; mark: string }>();
  const feedRef = useRef<ChangesFeed | null>(null);
  const branchRef = useRef(branch);
  branchRef.current = branch;
  // The review sets these once. A thread that changes folders gets a new feed under an open review.
  const reading = useRef(false);
  const prepare = useRef<((next: ChangesPublication) => Promise<unknown> | undefined) | undefined>(undefined);

  useLayoutEffect(() => {
    if (!enabled) return;
    let identity: { checkout: string; since?: number } | undefined;
    const client = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    let held = "";
    const hold = () => {
      const ids = feed.ids();
      held = ids.join();
      // A page in the background cannot renew, so it asks once for longer.
      void holdReviews(client, ids, document.hidden).then(({ missing }) => feed.gone(missing)).catch(() => undefined);
    };
    const feed = new ChangesFeed({
      fetch: (q, signal) => fetchChanges({ workspaceId, threadId, ...q }, signal),
      check: (changes) => {
        if (!validPublication(changes, workspaceId, threadId)) throw new Error("Invalid checkout summary. Retry.");
        const next = changes.uncommitted && { checkout: changes.uncommitted.checkout, since: changes.thread?.since };
        // A folder may only change under an open review when the server says the thread moved with it.
        if (next && identity && identity.checkout !== next.checkout && identity.since === next.since && changes.thread?.state !== "replaced") {
          throw new Error("Checkout changed. Reopen this thread.");
        }
        identity = next ?? identity;
      },
      onChange: (state) => {
        setView({ selection, state });
        if (feed.ids().join() !== held && !document.hidden) hold();
      },
      visible: () => !document.hidden,
      online: () => navigator.onLine
    });
    feedRef.current = feed;
    feed.setReading(reading.current);
    feed.prepare = (next) => prepare.current?.(next);
    setView({ selection, state: { changes: null, pending: false, files: 0, moving: false, reads: 0, lost: false } });
    feed.setBranch(branchRef.current);
    feed.wake();

    const stop = new AbortController();
    void followChanges({ workspaceId, threadId }, {
      hello: (mark) => feed.hello(mark),
      dirty: (mark, reread) => feed.dirty(mark, reread),
      proof: (mark) => setProof({ selection, mark }),
      live: (on) => feed.live(on)
    }, stop.signal);
    // Every way back to the page asks by itself, whatever the stream does. The feed joins them.
    const wake = () => feed.wake();
    const asking = window.setInterval(() => feed.ask(), ASK_MS);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", wake);

    const onVisibility = () => { if (held) hold(); };
    const holding = window.setInterval(() => { if (!document.hidden && held) hold(); }, HOLD_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      feed.stop();
      feedRef.current = null;
      stop.abort();
      for (const timer of [asking, holding]) clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("online", wake);
      if (held) void holdReviews(client, []).catch(() => undefined);
    };
  }, [selection, workspaceId, threadId, enabled]);

  // Branch is only computed while someone looks at it.
  useEffect(() => { feedRef.current?.setBranch(branch); }, [branch, selection]);

  const controls = useMemo(() => ({
    /** A fresh capture, shown at once: the reader asked, or their own action changed it. */
    reload: () => feedRef.current?.reload() ?? Promise.resolve(),
    /** Something may have changed. Cheap, and never moves what is being read. */
    look: () => feedRef.current?.wake(),
    accept: () => feedRef.current?.accept() ?? Promise.resolve(),
    setReading: (on: boolean) => {
      reading.current = on;
      feedRef.current?.setReading(on);
    },
    setPrepare: (fn: (next: ChangesPublication) => Promise<unknown> | undefined) => { prepare.current = fn; },
    release: () => {
      reading.current = false;
      prepare.current = undefined;
      feedRef.current?.release();
    }
  }), []);
  const active = view?.selection === selection ? view.state : null;
  const changes = active?.changes ?? null;
  const gitStatus = useMemo<Uncommitted | null>(() => changes?.uncommitted
    ? { ...changes.uncommitted, ...(changes.targetBranch ? { targetBranch: changes.targetBranch, aheadCommits: changes.aheadCommits ?? 0 } : {}) }
    : null, [changes]);
  return {
    changes, gitStatus, error: active?.error, gitError: active?.error ?? changes?.error ?? undefined,
    pending: active?.pending ?? false, files: active?.files ?? 0,
    moving: active?.moving ?? false, reads: active?.reads ?? 0, lost: active?.lost ?? false,
    proofMark: proof?.selection === selection ? proof.mark : null, behind: active?.behind, ...controls
  };
}
export type ChangesControls = Pick<ReturnType<typeof useChanges>, "pending" | "behind" | "accept" | "setReading" | "setPrepare" | "release">;

type Body = Awaited<ReturnType<typeof fetchReviewBody>>;
interface BodyEntry {
  readers: number;
  request: Promise<Body>;
  controller: AbortController;
  body?: Body;
}
/**
 * Lines by content: a body key names both sides of a file exactly, so lines already on screen stay
 * valid in any later publication that still has the key. A few recent ones are kept for reopening.
 */
const bodies = new Map<string, BodyEntry>();
const IDLE_BODIES = 4;
const bodyTag = (source: BodySource, key: string, whole: boolean) => JSON.stringify([source.workspaceId, source.threadId, key, whole]);

function takeBody(source: BodySource, key: string, whole: boolean): BodyEntry {
  const tag = bodyTag(source, key, whole);
  let entry = bodies.get(tag);
  if (!entry) {
    const controller = new AbortController();
    const created: BodyEntry = { readers: 0, controller, request: fetchReviewBody(source, key, whole, controller.signal).then((body) => {
      if (body.id !== source.id || body.key !== key) throw new Error("Review expired. Reload Changes.");
      created.body = body;
      return body;
    }) };
    created.request.catch(() => { if (bodies.get(tag) === created) bodies.delete(tag); });
    entry = created;
  }
  // Re-inserted, so the map stays in order of use.
  bodies.delete(tag);
  bodies.set(tag, entry);
  entry.readers++;
  return entry;
}

function leaveBody(entry: BodyEntry) {
  entry.readers--;
  const idle = [...bodies].filter(([, e]) => e.readers === 0);
  const drop = idle.filter(([, e]) => !e.body).concat(idle.filter(([, e]) => e.body).slice(0, -IDLE_BODIES));
  for (const [tag, e] of drop) {
    bodies.delete(tag);
    if (!e.body) e.controller.abort();
  }
}

/** The review closed: nothing it loaded stays in memory. */
export function clearIdleBodies() {
  for (const [tag, e] of bodies) if (e.readers === 0) { e.controller.abort(); bodies.delete(tag); }
}

/** Loads lines before they are shown. They stay for a moment, until the rows that need them mount. */
export async function preloadBodies(source: BodySource, keys: string[], ms = 1500): Promise<void> {
  const entries = keys.map((key) => takeBody(source, key, false));
  setTimeout(() => entries.forEach(leaveBody), ms + 1000);
  await Promise.race([Promise.allSettled(entries.map((e) => e.request)), new Promise((r) => setTimeout(r, ms))]);
}

/** Only mounted disclosures hold a body. The drawer can share a running request. */
export function useReviewBody(source: BodySource | null, row?: ReviewRow, whole = false): { body?: Body; error?: string } | undefined {
  const id = source?.id;
  const workspaceId = source?.workspaceId;
  const threadId = source?.threadId ?? null;
  const key = row?.bodyKey;
  const [result, setResult] = useState<{ tag: string; id: string; body?: Body; error?: string }>();
  const tag = workspaceId && key ? bodyTag({ id: "", workspaceId, threadId }, key, whole) : "";
  const ready = tag ? bodies.get(tag)?.body ?? (result?.tag === tag ? result.body : undefined) : undefined;
  const have = Boolean(ready);
  useEffect(() => {
    if (!workspaceId || !id || !key) return;
    const entry = takeBody({ workspaceId, threadId, id }, key, whole);
    let live = true;
    void entry.request.then((body) => {
      if (live) setResult({ tag, id, body });
    }).catch((e) => {
      if (live) setResult({ tag, id, error: e instanceof Error ? e.message : "Detail unavailable" });
    });
    return () => {
      live = false;
      leaveBody(entry);
    };
    // A new capture only matters while the lines are missing: the key already names the content.
  }, [workspaceId, threadId, have ? "" : id, key, tag, whole]);
  return useMemo(() => ready ? { body: ready } : result?.tag === tag && result.id === id && result.error ? { error: result.error } : undefined,
    [ready, result, tag, id]);
}
