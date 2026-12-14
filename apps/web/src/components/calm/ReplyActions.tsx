import * as Dialog from "@radix-ui/react-dialog";
import { Check, ChevronLeft, ChevronRight, Copy, MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNativeSheet } from "../../hooks/useNativeSheet.ts";
import { SheetGrabber } from "../SheetGrabber.tsx";
import { Menu, MenuItem, MenuSeparator } from "./Menu.tsx";

export interface ReplyOption {
  id: string;
  label: string;
  /** A second, quieter word: a persona's role. */
  hint?: string;
  disabled?: boolean;
  run: () => void;
}
export type ReplyOptionRow = ReplyOption | "separator";

/** ⌘⇧H and the palette's "Hand off the latest reply" open the latest reply's options here. */
export const REPLY_HANDOFF_EVENT = "luka:reply-handoff";

interface ReplyActionsProps {
  copied: boolean;
  onCopy: () => void;
  /** The newest reply shows its two actions at rest; an older one on hover or focus. */
  latest: boolean;
  /** A phone: the options open as a sheet with 44 pt rows. */
  sheet: boolean;
  /** Who the reply can be handed to. Empty: no Hand off row. */
  targets: ReplyOption[];
  handoffDisabled: boolean;
  options: ReplyOptionRow[];
  /** What a picked option is doing right now ("Saving idea…"). */
  note?: string | null;
}

type View = "root" | "handoff";

/**
 * A finished reply's two actions with Calm UI on (ADR 0066 slice 06): Copy, and Reply options,
 * which holds Hand off and everything else the reply could do before. A menu on the Mac, a
 * sheet on a phone. Nothing is lost: each row is a real button for pointer, keys and VoiceOver.
 */
export function ReplyActions({ copied, onCopy, latest, sheet, targets, handoffDisabled, options, note }: ReplyActionsProps) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("root");
  const body = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const canHandOff = targets.length > 0 && !handoffDisabled;

  const change = (next: boolean) => {
    setOpen(next);
    if (!next) setView("root");
  };

  // The shortcut goes to the newest reply only.
  useEffect(() => {
    if (!latest || !canHandOff) return;
    const onHandoff = () => {
      setView("handoff");
      setOpen(true);
    };
    window.addEventListener(REPLY_HANDOFF_EVENT, onHandoff);
    return () => window.removeEventListener(REPLY_HANDOFF_EVENT, onHandoff);
  }, [latest, canHandOff]);

  // Swapping the rows drops the focused one: the first row of the new list takes it.
  useEffect(() => {
    if (!open || sheet) return;
    const frame = requestAnimationFrame(() => {
      if (body.current && !body.current.contains(document.activeElement)) {
        body.current.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [open, sheet, view]);

  const pick = (option: ReplyOption) => {
    change(false);
    option.run();
  };

  const moreButton = (
    <button
      ref={more}
      type="button"
      data-reply-more=""
      className="calm-reply-btn"
      aria-label="Reply options"
      title="More"
      {...(sheet ? { "aria-haspopup": "dialog" as const, "aria-expanded": open, onClick: () => change(true) } : {})}
    >
      <MoreHorizontal className="h-[17px] w-[17px]" aria-hidden />
    </button>
  );

  return (
    <span
      data-reply-actions=""
      // 4 px in from the column's edge, as in the mock: the focus ring has room there.
      className="reveal-on-hover mr-[4px] flex items-center gap-[7px] pointer-coarse:gap-2"
      data-force={latest || open ? "true" : undefined}
    >
      {note && <span className="mr-1 text-meta text-fg-3">{note}</span>}
      <button
        type="button"
        data-reply-copy=""
        className="calm-reply-btn"
        aria-label={copied ? "Copied" : "Copy reply"}
        title="Copy"
        onClick={onCopy}
      >
        {copied ? <Check className="h-[15px] w-[15px]" aria-hidden /> : <Copy className="h-[15px] w-[15px]" aria-hidden />}
      </button>
      {sheet ? (
        <>
          {moreButton}
          {open && (
            <ReplySheet
              view={view}
              onView={setView}
              targets={targets}
              canHandOff={canHandOff}
              options={options}
              onPick={pick}
              onClose={() => change(false)}
              onClosed={() => more.current?.focus()}
            />
          )}
        </>
      ) : (
        <Menu open={open} onOpenChange={change} trigger={moreButton} label="Reply options" align="start" alignOffset={-22}>
          <div ref={body} data-reply-menu={view}>
            {view === "root" ? (
              <>
                {targets.length > 0 && (
                  <MenuItem data-menu-item="handoff" keepOpen disabled={!canHandOff} shortcut="⌘⇧H" aria-keyshortcuts="Meta+Shift+H" onSelect={() => setView("handoff")}>
                    Hand off
                  </MenuItem>
                )}
                {options.map((row, i) =>
                  row === "separator" ? (
                    <MenuSeparator key={`sep-${i}`} />
                  ) : (
                    <MenuItem key={row.id} data-menu-item={row.id} disabled={row.disabled} onSelect={row.run}>
                      {row.label}
                    </MenuItem>
                  )
                )}
              </>
            ) : (
              <>
                <MenuItem data-menu-item="back" keepOpen aria-label="Back to reply options" onSelect={() => setView("root")}>
                  <span className="flex items-center gap-1.5 text-fg-2">
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
                    Hand off to
                  </span>
                </MenuItem>
                <MenuSeparator />
                {targets.map((target) => (
                  <MenuItem key={target.id} data-menu-item={`handoff-${target.id}`} value={target.hint} disabled={target.disabled} onSelect={target.run}>
                    {target.label}
                  </MenuItem>
                ))}
              </>
            )}
          </div>
        </Menu>
      )}
    </span>
  );
}

function ReplySheet({
  view,
  onView,
  targets,
  canHandOff,
  options,
  onPick,
  onClose,
  onClosed
}: {
  view: View;
  onView: (view: View) => void;
  targets: ReplyOption[];
  canHandOff: boolean;
  options: ReplyOptionRow[];
  onPick: (option: ReplyOption) => void;
  onClose: () => void;
  /** The sheet is gone: the focus goes back to the button that opened it. */
  onClosed: () => void;
}) {
  const sheetRoot = useNativeSheet(true, onClose, { id: "reply", detent: "medium" });
  const rows: ReplyOption[] = view === "root" ? options.filter((row): row is ReplyOption => row !== "separator") : targets;
  return (
    <Dialog.Root open onOpenChange={(next) => !next && onClose()} modal={!sheetRoot}>
      <Dialog.Portal container={sheetRoot ?? undefined}>
        {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />}
        <Dialog.Content
          aria-describedby={undefined}
          data-reply-sheet={view}
          onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
          // The sheet takes the focus, not Done: nothing is ringed until a key moves.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            onClosed();
          }}
          className={sheetRoot ? "calm-reply-sheet native-sheet-content native-sheet-overlay" : "calm-reply-sheet anim-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[80dvh] flex-col rounded-t-2xl bg-surface-overlay shadow-[var(--shadow-elevated)] outline-none"}
        >
          {!sheetRoot && <SheetGrabber />}
          <header className="flex min-h-[44px] items-center gap-2 px-6 pt-1">
            {view === "handoff" && (
              <button type="button" className="calm-reply-btn -ml-3" aria-label="Back to reply options" onClick={() => onView("root")}>
                <ChevronLeft className="h-5 w-5" aria-hidden />
              </button>
            )}
            <Dialog.Title className="min-w-0 flex-1 truncate text-title font-semibold text-fg">
              {view === "root" ? "Reply options" : "Hand off to"}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="-mr-3 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-3 text-ui font-medium text-accent-fg">
                Done
              </button>
            </Dialog.Close>
          </header>
          <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-2">
            {view === "root" && targets.length > 0 && (
              <li>
                <button type="button" data-menu-item="handoff" className="calm-sheet-row" disabled={!canHandOff} onClick={() => onView("handoff")}>
                  <span className="min-w-0 flex-1 truncate">Hand off</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-fg-3" aria-hidden />
                </button>
              </li>
            )}
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  data-menu-item={view === "root" ? row.id : `handoff-${row.id}`}
                  className="calm-sheet-row"
                  disabled={row.disabled}
                  onClick={() => onPick(row)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{row.label}</span>
                    {row.hint && <span className="block truncate text-meta font-normal text-fg-3">{row.hint}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
