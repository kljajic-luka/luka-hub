import { useCallback, useEffect, useRef, useState } from "react";
import type { ThreadRecord } from "../types.ts";
import { escapeReturns, NESTED_LAYER, nextReturnTarget, type DraftReturnTarget } from "../utils/draftReturn.ts";

interface Options {
  viewMode: string;
  activeThreadId: string | null;
  /** Read at the moment a draft opens: the thread being left. */
  current: () => { viewMode: string; threadId: string | null; workspaceId: string | null };
  threads: () => readonly ThreadRecord[];
  selectThread: (thread: ThreadRecord) => Promise<void> | void;
  /** The message box, which may keep Esc's default. */
  composer: () => HTMLElement | null;
}

/**
 * New draft, then Esc (ADR 0079 decision 2): back to the thread, its scroll and the control that
 * opened the draft. Menus, dialogs, a rename field and an IME composition take Esc first.
 */
export function useDraftReturn({ viewMode, activeThreadId, current, threads, selectThread, composer }: Options) {
  const [target, setTarget] = useState<DraftReturnTarget | null>(null);
  const targetRef = useRef<DraftReturnTarget | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const pendingTrigger = useRef<HTMLElement | null>(null);

  const set = (next: DraftReturnTarget | null) => {
    targetRef.current = next;
    setTarget(next);
  };

  /** The control about to open a draft, so focus can go back to it. */
  const noteTrigger = useCallback((el: HTMLElement | null) => {
    pendingTrigger.current = el;
  }, []);

  /** Called as a draft opens, before the view changes. */
  const remember = useCallback(() => {
    const next = nextReturnTarget(targetRef.current, current());
    if (next !== targetRef.current) trigger.current = pendingTrigger.current;
    pendingTrigger.current = null;
    set(next);
  }, [current]);

  // A thread opened (by a row, a send or Esc itself) or Home: the way back is spent.
  useEffect(() => {
    if (activeThreadId || viewMode !== "thread") set(null);
  }, [activeThreadId, viewMode]);

  const drafting = viewMode === "thread" && !activeThreadId && target !== null;
  useEffect(() => {
    if (!drafting) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      const docs = new Set([document, el?.ownerDocument].filter((d): d is Document => Boolean(d)));
      const layerOpen = [...docs].some((d) => d.querySelector(NESTED_LAYER));
      const field = el?.closest('input, textarea, select, [contenteditable="true"]');
      const inOtherField = Boolean(field && field !== composer());
      if (!escapeReturns(e, { hasTarget: targetRef.current !== null, layerOpen, inOtherField })) return;
      const back = targetRef.current;
      const thread = back ? threads().find((t) => t.id === back.threadId && !t.archivedAt) : undefined;
      set(null);
      if (!thread) return;
      e.preventDefault();
      const focusAfter = trigger.current;
      trigger.current = null;
      void Promise.resolve(selectThread(thread)).then(() => {
        requestAnimationFrame(() => {
          if (focusAfter?.isConnected) focusAfter.focus({ preventScroll: true });
        });
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drafting, threads, selectThread, composer]);

  return { returnTarget: target, remember, noteTrigger };
}
