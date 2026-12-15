import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { SheetGrabber } from "../SheetGrabber.tsx";

/**
 * The one-step confirmation shell the composer uses before a send or upload: a sheet on the
 * phone, a centred card on the Mac, closing is the cancel. Callers bring the words and choices.
 */
export function ConfirmSheet({
  open,
  onCancel,
  marker,
  icon,
  title,
  closeLabel,
  children
}: {
  open: boolean;
  onCancel: () => void;
  /** A data attribute that names the sheet for tests, e.g. "data-heavy-send-dialog". */
  marker: `data-${string}`;
  icon?: ReactNode;
  title: string;
  closeLabel: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && open) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          {...{ [marker]: "" }}
          aria-describedby={undefined}
          className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl bg-surface-overlay px-5 pb-5 pt-2 shadow-[var(--shadow-elevated)] sm:inset-x-auto sm:bottom-auto sm:left-[calc(50%-15rem)] sm:top-[16vh] sm:w-[30rem] sm:rounded-xl sm:pt-5"
        >
          <SheetGrabber className="sm:hidden" />
          {open && (
            <>
              <div className="flex items-center justify-between gap-2 pb-2 pt-2 sm:pt-0">
                <div className="flex min-w-0 items-center gap-2">
                  {icon}
                  <Dialog.Title className="truncate text-title font-semibold tracking-[-0.01em] text-fg">{title}</Dialog.Title>
                </div>
                <Dialog.Close asChild>
                  <button type="button" aria-label={closeLabel} className="btn-icon btn-icon-sm hit-44">
                    <X className="h-4 w-4" />
                  </button>
                </Dialog.Close>
              </div>
              {children}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
