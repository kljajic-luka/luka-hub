import * as Dialog from "@radix-ui/react-dialog";
import { Check, Copy, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, fetchSentHandoffBrief, type SentHandoffBrief } from "../api.ts";
import { useNativeSheet } from "../hooks/useNativeSheet.ts";
import { copyToClipboard, getAgentVisual } from "../utils/format.ts";
import { hapticFor } from "../utils/haptics.ts";
import { briefSummary } from "../utils/sendTargets.ts";
import { SheetGrabber } from "./SheetGrabber.tsx";

export interface HandoffBriefTarget {
  threadId: string;
  turnSeq: number;
  /** The engine refused its saved session and got the full brief: open that one. */
  fellBack: boolean;
  /** Shown while the brief loads, so the sheet has its title from the first frame. */
  toAgent: string;
}

type LoadState =
  | { status: "loading"; slow: boolean }
  | { status: "ready"; brief: SentHandoffBrief }
  | { status: "error"; message: string; gone: boolean };

/** A load faster than this shows nothing in between; a slower one says what it is doing. */
const SLOW_MS = 300;
const COPIED_MS = 1800;

/**
 * View brief (ADR 0057): the handoff exactly as the engine received it, read-only. A
 * right-hand sheet on desktop, a bottom sheet on phones and the app's own sheet on iPhone.
 */
export function HandoffBriefSheet({ target, onClose }: { target: HandoffBriefTarget; onClose: () => void }) {
  const sheetRoot = useNativeSheet(true, onClose, { id: "brief", detent: "large" });
  const [load, setLoad] = useState<LoadState>({ status: "loading", slow: false });
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: "loading", slow: false });
    const slow = window.setTimeout(() => {
      if (!cancelled) setLoad((cur) => (cur.status === "loading" ? { status: "loading", slow: true } : cur));
    }, SLOW_MS);
    fetchSentHandoffBrief(target.threadId, target.turnSeq, target.fellBack)
      .then((brief) => {
        if (!cancelled) setLoad({ status: "ready", brief });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const gone = err instanceof ApiError && err.status === 404;
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        setLoad({
          status: "error",
          gone,
          message: gone
            ? "The brief for this turn is no longer on disk."
            : offline
              ? "You are offline. The brief is kept on the hub; try again once you are back."
              : err instanceof Error && err.message ? err.message : "Could not load the brief."
        });
      })
      .finally(() => window.clearTimeout(slow));
    return () => {
      cancelled = true;
      window.clearTimeout(slow);
    };
  }, [target.threadId, target.turnSeq, target.fellBack, attempt]);

  const copy = useCallback(async (text: string) => {
    if (!(await copyToClipboard(text))) return;
    hapticFor("copy");
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }, []);

  const ready = load.status === "ready" ? load.brief : null;
  const toName = getAgentVisual(ready?.toAgent ?? target.toAgent).shortName;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()} modal={!sheetRoot}>
      <Dialog.Portal container={sheetRoot ?? undefined}>
        {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)] md:bg-[color-mix(in_srgb,var(--scrim)_55%,transparent)]" />}
        <Dialog.Content
          aria-describedby={undefined}
          data-handoff-brief
          onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
          className={
            sheetRoot
              ? "mdfile-sheet native-sheet-content"
              : "mdfile-sheet anim-sheet fixed inset-x-0 bottom-0 z-50 flex h-[92dvh] flex-col rounded-t-2xl bg-surface-raised shadow-[var(--shadow-elevated)] md:inset-y-0 md:left-auto md:right-0 md:h-auto md:w-[min(760px,94vw)] md:rounded-none md:border-l md:border-hairline"
          }
        >
          {!sheetRoot && <SheetGrabber className="md:hidden" />}

          <header className="border-b border-hairline px-3.5 pb-2.5 pt-1 md:px-5 md:py-3">
            <div className="flex items-center gap-2.5">
              <Dialog.Title className="min-w-0 flex-1 truncate text-title font-semibold leading-tight text-fg">
                Brief sent to {toName}
              </Dialog.Title>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={!ready}
                  onClick={() => ready && void copy(ready.markdown)}
                  className="btn btn-ghost btn-sm hit-44"
                  aria-label={copied ? "Copied the brief" : "Copy the brief"}
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-success-fg" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>
                <Dialog.Close asChild>
                  <button type="button" aria-label="Close" className="btn-icon btn-icon-sm hit-44">
                    <X className="h-4 w-4" />
                  </button>
                </Dialog.Close>
              </div>
            </div>
            {/* Its own row, there from the first frame, so the header keeps its height. */}
            <p data-brief-summary className="mt-0.5 min-h-[1.25rem] break-words text-meta text-fg-3">
              {ready ? briefSummary(ready, target.fellBack) : "Exactly what the engine received"}
            </p>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-selectable>
            {load.status === "loading" && load.slow && (
              <p role="status" className="px-5 py-4 text-ui text-fg-3">Loading the brief…</p>
            )}
            {load.status === "error" && (
              <div role="alert" className="flex flex-col items-start gap-3 px-5 py-4">
                <p className="text-ui text-fg-2">{load.message}</p>
                {!load.gone && (
                  <button type="button" className="btn btn-sm min-h-[44px] bg-surface-overlay hairline sm:min-h-0" onClick={() => setAttempt((n) => n + 1)}>
                    Try again
                  </button>
                )}
              </div>
            )}
            {ready && (
              <pre className="m-0 whitespace-pre-wrap px-5 py-4 pb-[max(24px,env(safe-area-inset-bottom))] font-mono text-meta leading-relaxed text-fg [overflow-wrap:anywhere]">
                {ready.markdown}
              </pre>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
