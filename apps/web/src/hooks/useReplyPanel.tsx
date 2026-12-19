import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ThreadMessage, ThreadRecord, WorkspaceWithMeta } from "../types.ts";
import type { SendTarget } from "../utils/sendTargets.ts";
import { ReplyPanel } from "../components/questions/ReplyPanel.tsx";
import { clearQuestionDraft } from "../utils/questionDrafts.ts";
import { AnswerUnconfirmed, replyArrival, type ReplyArrival, type ReplyCheck } from "../utils/replyArrival.ts";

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
  /** Checking an answer whose acknowledgement was lost; `at` ties it to one opening of the panel. */
  const [check, setCheck] = useState<{ at: number; phase: ReplyCheck } | null>(null);
  /** Answers sent from here whose arrival is not known yet, by thread: a later opening still knows its own. */
  const [unsure, setUnsure] = useState<Record<string, { messageId: string; sendId: string }>>({});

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
   * Reads the thread again and says whether this panel's answer is in it. Never sends: a lost
   * acknowledgement is settled by the send id alone, and a failed read keeps Retry, not Send.
   */
  const settle = useCallback(async (at: number, threadId: string, messageId: string, sendId: string): Promise<ReplyArrival | null> => {
    const mine = (c: { at: number } | null) => c?.at === at;
    setCheck({ at, phase: "checking" });
    try {
      await loadThreadMessages(threadId);
    } catch {
      setCheck((c) => (mine(c) ? { at, phase: "failed" } : c));
      return null;
    }
    const arrival = replyArrival(messagesOf(threadId) ?? [], messageId, sendId);
    setUnsure(({ [threadId]: _settled, ...rest }) => rest);
    // Ours: the hub took it, so its draft goes as it would have with the acknowledgement.
    if (arrival === "ours") clearQuestionDraft(messageId);
    if (arrival !== "ours") setCheck((c) => (mine(c) ? (arrival === "missing" ? { at, phase: "missing" } : null) : c));
    return arrival;
  }, [loadThreadMessages, messagesOf]);

  const retryCheck = useCallback(async () => {
    const cur = stateRef.current;
    const sent = cur ? unsure[cur.threadId] : undefined;
    if (!cur || !sent) return;
    if ((await settle(cur.at, cur.threadId, sent.messageId, sent.sendId)) === "ours") finish("sent", cur.at);
  }, [finish, settle, unsure]);

  const thread = state ? threads.find((t) => t.id === state.threadId) : undefined;
  const project = thread ? workspaces.find((w) => w.id === thread.workspaceId) : undefined;
  const own = thread ? unsure[thread.id] : undefined;
  const messages = thread ? messagesByThread[thread.id] : undefined;
  const arrived = Boolean(own && messages && replyArrival(messages, own.messageId, own.sendId) === "ours");
  const panel = state && thread ? (
    <ReplyPanel
      key={`${state.threadId}-${state.at}`}
      thread={thread}
      projectName={project?.name ?? "Project"}
      messages={messages}
      loading={loading}
      loadError={loadError}
      check={check?.at === state.at ? check.phase : null}
      arrived={arrived}
      onRetryCheck={() => void retryCheck()}
      trigger={state.trigger}
      dockRight={dockRef.current?.getBoundingClientRect().right ?? 0}
      sheet={sheet}
      sendTargets={sendTargetsFor(thread)}
      onSubmit={async (messageId, answers, formatted, targetAgent, notes) => {
        // Still waiting, and still this question? Read it again first (another tab, another device).
        setCheck(null);
        await loadThreadMessages(thread.id);
        const sendId = `reply-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        try {
          await answer(thread.id, messageId, answers, formatted, targetAgent, notes, sendId);
        } catch (err) {
          // The hub may hold it though the page never heard: only this send id can say it is ours.
          if (!(err instanceof AnswerUnconfirmed)) throw err;
          setUnsure((u) => ({ ...u, [thread.id]: { messageId, sendId } }));
          if ((await settle(state.at, thread.id, messageId, sendId)) === "ours") return;
          throw err;
        }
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
