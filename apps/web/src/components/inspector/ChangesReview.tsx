import { ChevronDown, ChevronRight, Folder, GitCommit, MessageSquarePlus, RefreshCw, X } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { applyGitHunk, trackFromNow, undoGitHunkRevert, type BodySource } from "../../api.ts";
import { useReviewBody } from "../../hooks/useChanges.ts";
import type { ChangesPublication, ReviewRow } from "../../types.ts";
import {
  commentAnchor,
  formatReviewComments,
  readDraftComments,
  writeDraftComments,
  type ReviewComment
} from "../../utils/reviewComments.ts";
import {
  MORE_SCOPES,
  PRIMARY_SCOPES,
  SCOPE_LABELS,
  isViewed,
  liveScope,
  readViewed,
  selectScope,
  splitViewFor,
  viewedCount,
  writeViewed,
  type ChangesScope,
  type ViewedMarks
} from "../../utils/changesReview.ts";
import { parseUnifiedDiff, splitRows, type DiffFile, type DiffHunk, type DiffLine } from "../../utils/diffParse.ts";

export interface ReviewFile extends DiffFile {
  row: ReviewRow;
  staged: boolean;
  key: string;
}

/** `place` keeps marks and comments of one folder, scope and content apart from every other. */
function reviewFile(row: ReviewRow, place: string): ReviewFile {
  return {
    row, path: row.path, oldPath: row.oldPath, hunks: [], additions: row.additions, deletions: row.deletions,
    staged: row.side === "staged", isBinary: row.label === "Binary", isNew: row.status === "A",
    isDeleted: row.status === "D", fingerprint: [place, row.bodyKey].join(":"),
    key: `${row.side}:${row.path}`
  };
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** How long a hunk revert can be undone (Luka's choice: no confirm, Undo instead). */
const UNDO_MS = 8000;

type LineTools = (file: ReviewFile, line: DiffLine) => ReactNode;

/**
 * The Changes drill-in (ADR 0048 D3 and D4, ADR 0058): This thread and Uncommitted side by side,
 * Last turn and Branch under More, each from the same publication. Every file's unified diff with
 * per-file collapse, "N of M viewed", split view when the pane is at least 900 px wide, and line
 * comments drafted with the hover + and sent together with ⌘↩. Stage, Unstage and Revert exist
 * only on the thread's live Uncommitted files; a past comparison is read-only.
 */
export function ChangesReview({
  workspaceId,
  threadId,
  changes,
  error,
  main = false,
  onMainChange,
  scope,
  onScopeChange,
  reload,
  writable,
  focusFile,
  turn,
  onOpenCommit,
  canRevert = false,
  onSendComments
}: {
  workspaceId: string;
  threadId: string | null;
  /** The thread's publication, or the main folder's while `main` is on. */
  changes: ChangesPublication | null;
  /** The last request failed. What is shown is older than that. */
  error?: string;
  /** Uncommitted reads the main folder instead of this thread's own. */
  main?: boolean;
  onMainChange?: (main: boolean) => void;
  scope: ChangesScope;
  onScopeChange: (scope: ChangesScope) => void;
  reload: () => Promise<void>;
  writable: boolean;
  /** A file to open and scroll to (an edit chip, a run footer's file). */
  focusFile?: string | null;
  /** A past turn asked for its files: still checking, or its saved comparison is gone. */
  turn?: "checking" | "gone";
  onOpenCommit?: () => void;
  /** Revert edits files, so only in the thread's own worktree (like Discard). */
  canRevert?: boolean;
  /** Sends the batched comments as one message (queued if the agent is running). */
  onSendComments?: (text: string) => void;
}) {
  const [previewing, setPreviewing] = useState(false);
  const [tracking, setTracking] = useState(false);
  const gone = turn !== undefined;
  const selected = selectScope(scope, changes, error);
  const summary = changes?.uncommitted ?? null;
  const preview = previewing ? selected.preview : undefined;
  const view = gone ? null : preview ?? selected.view;
  const live = scope === "uncommitted";
  const place = live ? `${summary?.checkout}:uncommitted` : `history:${scope}`;
  const source = useMemo<BodySource | null>(() => view && changes
    ? { id: view.id, workspaceId: changes.workspaceId, threadId: changes.threadId } : null,
  [view?.id, changes?.workspaceId, changes?.threadId]);
  const jumped = useRef(false);
  /** A tab starts folded. Only the file the reader asked for opens by itself, once. */
  const pickScope = (next: ChangesScope) => {
    jumped.current = true;
    setScope(next);
    setOpen({});
  };
  const setScope = (next: ChangesScope) => {
    setPreviewing(false);
    onScopeChange(next);
    if (next !== "uncommitted" && main) onMainChange?.(false);
  };
  const [staging, setStaging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [marks, setMarks] = useState<ViewedMarks>(() => readViewed(threadId));
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [width, setWidth] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ token: string; expires: number; label: string } | null>(null);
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
    const t = window.setTimeout(() => setUndo(null), Math.min(UNDO_MS, Math.max(0, undo.expires - Date.now())));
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
    setBusy(true);
    try {
      await reload();
    } finally {
      setBusy(false);
    }
  }, [reload]);

  const shown = useMemo(() => (view?.files ?? []).map((row) => reviewFile(row, place)), [view, place]);
  const sides = useMemo(() => summary && summary.staged.length && live
    ? [...summary.staged, ...summary.work].map(row => reviewFile(row, place)) : [], [summary, live, place]);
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
    if (!focusFile || jumped.current) return;
    const target = shown.find((f) => f.path === focusFile);
    if (!target || gone) return;
    jumped.current = true;
    setOpen((prev) => ({ ...prev, [target.key]: true }));
    requestAnimationFrame(() =>
      rootRef.current?.querySelector(`[data-review-file="${CSS.escape(target.key)}"]`)?.scrollIntoView({ block: "start" })
    );
  }, [focusFile, shown, gone]);

  const runHunk = async (file: ReviewFile, hunk: DiffHunk, action: "stage" | "unstage" | "revert") => {
    if (!threadId || !summary || !live || main) return;
    const id = `${file.key}#${hunk.index}`;
    setPending(id);
    setActionError(null);
    try {
      const res = await applyGitHunk({
        id: summary.id, key: file.row.bodyKey,
        workspaceId,
        threadId,
        filePath: file.path,
        hunkIndex: hunk.index,
        hunkHeader: hunk.header,
        action
      });
      if (res.token && res.expires) setUndo({ token: res.token, expires: res.expires, label: `Reverted a hunk in ${file.path}` });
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
      await undoGitHunkRevert({ workspaceId, threadId, token: u.token });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not undo the revert");
    }
    await load();
  };

  // An explicit new start. Nothing else ever moves where This thread begins.
  const track = async () => {
    if (!threadId || tracking) return;
    setTracking(true);
    setActionError(null);
    try {
      await trackFromNow(threadId);
      setPreviewing(false);
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not start fresh");
    } finally {
      setTracking(false);
    }
  };

  const saveComments = (next: ReviewComment[]) => {
    setComments(next);
    writeDraftComments(threadId, next);
  };

  /** Keeps the open box's text as a comment (or drops it when empty) and returns the new list. */
  const commitEditing = (): ReviewComment[] => {
    if (!editing) return comments;
    const text = editing.draft.trim();
    const rest = comments.filter((c) => c.fingerprint !== editingFile.current || `${c.path}:${c.side}:${c.line}` !== editing.key);
    const existing = comments.find((c) => c.fingerprint === editingFile.current && `${c.path}:${c.side}:${c.line}` === editing.key);
    const anchor = editing.key.split(":");
    const next = text
      ? [
          ...rest,
          {
            id: existing?.id ?? `c-${Date.now()}`,
            fingerprint: editingFile.current,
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
  const editingFile = useRef("");

  // A refresh can remove a line while its comment box is open.
  useEffect(() => {
    if (editing && ![...shown, ...sides].some(f => f.fingerprint === editingFile.current)) commitEditing();
  }, [shown, sides, editing]);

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
          const saved = comments.find((c) => c.fingerprint === file.fingerprint && `${c.path}:${c.side}:${c.line}` === a.key);
          const isEditing = editing?.key === a.key && editingFile.current === file.fingerprint;
          return (
            <>
              {!isEditing && (
                <button
                  type="button"
                  aria-label={`Comment on ${file.path} line ${a.line}`}
                  onClick={() => {
                    if (editing) commitEditing();
                    editingFile.current = file.fingerprint;
                    editingQuote.current = a.quote;
                    setEditing({ key: a.key, draft: saved?.text ?? "" });
                  }}
                  data-craft="comment-plus"
                  className="absolute left-0.5 top-0 flex h-[1.55em] w-4 items-center justify-center rounded-xs bg-accent text-on-accent opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 focus-visible:!opacity-100 group-hover/line:!opacity-100"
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
                          editingFile.current = file.fingerprint;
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
    if (!live || main || !writable || file.isBinary || !threadId) return null;
    if (file.row.side === "net" && (summary?.staged.length || file.oldPath)) return null;
    // New working files are committed or discarded as a whole in the drawer.
    if (file.isNew && !file.staged) return null;
    const busyHere = pending !== null;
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

  const renderFile = (f: ReviewFile) => {
    const viewed = isViewed(marks, f.key, f.fingerprint);
    const expanded = Boolean(open[f.key]);
    return (
      <FileBlock key={f.key} file={f} source={source} viewed={viewed} expanded={expanded} split={split}
        onToggle={() => {
          if (!expanded && Object.values(open).filter(Boolean).length >= 5) {
            setActionError("Close a file before opening another. Five files can be open at once.");
            return;
          }
          setOpen(prev => ({ ...prev, [f.key]: !expanded }));
        }}
        onToggleViewed={() => toggleViewed(f)}
        hunkTools={hunkTools(f)}
        lineTools={lineTools ? l => lineTools(f, l) : undefined}
      />
    );
  };
  const drift = comments.filter(c => ![...shown, ...sides].some(f => f.fingerprint === c.fingerprint));
  const moreActive = MORE_SCOPES.includes(scope);
  // The Uncommitted tab always carries its own exact count, whichever comparison is open.
  const uncommitted = main ? null : summary;
  const tab = "whitespace-nowrap !px-2";
  const placeholder = gone ? (turn === "checking" ? "Loading…" : "") : selected.status === "loading" ? "Loading…"
    : !view ? "" : live && summary?.staged.length ? "No net changes" : "No changes";

  return (
    <div ref={rootRef} onKeyDown={onKeyDown} data-craft="changes-review" data-review-id={view?.id} data-checkout={summary?.checkout}
      data-revision={changes?.revision} data-scope={gone ? "expired" : preview ? "preview" : scope} data-folder={main || changes?.folder === "main" ? "main" : "thread"}
      data-state={selected.status} data-split={split ? "true" : "false"} className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-2 bg-surface-sidebar px-4 pb-2.5 pt-0.5">
        <div className="segmented" role="tablist" aria-label="Scope">
          {PRIMARY_SCOPES.filter((s) => threadId || s === "uncommitted").map((s) => (
            <button key={s} type="button" role="tab" aria-selected={scope === s && !gone} data-active={scope === s && !gone ? "true" : undefined}
              onClick={() => pickScope(s)} className={tab}>
              {SCOPE_LABELS[s]}
              {s === "uncommitted" && uncommitted && <span className="ml-1 tabular-nums text-fg-3" data-uncommitted-count>{uncommitted.files.length}</span>}
            </button>
          ))}
          {threadId && (
            <Popover.Root>
              <Popover.Trigger asChild>
                <button type="button" role="tab" aria-selected={moreActive && !gone} data-active={moreActive && !gone ? "true" : undefined}
                  aria-label={moreActive ? `More comparisons, ${SCOPE_LABELS[scope]} selected` : "More comparisons"} className={`${tab} inline-flex items-center gap-0.5`}>
                  {moreActive ? SCOPE_LABELS[scope] : "More"}
                  <ChevronDown aria-hidden className="h-3 w-3" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content side="bottom" align="start" sideOffset={6} collisionPadding={12} data-craft="scope-more" className="menu anim-pop z-[80] w-56 p-1.5">
                  {MORE_SCOPES.map((s) => (
                    <Popover.Close asChild key={s}>
                      <button type="button" className="menu-item" data-active={scope === s ? "true" : undefined} aria-current={scope === s || undefined}
                        onClick={() => pickScope(s)}>
                        <span className="min-w-0 flex-1">
                          {SCOPE_LABELS[s]}
                          <span className="block text-caption text-fg-3">{s === "last" ? "What the latest turn changed" : "Commits since the target branch"}</span>
                        </span>
                      </button>
                    </Popover.Close>
                  ))}
                  {changes && (
                    <p className="px-2.5 pb-1 pt-1.5 text-caption text-fg-3" data-craft="scope-facts">
                      {changes.thread?.since ? `This thread since ${when(changes.thread.since)}` : "This thread has no saved start"}
                      {summary && ` · ${summary.branch}`}
                      {` · Read ${when(changes.capturedAt)}`}
                    </p>
                  )}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          )}
        </div>
        <span data-craft="viewed-count" className="text-meta tabular-nums text-fg-3">
          {counts.total > 0 ? `${counts.viewed} of ${counts.total} viewed` : placeholder}
        </span>
        <span className="ml-auto flex items-center gap-1">
          <button type="button" onClick={() => void load()} aria-label="Reload changes" className="btn-icon btn-icon-sm">
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
          </button>
          {onOpenCommit && !main && (
            <button type="button" onClick={onOpenCommit} className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0">
              <GitCommit className="h-3.5 w-3.5" />
              Commit…
            </button>
          )}
        </span>
      </div>

      {turn === "checking" ? null : gone ? (
        <div className="rounded-lg bg-surface-raised p-3 text-ui text-fg-2" data-craft="review-expired">
          <p>This turn's line changes are not saved. The hub keeps them for the latest turn only. Its files and counts stay in the message, and nothing newer is shown in its place.</p>
          <button type="button" className="btn btn-sm mt-2 min-h-[44px] lg:min-h-0" onClick={() => setScope(liveScope(changes))}>
            {focusFile ? `Open ${focusFile.split("/").at(-1)} as it is now` : "Review current changes"}
          </button>
        </div>
      ) : <>
      {live && summary && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-meta text-fg-3" data-craft="review-place">
          <span className="inline-flex min-w-0 items-center gap-1.5" title={`${summary.head} · ${new Date(summary.capturedAt).toLocaleString()}`}>
            {!summary.isWorktree && <><Folder aria-hidden className="h-3.5 w-3.5 shrink-0" />Main folder ·</>}
            <span className="truncate">{summary.branch} · {summary.head.slice(0, 7)}</span>
          </span>
          {threadId && onMainChange && (main || summary.isWorktree) && (
            <button type="button" aria-pressed={main} className="btn btn-sm min-h-[44px] lg:min-h-0" data-craft="main-folder"
              onClick={() => { onMainChange(!main); setOpen({}); }}>
              {main ? "This thread's folder" : "Main folder"}
            </button>
          )}
          {summary.staged.length > 0 && (
            <button type="button" className="btn btn-sm" aria-expanded={staging} onClick={() => setStaging(!staging)}>
              {summary.staged.length} staged · {staging ? "Hide patches" : "Review staging"}
            </button>
          )}
        </div>
      )}
      {selected.note && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-meta text-fg-3" role={selected.status === "ready" || selected.status === "empty" ? undefined : "status"} data-craft="scope-note">
          <span className="min-w-0 flex-1 basis-48">
            {selected.status === "stale" && "Stale · "}{selected.status === "unavailable" && "Unavailable · "}
            {previewing ? "Preview with the new base. Nothing is saved until you start fresh." : selected.note}
          </span>
          {selected.preview && (
            <button type="button" aria-pressed={previewing} className="btn btn-sm min-h-[44px] lg:min-h-0" onClick={() => { setPreviewing(!previewing); setOpen({}); }}>
              {previewing ? "Back to last trusted" : "Preview"}
            </button>
          )}
          {selected.track && threadId && (
            <button type="button" disabled={tracking || !writable} className="btn btn-sm min-h-[44px] lg:min-h-0" onClick={() => void track()}
              title="This thread will start at the files as they are now. Earlier changes leave this comparison.">
              {tracking ? "Saving…" : selected.track}
            </button>
          )}
          {(selected.status === "stale" || (selected.status === "unavailable" && !selected.track)) && (
            <button type="button" className="btn btn-sm min-h-[44px] lg:min-h-0" onClick={() => void load()}>Retry</button>
          )}
        </div>
      )}
      {changes?.writer && !writable && live && <p className="mb-2 text-meta text-fg-3">{changes.writer.label} is editing this folder. Git actions wait until it finishes.</p>}
      {Object.values(open).some(Boolean) && <div className="mb-2"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen({})}>Collapse all</button></div>}
      </>}
      {actionError && <p role="alert" className="mb-2 text-ui text-danger-fg">{actionError} <button className="btn btn-sm" onClick={() => { setActionError(null); void load(); }}>Retry</button></p>}
      <div className="space-y-2 pb-4" data-net-list>{shown.map(renderFile)}</div>
      {staging && sides.length > 0 && (
        <div className="space-y-2 pb-4" data-staging>
          <h3 className="text-meta">Staged · HEAD to index</h3>
          {sides.filter(f => f.staged).map(renderFile)}
          <h3 className="text-meta">Unstaged · index to disk</h3>
          {sides.filter(f => !f.staged).map(renderFile)}
          {!summary?.work.length && <p className="text-meta text-fg-3">No unstaged changes</p>}
        </div>
      )}
      {drift.length > 0 && (
        <details className="text-meta">
          <summary>Comments from an earlier version or another view ({drift.length})</summary>
          {drift.map(c => <div key={c.id} className="break-words p-2">
            <code>{c.path}:{c.line} {c.quote}</code>
            <p>{c.text}</p>
            <button type="button" className="btn btn-sm" onClick={() => saveComments(comments.filter(other => other.id !== c.id))}>Delete comment</button>
          </div>)}
        </details>
      )}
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
  source,
  file,
  viewed,
  expanded,
  split,
  onToggle,
  onToggleViewed,
  hunkTools,
  lineTools
}: {
  source: BodySource | null;
  file: ReviewFile;
  viewed: boolean;
  expanded: boolean;
  split: boolean;
  onToggle: () => void;
  onToggleViewed: () => void;
  hunkTools?: (hunk: DiffHunk) => ReactNode;
  lineTools?: (line: DiffLine) => ReactNode;
}) {
  const closed = file.row.label === "Protected" ? "Content of protected and ignored files is never shown."
    : file.row.size > 1024 ** 2 ? "File exceeds the 1 MiB detail limit." : null;
  const detail = useReviewBody(source, expanded && !closed ? file.row : undefined);
  const parsed = useMemo(() => detail?.body ? parseUnifiedDiff(detail.body.diff)[0] : undefined, [detail]);
  const hunks = parsed?.hunks ?? [];
  const slash = file.path.lastIndexOf("/") + 1;
  return (
    <section data-review-file={file.key} data-body-key={file.row.bodyKey} className="overflow-hidden rounded-lg bg-surface-raised">
      <div className="flex items-center gap-2 py-1.5 pl-2 pr-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={`${file.row.status ?? ""} ${file.oldPath ? file.oldPath + " to " : ""}${file.path}, ${file.row.label ?? file.additions + " additions, " + file.deletions + " deletions"}`}
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          {expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-3" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-3" />}
          <span className="font-mono text-caption text-fg-3">{file.row.status}</span>
          <span className="flex min-w-0 flex-1 font-mono text-meta text-fg" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
            <span className="min-w-0 truncate text-fg-3">{file.oldPath && file.oldPath + " → "}{file.path.slice(0, slash)}</span>
            <span className="max-w-full shrink-0 truncate">{file.path.slice(slash)}</span>
          </span>
          <span className="shrink-0 font-mono text-caption tabular-nums">
            {file.row.label ?? <><span className="text-diff-add-fg">+{file.additions}</span> <span className="text-diff-del-fg">−{file.deletions}</span></>}
          </span>
        </button>
        <label className="flex min-h-[44px] shrink-0 cursor-default items-center gap-1.5 text-caption text-fg-3">
          <input type="checkbox" checked={viewed} onChange={onToggleViewed} aria-label={`Viewed ${file.path}`} />
          Viewed
        </label>
      </div>
      {expanded && (
        <div className="border-t border-hairline font-mono text-caption leading-[1.55]">
          {closed && <p className="px-3 py-2 text-fg-3">{closed}</p>}
          {!closed && !detail && <p className="px-3 py-2 text-fg-3">Loading lines…</p>}
          {detail?.error && <p role="alert" className="px-3 py-2 text-fg-3">{detail.error}</p>}
          {parsed && !hunks.length && <p className="px-3 py-2 text-fg-3">{file.row.label ?? "No text changes"}</p>}
          {hunks.map((h) => (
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
