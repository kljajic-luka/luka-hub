import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ThreadMessage, ThreadRecord, WorkspaceWithMeta } from "../types.ts";
import type { SendTarget } from "../utils/sendTargets.ts";
import { ReplyPanel } from "../components/questions/ReplyPanel.tsx";

interface Options {
  threads: readonly ThreadRecord[];
  workspaces: readonly Pick<WorkspaceWithMeta, "id" | "name">[];
  messagesByThread: Record<string, ThreadMessage[]>;
  /** Loads a thread's messages into the page without opening it. */
  loadThreadMessages: (threadId: string) => Promise<unknown>;
  /** The card's own send: the same request as the card in the thread. */
  answer: (
    threadId: string,
    messageId: string,
    answers: Record<string, string | string[]>,
    formatted: string,
    targetAgent?: string,
    notes?: Record<string, string>
  ) => Promise<void>;
  sendTargetsFor: (thread: ThreadRecord) => SendTarget[];
  /** The dock in this page: the panel opens at its right edge. */
  dockRef: RefObject<HTMLElement | null>;
  sheet: boolean;
  openThread: (thread: ThreadRecord) => void;
  announce: (message: string) => void;
}

/**
 * Reply beside the dock (ADR 0079 decision 3): which thread it answers, its messages loaded
 * without switching the thread on screen, a fresh check before the send, and the focus back to
 * the Reply that opened it.
 */
export function useReplyPanel({ threads, workspaces, messagesByThread, loadThreadMessages, answer, sendTargetsFor, dockRef, sheet, openThread, announce }: Options): {
  open: (thread: ThreadRecord, trigger: HTMLElement) => void;
  close: () => void;
  panel: ReactNode;
} {
  /** `row`: the dock row Reply sat on (its project's or its thread's), for the focus once Reply goes. */
  const [state, setState] = useState<{ threadId: string; trigger: HTMLElement; row: HTMLElement | null; at: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadSeq = useRef(0);

  const load = useCallback(async (threadId: string) => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    try {
      await loadThreadMessages(threadId);
    } catch (err) {
      if (seq === loadSeq.current) setLoadError(err instanceof Error ? `Could not load the question: ${err.message}` : "Could not load the question.");
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [loadThreadMessages]);

  const open = useCallback((thread: ThreadRecord, trigger: HTMLElement) => {
    const row = trigger.closest("[data-craft='sidebar-row']")?.querySelector<HTMLElement>("[data-nav-row]") ?? null;
    setState((cur) => (cur?.threadId === thread.id ? null : { threadId: thread.id, trigger, row, at: Date.now() }));
  }, []);

  // Each opening reads the thread fresh: the question may have been answered on another device.
  useEffect(() => {
    if (state) void load(state.threadId);
  }, [state, load]);

  const close = useCallback(() => setState(null), []);

  const stateRef = useRef(state);
  stateRef.current = state;
  const finish = useCallback((reason: "sent" | "dismiss") => {
    const cur = stateRef.current;
    if (!cur) return;
    setState(null);
    const thread = threads.find((t) => t.id === cur.threadId);
    if (reason === "sent" && thread) announce(`Answer sent to ${thread.title}`);
    const trigger = cur.trigger;
    requestAnimationFrame(() => {
      // Back to the Reply that opened it; once sent it may be gone, so the dock takes the focus.
      if (trigger.isConnected && !trigger.closest("[hidden],[inert]")) trigger.focus({ preventScroll: true });
      else (cur.row?.isConnected ? cur.row : trigger.ownerDocument.querySelector<HTMLElement>("[data-calm-sidebar] [data-nav-row]"))?.focus({ preventScroll: true });
    });
  }, [announce, threads]);

  const thread = state ? threads.find((t) => t.id === state.threadId) : undefined;
  const project = thread ? workspaces.find((w) => w.id === thread.workspaceId) : undefined;
  const panel = state && thread ? (
    <ReplyPanel
      key={`${state.threadId}-${state.at}`}
      thread={thread}
      projectName={project?.name ?? "Project"}
      messages={messagesByThread[thread.id]}
      loading={loading}
      loadError={loadError}
      trigger={state.trigger}
      dockRight={dockRef.current?.getBoundingClientRect().right ?? 0}
      sheet={sheet}
      sendTargets={sendTargetsFor(thread)}
      onSubmit={async (messageId, answers, formatted, targetAgent, notes) => {
        // Still waiting, and still this question? Read it again first (another tab, another device).
        await loadThreadMessages(thread.id);
        await answer(thread.id, messageId, answers, formatted, targetAgent, notes);
      }}
      onClose={finish}
      onOpenThread={() => {
        setState(null);
        openThread(thread);
      }}
    />
  ) : null;

  return { open, close, panel };
}
