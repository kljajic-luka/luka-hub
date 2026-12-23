import { useNativeSheet } from "../hooks/useNativeSheet.ts";
import * as Dialog from "@radix-ui/react-dialog";
import { type ReactNode, useRef } from "react";
import type { RunOutputRecord } from "../types.ts";
import { OutputView, type OutputReading } from "./OutputView.tsx";

const CloseDialog = ({ children }: { children: ReactNode }) => <Dialog.Close asChild>{children}</Dialog.Close>;

interface OutputPreviewModalProps extends OutputReading {
  output: RunOutputRecord | null;
  onClose: () => void;
  collection?: { label: string; list: ReactNode; back: () => void; trigger: () => HTMLElement | null };
  onDelete?: (id: string) => Promise<void>;
  onReturnFocus?: () => void;
}

export function OutputPreviewModal({
  output,
  onClose,
  onDelete,
  collection,
  onReturnFocus,
  ...reading
}: OutputPreviewModalProps) {
  // The iPhone app shows this in its own full-height sheet (ADR 0048 F5).
  const sheetRoot = useNativeSheet(Boolean(output || collection), onClose, { id: "output", detent: "large" });
  const escape = useRef<(() => boolean) | null>(null);
  if (!output && !collection) return null;

  function shell(preview?: ReactNode) {
    return (
      <Dialog.Root open onOpenChange={(open) => !open && (output && collection ? collection.back() : onClose())} modal={!sheetRoot}>
        <Dialog.Portal container={sheetRoot ?? undefined}>
          {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />}
          <Dialog.Content
            aria-describedby={undefined}
            data-craft={output ? "output-viewer" : "output-list"}
            onCloseAutoFocus={collection ? e => {
              e.preventDefault();
              collection.trigger()?.focus({ preventScroll: true });
            } : onReturnFocus ? e => {
              e.preventDefault();
              onReturnFocus();
            } : undefined}
            onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
            onEscapeKeyDown={(e) => {
              if (output && escape.current?.()) e.preventDefault();
            }}
            className={
              sheetRoot
                ? "native-sheet-content native-sheet-overlay"
                : !output
                  ? "fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col overflow-hidden rounded-t-xl bg-surface-overlay pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-elevated)] sm:inset-0 sm:m-auto sm:h-fit sm:max-h-[80dvh] sm:max-w-xl sm:rounded-xl"
                  : "anim-dialog fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface-overlay pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-elevated)] sm:inset-8 sm:rounded-xl sm:pt-0 sm:pb-0"
            }
          >
            {collection && (
              <div className={output ? "hidden" : "flex min-h-0 flex-col"}>
                {!output && <Dialog.Title className="sr-only">{collection.label}</Dialog.Title>}
                {collection.list}
              </div>
            )}
            {preview}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  if (!output) return shell();
  return shell(
    <>
      {collection && (
        <button type="button" autoFocus className="btn btn-ghost hit-44 self-start" onClick={collection.back}>
          ‹ Back to files
        </button>
      )}
      <OutputView output={output} onClose={onClose} onDelete={onDelete} menuRoot={sheetRoot} Title={Dialog.Title} Close={CloseDialog} escape={escape} {...reading} />
    </>
  );
}
