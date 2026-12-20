import { ChevronDown, ChevronUp, X } from "lucide-react";
import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode
} from "react";
import type { BodySource } from "../../api.ts";
import { useReviewBody } from "../../hooks/useChanges.ts";
import type { ReviewRow } from "../../types.ts";
import { SCOPE_LABELS, type ChangesScope } from "../../utils/changesReview.ts";
import { parseUnifiedDiff, type DiffFile, type DiffHunk, type DiffLine } from "../../utils/diffParse.ts";
import { detectLanguage, tokenizeDiffLine, type DiffLanguage } from "../../utils/diffSyntax.ts";
import {
  commentAnchor,
  commentSideBadge,
  defaultCommentLine,
  hunkLineRange,
  matchCommentInHunks,
  pairedSideLine,
  type CommentMatchResult,
  type ReviewComment
} from "../../utils/reviewComments.ts";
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
  startComment: (file: ReviewFile, line: DiffLine, hunk: DiffHunk) => void;
  retargetEditing: (file: ReviewFile, line: DiffLine, hunk: DiffHunk, range: { start: number; end: number } | null) => void;
  reanchorComment: (comment: ReviewComment, file: ReviewFile, hunk: DiffHunk, line: DiffLine) => void;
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
  scope?: ChangesScope;
  hunkMode: HunkMode;
  /** An action is running, or an update is waiting, so these exact lines may be old. */
  frozen: boolean;
  comments: readonly ReviewComment[];
  /** Earlier-version comments for this file's path (or oldPath after rename), never silently retargeted. */
  earlierComments?: readonly ReviewComment[];
  /** Optional comment id opened from an earlier-version route so the view jumps to its matched line. */
  jumpCommentId?: string | null;
  onJumpHandled?: () => void;
  editing: LineId | null;
  /** Active block/hunk range when editing a block comment. */
  editingRange?: { start: number; end: number } | null;
  /** The text the open comment box starts with. */
  draft: string;
  /** Called once a file's hunks load, reporting whether it has any added/removed line (F50). */
  onLinesLoaded?: (hasChange: boolean, didJumpToTarget?: boolean) => void;
  picked: LineId | null;
  act: ReviewActions;
}

interface EarlierEntry {
  comment: ReviewComment;
  match: CommentMatchResult;
}

/** Why a file never has lines to show. */
export const closedReason = (row: ReviewRow): string | null =>
  row.label === "Protected" ? `${row.uncertain ? "This file may have changed. The hub does not read protected files, so it cannot tell. " : ""}Content of protected and ignored files is never shown.`
    : row.label === "Too large" ? `${row.uncertain ? "This file may have changed. " : ""}This file is too large to review here, so its lines were not counted.`
    : row.size > 1024 ** 2 ? "File exceeds the 1 MiB detail limit." : null;

const NO_EARLIER: readonly ReviewComment[] = [];

/** One file's lines: loaded while mounted, and only the part near the screen is in the page. */
export function FileBody(p: FileBodyProps) {
  const { file, touch, act } = p;
  const closed = closedReason(file.row);
  const detail = useReviewBody(p.source, closed ? undefined : file.row);
  const hunks = useMemo(() => (detail?.body ? parseUnifiedDiff(detail.body.diff)[0]?.hunks ?? [] : null), [detail]);
  const blocks = useMemo(() => (hunks ? blocksOf(hunks) : []), [hunks]);
  const lang = useMemo(() => detectLanguage(file.path), [file.path]);
  const saved = useMemo(() => new Map(p.comments.map((c) => [lineId(c), c])), [p.comments]);
  const earlierList = p.earlierComments ?? NO_EARLIER;
  const earlierEntries = useMemo<EarlierEntry[]>(() => {
    if (!hunks || !earlierList.length) return [];
    return earlierList.map((comment) => ({ comment, match: matchCommentInHunks(comment, hunks) }));
  }, [hunks, earlierList]);
  const earlierByLine = useMemo(() => {
    const map = new Map<LineId, EarlierEntry[]>();
    for (const entry of earlierEntries) {
      if (entry.match.status !== "matched") continue;
      const key = `${entry.match.side}:${entry.match.lineNo}`;
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    }
    return map;
  }, [earlierEntries]);

  const bodyRef = useRef<HTMLDivElement>(null);
  const [highlightTarget, setHighlightTarget] = useState<LineId | null>(null);
  const jumpedRef = useRef<string | null>(null);

  const jumpToLine = useCallback((id: LineId) => {
    setHighlightTarget(id);
    requestAnimationFrame(() => {
      const target = bodyRef.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(id)}"]`);
      target?.scrollIntoView({ block: "center" });
    });
  }, []);

  useEffect(() => {
    if (highlightTarget && saved.has(highlightTarget)) setHighlightTarget(null);
  }, [highlightTarget, saved]);

  const onLinesLoaded = p.onLinesLoaded;
  const jumpCommentId = p.jumpCommentId ?? null;
  const onJumpHandled = p.onJumpHandled;
  useEffect(() => {
    if (!hunks) return;
    let didJumpToTarget = false;
    if (jumpCommentId && jumpedRef.current !== jumpCommentId) {
      const entry = earlierEntries.find((e) => e.comment.id === jumpCommentId);
      if (entry) {
        jumpedRef.current = jumpCommentId;
        if (entry.match.status === "matched") {
          didJumpToTarget = true;
          jumpToLine(`${entry.match.side}:${entry.match.lineNo}`);
        } else if (entry.match.status === "ambiguous" && entry.match.candidates[0]) {
          didJumpToTarget = true;
          const first = entry.match.candidates[0];
          jumpToLine(`${first.side}:${first.lineNo}`);
        }
        onJumpHandled?.();
      }
    }
    onLinesLoaded?.(firstChangeLineIndex(hunks) >= 0, didJumpToTarget);
  }, [hunks, earlierEntries, jumpCommentId, jumpToLine, onLinesLoaded, onJumpHandled]);

  const findLineAndHunk = (id: LineId) => {
    if (!hunks) return null;
    for (const hunk of hunks) {
      const line = hunk.lines.find((l) => l.kind !== "note" && lineId(commentAnchor(file.path, l)) === id);
      if (line) return { hunk, line };
    }
    return null;
  };
  const pickedInfo = p.picked ? findLineAndHunk(p.picked) : null;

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
    <div ref={bodyRef} className="border-t border-hairline font-mono text-caption leading-[1.55]" onClick={onClick} onKeyDown={onKeyDown}>
      {closed && <p className="px-3 py-2 text-fg-3">{closed}</p>}
      {!closed && !detail && <p className="px-3 py-2 text-fg-3">Loading lines…</p>}
      {detail?.error && <p role="alert" className="px-3 py-2 text-fg-3">{detail.error}</p>}
      {hunks && !hunks.length && <p className="px-3 py-2 text-fg-3">{file.row.label ?? "No text changes"}</p>}
      {earlierEntries.length > 0 && (
        <div className="space-y-1.5 border-b border-hairline bg-surface-hover/50 px-3 py-2 font-sans text-caption text-fg-2" data-craft="earlier-file-banner">
          {earlierEntries.map(({ comment, match }) => {
            const badge = commentSideBadge(comment.side, comment.lineKind, comment.quote);
            const origin = comment.scope ? `From ${SCOPE_LABELS[comment.scope]}` : "Earlier version";
            return (
              <div key={comment.id} className="rounded-md bg-surface-canvas p-2 hairline">
                <div className="min-w-0">
                  <span className="font-medium text-fg">{origin}</span>
                  {" · "}
                  <span className="tabular-nums">{badge.symbol} {badge.short} line {comment.line}</span>
                  {match.status === "matched" && (
                    <span className="text-fg-3">
                      {match.lineNo !== comment.line ? ` · Now at line ${match.lineNo}` : " · Matches line"}
                      {match.note ? ` (${match.note})` : ""}
                    </span>
                  )}
                  {match.status === "ambiguous" && (
                    <span className="text-fg-3"> · Matches {match.candidates.length} lines</span>
                  )}
                  {match.status === "missing" && (
                    <span className="text-fg-3"> · Line no longer matches this version</span>
                  )}
                  <p className="mt-0.5 truncate text-fg-3">{comment.text}</p>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5">
                  {match.status === "matched" && (
                    <>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => jumpToLine(`${match.side}:${match.lineNo}`)}>
                        Jump to line {match.lineNo}
                      </button>
                      {p.canComment && (
                        <button type="button" className="btn btn-sm" onClick={() => act.reanchorComment(comment, file, match.hunk, match.line)}>
                          Move to line {match.lineNo}
                        </button>
                      )}
                    </>
                  )}
                  {match.status === "ambiguous" && match.candidates.map((cand) => (
                    <button key={`${cand.side}:${cand.lineNo}`} type="button" className="btn btn-ghost btn-sm" onClick={() => jumpToLine(`${cand.side}:${cand.lineNo}`)}>
                      Line {cand.lineNo}
                    </button>
                  ))}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => act.deleteComment(comment.id)}>
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <Blocks blocks={blocks} touch={touch} render={(block) => (
        <LineBlock block={block} file={file} lang={lang} touch={touch} canComment={p.canComment} scope={p.scope} hunkMode={p.hunkMode} frozen={p.frozen}
          saved={saved} earlierByLine={earlierByLine} highlightTarget={highlightTarget}
          editing={inBlock(block, p.editing)} editingRange={p.editingRange ?? null} draft={p.draft} picked={inBlock(block, p.picked)} act={act} />
      )} />
      {p.picked && hunks && pickedInfo && <LineBar file={file} hunks={hunks} picked={p.picked} line={pickedInfo.line} hunk={pickedInfo.hunk} act={act} />}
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
      : { width, columns, lineHeight, headerHeight: touch ? 80 : 28 }));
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

type BlockProps = Pick<FileBodyProps, "file" | "touch" | "canComment" | "scope" | "hunkMode" | "frozen" | "editing" | "draft" | "picked" | "act"> & {
  block: Block;
  lang: DiffLanguage | null;
  saved: Map<LineId, ReviewComment>;
  earlierByLine: Map<LineId, EarlierEntry[]>;
  highlightTarget: LineId | null;
  editingRange: { start: number; end: number } | null;
};

const LineBlock = memo(function LineBlock({ block, ...p }: BlockProps) {
  return <>{block.segments.map((s) => <SegmentLines key={`${s.hunk.index}:${s.first}`} segment={s} {...p} />)}</>;
});

const HUNK_BUTTON = "hunk-action rounded-xs px-2 py-0.5 text-caption font-sans hover:bg-surface-raised disabled:opacity-50";

function SegmentLines({ segment, ...p }: Omit<BlockProps, "block"> & { segment: Segment }) {
  const { hunk, rows, first } = segment;
  const { file, act } = p;
  const label = hunkLabel(hunk);
  const why = p.frozen ? "Updates are waiting. Apply them first." : undefined;
  const button = (action: "stage" | "unstage" | "revert", text: string) => (
    <button
      type="button"
      disabled={p.frozen}
      title={why}
      aria-label={`${text} ${label.toLowerCase()}`}
      onClick={() => act.hunk(file, hunk, action)}
      className={`${HUNK_BUTTON} ${action === "revert" ? "text-danger-fg hover:text-danger-fg" : "text-fg-3 hover:text-fg"}`}
    >{text}</button>
  );
  // S15: default hunk Comment targets the first added line (falling back to removed only for deletions).
  const defaultLine = p.touch && p.canComment ? defaultCommentLine(hunk) : undefined;
  const hasGitActions = p.hunkMode !== "none";
  let stop = first;
  return (
    <div data-hunk={first ? hunk.index : undefined} role="group" aria-label={label}>
      {first && (
        p.touch ? (
          <div className="bg-surface-hover/60 text-fg-3">
            <h4 className="truncate px-3 py-1 font-mono text-caption" aria-label={label}>{hunk.header}</h4>
            {(hasGitActions || defaultLine) && (
              <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-2 py-0.5">
                {defaultLine && (
                  <button
                    type="button"
                    data-craft="hunk-comment"
                    aria-label={`Comment on ${label.toLowerCase()}`}
                    className={`${HUNK_BUTTON} text-fg-2`}
                    onClick={() => act.startComment(file, defaultLine, hunk)}
                  >Comment</button>
                )}
                {hasGitActions && (
                  <div className={`flex shrink-0 items-center gap-3 ${defaultLine ? "ml-auto border-l border-hairline-strong pl-2" : "ml-auto"}`} data-craft="hunk-actions">
                    {p.hunkMode === "unstage" && button("unstage", "Unstage")}
                    {p.hunkMode.startsWith("stage") && button("stage", "Stage")}
                    {p.hunkMode === "stage-revert" && button("revert", "Revert")}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 bg-surface-hover/60 px-3 py-0.5 text-fg-3">
            <h4 className="min-w-0 flex-1 truncate" aria-label={label}>{hunk.header}</h4>
            {hasGitActions && (
              <span className="flex shrink-0 items-center gap-2" data-craft="hunk-actions">
                {p.hunkMode === "unstage" && button("unstage", "Unstage")}
                {p.hunkMode.startsWith("stage") && button("stage", "Stage")}
                {p.hunkMode === "stage-revert" && (
                  <span className="border-l border-hairline-strong pl-2">{button("revert", "Revert")}</span>
                )}
              </span>
            )}
          </div>
        )
      )}
      {rows.map((row, i) => {
        const tab = stop && row.kind !== "note";
        if (tab) stop = false;
        return <Unified key={i} line={row} hunk={hunk} tab={tab} {...p} />;
      })}
    </div>
  );
}

const rowClass = (kind: DiffLine["kind"] | null) =>
  kind === "add" ? "bg-diff-add-bg" : kind === "del" ? "bg-diff-del-bg" : kind === "note" ? "text-fg-3" : "";
const sign = (kind: DiffLine["kind"]) => (kind === "add" ? "+" : kind === "del" ? "−" : " ");
type LineProps = Omit<BlockProps, "block"> & { tab: boolean; hunk: DiffHunk };

/** The code itself, syntax-coloured per token with WCAG AA tokens. Numbers and signs are said once, in words. */
function Code({ line, lang }: { line: DiffLine; lang: DiffLanguage | null }) {
  const [all, setAll] = useState(false);
  const cut = line.text.length > LONG_LINE && !all;
  const shownText = cut ? line.text.slice(0, LONG_LINE) : line.text;
  const tokens = useMemo(() => tokenizeDiffLine(shownText, lang), [shownText, lang]);
  const no = line.newNo ?? line.oldNo;
  return (
    <>
      {no !== null && <span className="sr-only select-none">{line.kind === "add" ? "Added line" : line.kind === "del" ? "Removed line" : "Line"} {no}: </span>}
      {tokens.map((tok, i) => tok.kind === "plain" ? tok.text : <span key={i} className={`syn-${tok.kind}`}>{tok.text}</span>)}
      {cut && <button type="button" className={`${HUNK_BUTTON} select-none underline`} onClick={() => setAll(true)}>Show all {line.text.length.toLocaleString()} characters</button>}
    </>
  );
}

function Unified({ line: l, hunk, ...p }: LineProps & { line: DiffLine }) {
  const id = l.kind === "note" ? undefined : lineId(commentAnchor(p.file.path, l));
  const earlier = id ? p.earlierByLine.get(id) : undefined;
  const isTarget = Boolean(id && (id === p.highlightTarget || (earlier && earlier.length > 0)));
  return (
    <div
      data-kind={l.kind}
      data-line={id}
      data-picked={(id && id === p.picked) || undefined}
      data-comment-target={isTarget || undefined}
      className={`group/line relative flex flex-wrap ${rowClass(l.kind)}`}
    >
      <span aria-hidden className="w-7 shrink-0 select-none pr-1 text-right text-fg-3 tabular-nums">{l.oldNo ?? ""}</span>
      <span aria-hidden className="w-7 shrink-0 select-none pr-1 text-right text-fg-3 tabular-nums">{l.newNo ?? ""}</span>
      <span aria-hidden className={`w-4 shrink-0 select-none text-center ${l.kind === "add" ? "font-medium text-diff-add-fg" : l.kind === "del" ? "font-medium text-diff-del-fg" : "text-fg-3"}`}>
        {l.kind === "note" ? "" : sign(l.kind)}
      </span>
      <span data-selectable className="min-w-0 flex-1 whitespace-pre-wrap pr-3 text-fg-2 [overflow-wrap:anywhere]"><Code line={l} lang={p.lang} /></span>
      {id && <LineTools id={id} line={l} hunk={hunk} earlier={earlier} {...p} />}
    </div>
  );
}

/** On touch, bring the entire comment editor card to the top so side, scope, box and buttons clear the keyboard. */
const scrollEditorIntoView = (box: HTMLElement | null) => {
  const card = box?.closest('[data-craft="review-comment"]');
  if (!card) return;
  card.scrollIntoView({ block: "start" });
};

function LineTools({ id, line, hunk, file, touch, canComment, scope, saved, earlier, editing, editingRange, draft, act, tab }: LineProps & { id: LineId; line: DiffLine; earlier?: EarlierEntry[] }) {
  const comment = saved.get(id);
  const isEditing = editing === id;
  const side: "new" | "old" = line.kind === "del" ? "old" : "new";
  const lineNo = (side === "old" ? line.oldNo : line.newNo) ?? 0;
  const badge = commentSideBadge(side, line.kind === "note" ? undefined : line.kind);
  const paired = useMemo(() => pairedSideLine(hunk, line), [hunk, line]);
  const blockRange = useMemo(() => hunkLineRange(hunk, side), [hunk, side]);
  const canBlock = Boolean(blockRange && blockRange.end > blockRange.start);
  const isBlock = Boolean(editingRange && blockRange && editingRange.start === blockRange.start && editingRange.end === blockRange.end);

  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const keepRef = useRef<HTMLButtonElement | null>(null);
  const plusRef = useRef<HTMLButtonElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreAfterClose = useRef(false);

  useEffect(() => {
    if (isEditing) {
      const el = textareaRef.current;
      el?.focus({ preventScroll: touch });
      if (touch && el) {
        requestAnimationFrame(() => scrollEditorIntoView(el));
      }
    } else {
      setConfirmDiscard(false);
      if (restoreAfterClose.current) {
        restoreAfterClose.current = false;
        requestAnimationFrame(() => {
          (editButtonRef.current ?? plusRef.current)?.focus({ preventScroll: true });
        });
      }
    }
  }, [isEditing, id, touch]);

  useEffect(() => {
    if (confirmDiscard) keepRef.current?.focus();
  }, [confirmDiscard]);

  if (!canComment && !(earlier && earlier.length > 0)) return null;
  const savedText = (comment?.text ?? "").trim();
  const targetLabel = isBlock && editingRange
    ? `${badge.short} lines ${editingRange.start}–${editingRange.end}`
    : `${badge.label} ${side === "old" ? "old line" : "line"} ${lineNo}`;

  const tryCancel = () => {
    const currentText = (textareaRef.current?.value ?? draft).trim();
    if (currentText !== savedText) {
      setConfirmDiscard(true);
      return;
    }
    restoreAfterClose.current = true;
    act.finishComment(false);
  };

  const handleConfirmEscape = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    setConfirmDiscard(false);
    textareaRef.current?.focus();
  };

  const pairedNo = paired ? ((paired.kind === "del" ? paired.oldNo : paired.newNo) ?? 0) : null;
  const pairedBadge = paired ? commentSideBadge(paired.kind === "del" ? "old" : "new", paired.kind === "note" ? undefined : paired.kind) : null;
  const pairedSaved = paired ? saved.get(lineId(commentAnchor(file.path, paired))) : undefined;
  const commentBadge = comment ? commentSideBadge(comment.side, comment.lineKind, comment.quote) : badge;

  return (
    <>
      {canComment && !isEditing && !touch && (
        <button ref={plusRef} type="button" data-craft="comment-plus" tabIndex={tab ? 0 : -1}
          aria-label={`Comment on ${file.path} ${badge.label.toLowerCase()} line ${lineNo}`}
          onClick={() => act.startComment(file, line, hunk)}
          className="absolute left-1 top-0 flex h-[1.55em] w-4 items-center justify-center rounded-xs bg-accent font-sans text-on-accent opacity-0 transition-opacity focus-visible:!opacity-100 group-hover/line:!opacity-100">+</button>
      )}
      {canComment && (comment || isEditing) && (
        <div className="basis-full px-3 pb-2 pt-1 font-sans text-ui" data-craft="review-comment">
          {isEditing ? (
            <div className="rounded-md bg-surface-canvas p-2 hairline">
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-caption" data-craft="comment-target-header">
                <span className={`inline-flex items-center gap-1 rounded-xs px-1.5 py-0.5 font-medium ${side === "old" ? "bg-diff-del-bg text-diff-del-fg" : badge.label === "Added" ? "bg-diff-add-bg text-diff-add-fg" : "bg-surface-hover text-fg-2"}`}>
                  <span aria-hidden>{badge.symbol}</span>
                  <span>{targetLabel}</span>
                </span>
                {scope && <span className="text-fg-3">{SCOPE_LABELS[scope]}</span>}
                {savedText && <span className="text-fg-3">Editing</span>}
              </div>
              {(paired || canBlock) && (
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-caption" data-craft="comment-scope-controls">
                  {paired && pairedBadge && pairedNo !== null && (
                    <button
                      type="button"
                      className="rounded-sm border border-hairline-strong bg-surface-raised px-2 py-0.5 text-caption text-fg-2 hover:bg-surface-hover hover:text-fg"
                      onClick={() => {
                        act.draft(textareaRef.current?.value ?? draft);
                        act.retargetEditing(file, paired, hunk, isBlock && blockRange ? hunkLineRange(hunk, paired.kind === "del" ? "old" : "new") : null);
                      }}
                    >
                      Switch to {pairedBadge.label.toLowerCase()} line {pairedNo}{pairedSaved ? " (replaces)" : ""}
                    </button>
                  )}
                  {canBlock && blockRange && (
                    <button
                      type="button"
                      aria-pressed={isBlock}
                      className="rounded-sm border border-hairline-strong bg-surface-raised px-2 py-0.5 text-caption text-fg-2 hover:bg-surface-hover hover:text-fg aria-pressed:bg-surface-selected aria-pressed:text-fg"
                      onClick={() => {
                        act.draft(textareaRef.current?.value ?? draft);
                        act.retargetEditing(file, line, hunk, isBlock ? null : blockRange);
                      }}
                    >
                      {isBlock ? `Single line ${lineNo}` : `Whole block (${blockRange.start}–${blockRange.end})`}
                    </button>
                  )}
                </div>
              )}
              <textarea
                ref={textareaRef}
                aria-label={`Comment on ${file.path}, ${targetLabel.toLowerCase()}`}
                defaultValue={draft}
                onChange={(e) => { setConfirmDiscard(false); act.draft(e.target.value); }}
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  e.preventDefault();
                  e.stopPropagation();
                  tryCancel();
                }}
                placeholder={touch ? "Comment for the agent" : "Comment for the agent. ⌘↩ sends all comments."}
                className="field min-h-[60px] w-full resize-y [field-sizing:content]"
              />
              {confirmDiscard ? (
                <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5" role="group" aria-label="Unsaved comment">
                  <span className="mr-auto text-caption text-fg-3">Discard unsaved comment?</span>
                  <button ref={keepRef} type="button" onClick={() => { setConfirmDiscard(false); textareaRef.current?.focus(); }}
                    onKeyDown={handleConfirmEscape}
                    className="btn btn-ghost btn-sm">Keep editing</button>
                  <button type="button" onClick={() => { setConfirmDiscard(false); restoreAfterClose.current = true; act.finishComment(false); }}
                    onKeyDown={handleConfirmEscape}
                    className="btn btn-danger-solid btn-sm">Discard</button>
                </div>
              ) : (
                <div className="mt-1.5 flex items-center justify-end gap-1.5">
                  <button type="button" onClick={tryCancel} className="btn btn-ghost btn-sm">Cancel</button>
                  <button type="button" onClick={() => { act.draft(textareaRef.current?.value ?? draft); restoreAfterClose.current = true; act.finishComment(true); }} className="btn btn-sm">Add comment</button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-md bg-surface-canvas px-2.5 py-1.5 text-fg-2 hairline">
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-caption text-fg-3">
                  <span className={comment!.side === "old" ? "text-diff-del-fg" : commentBadge.label === "Added" ? "text-diff-add-fg" : "text-fg-3"}>
                    {commentBadge.symbol} {commentBadge.short}
                    {typeof comment!.endLine === "number" && comment!.endLine !== comment!.line
                      ? ` lines ${comment!.line}–${comment!.endLine}`
                      : ` line ${comment!.line}`}
                  </span>
                </div>
                <button ref={editButtonRef} type="button" aria-label={`Edit comment: ${comment!.text}`} className="review-comment-text w-full whitespace-pre-wrap text-left" onClick={() => act.startComment(file, line, hunk)}>{comment!.text}</button>
              </div>
              <button type="button" aria-label="Delete comment" onClick={() => act.deleteComment(comment!.id)} className="btn-icon btn-icon-sm shrink-0"><X className="h-3.5 w-3.5" /></button>
            </div>
          )}
        </div>
      )}
      {earlier && earlier.length > 0 && earlier.map(({ comment: ec, match }) => {
        if (match.status !== "matched") return null;
        const ecBadge = commentSideBadge(ec.side, ec.lineKind, ec.quote);
        const ecOrigin = ec.scope ? `From ${SCOPE_LABELS[ec.scope]}` : "Earlier version";
        return (
          <div key={ec.id} className="basis-full px-3 pb-2 pt-1 font-sans text-ui" data-craft="earlier-comment-inline">
            <div className="rounded-md bg-attention-tint p-2 text-fg-2 hairline">
              <div className="flex flex-wrap items-center gap-1.5 text-caption">
                <span className="font-medium text-attention">{ecOrigin}</span>
                <span className="tabular-nums text-fg-3">
                  was {ecBadge.symbol} {ecBadge.short} line {ec.line}
                  {ec.line !== match.lineNo ? ` → now line ${match.lineNo}` : ""}
                </span>
                {match.note && <span className="text-fg-3">({match.note})</span>}
              </div>
              <p className="mt-1 whitespace-pre-wrap text-fg">{ec.text}</p>
              <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => act.deleteComment(ec.id)}>Delete</button>
                {canComment && (
                  <button type="button" className="btn btn-sm" onClick={() => act.reanchorComment(ec, file, match.hunk, match.line)}>
                    Move to line {match.lineNo}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}

/** A tapped line's toolbar: no hover and no small targets. The arrows reach a line too thin to hit. */
function LineBar({ file, hunks, picked, line, hunk, act }: { file: ReviewFile; hunks: DiffHunk[]; picked: LineId; line: DiffLine; hunk: DiffHunk; act: ReviewActions }) {
  const ref = useRef<HTMLDivElement>(null);
  const side: "new" | "old" = line.kind === "del" ? "old" : "new";
  const badge = commentSideBadge(side, line.kind === "note" ? undefined : line.kind);
  const move = (by: 1 | -1) => {
    const all = hunks.flatMap((h) => h.lines).filter((l) => l.kind !== "note");
    const to = all[all.indexOf(line) + by];
    if (!to) return;
    act.pick(file, lineId(commentAnchor(file.path, to)));
  };
  useEffect(() => {
    ref.current?.parentElement?.querySelector(`[data-line="${picked}"]`)?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  return (
    <div ref={ref} role="toolbar" aria-label="Line" data-craft="line-bar"
      className="sticky z-[5] flex items-center border-t border-hairline bg-surface-raised pl-3 pr-1 font-sans text-ui" style={{ bottom: "var(--review-bar, 0px)", paddingBottom: "var(--review-under, 0px)" }}>
      <span role="status" className="min-w-0 flex-1 truncate text-meta tabular-nums text-fg-2">
        <span aria-hidden>{badge.symbol} </span>{badge.label} {line.kind === "del" ? "old line" : "line"} {picked.slice(picked.indexOf(":") + 1)}<span className="sr-only">: {line.text.slice(0, 200)}</span>
      </span>
      <button type="button" className="btn-icon" aria-label="Previous line" onClick={() => move(-1)}><ChevronUp className="h-4 w-4" /></button>
      <button type="button" className="btn-icon" aria-label="Next line" onClick={() => move(1)}><ChevronDown className="h-4 w-4" /></button>
      <button type="button" className="btn !px-2.5" onClick={() => act.startComment(file, line, hunk)}>Comment</button>
      <button type="button" className="btn-icon" aria-label="Close line tools" onClick={() => act.pick(file, null)}><X className="h-4 w-4" /></button>
    </div>
  );
}
