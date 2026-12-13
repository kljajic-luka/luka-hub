import * as Dialog from "@radix-ui/react-dialog";
import { Flag, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { reportFriction } from "../api.ts";
import { FRICTION_NOTE_MAX, frictionReply } from "../utils/autoRunSupervisor.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";

type Phase = { kind: "idle" } | { kind: "sending" } | { kind: "done"; text: string } | { kind: "error"; text: string };

/**
 * The flag dialog (ADR 0032, slice 2): Luka says in a few words what slowed him down; the hub
 * adds the screen, the width and the theme, and the note becomes a finding the next auto run
 * can claim. Three doors open it: the flag in the header, "Queue as Auto Run" on a thread
 * message (the note starts from that message), and "Add a finding" in the supervisor.
 */
export function FrictionDialog({
  open,
  onOpenChange,
  route,
  view,
  trigger,
  initialNote = "",
  origin,
  title = "What got in your way?",
  layer = "z-50"
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  route: string;
  view: string;
  /** The button that opens it, when the dialog owns one (focus goes back to it). */
  trigger?: ReactNode;
  /** What the note starts as; Luka can edit it before sending. */
  initialNote?: string;
  /** The thread message the note was queued from. */
  origin?: { threadId: string; messageId: string };
  title?: string;
  /** Above the supervisor sheet when it opens from there. */
  layer?: "z-50" | "z-[60]";
}) {
  const [note, setNote] = useState(initialNote);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const closeTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
  }, []);
  // A prefilled opening starts from its message's text; a half-typed note of Luka's own stays.
  useEffect(() => {
    if (!open) return;
    if (initialNote) setNote(initialNote);
    setPhase({ kind: "idle" });
  }, [open, initialNote]);

  const width = typeof window === "undefined" ? undefined : window.innerWidth;
  const ready = note.trim().length >= 3 && note.trim().length <= FRICTION_NOTE_MAX && phase.kind !== "sending";

  const send = () => {
    if (!ready) return;
    setPhase({ kind: "sending" });
    const theme = document.documentElement.getAttribute("data-theme") ?? undefined;
    reportFriction({ note: note.trim(), route, view, ...(width ? { width } : {}), ...(theme ? { theme } : {}), ...(origin ?? {}) })
      .then((res) => {
        setPhase({ kind: "done", text: frictionReply(res.finding, res.created) });
        setNote("");
        closeTimer.current = window.setTimeout(() => onOpenChange(false), 2600);
      })
      .catch((err: unknown) => setPhase({ kind: "error", text: err instanceof Error ? err.message : String(err) }));
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next && closeTimer.current) window.clearTimeout(closeTimer.current);
      }}
    >
      {trigger ? <Dialog.Trigger asChild>{trigger}</Dialog.Trigger> : null}
      <Dialog.Portal>
        <Dialog.Overlay className={`anim-overlay fixed inset-0 ${layer} bg-[var(--scrim)]`} />
        <Dialog.Content
          className={`anim-sheet fixed inset-x-3 top-[calc(env(safe-area-inset-top)+60px)] ${layer} rounded-xl bg-surface-overlay p-4 shadow-[var(--shadow-elevated)] outline-none md:left-auto md:right-4 md:w-[400px]`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Dialog.Title className="text-title font-semibold text-fg">{title}</Dialog.Title>
              <Dialog.Description className="mt-0.5 truncate text-meta text-fg-3">
                {origin ? "From this message" : `On ${view}`}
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
            <p role="status" className="mt-3 text-ui leading-snug text-fg">
              {phase.text}
            </p>
          ) : (
            <>
              <FieldWithCopy value={note} label="friction note" multiline className="mt-3">
                <textarea
                  autoFocus
                  value={note}
                  maxLength={FRICTION_NOTE_MAX}
                  rows={origin ? 5 : 3}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder="Had to scroll to find Resume after coming back"
                  aria-label={origin ? "What the auto run should fix" : "What got in your way"}
                  className="w-full resize-none rounded-lg bg-surface-raised py-2.5 pl-3 pr-9 text-ui leading-snug text-fg outline-none placeholder:text-fg-3 focus-visible:shadow-[0_0_0_2px_var(--color-accent-tint)]"
                />
              </FieldWithCopy>
              {phase.kind === "error" && (
                <p role="alert" className="mt-2 text-meta text-danger-fg">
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

/** "This got in my way": one tap from the header on any screen. */
export function FrictionButton({ route, view }: { route: string; view: string }) {
  const [open, setOpen] = useState(false);
  return (
    <FrictionDialog
      open={open}
      onOpenChange={setOpen}
      route={route}
      view={view}
      trigger={
        <button type="button" className="btn-icon" aria-label="This got in my way" title="This got in my way: add it to the auto-run queue">
          <Flag className="h-[17px] w-[17px]" />
        </button>
      }
    />
  );
}
