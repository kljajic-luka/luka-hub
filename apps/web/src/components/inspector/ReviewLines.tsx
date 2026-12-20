import { ChevronDown, ChevronUp, X } from "lucide-react";
import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode
} from "react";
import type { BodySource } from "../../api.ts";
import { useReviewBody } from "../../hooks/useChanges.ts";
import type { ReviewRow } from "../../types.ts";
import { parseUnifiedDiff, type DiffFile, type DiffHunk, type DiffLine } from "../../utils/diffParse.ts";
import { commentAnchor, type ReviewComment } from "../../utils/reviewComments.ts";
import { LONG_LINE, WHOLE_LINES, blocksOf, estimateHeight, firstChangeLineIndex, hunkLabel, type Block, type LineMetrics, type Segment } from "../../utils/reviewRows.ts";
import { scrollerOf } from "../../utils/scroller.ts";

export interface ReviewFile extends DiffFile {
  row: ReviewRow;
  staged: boolean;
  key: string;
}

/** Which actions a file's hunks have. Only exact, live Uncommitted files have any. */
export type HunkMode = "none" | "stage" | "stage-revert" | "unstage";

/** `new:12` or `old:12`: one line of one file. */
export type LineId = string;
const lineId = (c: Pick<ReviewComment, "side" | "line">): LineId => `${c.side}:${c.line}`;

/** One stable object, so a file only draws again when its own data changes. */
export interface ReviewActions {
  hunk: (file: ReviewFile, hunk: DiffHunk, action: "stage" | "unstage" | "revert") => void;
  startComment: (file: ReviewFile, line: DiffLine) => void;
  draft: (text: string) => void;
  finishComment: (save: boolean) => void;
  deleteComment: (id: string) => void;
  /** Touch: a tapped line gets a toolbar instead of a hover button. */
  pick: (file: ReviewFile, id: LineId | null) => void;
}

export interface FileBodyProps {
  file: ReviewFile;
  source: BodySource | null;
  touch: boolean;
  canComment: boolean;
  hunkMode: HunkMode;
  /** An action is running, or an update is waiting, so these exact lines may be old. */
  frozen: boolean;
  comments: readonly ReviewComment[];
  editing: LineId | null;
  /** The text the open comment box starts with. */
  draft: string;
  /** Called once a file's hunks load, reporting whether it has any added/removed line (F50). */
  onLinesLoaded?: (hasChange: boolean) => void;
  picked: LineId | null;
  act: ReviewActions;
}

/** Why a file never has lines to show. */
export const closedReason = (row: ReviewRow): string | null =>
  row.label === "Protected" ? `${row.uncertain ? "This file may have changed. The hub does not read protected files, so it cannot tell. " : ""}Content of protected and ignored files is never shown.`
    : row.label === "Too large" ? `${row.uncertain ? "This file may have changed. " : ""}This file is too large to review here, so its lines were not counted.`
    : row.size > 1024 ** 2 ? "File exceeds the 1 MiB detail limit." : null;

/** One file's lines: loaded while mounted, and only the part near the screen is in the page. */
export function FileBody(p: FileBodyProps) {
  const { file, touch, act } = p;
  const closed = closedReason(file.row);
  const detail = useReviewBody(p.source, closed ? undefined : file.row);
  const hunks = useMemo(() => (detail?.body ? parseUnifiedDiff(detail.body.diff)[0]?.hunks ?? [] : null), [detail]);
  const blocks = useMemo(() => (hunks ? blocksOf(hunks) : []), [hunks]);
  const saved = useMemo(() => new Map(p.comments.map((c) => [lineId(c), c])), [p.comments]);
  const onLinesLoaded = p.onLinesLoaded;
  useEffect(() => {
    if (!hunks || !onLinesLoaded) return;
    onLinesLoaded(firstChangeLineIndex(hunks) >= 0);
  }, [hunks, onLinesLoaded]);
  const lineAt = (id: LineId) => hunks?.flatMap((h) => h.lines).find((l) => l.kind !== "note" && lineId(commentAnchor(file.path, l)) === id);

  const onClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!touch || !p.canComment) return;
    const target = e.target as Element;
    const selection = target.ownerDocument.getSelection();
    if (target.closest("button, a, textarea") || (selection && !selection.isCollapsed)) return;
    const id = target.closest("[data-line]")?.getAttribute("data-line");
    if (id) act.pick(file, id === p.picked ? null : id);
  };
  // One Tab stop per hunk. The arrow keys walk the lines from there.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const from = e.target as HTMLElement;
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || from.dataset.craft !== "comment-plus") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-craft="comment-plus"]')];
    const to = all[all.indexOf(from) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!to) return;
    e.preventDefault();
    to.focus();
  };

  return (
    <div className="border-t border-hairline font-mono text-caption leading-[1.55]" onClick={onClick} onKeyDown={onKeyDown}>
      {closed && <p className="px-3 py-2 text-fg-3">{closed}</p>}
      {!closed && !detail && <p className="px-3 py-2 text-fg-3">Loading lines…</p>}
      {detail?.error && <p role="alert" className="px-3 py-2 text-fg-3">{detail.error}</p>}
      {hunks && !hunks.length && <p className="px-3 py-2 text-fg-3">{file.row.label ?? "No text changes"}</p>}
      <Blocks blocks={blocks} touch={touch} render={(block) => (
        <LineBlock block={block} file={file} touch={touch} canComment={p.canComment} hunkMode={p.hunkMode} frozen={p.frozen}
          saved={saved} editing={inBlock(block, p.editing)} draft={p.draft} picked={inBlock(block, p.picked)} act={act} />
      )} />
      {p.picked && hunks && <LineBar file={file} hunks={hunks} picked={p.picked} line={lineAt(p.picked)} act={act} />}
    </div>
  );
}

/** Only the block that holds the line draws again when it is tapped or commented on. */
function inBlock(block: Block, id: LineId | null): LineId | null {
  if (!id) return null;
  const is = (l: DiffLine) => l.kind !== "note" && lineId(commentAnchor("", l)) === id;
  return block.segments.some((s) => s.rows.some(is)) ? id : null;
}

/** How far beyond the screen lines are kept drawn. */
const MARGIN = 1000;

/** Draws the blocks near the screen and keeps the exact room of the others. */
function Blocks({ blocks, touch, render }: { blocks: Block[]; touch: boolean; render: (block: Block) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const windowed = useMemo(() => blocks.reduce((n, b) => n + b.lines, 0) > WHOLE_LINES, [blocks]);
  const [metrics, setMetrics] = useState<(LineMetrics & { width: number }) | null>(null);
  const [shown, setShown] = useState<readonly number[]>([0]);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  /** Heights of blocks that were on screen once, for this exact content and width. */
  const measured = useMemo(() => new Map<number, number>(), [blocks, metrics]);
  const guesses = useMemo(() => (windowed && metrics ? blocks.map((b) => estimateHeight(b, metrics)) : []), [windowed, blocks, metrics]);
  const hold = useRef<{ el: Element; top: number } | null>(null);

  const measure = useCallback(() => {
    const el = ref.current;
    const view = el?.ownerDocument.defaultView;
    if (!el || !view) return;
    const width = el.clientWidth;
    const probe = el.ownerDocument.createElement("span");
    probe.textContent = "0".repeat(100);
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
    el.append(probe);
    const char = probe.getBoundingClientRect().width / 100 || 7;
    probe.remove();
    const lineHeight = parseFloat(view.getComputedStyle(el).lineHeight) || 17;
    // Number columns, sign and padding take about 100 px.
    const columns = Math.floor((width - 100) / char);
    setMetrics((m) => (m && m.width === width && m.columns === columns && m.lineHeight === lineHeight ? m
      : { width, columns, lineHeight, headerHeight: touch ? 50 : 24 }));
  }, [touch]);

  const look = useCallback(() => {
    const el = ref.current;
    const scroller = scrollerOf(el);
    if (!el || !scroller) return;
    const slots = el.children;
    const box = scroller.getBoundingClientRect();
    /** The first slot whose edge is past `y`. */
    const past = (y: number, edge: "top" | "bottom") => {
      let lo = 0;
      let hi = slots.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (slots[mid]!.getBoundingClientRect()[edge] > y) hi = mid;
        else lo = mid + 1;
      }
      return lo;
    };
    const from = past(box.top - MARGIN, "bottom");
    const to = past(box.bottom + MARGIN, "top");
    const doc = el.ownerDocument;
    const selection = doc.getSelection();
    const range = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0) : null;
    const next: number[] = [];
    for (let i = from; i < to; i++) next.push(i);
    for (const i of shownRef.current) {
      const slot = slots[i];
      if (!slot || (i >= from && i < to)) continue;
      // Selected text, an open comment and the focused control never leave the page.
      if (range?.intersectsNode(slot) || slot.querySelector("textarea") || slot.contains(doc.activeElement)) next.push(i);
      else measured.set(i, slot.getBoundingClientRect().height);
    }
    next.sort((a, b) => a - b);
    if (next.length === shownRef.current.length && next.every((n, k) => n === shownRef.current[k])) return;
    // A guess above the screen may have been wrong. What is on screen stays where it is.
    // Places are kept in the content, not on the screen: the reader may scroll before this is drawn.
    const at = slots[Math.min(past(box.top, "bottom"), slots.length - 1)];
    hold.current = at ? { el: at, top: at.getBoundingClientRect().top + scroller.scrollTop } : null;
    setShown(next);
  }, [measured]);

  useLayoutEffect(() => { if (windowed) measure(); }, [windowed, measure]);
  useLayoutEffect(() => {
    const at = hold.current;
    hold.current = null;
    const scroller = at && scrollerOf(ref.current);
    if (!at || !scroller) return;
    const top = at.el.getBoundingClientRect().top;
    const moved = top + scroller.scrollTop - at.top;
    if (Math.abs(moved) >= 1 && top - moved < scroller.getBoundingClientRect().top) scroller.scrollTop += moved;
  }, [shown]);
  useEffect(() => {
    const el = ref.current;
    const scroller = scrollerOf(el);
    if (!windowed || !el || !scroller || !metrics) return;
    const view = el.ownerDocument.defaultView!;
    let frame = 0;
    const later = () => { frame ||= view.requestAnimationFrame(() => { frame = 0; look(); }); };
    later();
    scroller.addEventListener("scroll", later, { passive: true });
    const sizes = new ResizeObserver(() => { measure(); later(); });
    sizes.observe(el);
    sizes.observe(scroller);
    return () => {
      view.cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", later);
      sizes.disconnect();
    };
  }, [windowed, metrics, look, measure]);

  if (!windowed) return <div>{blocks.map((b) => <div key={b.index}>{render(b)}</div>)}</div>;
  const on = new Set(shown);
  return (
    <div ref={ref} className="relative" data-windowed={blocks.length}>
      {(metrics ? blocks : blocks.slice(0, 1)).map((b) => on.has(b.index)
        ? <div key={b.index} data-block={b.index}>{render(b)}</div>
        : <div key={b.index} style={{ height: measured.get(b.index) ?? guesses[b.index] }} />)}
    </div>
  );
}

type BlockProps = Pick<FileBodyProps, "file" | "touch" | "canComment" | "hunkMode" | "frozen" | "editing" | "draft" | "picked" | "act"> & {
  block: Block;
  saved: Map<LineId, ReviewComment>;
};

const LineBlock = memo(function LineBlock({ block, ...p }: BlockProps) {
  return <>{block.segments.map((s) => <SegmentLines key={`${s.hunk.index}:${s.first}`} segment={s} {...p} />)}</>;
});

const HUNK_BUTTON = "hunk-action rounded-xs px-1.5 py-px text-caption font-sans text-fg-3 hover:bg-surface-raised hover:text-fg disabled:opacity-50";

function SegmentLines({ segment, ...p }: Omit<BlockProps, "block"> & { segment: Segment }) {
  const { hunk, rows, first } = segment;
  const { file, act } = p;
  const label = hunkLabel(hunk);
  const why = p.frozen ? "Updates are waiting. Apply them first." : undefined;
  const button = (action: "stage" | "unstage" | "revert", text: string) => (
    <button type="button" disabled={p.frozen} title={why} aria-label={`${text} ${label.toLowerCase()}`} onClick={() => act.hunk(file, hunk, action)} className={HUNK_BUTTON}>{text}</button>
  );
  const firstChange = p.touch && p.canComment ? hunk.lines.find((l) => l.kind === "add" || l.kind === "del") : undefined;
  let stop = first;
  return (
    <div data-hunk={first ? hunk.index : undefined} role="group" aria-label={label}>
      {first && (
        <div className="flex items-center gap-2 bg-surface-hover/60 px-3 py-0.5 text-fg-3">
          <h4 className="min-w-0 flex-1 truncate" aria-label={label}>{hunk.header}</h4>
          {(p.hunkMode !== "none" || firstChange) && (
            <span className="flex shrink-0 items-center gap-0.5" data-craft="hunk-actions">
              {firstChange && <button type="button" aria-label={`Comment on ${label.toLowerCase()}`} className={HUNK_BUTTON}
                onClick={() => act.pick(file, lineId(commentAnchor(file.path, firstChange)))}>Comment</button>}
              {p.hunkMode === "unstage" && button("unstage", "Unstage")}
              {p.hunkMode.startsWith("stage") && button("stage", "Stage")}
              {p.hunkMode === "stage-revert" && button("revert", "Revert")}
            </span>
          )}
        </div>
      )}
      {rows.map((row, i) => {
        const tab = stop && row.kind !== "note";
        if (tab) stop = false;
        return <Unified key={i} line={row} tab={tab} {...p} />;
      })}
    </div>
  );
}

const rowClass = (kind: DiffLine["kind"] | null) =>
  kind === "add" ? "bg-diff-add-bg" : kind === "del" ? "bg-diff-del-bg" : kind === "note" ? "text-fg-3" : "";
const sign = (kind: DiffLine["kind"]) => (kind === "add" ? "+" : kind === "del" ? "−" : " ");
type LineProps = Omit<BlockProps, "block"> & { tab: boolean };

/** The code itself. The numbers and signs beside it are drawn; this says them once, in words. */
function Code({ line }: { line: DiffLine }) {
  const [all, setAll] = useState(false);
  const cut = line.text.length > LONG_LINE && !all;
  const no = line.newNo ?? line.oldNo;
  return (
    <>
      {no !== null && <span className="sr-only select-none">{line.kind === "add" ? "Added line" : line.kind === "del" ? "Removed line" : "Line"} {no}: </span>}
      {cut ? line.text.slice(0, LONG_LINE) : line.text}
      {cut && <button type="button" className={`${HUNK_BUTTON} select-none underline`} onClick={() => setAll(true)}>Show all {line.text.length.toLocaleString()} characters</button>}
    </>
  );
}

function Unified({ line: l, ...p }: LineProps & { line: DiffLine }) {
  const id = l.kind === "note" ? undefined : lineId(commentAnchor(p.file.path, l));
  return (
    <div data-kind={l.kind} data-line={id} data-picked={(id && id === p.picked) || undefined} className={`group/line relative flex flex-wrap ${rowClass(l.kind)}`}>
      <span aria-hidden className="w-9 shrink-0 select-none pr-1 text-right text-fg-3 tabular-nums">{l.oldNo ?? ""}</span>
      <span aria-hidden className="w-9 shrink-0 select-none pr-1 text-right text-fg-3 tabular-nums">{l.newNo ?? ""}</span>
      <span aria-hidden className={`w-4 shrink-0 select-none text-center ${l.kind === "add" ? "text-diff-add-fg" : l.kind === "del" ? "text-diff-del-fg" : "text-fg-3"}`}>
        {l.kind === "note" ? "" : sign(l.kind)}
      </span>
      <span data-selectable className="min-w-0 flex-1 whitespace-pre-wrap pr-3 text-fg-2 [overflow-wrap:anywhere]"><Code line={l} /></span>
      {id && <LineTools id={id} line={l} {...p} />}
    </div>
  );
}

/** On touch the line goes to the top with its box, so the keyboard does not cover the box's buttons. */
const lineToTop = (box: HTMLElement | null) => box?.closest("[data-line]")?.scrollIntoView({ block: "start" });

function LineTools({ id, line, file, touch, canComment, saved, editing, draft, act, tab }: LineProps & { id: LineId; line: DiffLine }) {
  if (!canComment) return null;
  const comment = saved.get(id);
  const isEditing = editing === id;
  const no = id.slice(id.indexOf(":") + 1);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const keepRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!isEditing) setConfirmDiscard(false);
  }, [isEditing]);
  useEffect(() => {
    if (confirmDiscard) keepRef.current?.focus();
  }, [confirmDiscard]);
  const savedText = (comment?.text ?? "").trim();
  return (
    <>
      {!isEditing && !touch && (
        <button type="button" data-craft="comment-plus" tabIndex={tab ? 0 : -1} aria-label={`Comment on ${file.path} line ${no}`} onClick={() => act.startComment(file, line)}
          className="absolute left-0.5 top-0 flex h-[1.55em] w-4 items-center justify-center rounded-xs bg-accent font-sans text-on-accent opacity-0 transition-opacity focus-visible:!opacity-100 group-hover/line:!opacity-100">+</button>
      )}
      {(comment || isEditing) && (
        <div className="basis-full px-3 pb-2 pt-1 font-sans text-ui" data-craft="review-comment">
          {isEditing ? (
            <div className="rounded-md bg-surface-canvas p-2 hairline">
              <textarea ref={(el) => { textareaRef.current = el; if (touch) lineToTop(el); }} autoFocus aria-label={`Comment on ${file.path} line ${no}`} defaultValue={draft} onChange={(e) => { setConfirmDiscard(false); act.draft(e.target.value); }}
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.currentTarget.value.trim() !== savedText) {
                    setConfirmDiscard(true);
                    return;
                  }
                  act.finishComment(false);
                }}
                placeholder={touch ? "Comment for the agent" : "Comment for the agent. ⌘↩ sends all comments."}
                className="field min-h-[60px] w-full resize-y [field-sizing:content]" />
              {confirmDiscard ? (
                <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5" role="group" aria-label="Unsaved comment">
                  <span className="mr-auto text-caption text-fg-3">Discard unsaved comment?</span>
                  <button ref={keepRef} type="button" onClick={() => { setConfirmDiscard(false); textareaRef.current?.focus(); }}
                    onKeyDown={(e) => {
                      if (e.key !== "Escape") return;
                      e.preventDefault();
                      e.stopPropagation();
                      setConfirmDiscard(false);
                      textareaRef.current?.focus();
                    }}
                    className="btn btn-ghost btn-sm">Keep editing</button>
                  <button type="button" onClick={() => { setConfirmDiscard(false); act.finishComment(false); }} className="btn btn-danger-solid btn-sm">Discard</button>
                </div>
              ) : (
                <div className="mt-1.5 flex items-center justify-end gap-1.5">
                  <button type="button" onClick={() => act.finishComment(false)} className="btn btn-ghost btn-sm">Cancel</button>
                  <button type="button" onClick={() => act.finishComment(true)} className="btn btn-sm">Add comment</button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-md bg-surface-canvas px-2.5 py-1.5 text-fg-2 hairline">
              <button type="button" aria-label={`Edit comment: ${comment!.text}`} className="review-comment-text min-w-0 flex-1 whitespace-pre-wrap text-left" onClick={() => act.startComment(file, line)}>{comment!.text}</button>
              <button type="button" aria-label="Delete comment" onClick={() => act.deleteComment(comment!.id)} className="btn-icon btn-icon-sm shrink-0"><X className="h-3.5 w-3.5" /></button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** A tapped line's toolbar: no hover and no small targets. The arrows reach a line too thin to hit. */
function LineBar({ file, hunks, picked, line, act }: { file: ReviewFile; hunks: DiffHunk[]; picked: LineId; line?: DiffLine; act: ReviewActions }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (by: 1 | -1) => {
    const all = hunks.flatMap((h) => h.lines).filter((l) => l.kind !== "note");
    const to = line && all[all.indexOf(line) + by];
    if (!to) return;
    act.pick(file, lineId(commentAnchor(file.path, to)));
  };
  useEffect(() => {
    ref.current?.parentElement?.querySelector(`[data-line="${picked}"]`)?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  if (!line) return null;
  return (
    <div ref={ref} role="toolbar" aria-label="Line" data-craft="line-bar"
      className="sticky z-[5] flex items-center border-t border-hairline bg-surface-raised pl-3 pr-1 font-sans text-ui" style={{ bottom: "var(--review-bar, 0px)", paddingBottom: "var(--review-under, 0px)" }}>
      <span role="status" className="min-w-0 flex-1 truncate text-meta tabular-nums text-fg-2">
        {line.kind === "del" ? "Old line" : "Line"} {picked.slice(picked.indexOf(":") + 1)}<span className="sr-only">: {line.text.slice(0, 200)}</span>
      </span>
      <button type="button" className="btn-icon" aria-label="Previous line" onClick={() => move(-1)}><ChevronUp className="h-4 w-4" /></button>
      <button type="button" className="btn-icon" aria-label="Next line" onClick={() => move(1)}><ChevronDown className="h-4 w-4" /></button>
      <button type="button" className="btn !px-2.5" onClick={() => act.startComment(file, line)}>Comment</button>
      <button type="button" className="btn-icon" aria-label="Close line tools" onClick={() => act.pick(file, null)}><X className="h-4 w-4" /></button>
    </div>
  );
}
