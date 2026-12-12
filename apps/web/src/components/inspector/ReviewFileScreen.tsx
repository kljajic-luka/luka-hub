import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useNativeSheet } from "../../hooks/useNativeSheet.ts";
import { FileBody, type FileBodyProps, type ReviewFile } from "./ReviewLines.tsx";

/**
 * One file over the whole phone screen (ADR 0058, slice 4): always one column, with Previous and
 * Next in the list's own order under the thumb. The list stays where it was behind it.
 */
export function ReviewFileScreen({ file, at, total, body, viewed, updates, onToggleViewed, onMove, onClose, returnFocus }: {
  file: ReviewFile;
  at: number;
  total: number;
  body: FileBodyProps;
  viewed: boolean;
  updates: ReactNode;
  onToggleViewed: () => void;
  onMove: (by: 1 | -1) => void;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const sheetRoot = useNativeSheet(true, onClose, { id: "review-file", detent: "large" });
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [file.key]);
  const slash = file.path.lastIndexOf("/") + 1;
  const where = `${at + 1} of ${total}`;
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }} modal={!sheetRoot}>
      <Dialog.Portal container={sheetRoot ?? undefined}>
        <Dialog.Content
          aria-describedby={undefined}
          data-craft="review-screen"
          data-file={file.key}
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => { e.preventDefault(); returnFocus(); }}
          // Escape closes this file, not the review under it.
          onKeyDown={(e) => { if (e.key === "Escape") e.stopPropagation(); }}
          className={sheetRoot ? "native-sheet-content" : "fixed inset-0 z-[70] flex flex-col bg-surface-sidebar pt-[env(safe-area-inset-top)]"}
        >
          <div className="flex shrink-0 items-center gap-1 border-b border-hairline py-1 pl-4 pr-1.5">
            <div className="min-w-0 flex-1 py-1">
              <Dialog.Title className="font-mono text-ui font-semibold text-fg [overflow-wrap:anywhere]">{file.path.slice(slash)}</Dialog.Title>
              <p className="text-caption text-fg-3 [overflow-wrap:anywhere]">{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path.slice(0, slash)}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close full screen" className="btn-icon"><X className="h-4 w-4" /></button>
          </div>
          <div className="relative min-h-0 flex-1">
            {updates && <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center pt-1.5">{updates}</div>}
            <div ref={scroller} className="h-full overflow-y-auto overscroll-contain [overflow-anchor:none]">
              <FileBody key={file.key} {...body} split={false} />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 border-t border-hairline px-2 pb-[max(0.25rem,env(safe-area-inset-bottom))] pt-1">
            <button type="button" className="btn btn-ghost" disabled={at === 0} onClick={() => onMove(-1)} aria-label="Previous file"><ChevronLeft className="h-4 w-4" />Previous</button>
            <span role="status" className="min-w-0 flex-1 truncate text-center text-meta tabular-nums text-fg-3"><span className="sr-only">{file.path.slice(slash)}, </span>{where}</span>
            <label className="flex min-h-[44px] min-w-[44px] cursor-default items-center justify-center gap-1.5 px-1 text-meta text-fg-3">
              <input type="checkbox" checked={viewed} onChange={onToggleViewed} aria-label={`Viewed ${file.path}`} />
              Viewed
            </label>
            <button type="button" className="btn btn-ghost" disabled={at === total - 1} onClick={() => onMove(1)} aria-label="Next file">Next<ChevronRight className="h-4 w-4" /></button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
