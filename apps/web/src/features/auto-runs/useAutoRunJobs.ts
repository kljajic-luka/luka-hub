import type { AutoRunView } from "../../shared/types/autoRuns.ts";
import { useEffect, useRef, type RefObject, type SetStateAction } from "react";
import { addJobDetail, fetchActiveRun, fetchAutoRunFix, fetchThread, followAutoRuns, handAutoRunToThread, reportFindingExposure, reportFriction, steerAutoRun, type AutoRunLink } from "../../api.ts";
import { focusNativeComposer } from "../../utils/nativeComposer.ts";
import type { AutoRunState, RunSnapshotWithState, ThreadMode, ThreadRecord } from "../../types.ts";
import type { ActiveThreadRun } from "../../utils/threadSessions.ts";

interface UseAutoRunJobsInputs {
  booting: boolean;
  authBlocked: boolean;
  setAutoRunState: (value: SetStateAction<AutoRunState | null>) => void;
  setAutoRunLink: (value: SetStateAction<AutoRunLink | null>) => void;
  autoRunSheetOpen: boolean;
  viewMode: "thread" | "hub";
  activeThreadId: string | null;
  activeAutoRun: AutoRunView | null | undefined;
  runsByThreadRef: RefObject<Record<string, ActiveThreadRun>>;
  attachToRunSnapshot: (threadId: string, run: RunSnapshotWithState) => Promise<void>;
  loadThreadMessages: (threadId: string, opts?: { syncSelectedAgent?: boolean; }) => Promise<ThreadRecord>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  setAutoRunSheetOpen: (value: SetStateAction<boolean>) => void;
  threadsRef: RefObject<ThreadRecord[]>;
  showToast: (message: string, tone?: "success" | "info" | "error") => void;
  setThreads: (value: SetStateAction<ThreadRecord[]>) => void;
  activeThread: ThreadRecord | null;
  viewModeRef: RefObject<"thread" | "hub">;
  activeThreadIdRef: RefObject<string | null>;
  handleSelectThread: (thread: ThreadRecord, question?: { focus: boolean; }, review?: boolean) => Promise<void>;
  handleNewThread: (workspaceId: string, opts?: { draft?: string; title?: string; agent?: string; mode?: ThreadMode; }) => Promise<string | undefined>;
  setPromptForKey: (key: string, nextVal: string | ((cur: string) => string)) => void;
  theme: "dark" | "light";
}

export function useAutoRunJobs({ booting, authBlocked, setAutoRunState, setAutoRunLink, autoRunSheetOpen, viewMode, activeThreadId, activeAutoRun, runsByThreadRef, attachToRunSnapshot, loadThreadMessages, composerRef, setAutoRunSheetOpen, threadsRef, showToast, setThreads, activeThread, viewModeRef, activeThreadIdRef, handleSelectThread, handleNewThread, setPromptForKey, theme }: UseAutoRunJobsInputs) {
  // Auto-run supervisor stream (ADR 0027). Snapshots are complete; the stream reconnects itself.
  useEffect(() => {
    if (booting || authBlocked) return;
    const ac = new AbortController();
    void followAutoRuns((state) => setAutoRunState(state), ac.signal, setAutoRunLink);
    return () => ac.abort();
  }, [booting, authBlocked]);

  // A push link (?autoRuns=1) opened the card: drop the parameter so a reload doesn't.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("autoRuns") !== "1") return;
    params.delete("autoRuns");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }, []);

  // Record post-merge exposures for Home, Thread, and Auto-runs (deduped per 30 min).
  const exposureAtRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (booting || authBlocked) return;
    const surface = autoRunSheetOpen ? "auto-runs" : viewMode === "thread" && activeThreadId ? "thread" : "home";
    const route = autoRunSheetOpen ? "/?autoRuns=1" : viewMode === "thread" ? "/thread" : "/";
    const nowMs = Date.now();
    const last = exposureAtRef.current.get(surface) ?? 0;
    if (nowMs - last < 30 * 60_000) return;
    exposureAtRef.current.set(surface, nowMs);
    void reportFindingExposure({ route, surface }).catch(() => {
      exposureAtRef.current.delete(surface);
    });
  }, [booting, authBlocked, autoRunSheetOpen, viewMode, activeThreadId]);

  // An open auto-run thread follows each new agent turn (a steer starts one) and picks up
  // the receipt when the run finishes.
  const autoRunHubRunId = activeAutoRun?.hubRunId;
  useEffect(() => {
    if (!activeThreadId || !autoRunHubRunId || runsByThreadRef.current[activeThreadId]) return;
    const threadId = activeThreadId;
    let cancelled = false;
    void (async () => {
      const run = await fetchActiveRun(threadId).catch(() => null);
      if (!run || cancelled || runsByThreadRef.current[threadId]) return;
      await attachToRunSnapshot(threadId, run);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeThreadId, autoRunHubRunId, attachToRunSnapshot]);

  const autoRunStatusKey = activeAutoRun
    ? `${activeAutoRun.id}:${activeAutoRun.status}:${activeAutoRun.revert?.status ?? ""}:${activeAutoRun.steers?.length ?? 0}`
    : "";
  const autoRunStatusKeyRef = useRef("");
  useEffect(() => {
    const previous = autoRunStatusKeyRef.current;
    autoRunStatusKeyRef.current = autoRunStatusKey;
    if (!autoRunStatusKey || !activeThreadId || previous.split(":")[0] !== autoRunStatusKey.split(":")[0]) return;
    if (previous === autoRunStatusKey) return;
    void loadThreadMessages(activeThreadId).catch(() => undefined);
  }, [autoRunStatusKey, activeThreadId, loadThreadMessages]);

  const focusMessageBox = () => {
    focusNativeComposer();
    window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
  };

  /** Where the back arrow of a job's page leads on the phone: the thread Luka came from, else Home. */
  const beforeJobRef = useRef<string | null>(null);
  /** Opens a job's page (a run's hidden thread), fetching it first when this tab hasn't seen it yet. */
  async function openAutoRunThread(threadId: string, write = false) {
    setAutoRunSheetOpen(false);
    let thread = threadsRef.current.find((t) => t.id === threadId);
    if (!thread) {
      const data = await fetchThread(threadId).catch(() => null);
      if (!data) {
        showToast("That thread is gone", "error");
        return;
      }
      thread = data.thread;
      const found = thread;
      setThreads((prev) => (prev.some((t) => t.id === found.id) ? prev : [found, ...prev]));
    }
    if (thread.autoRunId && !activeThread?.autoRunId) beforeJobRef.current = viewModeRef.current === "thread" ? activeThreadIdRef.current : null;
    await handleSelectThread(thread);
    if (write) focusMessageBox();
  }

  /** "Fix it in a thread": the thread that has the job, or a new one with the diagnosis ready to send. */
  async function fixInThread(runId: string) {
    const fix = await fetchAutoRunFix(runId);
    if (fix.threadId) return openAutoRunThread(fix.threadId);
    setAutoRunSheetOpen(false);
    const threadId = await handleNewThread(fix.workspaceId, { title: fix.title, draft: fix.draft, mode: "edit" });
    if (!threadId) return;
    try {
      const res = await handAutoRunToThread(runId, threadId);
      if (res.state) setAutoRunState(res.state);
    } catch (err) {
      showToast(`The job still shows in Auto-runs: ${err instanceof Error ? err.message : "the hub didn't answer"}`, "error");
    }
  }

  /** On a job's page a message goes to its agent, into the job, or starts the next job: the server says which. */
  async function sendToJob(text: string) {
    const thread = activeThread;
    const page = activeAutoRun?.page;
    if (!thread || !page) {
      showToast("The job is still loading. Try again in a moment.", "error");
      return;
    }
    const { mode } = page.input;
    setPromptForKey(thread.id, "");
    try {
      if (mode === "steer") {
        const res = await steerAutoRun(page.runId, text);
        if (res.state) setAutoRunState(res.state);
        showToast(`${activeAutoRun.agent.family} ${res.mode === "live" ? "reads it and carries on" : "picks it up again"}`, "success");
      } else if (mode === "detail" && page.jobId !== undefined) {
        const res = await addJobDetail(page.jobId, { text, runId: page.runId });
        if (res.state) setAutoRunState(res.state);
        showToast("Added. The job is in line again", "success");
      } else {
        const res = await reportFriction({ note: text, route: "/thread", width: window.innerWidth, theme, follows: page.runId });
        showToast(res.message ?? "Added as a new job", "success");
      }
    } catch (err) {
      setPromptForKey(thread.id, (cur) => cur || text);
      showToast(err instanceof Error ? err.message : "Could not send it", "error");
    }
  }
  return { beforeJobRef, sendToJob, openAutoRunThread, fixInThread, focusMessageBox };
}
