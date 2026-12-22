import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { confirmProof, fetchProof, runProof, stopProof } from "../../shared/api/proof.ts";
import type { ProofNeeds, ProofView } from "../../shared/types/proof.ts";
import { ProofPart } from "./ProofPart.tsx";
import { ProofSheet } from "./ProofSheet.tsx";
import { fixPrompt, sheetView, type ProofNote } from "./proofText.ts";
import { ProofWatch, type ProofShown } from "./proofWatch.ts";

interface ThreadProofInputs {
  /** A thread with a folder of its own, or null. */
  threadId: string | null;
  /** A new value each time the folder's changes were read again, also while a reader holds them. */
  changes: unknown;
  /** Why they could not be read. */
  trouble?: string;
  /** The hub said the folder moved, and what it holds now is still being read. */
  moving: boolean;
  /** The newest moment of the hub's own runs in this thread. */
  mark: string | null;
  /** A turn is running: its own end asks again. */
  busy: boolean;
  /** Sends the failing lines to the engine that wrote the code, when the hub knows it. */
  onFix: (prompt: string, writer: ProofView["writer"]) => void;
}

/** The state of the thread's code: one quiet part for the finished line, and the sheet behind it. */
export function useThreadProof({ threadId, changes, trouble, moving, mark, busy, onFix }: ThreadProofInputs): { proofPart: ReactNode; proofSheet: ReactNode } {
  const [shown, setShown] = useState<ProofShown>({ threadId: null, view: null, trust: "old" });
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [note, setNote] = useState<(ProofNote & { threadId: string }) | null>(null);
  // A sheet left open in another thread is closed, or it would open by itself on the way back.
  if (openFor !== null && openFor !== threadId) {
    setOpenFor(null);
    setNote(null);
  }
  const open = Boolean(threadId && openFor === threadId);
  const opened = useRef<string | null>(null);
  useEffect(() => { opened.current = open ? threadId : null; }, [open, threadId]);
  const [watch] = useState(() => new ProofWatch({
    ask: (id) => fetchProof(id, opened.current === id), onChange: setShown, visible: () => !document.hidden
  }));

  // Before the page is drawn, so an old "Proven" is not there for one frame either.
  useLayoutEffect(() => { watch.moved(threadId); }, [watch, threadId, busy]);
  const known = Boolean(changes || trouble);
  useLayoutEffect(() => {
    watch.doubt();
    // The first reading of the folder comes right after a thread opens. Asking before it means asking twice.
    if (threadId && !busy && known) watch.look();
  }, [watch, threadId, changes, trouble, known, busy]);
  useLayoutEffect(() => { if (mark) watch.heard(mark); }, [watch, mark]);
  // The log travels only for an open sheet.
  useEffect(() => { if (open) watch.look(); }, [watch, open]);
  useEffect(() => {
    // Nobody tells a hidden page anything, so it lets go of "Proven" when it hides, not when it is back.
    const look = () => { if (document.hidden) watch.doubt(); else watch.wake(); };
    const events = [[document, "visibilitychange"], [window, "focus"], [window, "online"]] as const;
    for (const [target, name] of events) target.addEventListener(name, look);
    return () => {
      for (const [target, name] of events) target.removeEventListener(name, look);
      watch.stop();
    };
  }, [watch]);

  const view = shown.threadId === threadId ? shown.view : null;
  const sure = shown.trust === "sure" && !moving && !busy;
  const drawn = view && !busy && (sure || (shown.trust !== "old" && view.state !== "proven")) ? view : null;
  const act = async (work: (id: string) => Promise<ProofView | ProofNeeds>, about?: string): Promise<boolean> => {
    if (!threadId || acting) return false;
    const say = (next: ProofNote) => { if (opened.current === threadId) setNote({ ...next, threadId }); };
    setActing(true);
    setNote(null);
    try {
      const needs = await watch.act(work);
      if (needs) say({ text: needs.reason, about, risky: needs.kind === "risky" });
      return !needs;
    } catch (err) {
      say({ text: err instanceof Error && err.message ? err.message : "That did not work. Try again." });
      return false;
    } finally {
      setActing(false);
    }
  };
  const close = () => { setOpenFor(null); setNote(null); };

  const proofPart = useMemo(
    () => (drawn ? <ProofPart view={drawn} onOpen={() => setOpenFor(threadId)} /> : null),
    [drawn, threadId]
  );
  const proofSheet = open && view ? (
    <ProofSheet
      key={threadId} view={sheetView(view, sure)} busy={acting} note={note?.threadId === threadId ? note : null} onClose={close}
      onRun={(command, confirmed) => act((id) => runProof(id, { ...(command ? { command } : {}), ...(confirmed ? { confirmed } : {}) }), command)}
      onStop={() => void act(stopProof)}
      onConfirm={(runId) => void act((id) => confirmProof(id, runId))}
      onFix={() => { if (view.run) onFix(fixPrompt(view.run), view.writer); close(); }}
    />
  ) : null;
  return { proofPart, proofSheet };
}
