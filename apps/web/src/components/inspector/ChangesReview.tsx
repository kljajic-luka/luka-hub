import { ChevronDown, ChevronRight, GitCommit, MessageSquarePlus, RefreshCw, X } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { applyGitHunk, fetchBranchDiff, undoGitHunkRevert } from "../../api.ts";
import { useReviewBody } from "../../hooks/useUncommitted.ts";
import type { ReviewRow, Uncommitted } from "../../types.ts";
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
  row?: ReviewRow;
  staged: boolean;
  key: string;
}

function reviewFile(row: ReviewRow, summary: Uncommitted, scope: ChangesScope): ReviewFile {
  return {
    row, path: row.path, oldPath: row.oldPath, hunks: [], additions: row.additions, deletions: row.deletions,
    staged: row.side === "staged", isBinary: row.label === "Binary", isNew: row.status === "A",
    isDeleted: row.status === "D", fingerprint: [summary.checkout, scope, row.bodyKey].join(":"),
    key: `${row.side}:${row.path}`
  };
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
  summary,
  error,
  reload,
  fromBadge,
  writable,
  focusFile,
  onOpenCommit,
  canRevert = false,
  onSendComments
}: {
  workspaceId: string;
  threadId: string | null;
  lastTurnPaths: readonly string[];
  summary: Uncommitted | null;
  error?: string;
  reload: () => Promise<void>;
  fromBadge: boolean;
  writable: boolean;
  /** A file to open and scroll to (an edit chip, a run footer's file). */
  focusFile?: string | null;
  onOpenCommit?: () => void;
  /** Revert edits files, so only in the thread's own worktree (like Discard). */
  canRevert?: boolean;
  /** Sends the batched comments as one message (queued if the agent is running). */
  onSendComments?: (text: string) => void;
}) {
  const [choice, setScope] = useState<ChangesScope | null>(fromBadge || focusFile ? "all" : null);
  const scope = choice ?? initialScope(lastTurnPaths, summary?.files.map(f => f.path) ?? []);
  const [staging, setStaging] = useState(false);
  const [branch, setBranch] = useState<{ files: ReviewFile[]; note: string; truncated: boolean }>();
  const [busy, setBusy] = useState(false);
  const [marks, setMarks] = useState<ViewedMarks>(() => readViewed(threadId));
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [width, setWidth] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const jumped = useRef(false);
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
      if (scope !== "branch") return await reload();
      const res = await fetchBranchDiff({ workspaceId, threadId: threadId ?? undefined });
      setBranch({
        files: parseUnifiedDiff(res.diff).map(f => ({ ...f, staged: false, key: viewedKey("branch", f) })),
        truncated: res.truncated,
        note: res.sourceBranch && res.sourceBranch !== res.baseBranch
          ? `${res.sourceBranch} since ${res.baseBranch}` : `On ${res.baseBranch}`
      });
    } catch {
      setActionError("Could not load this branch. Retry.");
    } finally {
      setBusy(false);
    }
  }, [scope, reload, workspaceId, threadId]);

  useEffect(() => {
    if (scope === "branch") void load();
  }, [load, scope]);

  const shown = useMemo(() => {
    if (scope === "branch") return branch?.files ?? [];
    if (!summary) return [];
    return filesForScope(scope, summary.files, lastTurnPaths).map(row => reviewFile(row, summary, scope));
  }, [summary, scope, branch, lastTurnPaths]);
  const sides = useMemo(() => summary && summary.staged.length && scope === "all"
    ? [...summary.staged, ...summary.work].map(row => reviewFile(row, summary, scope)) : [], [summary, scope]);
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
    if (!target) return;
    jumped.current = true;
    setOpen((prev) => ({ ...prev, [target.key]: true }));
    requestAnimationFrame(() =>
      rootRef.current?.querySelector(`[data-review-file="${CSS.escape(target.key)}"]`)?.scrollIntoView({ block: "start" })
    );
  }, [focusFile, shown]);

  const runHunk = async (file: ReviewFile, hunk: DiffHunk, action: "stage" | "unstage" | "revert") => {
    if (!threadId || !summary || !file.row) return;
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
    if (scope !== "all" || !writable || file.isBinary || !threadId || !file.row) return null;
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
      <FileBlock key={f.key} file={f} summary={summary} viewed={viewed} expanded={expanded} split={split}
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
  const ready = scope === "branch" ? Boolean(branch) : Boolean(summary);
  const drift = comments.filter(c => ![...shown, ...sides].some(f => f.fingerprint === c.fingerprint));

  return (
    <div ref={rootRef} onKeyDown={onKeyDown} data-craft="changes-review" data-review-id={summary?.id} data-checkout={summary?.checkout}
      data-revision={summary?.revision} data-scope={scope} data-split={split ? "true" : "false"} className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-2 bg-surface-sidebar px-4 pb-2.5 pt-0.5">
        <div className="segmented" role="tablist" aria-label="Scope">
          {CHANGES_SCOPES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={scope === s.id}
              data-active={scope === s.id ? "true" : undefined}
              onClick={() => { setScope(s.id); setOpen({}); }}
              className="whitespace-nowrap !px-2"
            >
              {s.id === "all" ? "Uncommitted" : s.label}
            </button>
          ))}
        </div>
        <span data-craft="viewed-count" className="text-meta tabular-nums text-fg-3">
          {counts.total > 0 ? `${counts.viewed} of ${counts.total} viewed` : error ? "" : !ready ? "Loading…" : scope === "all" && summary?.staged.length ? "No net changes" : "No changes"}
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

      {summary && scope !== "branch" && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-meta text-fg-3">
          <span className="min-w-0 truncate" title={`${summary.head} · ${new Date(summary.capturedAt).toLocaleString()}`}>{summary.branch} · {summary.head.slice(0, 7)}</span>
          {summary.staged.length > 0 && (
            <button type="button" className="btn btn-sm" aria-expanded={scope === "all" && staging}
              onClick={() => { setScope("all"); setStaging(scope !== "all" || !staging); }}>
              {summary.staged.length} staged · {scope === "all" && staging ? "Hide patches" : "Review staging"}
            </button>
          )}
          {Object.values(open).some(Boolean) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen({})}>Collapse all</button>}
        </div>
      )}
      {error && <p role="alert" className="mb-2 text-ui text-danger-fg">{summary ? "Stale · " : "Unavailable · "}{error} <button className="btn btn-sm" onClick={reload}>Retry</button></p>}
      {actionError && <p role="alert" className="mb-2 text-ui text-danger-fg">{actionError} <button className="btn btn-sm" onClick={() => { setActionError(null); void load(); }}>Retry</button></p>}
      {scope === "branch" && branch && <p className="pb-2 text-meta text-fg-3">{branch.note}{branch.truncated && " · Partial diff"}</p>}
      {scope === "last" && !shown.length && ready && !error && <p className="text-meta text-fg-3">No remaining changes from the last turn.</p>}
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
  summary,
  file,
  viewed,
  expanded,
  split,
  onToggle,
  onToggleViewed,
  hunkTools,
  lineTools
}: {
  summary: Uncommitted | null;
  file: ReviewFile;
  viewed: boolean;
  expanded: boolean;
  split: boolean;
  onToggle: () => void;
  onToggleViewed: () => void;
  hunkTools?: (hunk: DiffHunk) => ReactNode;
  lineTools?: (line: DiffLine) => ReactNode;
}) {
  const oversized = (file.row?.size ?? 0) > 1024 ** 2;
  const detail = useReviewBody(summary, expanded && !oversized ? file.row : undefined);
  const parsed = useMemo(() => detail?.body ? parseUnifiedDiff(detail.body.diff)[0] : undefined, [detail]);
  const hunks = file.row ? parsed?.hunks ?? [] : file.hunks;
  const slash = file.path.lastIndexOf("/") + 1;
  return (
    <section data-review-file={file.key} data-body-key={file.row?.bodyKey} className="overflow-hidden rounded-lg bg-surface-raised">
      <div className="flex items-center gap-2 py-1.5 pl-2 pr-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={`${file.row?.status ?? ""} ${file.oldPath ? file.oldPath + " to " : ""}${file.path}, ${file.row?.label ?? file.additions + " additions, " + file.deletions + " deletions"}`}
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          {expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-3" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-3" />}
          <span className="font-mono text-caption text-fg-3">{file.row?.status}</span>
          <span className="flex min-w-0 flex-1 font-mono text-meta text-fg" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
            <span className="min-w-0 truncate text-fg-3">{file.oldPath && file.oldPath + " → "}{file.path.slice(0, slash)}</span>
            <span className="max-w-full shrink-0 truncate">{file.path.slice(slash)}</span>
          </span>
          <span className="shrink-0 font-mono text-caption tabular-nums">
            {file.row?.label ?? <><span className="text-diff-add-fg">+{file.additions}</span> <span className="text-diff-del-fg">−{file.deletions}</span></>}
          </span>
        </button>
        <label className="flex min-h-[44px] shrink-0 cursor-default items-center gap-1.5 text-caption text-fg-3">
          <input type="checkbox" checked={viewed} onChange={onToggleViewed} aria-label={`Viewed ${file.path}`} />
          Viewed
        </label>
      </div>
      {expanded && (
        <div className="border-t border-hairline font-mono text-caption leading-[1.55]">
          {oversized && <p className="px-3 py-2 text-fg-3">File exceeds the 1 MiB detail limit.</p>}
          {file.row && !oversized && !detail && <p className="px-3 py-2 text-fg-3">Loading lines…</p>}
          {detail?.error && <p role="alert" className="px-3 py-2 text-fg-3">{detail.error}</p>}
          {(!file.row || parsed) && !hunks.length && <p className="px-3 py-2 text-fg-3">{file.row?.label ?? "No text changes"}</p>}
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
