import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ThreadMessage, ThreadRecord, WorkspaceWithMeta } from "../types.ts";
import type { SendTarget } from "../utils/sendTargets.ts";
import { ReplyPanel } from "../components/questions/ReplyPanel.tsx";
import { isLiveQuestionCard } from "../utils/decisions.ts";
import { heldAnswer, holdsSend, replyArrival, sendAnswerOnce, settleAnswer, useHeldAnswer, type ReplyArrival } from "../utils/replyArrival.ts";

interface Options {
  threads: readonly ThreadRecord[];
  workspaces: readonly Pick<WorkspaceWithMeta, "id" | "name">[];
  messagesByThread: Record<string, ThreadMessage[]>;
  /** The page's messages of a thread right now, read after a load without waiting for a render. */
  messagesOf: (threadId: string) => ThreadMessage[] | undefined;
  /** Loads a thread's messages into the page without opening it. */
  loadThreadMessages: (threadId: string) => Promise<unknown>;
  /** The card's own send: the same request as the card in the thread. */
  answer: (
    threadId: string,
    messageId: string,
    answers: Record<string, string | string[]>,
    formatted: string,
    targetAgent?: string,
    notes?: Record<string, string>,
    /** This panel's id for the send: the thread, read again, proves an answer arrived by it. */
    clientSendId?: string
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
export function useReplyPanel({ threads, workspaces, messagesByThread, messagesOf, loadThreadMessages, answer, sendTargetsFor, dockRef, sheet, openThread, announce }: Options): {
  open: (thread: ThreadRecord, trigger: HTMLElement) => void;
  close: () => void;
  panel: ReactNode;
} {
  /** `row`: the dock row Reply sat on (its project's or its thread's), for the focus once Reply goes. */
  const [state, setState] = useState<{ threadId: string; trigger: HTMLElement; row: HTMLElement | null; at: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadSeq = useRef(0);
  /**
   * An answer to this thread whose arrival is not settled yet, kept by thread and shared with the
   * card in the thread: a later opening, or the thread itself, still knows it.
   */
  const held = useHeldAnswer(state?.threadId);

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

  const close = useCallback(() => setState(null), []);

  const stateRef = useRef(state);
  stateRef.current = state;
  /** `at`: the opening that asks; a send that settles late never closes a panel opened since. */
  const finish = useCallback((reason: "sent" | "dismiss", at?: number) => {
    const cur = stateRef.current;
    if (!cur || (at !== undefined && cur.at !== at)) return;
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

  /**
   * Reads the thread again and says whether an answer sent to it arrived. Never sends: a lost
   * acknowledgement is settled by the send id alone, and a failed read keeps Retry, not Send.
   */
  const settle = useCallback((threadId: string, messageId: string, sendId: string): Promise<ReplyArrival | null> =>
    settleAnswer(threadId, messageId, sendId, async () => {
      await loadThreadMessages(threadId);
      return messagesOf(threadId);
    }), [loadThreadMessages, messagesOf]);

  /** Checks the opening's held answer again; found as ours, the panel closes as sent. */
  const recheck = useCallback(async (at: number, threadId: string) => {
    const h = heldAnswer(threadId);
    if (!h) return;
    if ((await settle(threadId, h.messageId, h.sendId)) === "ours") finish("sent", at);
  }, [finish, settle]);

  // Each opening reads the thread fresh: the question may have been answered on another device.
  // An answer still held from before is checked by that read, before any Send comes back.
  useEffect(() => {
    if (!state) return;
    if (holdsSend(heldAnswer(state.threadId))) void recheck(state.at, state.threadId);
    else void load(state.threadId);
    // The opening alone: a held answer that changes later is the panel's to show, not to reload.
  }, [state, load]);

  const retryCheck = useCallback(() => {
    const cur = stateRef.current;
    if (cur) void recheck(cur.at, cur.threadId);
  }, [recheck]);

  const thread = state ? threads.find((t) => t.id === state.threadId) : undefined;
  const project = thread ? workspaces.find((w) => w.id === thread.workspaceId) : undefined;
  const messages = thread ? messagesByThread[thread.id] : undefined;
  // A held answer whose question the thread no longer asks is settled: the thread says so.
  const live = held && (!messages || isLiveQuestionCard(messages, held.messageId)) ? held : undefined;
  const arrived = Boolean(held && messages && replyArrival(messages, held.messageId, held.sendId) === "ours");
  const panel = state && thread ? (
    <ReplyPanel
      key={`${state.threadId}-${state.at}`}
      thread={thread}
      projectName={project?.name ?? "Project"}
      messages={messages}
      loading={loading}
      loadError={loadError}
      check={live?.phase ?? null}
      arrived={arrived}
      onRetryCheck={retryCheck}
      trigger={state.trigger}
      dockRight={dockRef.current?.getBoundingClientRect().right ?? 0}
      sheet={sheet}
      sendTargets={sendTargetsFor(thread)}
      onSubmit={async (messageId, answers, formatted, targetAgent, notes) => {
        // Still waiting, and still this question? Read it again first (another tab, another device).
        await loadThreadMessages(thread.id);
        const went = await sendAnswerOnce({
          threadId: thread.id,
          from: "reply",
          send: (sendId) => answer(thread.id, messageId, answers, formatted, targetAgent, notes, sendId),
          settle: (sendId) => settle(thread.id, messageId, sendId)
        });
        // Elsewhere, or a check that could not reach the hub: the panel shows that, not "sent".
        return went === "sent" || went === "ours";
      }}
      onClose={(reason) => finish(reason, state.at)}
      onOpenThread={() => {
        setState(null);
        openThread(thread);
      }}
    />
  ) : null;

  return { open, close, panel };
}
