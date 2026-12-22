import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useHubReach } from "../../hooks/useHubReach.ts";
import { ApiError } from "../../shared/api/client.ts";
import { confirmProof, fetchProof, runProof, stopProof } from "../../shared/api/proof.ts";
import type { ProofNeeds, ProofView } from "../../shared/types/proof.ts";
import { ProofPart } from "./ProofPart.tsx";
import { ProofSheet } from "./ProofSheet.tsx";
import { fixPrompt, sheetView, type ProofNote } from "./proofText.ts";
import { ProofWatch, type ProofShown } from "./proofWatch.ts";

interface ThreadProofInputs {
  /** A thread with a folder of its own, or null. */
  threadId: string | null;
  /** Grows when the folder has other files, also while a reader holds the old ones. 0: not read yet. */
  files: number;
  /** Grows each time the folder was read again, whatever was in it. */
  reads: number;
  /** Why they could not be read. */
  trouble?: string;
  /** The hub said the folder moved, and what it holds now is still being read. */
  moving: boolean;
  /** The hub stopped saying what happens, and nothing was read since. */
  lost: boolean;
  /** The newest moment of the hub's own runs in this thread. */
  mark: string | null;
  /** A turn is running: its own end asks again. */
  busy: boolean;
  /** Sends the failing lines to the engine that wrote the code, when the hub knows it. */
  onFix: (prompt: string, writer: ProofView["writer"]) => void;
}

/** The state of the thread's code: one quiet part for the finished line, and the sheet behind it. */
export function useThreadProof({ threadId, files, reads, trouble, moving, lost, mark, busy, onFix }: ThreadProofInputs): { proofPart: ReactNode; proofSheet: ReactNode } {
  const [shown, setShown] = useState<ProofShown>({ threadId: null, view: null, trust: "old", acting: false });
  const [openFor, setOpenFor] = useState<string | null>(null);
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
  const known = Boolean(files || trouble);
  const away = useHubReach().kind === "lost" || lost;
  // Something happened, or could have happened without a word.
  useLayoutEffect(() => { watch.doubt(); }, [watch, threadId, files, trouble, moving, away, busy]);
  useLayoutEffect(() => {
    // The first reading of the folder comes right after a thread opens. Asking before it means asking twice.
    if (threadId && !busy && known && !away) watch.look();
  }, [watch, threadId, files, reads, trouble, known, away, busy]);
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
  const sure = shown.trust === "sure" && !moving && !away && !busy;
  const drawn = view && !busy && (sure || (shown.trust !== "old" && view.state !== "proven")) ? view : null;
  const act = async (work: (id: string) => Promise<ProofView | ProofNeeds>, about?: string): Promise<boolean> => {
    if (!threadId || shown.acting) return false;
    const say = (next: ProofNote) => { if (opened.current === threadId) setNote({ ...next, threadId }); };
    setNote(null);
    try {
      const needs = await watch.act(work);
      if (needs) say({ text: needs.reason, about, risky: needs.kind === "risky" });
      return !needs;
    } catch (err) {
      // Anything but the hub's own words is a connection that failed.
      say({ text: err instanceof ApiError && err.message ? err.message : "The hub did not answer. Try again." });
      return false;
    }
  };
  const close = () => { setOpenFor(null); setNote(null); };

  const proofPart = useMemo(
    () => (drawn ? <ProofPart view={drawn} onOpen={() => setOpenFor(threadId)} /> : null),
    [drawn, threadId]
  );
  const proofSheet = open && view ? (
    <ProofSheet
      key={threadId} view={sheetView(view, sure)} busy={shown.acting} note={note?.threadId === threadId ? note : null} onClose={close}
      onRun={(command, confirmed) => act((id) => runProof(id, { ...(command ? { command } : {}), ...(confirmed ? { confirmed } : {}) }), command)}
      onStop={() => void act(stopProof)}
      onConfirm={(runId) => void act((id) => confirmProof(id, runId))}
      onFix={() => { if (view.run) onFix(fixPrompt(view.run), view.writer); close(); }}
    />
  ) : null;
  return { proofPart, proofSheet };
}
