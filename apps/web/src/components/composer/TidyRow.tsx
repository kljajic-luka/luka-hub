import * as Popover from "@radix-ui/react-popover";
import { AlertTriangle, Check, ChevronDown, Loader2, X } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import {
  TIDY_AMBITIONS,
  TIDY_MODES,
  TIDY_SPINNER_AFTER_MS,
  tidyChipLayout,
  tidyChipText,
  tidyDiff,
  tidyDiffCounts,
  tidyFrameChipLabel,
  tidyFrameText,
  type TidyChip,
  type TidyFinished,
  type TidyFrame,
  type TidyState,
  type TidyStream,
  type TidyStreaming
} from "../../utils/promptTidy.ts";
import { holdNativeKeyboard } from "../../utils/nativeComposer.ts";
import { tidyKindLabel } from "@luka-ai-hub/core/tidyFrame";

/**
 * The frame row of Tidy up v3 (ADR 0061 decision 5): one row under the box. While the words
 * stream it is one status line with Cancel. Afterwards it holds what code added and what the
 * guard found, as chips Luka can change with one tap: the kind chip (with the exact text that
 * will follow his words), the guard chips (Restore puts his sentence back), then the
 * Original and Tidied switch, Show changes and Undo. Nothing here blocks Send.
 */
export interface TidyRowProps {
  state: Exclude<TidyState, { phase: "idle" }>;
  /** The words as they stream; only read to know whether any arrived yet. */
  stream: TidyStream | null;
  /** What the box holds now, for the changes view. */
  current: string;
  /** "dock": the row stands alone above the iPhone app's native bar. */
  placement?: "card" | "dock";
  /** False where no frame is sent (steering an autonomous run): no kind chip then. */
  withFrame: boolean;
  onCancel: () => void;
  onRetry: () => void;
  onDismiss: () => void;
  onToggle: () => void;
  onUndo: () => void;
  onFrame: (frame: Partial<TidyFrame>) => void;
  /** Puts the chip's sentence back. "place": it has no place to go back to; ask where. */
  onRestore: (chipId: string) => "done" | "place";
  onPlaceAtEnd: (chipId: string) => void;
  /** A chip that only points at the changes was opened. */
  onSeen: (chipId: string) => void;
}

/** A menu above the row: never taller than the room there is, with the keyboard up too. */
const menu = "menu anim-pop thin-scroll max-h-[var(--radix-popover-content-available-height)] overflow-y-auto";
const quiet = "btn btn-ghost btn-sm hit-44 !h-7 shrink-0 !px-2 !text-meta";
/** On a button that only changes the text: in the iPhone app the keyboard stays up for it. */
const KEEPS_TYPING = { "data-keeps-typing": true } as const;
const item = (i: number): CSSProperties => ({ "--list-i": Math.min(i, 4) } as CSSProperties);

export function TidyRow(props: TidyRowProps) {
  const { state, placement = "card" } = props;
  return (
    <div
      className="list-item anim-list-in"
      data-tidy-placement={placement}
      onTouchStart={placement === "dock" ? (e) => (e.target as Element).closest("[data-keeps-typing]") && holdNativeKeyboard() : undefined}
    >
      <div className="list-item-body">
        <div data-craft="tidy-row" data-phase={state.phase} className="tidy-row">
          {state.phase === "streaming" ? (
            <Cleaning state={state} stream={props.stream} onCancel={props.onCancel} />
          ) : state.phase === "failed" ? (
            <div key="failed" className="tidy-settle flex min-w-0 flex-1 items-center gap-2">
              <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0 text-attention" />
              <span className="min-w-0 flex-1 text-meta text-fg-2">{state.message}</span>
              <button type="button" {...KEEPS_TYPING} className={quiet} onClick={props.onRetry}>
                Retry
              </button>
              <button type="button" {...KEEPS_TYPING} aria-label="Dismiss" title="Dismiss" className="btn-icon btn-icon-sm !h-7 !w-7 shrink-0" onClick={props.onDismiss}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <Finished {...props} state={state} />
          )}
        </div>
      </div>
    </div>
  );
}

function Cleaning({ state, stream, onCancel }: { state: TidyStreaming; stream: TidyStream | null; onCancel: () => void }) {
  const hasWords = useSyncExternalStore(
    (listener) => stream?.subscribe(listener) ?? (() => undefined),
    () => Boolean(stream?.get().cleaned),
    () => false
  );
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const left = Math.max(0, state.startedAt + TIDY_SPINNER_AFTER_MS - Date.now());
    const id = window.setTimeout(() => setSlow(true), left);
    return () => window.clearTimeout(id);
  }, [state.startedAt]);
  return (
    <div key="cleaning" className="flex min-w-0 flex-1 items-center gap-2">
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-meta text-fg-2">
        {slow && !hasWords && <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin text-fg-3" />}
        Cleaning
      </span>
      <button type="button" {...KEEPS_TYPING} className={quiet} onClick={onCancel} aria-keyshortcuts="Escape" title="Cancel: your text comes back exactly (Esc)">
        Cancel
        <span aria-hidden className="kbd hidden sm:inline-flex">
          Esc
        </span>
      </button>
    </div>
  );
}

function Finished(props: TidyRowProps & { state: TidyFinished }) {
  const { state, current } = props;
  const [changesOpen, setChangesOpen] = useState(false);
  const tidied = state.showing === "tidied";
  const { inView, folded } = tidyChipLayout(state);
  const { lineRef, fits } = useFittingChips(inView, folded.length > 0, `${state.showing} ${tidyFrameChipLabel(state.frame)}`);
  const shown = inView.slice(0, fits);
  const rest = [...inView.slice(fits), ...folded];
  const showChanges = (chipId?: string) => {
    setChangesOpen(true);
    if (chipId) props.onSeen(chipId);
  };

  return (
    <>
      <div ref={lineRef} key="chips" className="tidy-chips tidy-settle" data-tidy-chips>
        {tidied ? (
          <>
            {props.withFrame && <KindChip frame={state.frame} onFrame={props.onFrame} />}
            {shown.map((chip, i) => (
              <GuardChip key={chip.id} chip={chip} index={i + 1} shrinks={shown.length === 1} onRestore={props.onRestore} onPlaceAtEnd={props.onPlaceAtEnd} onShowChanges={showChanges} />
            ))}
            {rest.length > 0 && (
              <FoldedChips chips={rest} index={shown.length + 1} onRestore={props.onRestore} onPlaceAtEnd={props.onPlaceAtEnd} onShowChanges={showChanges} />
            )}
          </>
        ) : (
          <span className="truncate px-1 text-meta text-fg-3">
            {state.editedMeanwhile ? "The box changed while this ran, so your text stays." : "Your own words. No frame is added."}
          </span>
        )}
      </div>
      <div className="tidy-actions tidy-settle">
        <div {...KEEPS_TYPING} className="segmented shrink-0" role="group" aria-label="Which version is in the box">
          {(["original", "tidied"] as const).map((version) => (
            <button
              key={version}
              type="button"
              className="hit-44"
              data-active={state.showing === version}
              aria-pressed={state.showing === version}
              onClick={() => state.showing !== version && props.onToggle()}
            >
              {version === "original" ? "Original" : "Tidied"}
            </button>
          ))}
        </div>
        <ChangesView
          open={changesOpen}
          onOpenChange={setChangesOpen}
          original={tidied ? state.other : current}
          tidied={tidied ? current : state.other}
        />
        <button type="button" {...KEEPS_TYPING} className={quiet} onClick={props.onUndo} title="Undo: the text from before Tidy up, and this row closes">
          Undo
        </button>
      </div>
    </>
  );
}

const CHIP_GAP = 4;
/** Room for "+N". */
const MORE_WIDTH = 36;

/**
 * How many guard chips fit on the line in full. The rest fold into "+N": a chip cut in half
 * says nothing. The first one always shows, with a shorter label if it must: it is the one
 * that matters most. Runs before paint, and again when the composer changes width.
 */
function useFittingChips(chips: readonly TidyChip[], foldsAlready: boolean, redo: string) {
  const lineRef = useRef<HTMLDivElement | null>(null);
  const widths = useRef(new Map<string, number>());
  const ids = chips.map((c) => c.id).join(" ");
  const [fit, setFit] = useState({ ids, count: chips.length });
  // New chips are all laid out once, so their widths are known.
  const fits = fit.ids === ids ? fit.count : chips.length;
  useLayoutEffect(() => {
    const line = lineRef.current;
    if (!line) return;
    const measure = () => {
      for (const el of line.querySelectorAll<HTMLElement>("[data-chip-id]:not([data-shrinks])")) widths.current.set(el.dataset.chipId!, el.offsetWidth);
      const order = ids ? ids.split(" ") : [];
      let used = line.querySelector<HTMLElement>("[data-tidy-kind]")?.offsetWidth ?? 0;
      let count = 0;
      for (const [i, id] of order.entries()) {
        const next = used + CHIP_GAP + (widths.current.get(id) ?? 0);
        const more = foldsAlready || i < order.length - 1 ? CHIP_GAP + MORE_WIDTH : 0;
        if (next + more > line.clientWidth) break;
        used = next;
        count += 1;
      }
      count = Math.max(count, Math.min(1, order.length));
      setFit((prev) => (prev.ids === ids && prev.count === count ? prev : { ids, count }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    return () => observer.disconnect();
  }, [ids, foldsAlready, redo]);
  return { lineRef, fits };
}

/* ---------- The kind chip and "What gets sent" ---------- */

const KIND_HELP: Record<(typeof TIDY_MODES)[number], string> = {
  execute: "Make the change",
  debug: "Find and fix the cause",
  plan: "Research, ask, plan",
  brainstorm: "Explore, no edits",
  research: "Findings with sources",
  review: "Findings, no edits"
};

function KindChip({ frame, onFrame }: { frame: TidyFrame; onFrame: (frame: Partial<TidyFrame>) => void }) {
  const asks = frame.kind === "unknown";
  const text = tidyFrameText(frame);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-tidy-kind
          data-tone={asks ? "attention" : undefined}
          className="tidy-chip hit-44"
          style={item(0)}
          title={asks ? "Tidy up could not tell what kind of request this is. Pick one, or send without a frame." : "What kind of request this is. Tap to change it or to see what gets sent."}
        >
          {asks && <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{tidyFrameChipLabel(frame)}</span>
          <ChevronDown aria-hidden className="h-3 w-3 shrink-0 opacity-60" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(25rem,calc(100vw-24px))] p-2`} data-tidy-frame-menu>
          <p className="menu-label">Kind</p>
          <div role="radiogroup" aria-label="Kind of request" className="grid grid-cols-2 gap-0.5">
            {TIDY_MODES.map((kind) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={frame.kind === kind}
                className="menu-item !min-h-9"
                onClick={() => onFrame({ kind })}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-ui text-fg">{tidyKindLabel(kind)}</span>
                  <span className="block truncate text-caption text-fg-3">{KIND_HELP[kind]}</span>
                </span>
                {frame.kind === kind && <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-2" />}
              </button>
            ))}
            <button type="button" role="radio" aria-checked={frame.kind === "none"} className="menu-item col-span-2 !min-h-9" onClick={() => onFrame({ kind: "none" })}>
              <span className="min-w-0 flex-1 text-ui text-fg">No frame</span>
              {frame.kind === "none" && <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-2" />}
            </button>
          </div>

          <p className="menu-label mt-1">Ambition</p>
          <div className="px-1 pb-1">
            <div className="segmented w-full" role="radiogroup" aria-label="Ambition">
              {TIDY_AMBITIONS.map((ambition) => (
                <button
                  key={ambition}
                  type="button"
                  role="radio"
                  aria-checked={frame.ambition === ambition}
                  data-active={frame.ambition === ambition}
                  className="flex-1 justify-center capitalize"
                  onClick={() => onFrame({ ambition })}
                >
                  {ambition}
                </button>
              ))}
            </div>
          </div>

          <p className="menu-label mt-1">What gets sent</p>
          <div className="px-2.5 pb-2 text-meta leading-normal" data-tidy-frame-text>
            <p className="text-fg-3">Your words, then:</p>
            {text ? (
              <p className="mt-1 whitespace-pre-wrap text-fg-2">{text}</p>
            ) : (
              <p className="mt-1 text-fg-2">{asks ? "Nothing yet. Pick a kind to add its lines." : "Nothing. Only your words are sent."}</p>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ---------- Guard chips ---------- */

interface ChipActions {
  onRestore: (chipId: string) => "done" | "place";
  onPlaceAtEnd: (chipId: string) => void;
  onShowChanges: (chipId?: string) => void;
}

function restores(chip: TidyChip): chip is TidyChip & { hit: { kind: "literal" | "negation"; sentence: string } } {
  return chip.hit.kind === "literal" || chip.hit.kind === "negation";
}

function GuardChip({ chip, index, shrinks, onRestore, onPlaceAtEnd, onShowChanges }: { chip: TidyChip; index: number; shrinks: boolean } & ChipActions) {
  const [placing, setPlacing] = useState(false);
  const text = tidyChipText(chip.hit);
  const act = () => {
    if (!restores(chip)) return onShowChanges(chip.id);
    if (onRestore(chip.id) === "place") setPlacing(true);
  };
  return (
    <Popover.Root open={placing} onOpenChange={setPlacing}>
      <Popover.Anchor asChild>
        <button type="button" data-tidy-guard={chip.hit.kind} data-chip-id={chip.id} data-shrinks={shrinks || undefined} {...(restores(chip) ? KEEPS_TYPING : null)} data-tone="attention" className="tidy-chip hit-44" style={item(index)} title={text.title} onClick={act}>
          <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{text.label}</span>
          <span className="shrink-0 font-semibold">{text.action}</span>
        </button>
      </Popover.Anchor>
      {restores(chip) && (
        <Popover.Portal>
          <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(22rem,calc(100vw-24px))] p-3`}>
            <p className="text-meta font-semibold text-fg">Where does it go?</p>
            <p className="mt-1 text-meta text-fg-3">The tidied text has no sentence to swap this back into. Your sentence:</p>
            <p className="mt-1.5 select-text whitespace-pre-wrap rounded-md bg-surface-hover px-2 py-1.5 text-meta text-fg">{chip.hit.sentence}</p>
            <div className="mt-2 flex items-center justify-end gap-1.5">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(chip.hit.sentence).catch(() => undefined);
                  setPlacing(false);
                }}
              >
                Copy, I'll place it
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onPlaceAtEnd(chip.id);
                  setPlacing(false);
                }}
              >
                Add at the end
              </button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}

function FoldedChips({ chips, index, ...actions }: { chips: TidyChip[]; index: number } & ChipActions) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-tidy-more
          data-tone="attention"
          className="tidy-chip hit-44"
          style={item(index)}
          aria-label={`${chips.length} more ${chips.length === 1 ? "thing" : "things"} to check`}
        >
          +{chips.length}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(22rem,calc(100vw-24px))]`}>
          <p className="menu-label">Also to check</p>
          {chips.map((chip) => {
            const text = tidyChipText(chip.hit);
            return (
              <button
                key={chip.id}
                type="button"
                className="menu-item"
                title={text.title}
                onClick={() => {
                  if (!restores(chip)) actions.onShowChanges(chip.id);
                  else if (actions.onRestore(chip.id) === "place") actions.onPlaceAtEnd(chip.id);
                  setOpen(false);
                }}
              >
                <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0 text-attention" />
                <span className="min-w-0 flex-1 truncate text-ui text-fg">{text.label}</span>
                <span className="shrink-0 text-meta font-medium text-fg-2">{text.action}</span>
              </button>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ---------- Show changes ---------- */

function ChangesView({ open, onOpenChange, original, tidied }: { open: boolean; onOpenChange: (open: boolean) => void; original: string; tidied: string }) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button type="button" data-tidy-changes aria-label="Show changes" className={`${quiet} data-[state=open]:bg-surface-hover`} title="What Tidy up changed, with the removed words struck through">
          Changes
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(34rem,calc(100vw-24px))] p-0`} data-tidy-changes-view>
          {open && <Changes original={original} tidied={tidied} />}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Changes({ original, tidied }: { original: string; tidied: string }) {
  const parts = useMemo(() => tidyDiff(original, tidied), [original, tidied]);
  const { removed, added } = tidyDiffCounts(parts);
  const count = (n: number, word: string) => `${n} ${n === 1 ? "word" : "words"} ${word}`;
  return (
    <>
      <div className="flex items-baseline justify-between gap-3 px-3.5 pb-1.5 pt-3">
        <span className="text-meta font-semibold text-fg">Changes</span>
        <span className="text-caption text-fg-3">
          {removed === 0 && added === 0 ? "No words changed" : [removed ? count(removed, "removed") : "", added ? count(added, "added") : ""].filter(Boolean).join(" · ")}
        </span>
      </div>
      {/* Read only: the box itself stays a plain text field. */}
      <div className="tidy-changes thin-scroll" tabIndex={0} role="document" aria-label="Changes from your text to the tidied one">
        {parts.map((part, i) => (
          <Fragment key={i}>
            {/* The space between two parts belongs to neither: the line must not run through it. */}
            {i > 0 && !/\s$/.test(parts[i - 1].text) && !/^\s/.test(part.text) ? " " : null}
            {part.type === "removed" ? <del>{part.text}</del> : part.type === "added" ? <ins>{part.text}</ins> : part.text}
          </Fragment>
        ))}
      </div>
    </>
  );
}
