import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { confirmProof, fetchProof, runProof, stopProof } from "../../shared/api/proof.ts";
import type { ProofNeeds, ProofView } from "../../shared/types/proof.ts";
import { ProofPart } from "./ProofPart.tsx";
import { ProofSheet } from "./ProofSheet.tsx";
import { fixPrompt, type ProofNote } from "./proofText.ts";

const POLL_MS = 2000;

interface ThreadProofInputs {
  /** A thread with a folder of its own, or null. */
  threadId: string | null;
  /** A new value each time the folder's changes were read again. */
  changes: unknown;
  /** A turn is running: its own end asks again. */
  busy: boolean;
  /** Sends the failing lines to the engine that wrote the code. */
  onFix: (prompt: string) => void;
}

/**
 * The state of the thread's code, asked again whenever the code may have changed. The hub works
 * it out each time, so the page keeps nothing: an answer for another thread, or one that a newer
 * question overtook, is dropped.
 */
export function useThreadProof({ threadId, changes, busy, onFix }: ThreadProofInputs): { proofPart: ReactNode; proofSheet: ReactNode } {
  const [answer, setAnswer] = useState<{ threadId: string; view: ProofView } | null>(null);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [note, setNote] = useState<ProofNote | null>(null);
  const asked = useRef(0);
  const view = answer && answer.threadId === threadId ? answer.view : null;
  const open = Boolean(threadId && openFor === threadId);

  const take = useCallback(async (id: string, ask: Promise<ProofView>) => {
    const mine = ++asked.current;
    const next = await ask;
    if (mine === asked.current) setAnswer({ threadId: id, view: next });
  }, []);
  const load = useCallback(() => {
    // A failed question leaves no old answer behind: a stale "Proven" is worse than nothing.
    if (threadId && !document.hidden) void take(threadId, fetchProof(threadId, open)).catch(() => setAnswer(null));
  }, [threadId, open, take]);

  useEffect(() => { if (!busy) load(); }, [load, changes, busy]);
  useEffect(() => {
    const events = [[document, "visibilitychange"], [window, "focus"], [window, "online"]] as const;
    for (const [target, name] of events) target.addEventListener(name, load);
    return () => { for (const [target, name] of events) target.removeEventListener(name, load); };
  }, [load]);
  const checking = view?.state === "checking";
  useEffect(() => {
    if (!checking) return;
    const timer = window.setInterval(load, POLL_MS);
    return () => window.clearInterval(timer);
  }, [checking, load]);

  const act = async (work: (id: string) => Promise<ProofView | ProofNeeds>, command?: string): Promise<boolean> => {
    if (!threadId || acting) return false;
    setActing(true);
    setNote(null);
    try {
      const reply = await work(threadId);
      if ("needs" in reply) {
        setNote({ text: reply.needs.reason, about: command, risky: reply.needs.kind === "risky" });
        return false;
      }
      await take(threadId, Promise.resolve(reply));
      return true;
    } catch (err) {
      setNote({ text: err instanceof Error && err.message ? err.message : "That did not work. Try again." });
      return false;
    } finally {
      setActing(false);
    }
  };
  const close = () => { setOpenFor(null); setNote(null); };

  const proofPart = useMemo(
    () => (view && !busy ? <ProofPart view={view} onOpen={() => setOpenFor(threadId)} /> : null),
    [view, busy, threadId]
  );
  const proofSheet = open && view ? (
    <ProofSheet
      view={view} busy={acting} note={note} onClose={close}
      onRun={(command, confirmed) => act((id) => runProof(id, { ...(command ? { command } : {}), ...(confirmed ? { confirmed } : {}) }), command)}
      onStop={() => void act(stopProof)}
      onConfirm={(runId) => void act((id) => confirmProof(id, runId))}
      onFix={() => { if (view.run) onFix(fixPrompt(view.run)); close(); }}
    />
  ) : null;
  return { proofPart, proofSheet };
}
