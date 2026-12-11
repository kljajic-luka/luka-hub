import { ChevronDown, ChevronRight, GitCommit, MessageSquarePlus, RefreshCw, X } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { applyGitHunk, fetchBranchDiff, fetchGitDiff, undoGitHunkRevert } from "../../api.ts";
import type { GitStatusResult } from "../../types.ts";
import {
  commentAnchor,
  formatReviewComments,
  readDraftComments,
  writeDraftComments,
  type ReviewComment
} from "../../utils/reviewComments.ts";
import {
  CHANGES_SCOPES,
  filesForScope,
  initialScope,
  isViewed,
  readViewed,
  splitViewFor,
  viewedCount,
  viewedKey,
  writeViewed,
  type ChangesScope,
  type ViewedMarks
} from "../../utils/changesReview.ts";
import { parseUnifiedDiff, splitRows, type DiffFile, type DiffHunk, type DiffLine } from "../../utils/diffParse.ts";

export interface ReviewFile extends DiffFile {
  staged: boolean;
  key: string;
}

interface Loaded {
  scope: ChangesScope;
  files: ReviewFile[];
  truncated: boolean;
  note: string | null;
}

/** How long a hunk revert can be undone (Luka's choice: no confirm, Undo instead). */
const UNDO_MS = 8000;

type LineTools = (file: ReviewFile, line: DiffLine) => ReactNode;

/**
 * The Changes drill-in (ADR 0048 D3 and D4, report 5.4): a scope selector (Last turn / All /
 * Branch), every file's unified diff with per-file collapse, "N of M viewed", split view when the
 * pane is at least 900 px wide, Stage / Unstage / Revert per hunk (Revert undoable for 8 s), and
 * line comments drafted with the hover + and sent to the agent together with ⌘↩.
 */
export function ChangesReview({
  workspaceId,
  threadId,
  lastTurnPaths,
  changedPaths,
  refreshKey,
  focusFile,
  onOpenCommit,
  canRevert = false,
  onStatus,
  onSendComments
}: {
  workspaceId: string;
  threadId: string | null;
  lastTurnPaths: readonly string[];
  /** Paths the git status lists as changed; the scope opens on All if Last turn has none of them. */
  changedPaths: readonly string[];
  /** Changes whenever the git status does, so the review follows the agent's edits live. */
  refreshKey: string;
  /** A file to open and scroll to (an edit chip, a run footer's file). */
  focusFile?: string | null;
  onOpenCommit?: () => void;
  /** Revert edits files, so only in the thread's own worktree (like Discard). */
  canRevert?: boolean;
  /** The git status after a hunk action, so the app's counts follow at once. */
  onStatus?: (status: GitStatusResult) => void;
  /** Sends the batched comments as one message (queued if the agent is running). */
  onSendComments?: (text: string) => void;
}) {
  const [scope, setScope] = useState<ChangesScope>(() => initialScope(lastTurnPaths, changedPaths));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [marks, setMarks] = useState<ViewedMarks>(() => readViewed(threadId));
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [width, setWidth] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const [pending, setPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ filePath: string; patch: string; label: string } | null>(null);
  const [comments, setComments] = useState<ReviewComment[]>(() => readDraftComments(threadId));
  const [editing, setEditing] = useState<{ key: string; draft: string } | null>(null);

  useEffect(() => {
    setMarks(readViewed(threadId));
    setOpen({});
    setComments(readDraftComments(threadId));
    setEditing(null);
    setUndo(null);
  }, [threadId]);

  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), UNDO_MS);
    return () => window.clearTimeout(t);
  }, [undo]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const load = useCallback(async () => {
    const n = ++seq.current;
    setBusy(true);
    setError(null);
    try {
      let next: Loaded;
      if (scope === "branch") {
        const res = await fetchBranchDiff({ workspaceId, threadId: threadId ?? undefined });
        next = {
          scope,
          files: parseUnifiedDiff(res.diff).map((f) => ({ ...f, staged: false, key: viewedKey("branch", f) })),
          truncated: res.truncated,
          note: res.sourceBranch && res.sourceBranch !== res.baseBranch
            ? `${res.sourceBranch} since ${res.baseBranch}`
            : `On ${res.baseBranch}: nothing to compare. A thread in Edit mode gets its own branch.`
        };
      } else {
        const [work, staged] = await Promise.all([
          fetchGitDiff({ workspaceId, threadId: threadId ?? undefined }),
          fetchGitDiff({ workspaceId, threadId: threadId ?? undefined, staged: true })
        ]);
        const files = [
          ...parseUnifiedDiff(staged.diff).map((f) => ({ ...f, staged: true, key: viewedKey(scope, f, true) })),
          ...parseUnifiedDiff(work.diff).map((f) => ({ ...f, staged: false, key: viewedKey(scope, f) }))
        ];
        next = { scope, files, truncated: work.truncated || staged.truncated, note: null };
      }
      if (n === seq.current) setLoaded(next);
    } catch (err) {
      if (n === seq.current) setError(err instanceof Error ? err.message : "Could not load the diff");
    } finally {
      if (n === seq.current) setBusy(false);
    }
  }, [scope, workspaceId, threadId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const shown = useMemo(
    () => (loaded && loaded.scope === scope ? filesForScope(scope, loaded.files, lastTurnPaths) : []),
    [loaded, scope, lastTurnPaths]
  );
  const counts = viewedCount(marks, shown.map((f) => ({ key: f.key, fingerprint: f.fingerprint })));
  const split = splitViewFor(width);

  const toggleViewed = (f: ReviewFile) => {
    setMarks((prev) => {
      const next = { ...prev };
      if (isViewed(prev, f.key, f.fingerprint)) delete next[f.key];
      else next[f.key] = f.fingerprint;
      writeViewed(threadId, next);
      return next;
    });
    // Marking a file viewed folds it; unmarking leaves it as the reader had it.
    setOpen((prev) => ({ ...prev, [f.key]: isViewed(marks, f.key, f.fingerprint) }));
  };

  // An edit chip or run footer asked for one file: open it and bring it into view.
  useEffect(() => {
    if (!focusFile || !loaded) return;
    const target = loaded.files.find((f) => f.path === focusFile);
    if (!target) return;
    if (scope === "last" && !lastTurnPaths.includes(focusFile)) setScope("all");
    setOpen((prev) => ({ ...prev, [target.key]: true }));
    requestAnimationFrame(() =>
      rootRef.current?.querySelector(`[data-review-file="${CSS.escape(target.key)}"]`)?.scrollIntoView({ block: "start" })
    );
  }, [focusFile, loaded, scope, lastTurnPaths]);

  const runHunk = async (file: ReviewFile, hunk: DiffHunk, action: "stage" | "unstage" | "revert") => {
    if (!threadId) return;
    const id = `${file.key}#${hunk.index}`;
    setPending(id);
    setActionError(null);
    try {
      const res = await applyGitHunk({
        workspaceId,
        threadId,
        filePath: file.path,
        hunkIndex: hunk.index,
        hunkHeader: hunk.header,
        action
      });
      onStatus?.(res);
      if (action === "revert") setUndo({ filePath: file.path, patch: res.patch, label: `Reverted a hunk in ${file.path}` });
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "That didn't work");
      await load();
    } finally {
      setPending(null);
    }
  };

  const undoRevert = async () => {
    if (!undo || !threadId) return;
    const u = undo;
    setUndo(null);
    try {
      onStatus?.(await undoGitHunkRevert({ workspaceId, threadId, filePath: u.filePath, patch: u.patch }));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not undo the revert");
    }
    await load();
  };

  const saveComments = (next: ReviewComment[]) => {
    setComments(next);
    writeDraftComments(threadId, next);
  };

  /** Keeps the open box's text as a comment (or drops it when empty) and returns the new list. */
  const commitEditing = (): ReviewComment[] => {
    if (!editing) return comments;
    const text = editing.draft.trim();
    const rest = comments.filter((c) => `${c.path}:${c.side}:${c.line}` !== editing.key);
    const existing = comments.find((c) => `${c.path}:${c.side}:${c.line}` === editing.key);
    const anchor = editing.key.split(":");
    const next = text
      ? [
          ...rest,
          {
            id: existing?.id ?? `c-${Date.now()}`,
            path: anchor.slice(0, -2).join(":"),
            side: anchor.at(-2) as ReviewComment["side"],
            line: Number(anchor.at(-1)),
            quote: existing?.quote ?? editingQuote.current,
            text
          }
        ]
      : rest;
    setEditing(null);
    saveComments(next);
    return next;
  };
  const editingQuote = useRef("");

  const sendComments = () => {
    const all = commitEditing();
    if (all.length === 0 || !onSendComments) return;
    onSendComments(formatReviewComments(all));
    saveComments([]);
  };

  // ⌘↩ anywhere in the review sends the batch; nothing goes out before it.
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
      if (comments.length === 0 && !editing?.draft.trim()) return;
      e.preventDefault();
      e.stopPropagation();
      sendComments();
    }
  };

  const lineTools: LineTools | undefined =
    onSendComments && threadId
      ? (file, line) => {
          if (line.kind === "note") return null;
          const a = commentAnchor(file.path, line);
          const saved = comments.find((c) => `${c.path}:${c.side}:${c.line}` === a.key);
          const isEditing = editing?.key === a.key;
          return (
            <>
              {!isEditing && (
                <button
                  type="button"
                  aria-label={`Comment on ${file.path} line ${a.line}`}
                  onClick={() => {
                    if (editing) commitEditing();
                    editingQuote.current = a.quote;
                    setEditing({ key: a.key, draft: saved?.text ?? "" });
                  }}
                  data-craft="comment-plus"
                  className="absolute left-0.5 top-0 flex h-[1.55em] w-4 items-center justify-center rounded-xs bg-accent text-on-accent opacity-0 transition-opacity focus-visible:opacity-100 group-hover/line:opacity-100"
                >
                  <MessageSquarePlus className="h-3 w-3" />
                </button>
              )}
              {(saved || isEditing) && (
                <div className="basis-full px-3 pb-2 pt-1 font-sans text-ui" data-craft="review-comment">
                  {isEditing ? (
                    <div className="rounded-md bg-surface-canvas p-2 hairline">
                      <textarea
                        autoFocus
                        aria-label={`Comment on ${file.path} line ${a.line}`}
                        value={editing.draft}
                        onChange={(e) => setEditing({ key: a.key, draft: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            setEditing(null);
                          }
                        }}
                        placeholder="Comment for the agent. ⌘↩ sends all comments."
                        className="field min-h-[60px] w-full resize-y [field-sizing:content]"
                      />
                      <div className="mt-1.5 flex items-center justify-end gap-1.5">
                        <button type="button" onClick={() => setEditing(null)} className="btn btn-ghost btn-sm">
                          Cancel
                        </button>
                        <button type="button" onClick={() => commitEditing()} className="btn btn-sm">
                          Add comment
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 rounded-md bg-surface-canvas px-2.5 py-1.5 text-fg-2 hairline">
                      <button
                        type="button"
                        className="min-w-0 flex-1 whitespace-pre-wrap text-left"
                        onClick={() => {
                          editingQuote.current = saved!.quote;
                          setEditing({ key: a.key, draft: saved!.text });
                        }}
                      >
                        {saved!.text}
                      </button>
                      <button
                        type="button"
                        aria-label="Delete comment"
                        onClick={() => saveComments(comments.filter((c) => c.id !== saved!.id))}
                        className="btn-icon btn-icon-sm shrink-0"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          );
        }
      : undefined;

  const hunkTools = (file: ReviewFile) => (hunk: DiffHunk) => {
    if (scope === "branch" || file.isBinary || !threadId) return null;
    // An untracked file has no hunks in git yet: stage it or discard it from the drawer.
    if (file.isNew && !file.staged) return null;
    const busyHere = pending === `${file.key}#${hunk.index}`;
    const btn = "rounded-xs px-1.5 py-px text-caption font-sans text-fg-3 hover:bg-surface-raised hover:text-fg disabled:opacity-50";
    return (
      <span className="flex shrink-0 items-center gap-0.5" data-craft="hunk-actions">
        {file.staged ? (
          <button type="button" disabled={busyHere} onClick={() => void runHunk(file, hunk, "unstage")} className={btn}>
            Unstage
          </button>
        ) : (
          <>
            <button type="button" disabled={busyHere} onClick={() => void runHunk(file, hunk, "stage")} className={btn}>
              Stage
            </button>
            {canRevert && (
              <button type="button" disabled={busyHere} onClick={() => void runHunk(file, hunk, "revert")} className={btn}>
                Revert
              </button>
            )}
          </>
        )}
      </span>
    );
  };

  return (
    <div ref={rootRef} onKeyDown={onKeyDown} data-craft="changes-review" data-split={split ? "true" : "false"} className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-2 bg-surface-sidebar px-4 pb-2.5 pt-0.5">
        <div className="segmented" role="tablist" aria-label="Scope">
          {CHANGES_SCOPES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={scope === s.id}
              data-active={scope === s.id ? "true" : undefined}
              onClick={() => setScope(s.id)}
              className="whitespace-nowrap !px-2"
            >
              {s.label}
            </button>
          ))}
        </div>
        <span data-craft="viewed-count" className="text-meta tabular-nums text-fg-3">
          {counts.total > 0 ? `${counts.viewed} of ${counts.total} viewed` : busy ? "" : "No changes"}
        </span>
        <span className="ml-auto flex items-center gap-1">
          <button type="button" onClick={() => void load()} aria-label="Reload changes" className="btn-icon btn-icon-sm">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
          </button>
          {onOpenCommit && (
            <button type="button" onClick={onOpenCommit} className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0">
              <GitCommit className="h-3.5 w-3.5" />
              Commit…
            </button>
          )}
        </span>
      </div>

      {(error || actionError) && <p role="alert" className="mb-2 rounded-lg bg-surface-raised p-3 text-ui text-danger-fg">{error || actionError}</p>}
      {loaded?.note && scope === "branch" && <p className="pb-2 text-meta text-fg-3">{loaded.note}</p>}
      {loaded && !busy && shown.length === 0 && !error && (
        <p className="rounded-lg bg-surface-raised p-4 text-ui leading-relaxed text-fg-3">
          {scope === "last"
            ? "The last turn left no uncommitted changes. All shows everything in the worktree."
            : scope === "branch"
              ? "No commits on this branch yet."
              : "No uncommitted changes."}
        </p>
      )}

      <div className="space-y-2 pb-4">
        {shown.map((f) => {
          const viewed = isViewed(marks, f.key, f.fingerprint);
          const expanded = open[f.key] ?? !viewed;
          return (
            <FileBlock
              key={f.key}
              file={f}
              viewed={viewed}
              expanded={expanded}
              split={split}
              onToggle={() => setOpen((prev) => ({ ...prev, [f.key]: !expanded }))}
              onToggleViewed={() => toggleViewed(f)}
              hunkTools={hunkTools(f)}
              lineTools={lineTools ? (l) => lineTools(f, l) : undefined}
            />
          );
        })}
        {loaded?.truncated && <p className="text-meta text-fg-3">The diff is too large to show in full.</p>}
      </div>
      {(comments.length > 0 || undo) && (
        <div className="sticky bottom-0 -mx-4 mt-auto space-y-1.5 bg-surface-sidebar px-4 pb-3 pt-2">
          {undo && (
            <div role="status" className="flex items-center gap-2 rounded-lg bg-surface-raised py-1.5 pl-3 pr-1.5 text-meta text-fg-2">
              <span className="min-w-0 flex-1 truncate">{undo.label}</span>
              <button type="button" onClick={() => void undoRevert()} className="btn btn-ghost btn-sm">
                Undo
              </button>
            </div>
          )}
          {comments.length > 0 && (
            <div data-craft="comment-batch" className="flex items-center gap-2 rounded-lg bg-surface-raised py-1.5 pl-3 pr-1.5 text-meta text-fg-2 hairline">
              <span className="min-w-0 flex-1 truncate">
                {comments.length} {comments.length === 1 ? "comment" : "comments"}
              </span>
              <button type="button" onClick={sendComments} aria-keyshortcuts="Meta+Enter" className="btn btn-primary btn-sm">
                Send to agent <kbd className="font-sans opacity-70">⌘↩</kbd>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const FileBlock = memo(function FileBlock({
  file,
  viewed,
  expanded,
  split,
  onToggle,
  onToggleViewed,
  hunkTools,
  lineTools
}: {
  file: ReviewFile;
  viewed: boolean;
  expanded: boolean;
  split: boolean;
  onToggle: () => void;
  onToggleViewed: () => void;
  hunkTools?: (hunk: DiffHunk) => ReactNode;
  lineTools?: (line: DiffLine) => ReactNode;
}) {
  return (
    <section data-review-file={file.key} className="overflow-hidden rounded-lg bg-surface-raised">
      <div className="flex items-center gap-2 py-1.5 pl-2 pr-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          {expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-3" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-3" />}
          <span className="min-w-0 truncate font-mono text-meta text-fg" title={file.path}>
            {file.oldPath ? `${file.oldPath} → ` : ""}
            {file.path}
          </span>
          {file.staged && <span className="shrink-0 rounded-xs bg-surface-hover px-1 text-caption text-fg-3">Staged</span>}
          {file.isNew && <span className="shrink-0 text-caption text-fg-3">new</span>}
        </button>
        <span className="shrink-0 font-mono text-caption tabular-nums">
          <span className="text-diff-add-fg">+{file.additions}</span> <span className="text-diff-del-fg">−{file.deletions}</span>
        </span>
        <label className="flex shrink-0 cursor-default items-center gap-1.5 text-caption text-fg-3">
          <input type="checkbox" checked={viewed} onChange={onToggleViewed} aria-label={`Viewed ${file.path}`} />
          Viewed
        </label>
      </div>
      {expanded && (
        <div className="border-t border-hairline font-mono text-caption leading-[1.55]">
          {file.isBinary && <p className="px-3 py-2 text-fg-3">Binary file</p>}
          {!file.isBinary && file.hunks.length === 0 && <p className="px-3 py-2 text-fg-3">Renamed, no content changes</p>}
          {file.hunks.map((h) => (
            <div key={h.index} data-hunk={h.index} className="group/hunk">
              <div className="flex items-center gap-2 bg-surface-hover/60 px-3 py-0.5 text-fg-3">
                <span className="min-w-0 flex-1 truncate">{h.header}</span>
                {hunkTools?.(h)}
              </div>
              {split ? <SplitHunk hunk={h} lineTools={lineTools} /> : <UnifiedHunk hunk={h} lineTools={lineTools} />}
            </div>
          ))}
        </div>
      )}
    </section>
  );
});

const rowClass = (kind: DiffLine["kind"] | null) =>
  kind === "add" ? "bg-diff-add-bg" : kind === "del" ? "bg-diff-del-bg" : kind === "note" ? "text-fg-3" : "";
const sign = (kind: DiffLine["kind"]) => (kind === "add" ? "+" : kind === "del" ? "−" : " ");

function UnifiedHunk({ hunk, lineTools }: { hunk: DiffHunk; lineTools?: (line: DiffLine) => ReactNode }) {
  return (
    <div role="table" aria-label={hunk.header}>
      {hunk.lines.map((l, i) => (
        <div key={i} role="row" data-kind={l.kind} className={`group/line relative flex flex-wrap ${rowClass(l.kind)}`}>
          <span className="w-9 shrink-0 select-none pr-1 text-right text-fg-3 tabular-nums">{l.oldNo ?? ""}</span>
          <span className="w-9 shrink-0 select-none pr-1 text-right text-fg-3 tabular-nums">{l.newNo ?? ""}</span>
          <span className={`w-4 shrink-0 select-none text-center ${l.kind === "add" ? "text-diff-add-fg" : l.kind === "del" ? "text-diff-del-fg" : "text-fg-3"}`}>
            {l.kind === "note" ? "" : sign(l.kind)}
          </span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap pr-3 text-fg-2 [overflow-wrap:anywhere]">{l.text}</span>
          {lineTools?.(l)}
        </div>
      ))}
    </div>
  );
}

function SplitHunk({ hunk, lineTools }: { hunk: DiffHunk; lineTools?: (line: DiffLine) => ReactNode }) {
  return (
    <div role="table" aria-label={hunk.header}>
      {splitRows(hunk).map((r, i) => (
        <div key={i} role="row" className="grid grid-cols-2">
          {[r.left, r.right].map((l, side) => (
            <div
              key={side}
              data-kind={l?.kind ?? "empty"}
              className={`group/line relative flex min-w-0 flex-wrap ${side === 1 ? "border-l border-hairline" : ""} ${rowClass(l && l.kind !== "ctx" ? l.kind : null)}`}
            >
              <span className="w-9 shrink-0 select-none pr-1 text-right text-fg-3 tabular-nums">
                {l ? (side === 0 ? l.oldNo : l.newNo) ?? "" : ""}
              </span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap px-2 text-fg-2 [overflow-wrap:anywhere]">{l?.text ?? ""}</span>
              {l && (side === 1 ? l.kind !== "del" : l.kind === "del") && lineTools?.(l)}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
