import * as Dialog from "@radix-ui/react-dialog";
import { Flag, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { reportFriction } from "../api.ts";
import { frictionReply } from "../utils/autoRunSupervisor.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";

type Phase = { kind: "idle" } | { kind: "sending" } | { kind: "done"; text: string } | { kind: "error"; text: string };

/**
 * "This got in my way" (ADR 0032, slice 2): one tap from the header on any screen. Luka
 * says in a few words what slowed him down; the hub adds the screen, the width and the
 * theme, and the note becomes a finding the next auto-run batch can claim.
 */
export function FrictionButton({ route, view }: { route: string; view: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const closeTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
  }, []);

  const width = typeof window === "undefined" ? undefined : window.innerWidth;
  const ready = note.trim().length >= 3 && phase.kind !== "sending";

  const send = () => {
    if (!ready) return;
    setPhase({ kind: "sending" });
    const theme = document.documentElement.getAttribute("data-theme") ?? undefined;
    reportFriction({ note: note.trim(), route, view, ...(width ? { width } : {}), ...(theme ? { theme } : {}) })
      .then((res) => {
        setPhase({ kind: "done", text: frictionReply(res.finding, res.created) });
        setNote("");
        closeTimer.current = window.setTimeout(() => setOpen(false), 2600);
      })
      .catch((err: unknown) => setPhase({ kind: "error", text: err instanceof Error ? err.message : String(err) }));
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setPhase({ kind: "idle" });
        if (!next && closeTimer.current) window.clearTimeout(closeTimer.current);
      }}
    >
      <Dialog.Trigger asChild>
        <button type="button" className="btn-icon" aria-label="This got in my way" title="This got in my way: add it to the auto-run queue">
          <Flag className="h-[17px] w-[17px]" />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          className="anim-sheet fixed inset-x-3 top-[calc(env(safe-area-inset-top)+60px)] z-50 rounded-[16px] bg-[var(--bg-elevated)] p-4 shadow-[var(--shadow-elevated)] outline-none md:left-auto md:right-4 md:w-[400px]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Dialog.Title className="text-[15px] font-semibold text-[var(--text-primary)]">What got in your way?</Dialog.Title>
              <Dialog.Description className="mt-0.5 truncate text-[12px] text-[var(--text-muted)]">
                On {view}
                {width ? ` · ${width} px` : ""}. It goes to the auto-run queue.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="btn-icon -mr-2 -mt-1" aria-label="Close">
                <X className="h-[17px] w-[17px]" />
              </button>
            </Dialog.Close>
          </div>
          {phase.kind === "done" ? (
            <p role="status" className="mt-3 text-[13.5px] leading-snug text-[var(--text-primary)]">
              {phase.text}
            </p>
          ) : (
            <>
              <FieldWithCopy value={note} label="friction note" multiline className="mt-3">
                <textarea
                  autoFocus
                  value={note}
                  maxLength={600}
                  rows={3}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder="Had to scroll to find Resume after coming back"
                  aria-label="What got in your way"
                  className="w-full resize-none rounded-[12px] bg-[var(--bg-card)] py-2.5 pl-3 pr-9 text-[14px] leading-snug text-[var(--text-primary)] outline-none placeholder:text-[var(--text-subtle)] focus-visible:shadow-[0_0_0_2px_var(--accent-soft)]"
                />
              </FieldWithCopy>
              {phase.kind === "error" && (
                <p role="alert" className="mt-2 text-[12.5px] text-[var(--status-err)]">
                  {phase.text}
                </p>
              )}
              <div className="mt-3 flex items-center justify-end gap-2">
                <Dialog.Close asChild>
                  <button type="button" className="btn btn-sm hit-44 btn-ghost">
                    Cancel
                  </button>
                </Dialog.Close>
                <button type="button" className="btn btn-sm hit-44 btn-primary" disabled={!ready} aria-busy={phase.kind === "sending"} onClick={send}>
                  {phase.kind === "sending" && <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                  Add to the queue
                </button>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
