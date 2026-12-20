import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, type ReactNode } from "react";
import { useNativeSheet } from "../../hooks/useNativeSheet.ts";
import { FileBody, type FileBodyProps, type ReviewFile } from "./ReviewLines.tsx";

/**
 * One file over the whole phone screen (ADR 0058 §4 amended by ADR 0075 F50): opens straight
 * to full height at the first changed line (or a routed earlier-version comment line), with
 * Previous and Next in list order, Revert Undo visibility, and exact return to the list row on close.
 */
export function ReviewFileScreen({ file, at, total, body, viewed, updates, notice, undoBanner, actionError, onToggleViewed, onMove, onClose, returnFocus }: {
  file: ReviewFile;
  at: number;
  total: number;
  body: FileBodyProps;
  viewed: boolean;
  updates: ReactNode;
  /** Optional notice when viewing a current file instead of a missing historic turn (F49). */
  notice?: ReactNode;
  /** Eight-second Revert Undo banner (S14), kept visible inside the full-screen phone sheet. */
  undoBanner?: ReactNode;
  /** Action error banner, kept visible inside the full-screen phone sheet. */
  actionError?: ReactNode;
  onToggleViewed: () => void;
  onMove: (by: 1 | -1) => void;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const sheetRoot = useNativeSheet(true, onClose, { id: "review-file", detent: "large" });
  const scroller = useRef<HTMLDivElement>(null);
  const jumpedFor = useRef<string | null>(null);
  const userMoved = useRef<string | null>(null);

  useLayoutEffect(() => {
    jumpedFor.current = null;
    userMoved.current = null;
    scroller.current?.scrollTo({ top: 0 });
  }, [file.key]);

  const jumpToFirstChange = useCallback((hasChange: boolean, didJumpToTarget?: boolean) => {
    if (jumpedFor.current === file.key || userMoved.current === file.key) return;
    jumpedFor.current = file.key;
    if (didJumpToTarget || !hasChange) return;
    requestAnimationFrame(() => {
      if (userMoved.current === file.key) return;
      const el = scroller.current;
      const target = el?.querySelector<HTMLElement>('[data-kind="add"], [data-kind="del"]');
      if (!el || !target) return;
      const top = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 28;
      el.scrollTo({ top: Math.max(0, top) });
    });
  }, [file.key]);

  const markMoved = () => { userMoved.current = file.key; };
  const slash = file.path.lastIndexOf("/") + 1;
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
              <p role="status" className="text-caption tabular-nums text-fg-3"><span className="sr-only">{file.path.slice(slash)}, </span>{at + 1} of {total}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close full screen" className="btn-icon"><X className="h-4 w-4" /></button>
          </div>
          {notice && <div className="shrink-0 border-b border-hairline px-4 py-1.5 text-caption text-fg-2" data-craft="current-file-notice">{notice}</div>}
          {actionError && <div className="shrink-0 border-b border-hairline px-4 py-1.5">{actionError}</div>}
          <div className="relative min-h-0 flex-1">
            {updates && <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center pt-1.5">{updates}</div>}
            <div
              ref={scroller}
              onWheel={markMoved}
              onTouchStart={markMoved}
              onPointerDown={markMoved}
              className={`h-full overflow-y-auto overscroll-contain [overflow-anchor:none] ${body.editing ? "pb-[45dvh]" : ""}`}
            >
              <FileBody key={file.key} {...body} onLinesLoaded={jumpToFirstChange} />
            </div>
          </div>
          {undoBanner && <div className="shrink-0 border-t border-hairline bg-surface-sidebar px-3 py-1.5">{undoBanner}</div>}
          {!body.editing && (
            <div className="flex shrink-0 items-center gap-1 border-t border-hairline px-2 pb-[max(0.25rem,env(safe-area-inset-bottom))] pt-1">
              <button type="button" className="btn btn-ghost" disabled={at === 0} onClick={() => onMove(-1)} aria-label="Previous file"><ChevronLeft className="h-4 w-4" />Previous</button>
              <label className="mx-auto flex min-h-[44px] min-w-[44px] cursor-default items-center justify-center gap-1.5 px-1 text-meta text-fg-3">
                <input type="checkbox" checked={viewed} onChange={onToggleViewed} aria-label={`Viewed ${file.path}`} />
                Viewed
              </label>
              <button type="button" className="btn btn-ghost" disabled={at === total - 1} onClick={() => onMove(1)} aria-label="Next file">Next<ChevronRight className="h-4 w-4" /></button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
