import { ChevronDown, ChevronRight, Folder, Maximize2, RefreshCw } from "lucide-react";
import { ChangesFinish } from "./ChangesFinish.tsx";
import * as Popover from "@radix-ui/react-popover";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { applyGitHunk, trackFromNow, undoGitHunkRevert, type BodySource } from "../../api.ts";
import { clearIdleBodies, preloadBodies, type ChangesControls } from "../../hooks/useChanges.ts";
import { KeepPlace, useReadingHold } from "../../hooks/useReadingHold.ts";
import type { ChangesPublication, ReviewRow } from "../../types.ts";
import {
  captureLineContext,
  commentAnchor,
  commentSideBadge,
  formatReviewComments,
  readDraftComments,
  reanchorComment,
  resolveCommentRoute,
  writeDraftComments,
  type CommentRoute,
  type ReviewComment
} from "../../utils/reviewComments.ts";
import {
  MORE_SCOPES,
  PRIMARY_SCOPES,
  SCOPE_LABELS,
  isViewed,
  readViewed,
  resolveCurrentTarget,
  scopeFactsText,
  selectScope,
  viewedCount,
  writeViewed,
  type ChangesScope,
  type ViewedMarks
} from "../../utils/changesReview.ts";
import { isUnread, nearestKey, rowLabel, totalsLabel } from "../../utils/reviewRows.ts";
import { scrollerOf } from "../../utils/scroller.ts";
import { ReviewFileScreen } from "./ReviewFileScreen.tsx";
import { FileBody, closedReason, type FileBodyProps, type HunkMode, type LineId, type ReviewActions, type ReviewFile } from "./ReviewLines.tsx";

const rowKey = (row: ReviewRow) => `${row.side}:${row.path}`;

/** `place` keeps marks and comments of one folder, scope and content apart from every other. */
function reviewFile(row: ReviewRow, place: string): ReviewFile {
  return {
    row, path: row.path, oldPath: row.oldPath, hunks: [], additions: row.additions, deletions: row.deletions,
    staged: row.side === "staged", isBinary: row.label === "Binary", isNew: row.status === "A",
    isDeleted: row.status === "D", fingerprint: [place, row.bodyKey].join(":"), key: rowKey(row)
  };
}

/** The same row in a newer publication is the same object, so it is not drawn again. */
function useReviewFiles(rows: readonly ReviewRow[], place: string): ReviewFile[] {
  const last = useRef<{ place: string; files: Map<string, ReviewFile> }>({ place, files: new Map() });
  return useMemo(() => {
    const old = last.current.place === place ? last.current.files : new Map<string, ReviewFile>();
    const files = rows.map((row) => {
      const had = old.get(rowKey(row));
      const r = had?.row;
      return r && r.bodyKey === row.bodyKey && r.status === row.status && r.additions === row.additions && r.deletions === row.deletions &&
        r.label === row.label && r.uncertain === row.uncertain && r.oldPath === row.oldPath && r.size === row.size ? had! : reviewFile(row, place);
    });
    last.current = { place, files: new Map(files.map((f) => [f.key, f])) };
    return files;
  }, [rows, place]);
}

/** Rows drawn at once, and more on each frame after that, so a thousand files never block a tap. */
const FIRST_ROWS = 100;
const MORE_ROWS = 60;
function useGradual(total: number, list: string, until: number): number {
  const [at, setAt] = useState({ list, n: FIRST_ROWS });
  const n = Math.max(at.list === list ? at.n : FIRST_ROWS, until);
  const done = n >= total;
  useEffect(() => {
    if (done) {
      // A finished list stays whole when a publication adds rows to it.
      setAt((prev) => (prev.list === list && prev.n === Infinity ? prev : { list, n: Infinity }));
      return;
    }
    const frame = requestAnimationFrame(() => setAt({ list, n: n + MORE_ROWS }));
    return () => cancelAnimationFrame(frame);
  }, [list, n, done]);
  return n;
}

function useTouch(): boolean {
  const query = useMemo(() => (typeof window.matchMedia === "function" ? window.matchMedia("(pointer: coarse)") : null), []);
  const [touch, setTouch] = useState(query?.matches ?? false);
  useEffect(() => {
    const on = () => setTouch(query!.matches);
    query?.addEventListener?.("change", on);
    return () => query?.removeEventListener?.("change", on);
  }, [query]);
  return touch;
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** How long a hunk revert can be undone (Luka's choice: no confirm, Undo instead). */
const UNDO_MS = 8000;
const MAX_OPEN = 5;
const NOTHING: Record<string, boolean> = {};
const NO_ROWS: ReviewRow[] = [];
const NO_COMMENTS: readonly ReviewComment[] = [];
/** Narrower than this, "Viewed" is only its checkbox and the path gets the room. */
const COMPACT_WIDTH = 360;

interface Editing extends Pick<ReviewComment, "path" | "side" | "line" | "quote" | "lineKind" | "contextBefore" | "contextAfter" | "scope" | "checkout"> {
  fingerprint: string;
  range: { start: number; end: number } | null;
}

/**
 * The Changes drill-in (ADR 0048 D3 and D4, ADR 0058): This thread and Uncommitted side by side,
 * Last turn and Branch under More, each from the same publication. Every file's unified diff with
 * per-file collapse, "N of M viewed", and line
 * comments sent together with ⌘↩. While someone reads, the shown publication stays until they take
 * the update. Stage, Unstage and Revert exist only on the thread's live Uncommitted files; a past
 * comparison is read-only.
 */
export function ChangesReview({
  workspaceId,
  threadId,
  changes,
  checkoutChanges,
  error,
  controls,
  main = false,
  onMainChange,
  scope,
  onScopeChange,
  reload,
  writable,
  focusFile,
  focusAt = 0,
  turn,
  onOpenCurrentMarkdown,
  onFinished,
  reviewDiff,
  canRevert = false,
  fullScreen = false,
  onSendComments
}: {
  workspaceId: string;
  threadId: string | null;
  /** The thread's publication, or the main folder's while `main` is on. */
  changes: ChangesPublication | null;
  /** Always the thread's own publication when inspecting a turn's history or expired card (F49). */
  checkoutChanges?: ChangesPublication | null;
  /** The last request failed. What is shown is older than that. */
  error?: string;
  /** Holds the shown publication while it is read, and takes the newest one. */
  controls: ChangesControls;
  /** Uncommitted reads the main folder instead of this thread's own. */
  main?: boolean;
  onMainChange?: (main: boolean) => void;
  scope: ChangesScope;
  onScopeChange: (scope: ChangesScope) => void;
  reload: () => Promise<void>;
  writable: boolean;
  /** A file to open and scroll to (an edit chip, a run footer's file), and when it was asked for. */
  focusFile?: string | null;
  focusAt?: number;
  /** A past turn asked for its files: still checking, or its saved comparison is gone. */
  turn?: "checking" | "gone";
  /** Opens a clean Markdown file as it is now when it has no current diff (F49). */
  onOpenCurrentMarkdown?: (relPath: string) => void;
  /** After a commit, discard or merge from Changes (the rest of the page refreshes too). */
  onFinished?: () => Promise<void> | void;
  /** Review the diff with another engine, named on the button (S19, S22). */
  reviewDiff?: { with?: string; run?: () => void; note?: string };
  /** Revert edits files, so only in the thread's own worktree (like Discard). */
  canRevert?: boolean;
  /** Files can also open over the whole screen (phone and iPad sheets). */
  fullScreen?: boolean;
  /** Sends the batched comments as one message (queued if the agent is running). */
  onSendComments?: (text: string) => void;
}) {
  const { pending, behind, accept, setPrepare } = controls;
  const touch = useTouch();
  const [previewing, setPreviewing] = useState(false);
  const [tracking, setTracking] = useState(false);
  const [currentNotice, setCurrentNotice] = useState<string | null>(null);
  const [pendingFocusPath, setPendingFocusPath] = useState<{ path: string; seq: number } | null>(null);
  const gone = turn !== undefined;
  const selected = selectScope(scope, changes, error);
  const summary = changes?.uncommitted ?? null;
  const currentTarget = gone && turn === "gone"
    ? resolveCurrentTarget(focusFile ?? null, checkoutChanges ?? changes, checkoutChanges ? false : main, threadId)
    : null;
  const preview = previewing ? selected.preview : undefined;
  const view = gone ? null : preview ?? selected.view;
  const live = scope === "uncommitted";
  const place = live ? `${summary?.checkout}:uncommitted` : `history:${scope}`;
  const source = useMemo<BodySource | null>(() => view && changes
    ? { id: view.id, workspaceId: changes.workspaceId, threadId: changes.threadId } : null,
  [view?.id, changes?.workspaceId, changes?.threadId]);
  const [staging, setStaging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [marks, setMarks] = useState<ViewedMarks>(() => readViewed(threadId));
  const [width, setWidth] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  /** The iPhone app draws this in a second window, and a menu must open in that one. */
  const [menuRoot, setMenuRoot] = useState<HTMLElement | undefined>();
  const [running, setRunning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ token: string; expires: number; label: string } | null>(null);
  const [comments, setComments] = useState<ReviewComment[]>(() => readDraftComments(threadId));
  const [editing, setEditing] = useState<Editing | null>(null);
  const [jumpComment, setJumpComment] = useState<{ id: string; path: string; seq: number } | null>(null);
  /** The open comment's text. Typing draws nothing again except the box itself. */
  const draft = useRef("");
  const [picked, setPicked] = useState<{ key: string; id: LineId } | null>(null);
  const [screen, setScreen] = useState<{ key: string; opener: string } | null>(null);

  // Every comparison starts folded, so what is open belongs to one of them.
  const list = `${scope}:${main}:${previewing}`;
  const [opened, setOpened] = useState<{ list: string; keys: Record<string, boolean> }>({ list, keys: NOTHING });
  const open = opened.list === list ? opened.keys : NOTHING;
  const setOpen = useCallback((next: (prev: Record<string, boolean>) => Record<string, boolean>) =>
    setOpened((prev) => ({ list, keys: next(prev.list === list ? prev.keys : NOTHING) })), [list]);
  const openKeys = Object.keys(open).filter((k) => open[k]);

  const shown = useReviewFiles(view?.files ?? NO_ROWS, place);
  const sideRows = useMemo(() => (summary && summary.staged.length && live ? [...summary.staged, ...summary.work] : NO_ROWS), [summary, live]);
  const sides = useReviewFiles(sideRows, place);
  const counts = viewedCount(marks, shown);
  const compact = width > 0 && width < COMPACT_WIDTH;

  const isReading = useReadingHold(rootRef, controls,
    openKeys.length > 0 || editing !== null || screen !== null || previewing || staging, pending);

  // Counts and lines change together: the lines the open rows will need are loaded first.
  const prepare = useRef<(next: ChangesPublication) => Promise<void> | undefined>(() => undefined);
  prepare.current = (next) => {
    const to = selectScope(scope, next);
    const nextView = previewing ? to.preview ?? to.view : to.view;
    if (!nextView) return undefined;
    const rows = [...nextView.files, ...(live && staging ? [...next.uncommitted?.staged ?? [], ...next.uncommitted?.work ?? []] : [])];
    const have = new Set([...shown, ...sides].map((f) => f.row.bodyKey));
    const keys = rows.filter((r) => (open[rowKey(r)] || screen?.key === rowKey(r)) && !closedReason(r) && !have.has(r.bodyKey)).map((r) => r.bodyKey);
    return keys.length ? preloadBodies({ id: nextView.id, workspaceId: next.workspaceId, threadId: next.threadId }, keys) : undefined;
  };
  useEffect(() => { setPrepare((next) => prepare.current(next)); }, [setPrepare]);
  useEffect(() => () => clearIdleBodies(), []);

  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), Math.min(UNDO_MS, Math.max(0, undo.expires - Date.now())));
    return () => window.clearTimeout(t);
  }, [undo]);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (el.ownerDocument !== document) setMenuRoot(el.ownerDocument.body);
    setWidth(Math.round(el.getBoundingClientRect().width));
    if (typeof ResizeObserver === "undefined") return;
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

  /** A tab starts folded, at its top. */
  const toTop = () => scrollerOf(rootRef.current)?.scrollTo({ top: 0 });
  const setScope = (next: ChangesScope, keepNotice = false) => {
    if (next !== scope) toTop();
    setPreviewing(false);
    setPicked(null);
    if (!keepNotice) setCurrentNotice(null);
    onScopeChange(next);
    if (next !== "uncommitted" && main) onMainChange?.(false);
  };
  const pickScope = (next: ChangesScope) => {
    jumped.current = focusAt;
    setPendingFocusPath(null);
    setJumpComment(null);
    setScope(next);
    setOpen(() => NOTHING);
  };
  const openCurrentTarget = (
    nextScope: ChangesScope,
    targetPath: string | null,
    notice: string
  ) => {
    setCurrentNotice(notice);
    if (targetPath) setPendingFocusPath({ path: targetPath, seq: Date.now() });
    setScope(nextScope, true);
  };

  const toggleViewed = (f: ReviewFile) => {
    const was = isViewed(marks, f.key, f.fingerprint);
    const next = { ...marks };
    if (was) delete next[f.key];
    else next[f.key] = f.fingerprint;
    setMarks(next);
    writeViewed(threadId, next);
    // Marking a file viewed folds it; unmarking leaves it as the reader had it.
    if (!screen) setOpen((prev) => ({ ...prev, [f.key]: was }));
  };

  // An edit chip or run footer asked for one file: open it once and bring it into view.
  // On iPhone (`fullScreen`), open straight to ReviewFileScreen at the first change (F50).
  const jumped = useRef<number | null>(null);
  const effectiveFocus = pendingFocusPath?.path ?? jumpComment?.path ?? focusFile ?? null;
  const effectiveAt = pendingFocusPath?.seq ?? jumpComment?.seq ?? focusAt;
  const focusIndex = effectiveFocus && !gone && jumped.current !== effectiveAt
    ? shown.findIndex((f) => f.path === effectiveFocus)
    : -1;
  const rows = useGradual(shown.length, list, focusIndex + 1);
  useEffect(() => {
    if (focusIndex < 0) return;
    const { key } = shown[focusIndex]!;
    jumped.current = effectiveAt;
    if (pendingFocusPath) setPendingFocusPath(null);
    if (fullScreen) {
      setPicked(null);
      setScreen({ key, opener: key });
      return;
    }
    setOpen((prev) => ({ ...(Object.values(prev).filter(Boolean).length < MAX_OPEN ? prev : NOTHING), [key]: true }));
    requestAnimationFrame(() => rootRef.current?.querySelector(`[data-review-file="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "start" }));
  }, [focusIndex, effectiveAt, pendingFocusPath, fullScreen, shown, setOpen]);

  const runHunk = async (file: ReviewFile, hunk: { index: number; header: string }, action: "stage" | "unstage" | "revert") => {
    if (!threadId || !summary || !live || main || running || pending || behind) return;
    setRunning(true);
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
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "That didn't work");
    }
    try {
      await load();
    } finally {
      setRunning(false);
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
  const on = (c: ReviewComment, e: Editing) => c.fingerprint === e.fingerprint && c.path === e.path && c.side === e.side && c.line === e.line;

  const currentCheckout = summary?.checkout ?? undefined;
  const activeFingerprints = useMemo(() => new Set([...shown, ...sides].map((f) => f.fingerprint)), [shown, sides]);
  const drift = useMemo(() => comments.filter((c) => !activeFingerprints.has(c.fingerprint ?? "")), [comments, activeFingerprints]);
  const earlierByPath = useMemo(() => {
    const by = new Map<string, ReviewComment[]>();
    for (const c of drift) {
      // Never mix comments from another checkout into this checkout's diff.
      if (c.checkout && currentCheckout && c.checkout !== currentCheckout) continue;
      const list = by.get(c.path);
      if (list) list.push(c);
      else by.set(c.path, [c]);
    }
    return by;
  }, [drift, currentCheckout]);
  const earlierIds = useMemo(() => new Set(drift.map((c) => c.id)), [drift]);

  /** Keeps the open box's text as a comment (or drops it when empty) and returns the new list. */
  const commitEditing = (): ReviewComment[] => {
    if (!editing) return comments;
    const text = draft.current.trim();
    const { range, ...base } = editing;
    const endLine = range && range.end > range.start ? range.end : undefined;
    const existing = comments.find((c) =>
      on(c, editing) || (endLine !== undefined && c.fingerprint === base.fingerprint && c.path === base.path && c.side === base.side && c.line === range!.start)
    );
    const rest = comments.filter((c) => c !== existing);
    const next: ReviewComment[] = text
      ? [...rest, {
          ...base,
          ...(endLine !== undefined ? { line: range!.start, endLine } : {}),
          quote: existing?.quote ?? base.quote,
          id: existing?.id ?? `c-${Date.now()}`,
          text
        }]
      : rest;
    setEditing(null);
    saveComments(next);
    return next;
  };

  // A refresh can remove a line while its comment box is open. Preserve the draft under its original fingerprint.
  useEffect(() => {
    if (editing && ![...shown, ...sides].some((f) => f.fingerprint === editing.fingerprint)) commitEditing();
  }, [shown, sides, editing]);

  const sendComments = () => {
    const all = commitEditing();
    if (all.length === 0 || !onSendComments) return;
    const allEarlier = new Set(all.filter((c) => !activeFingerprints.has(c.fingerprint ?? "")).map((c) => c.id));
    onSendComments(formatReviewComments(all, { earlierIds: allEarlier }));
    saveComments([]);
  };

  const openCommentRoute = (comment: ReviewComment, route: Extract<CommentRoute, { kind: "open" }>) => {
    setJumpComment({ id: comment.id, path: route.path, seq: Date.now() });
    if (route.scope !== scope) setScope(route.scope);
    else {
      const target = shown.find((f) => f.path === route.path);
      if (target) {
        if (fullScreen) setScreen({ key: target.key, opener: target.key });
        else setOpen((prev) => ({ ...(Object.values(prev).filter(Boolean).length < MAX_OPEN ? prev : NOTHING), [target.key]: true }));
      }
    }
  };

  // ⌘↩ anywhere in the review sends the batch; nothing goes out before it.
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
      if (comments.length === 0 && !(editing && draft.current.trim())) return;
      e.preventDefault();
      e.stopPropagation();
      sendComments();
    }
  };

  const buildEditing = (file: ReviewFile, line: Parameters<ReviewActions["startComment"]>[1], hunk: Parameters<ReviewActions["startComment"]>[2], range: { start: number; end: number } | null): Editing => {
    const a = commentAnchor(file.path, line);
    const ctx = captureLineContext(hunk, line);
    return {
      fingerprint: file.fingerprint,
      scope,
      ...(currentCheckout ? { checkout: currentCheckout } : {}),
      path: a.path,
      side: a.side,
      line: a.line,
      ...(line.kind !== "note" ? { lineKind: line.kind } : {}),
      quote: a.quote,
      ...ctx,
      range
    };
  };

  const latest = {
    hunk: (file, hunk, action) => void runHunk(file, hunk, action),
    startComment: (file, line, hunk) => {
      const next = buildEditing(file, line, hunk, null);
      const all = commitEditing();
      const prior = all.find((c) => on(c, next));
      draft.current = prior?.text ?? "";
      if (prior && typeof prior.endLine === "number" && prior.endLine > prior.line) {
        next.range = { start: prior.line, end: prior.endLine };
      }
      setPicked(null);
      setEditing(next);
    },
    retargetEditing: (file, line, hunk, range) => {
      // Keep the user's draft text intact while correcting side or block scope (F51, S15).
      setEditing(buildEditing(file, line, hunk, range));
    },
    reanchorComment: (comment, file, hunk, line) => {
      const updated = reanchorComment(comment, { path: file.path, fingerprint: file.fingerprint, scope, checkout: currentCheckout }, hunk, line);
      saveComments(comments.map((c) => (c.id === comment.id ? updated : c)));
    },
    draft: (text) => { draft.current = text; },
    finishComment: (save) => { if (save) commitEditing(); else setEditing(null); },
    deleteComment: (id) => saveComments(comments.filter((c) => c.id !== id)),
    pick: (file, id) => setPicked(id ? { key: file.key, id } : null),
    toggle: (file) => {
      // On iPhone (F50), tap opens straight to full screen at the first change.
      if (fullScreen) {
        setPicked(null);
        setScreen({ key: file.key, opener: file.key });
        return;
      }
      if (!open[file.key] && openKeys.length >= MAX_OPEN) {
        setActionError("Close a file before opening another. Five files can be open at once.");
        return;
      }
      if (picked?.key === file.key) setPicked(null);
      setOpen((prev) => ({ ...prev, [file.key]: !prev[file.key] }));
    },
    toggleViewed,
    full: (file) => { setPicked(null); setScreen({ key: file.key, opener: file.key }); }
  } satisfies RowActions;
  const latestRef = useRef<RowActions>(latest);
  latestRef.current = latest;
  const act = useMemo<RowActions>(() => Object.fromEntries(Object.keys(latest).map((k) =>
    [k, (...args: unknown[]) => (latestRef.current[k as keyof RowActions] as (...a: unknown[]) => void)(...args)])) as unknown as RowActions, []);

  const commentsOn = useMemo(() => {
    const by = new Map<string, ReviewComment[]>();
    for (const c of comments) by.set(c.fingerprint ?? "", [...by.get(c.fingerprint ?? "") ?? [], c]);
    return by;
  }, [comments]);
  const hunkMode = (f: ReviewFile): HunkMode => {
    if (!live || main || !writable || f.isBinary || isUnread(f.row) || !threadId) return "none";
    if (f.row.side === "net" && (summary?.staged.length || f.oldPath)) return "none";
    // New working files are committed or discarded as a whole in the drawer.
    if (f.isNew && !f.staged) return "none";
    return f.staged ? "unstage" : canRevert ? "stage-revert" : "stage";
  };
  /** The same file can be open in the list and over the screen. Only the one in front is edited. */
  const handleJumpHandled = useCallback(() => setJumpComment(null), []);
  const bodyOf = (f: ReviewFile, front: boolean): FileBodyProps => {
    const fileEarlier = [
      ...(earlierByPath.get(f.path) ?? []),
      ...(f.oldPath ? earlierByPath.get(f.oldPath) ?? [] : [])
    ];
    const isEditingHere = front && editing?.fingerprint === f.fingerprint && editing.path === f.path;
    return {
      file: f,
      source,
      touch,
      canComment: Boolean(onSendComments && threadId),
      scope,
      hunkMode: hunkMode(f),
      frozen: running || pending || Boolean(behind),
      comments: commentsOn.get(f.fingerprint) ?? NO_COMMENTS,
      ...(fileEarlier.length ? { earlierComments: fileEarlier } : {}),
      ...(front && jumpComment && (jumpComment.path === f.path || jumpComment.path === f.oldPath)
        ? { jumpCommentId: jumpComment.id, onJumpHandled: handleJumpHandled }
        : {}),
      editing: isEditingHere ? `${editing.side}:${editing.line}` : null,
      editingRange: isEditingHere ? editing.range : null,
      draft: draft.current,
      picked: front && picked?.key === f.key ? picked.id : null,
      act
    };
  };
  const renderFile = (f: ReviewFile) => {
    const expanded = Boolean(open[f.key]);
    return (
      <FileBlock key={f.key} file={f} viewed={isViewed(marks, f.key, f.fingerprint)} expanded={expanded} touch={touch} compact={compact}
        full={fullScreen && expanded} act={act} {...(expanded ? { body: bodyOf(f, !screen) } : {})} />
    );
  };

  // The file over the whole screen. If an update removes it, the nearest one takes its place.
  const order = useRef<string[]>([]);
  const screenKey = screen && nearestKey(order.current.includes(screen.key) ? order.current : shown.map((f) => f.key), screen.key, new Set(shown.map((f) => f.key)));
  const screenAt = screenKey ? shown.findIndex((f) => f.key === screenKey) : -1;
  const screenFile = shown[screenAt];
  useEffect(() => { order.current = shown.map((f) => f.key); }, [shown]);
  useEffect(() => {
    if (!screen) return;
    if (!screenKey) setScreen(null);
    else if (screenKey !== screen.key) setScreen({ ...screen, key: screenKey });
  }, [screen, screenKey]);

  // What VoiceOver hears, each once: the comparison, why it is held or old, and a waiting update.
  const spoken = gone ? (turn === "gone" ? "This turn's line changes are not saved." : "")
    : `${selected.label}${main ? ", main folder" : ""}. ${view ? totalsLabel(view) : ""}`;
  const note = !gone && selected.status !== "ready" && selected.status !== "loading" ? `${selected.status === "stale" ? "Stale. " : ""}${selected.note ?? ""}` : "";
  const [said, setSaid] = useState("");
  const loading = !gone && selected.status === "loading";
  useEffect(() => { if (!loading) setSaid([spoken, note].filter(Boolean).join(". ")); }, [list, turn, note, loading]);
  useEffect(() => { if (pending) setSaid("Updates available"); }, [pending]);
  useEffect(() => { if (behind) setSaid(`${behind}. Showing what you were reading.`); }, [behind]);

  // Two bars can stick to the bottom: the comments, and above them a tapped line's tools.
  const barRef = useRef<HTMLDivElement>(null);
  const bar = comments.length > 0 || undo !== null;
  useLayoutEffect(() => {
    const pad = parseFloat(getComputedStyle(scrollerOf(rootRef.current) ?? document.body).paddingBottom) || 0;
    const own = barRef.current?.offsetHeight ?? 0;
    const style = rootRef.current?.style;
    // Alone, the line's tools reach down over the pane's padding, so no text shows under them.
    style?.setProperty("--review-bar", `${own ? own - pad : -pad}px`);
    style?.setProperty("--review-under", `${own ? 0 : pad}px`);
    style?.setProperty("--review-clear", `${(own || pad) + 64}px`);
  }, [bar, undo, width]);

  const moreActive = MORE_SCOPES.includes(scope);
  // The Uncommitted tab always carries its own exact count, whichever comparison is open.
  const uncommitted = main ? null : summary;
  const tabs = PRIMARY_SCOPES.filter((s) => threadId || s === "uncommitted");
  const tabClass = "whitespace-nowrap !px-2";
  /** One Tab stop; the arrow keys move along the tabs, Enter or Space chooses. */
  const tabStop = (s: ChangesScope | "more") => ((gone ? s === tabs[0] : s === "more" ? moreActive : s === scope) ? 0 : -1);
  const onTabKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")];
    const at = all.indexOf(e.target as HTMLElement);
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to === null || at < 0) return;
    e.preventDefault();
    all[(to + all.length) % all.length]?.focus();
  };
  const placeholder = gone ? (turn === "checking" ? "Loading…" : "") : selected.status === "loading" ? "Loading…"
    : !view ? "" : live && summary?.staged.length ? "No net changes" : "No changes";
  const updates = pending ? (
    <button type="button" data-craft="updates-available" onClick={() => void accept()} className="review-pill btn btn-primary btn-sm">Updates available</button>
  ) : behind ? <span data-craft="updates-behind" className="review-pill rounded-md bg-surface-overlay px-3 py-1.5 text-meta text-fg-2">{behind} · trying again</span> : null;
  const undoBanner = undo ? (
    <div role="status" data-craft="revert-undo" className="flex items-center gap-2 rounded-lg bg-surface-raised py-1.5 pl-3 pr-1.5 text-meta text-fg-2">
      <span className="min-w-0 flex-1 truncate">{undo.label}</span>
      <button type="button" onClick={() => void undoRevert()} className="btn btn-ghost btn-sm">
        Undo
      </button>
    </div>
  ) : null;
  const errorBanner = actionError ? (
    <p role="alert" className="text-ui text-danger-fg">{actionError} <button type="button" className="btn btn-sm" onClick={() => { setActionError(null); void load(); }}>Retry</button></p>
  ) : null;

  return (
    <div ref={rootRef} onKeyDown={onKeyDown} data-craft="changes-review" data-review-id={view?.id} data-checkout={summary?.checkout}
      data-revision={changes?.revision} data-scope={gone ? "expired" : preview ? "preview" : scope} data-folder={main || changes?.folder === "main" ? "main" : "thread"}
      data-state={selected.status} data-pending={pending || undefined} data-rows={shown.length}
      className="flex min-h-full flex-col [overflow-anchor:none]">
      <KeepPlace root={rootRef} scope={list} revision={changes?.revision} reading={isReading} />
      <p role="status" className="sr-only" data-craft="review-status">{said}</p>
      <div data-review-head className="sticky -top-3 z-10 -mx-4 -mt-3 flex flex-wrap items-center gap-2 bg-surface-sidebar px-4 pb-2.5 pt-3.5">
        <div className="segmented" role="tablist" aria-label="Scope" onKeyDown={onTabKey}>
          {tabs.map((s) => (
            <button key={s} type="button" role="tab" tabIndex={tabStop(s)} aria-selected={scope === s && !gone} data-active={scope === s && !gone ? "true" : undefined}
              onClick={() => pickScope(s)} className={tabClass}>
              {SCOPE_LABELS[s]}
              {s === "uncommitted" && uncommitted && <>
                <span className="ml-1 tabular-nums text-fg-3" data-uncommitted-count>{uncommitted.files.length}</span>
                <span className="sr-only">{uncommitted.files.length === 1 ? " file" : " files"}</span>
              </>}
            </button>
          ))}
          {threadId && (
            <Popover.Root>
              <Popover.Trigger asChild>
                <button type="button" role="tab" tabIndex={tabStop("more")} aria-selected={moreActive && !gone} data-active={moreActive && !gone ? "true" : undefined}
                  aria-label={moreActive ? `More comparisons, ${SCOPE_LABELS[scope]} selected` : "More comparisons"} className={`${tabClass} inline-flex items-center gap-0.5`}>
                  {moreActive ? SCOPE_LABELS[scope] : "More"}
                  <ChevronDown aria-hidden className="h-3 w-3" />
                </button>
              </Popover.Trigger>
              <Popover.Portal container={menuRoot}>
                <Popover.Content side="bottom" align="start" sideOffset={6} collisionPadding={12} data-craft="scope-more" aria-label="More comparisons" className="menu anim-pop z-[80] w-56 p-1.5">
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
                    <p className="px-2.5 pb-1 pt-1.5 text-caption text-fg-3 [overflow-wrap:anywhere]" data-craft="scope-facts">
                      {scopeFactsText(changes, when)}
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
        </span>
        {updates && !screen && <div className="pointer-events-none absolute inset-x-0 top-full z-20 flex justify-center pt-1.5">{updates}</div>}
      </div>

      {turn === "checking" ? null : gone ? (
        <div className="rounded-lg bg-surface-raised p-3 text-ui text-fg-2" data-craft="review-expired">
          <p>This turn&apos;s line changes are not saved. The hub keeps them for the latest turn only. Its files and counts stay in the message, and nothing newer is shown in its place.</p>
          {currentTarget?.kind === "loading" && (
            <p className="mt-2 text-meta text-fg-3">Checking current checkout…</p>
          )}
          {currentTarget?.kind === "unavailable" && (
            <p className="mt-2 text-meta text-fg-3">{currentTarget.reason}</p>
          )}
          {currentTarget?.kind === "blocked" && (
            <p className="mt-2 text-meta text-fg-3">
              {currentTarget.renamedFrom
                ? `${currentTarget.renamedFrom.split("/").at(-1)} was renamed to ${currentTarget.path.split("/").at(-1)} in ${currentTarget.checkout}. `
                : `${currentTarget.path.split("/").at(-1)} is marked ${currentTarget.label} in ${currentTarget.checkout}. `}
              {currentTarget.reason}
            </p>
          )}
          {currentTarget?.kind === "diff" && (
            <>
              {currentTarget.renamedFrom && (
                <p className="mt-2 text-meta text-fg-3">
                  Renamed to <span className="font-mono">{currentTarget.path}</span> in {currentTarget.checkout}{currentTarget.branch ? ` (${currentTarget.branch})` : ""}.
                </p>
              )}
              <button
                type="button"
                className="btn btn-sm hairline mt-2 max-w-full"
                aria-label={`Open current file ${currentTarget.path} in ${currentTarget.checkout}`}
                onClick={() => openCurrentTarget(
                  currentTarget.scope,
                  currentTarget.path,
                  `Showing current file in ${currentTarget.checkout}${currentTarget.branch ? ` (${currentTarget.branch})` : ""} — not the saved turn diff.`
                )}
              >
                <span className="truncate">
                  {currentTarget.renamedFrom
                    ? `Open current ${currentTarget.path.split("/").at(-1)} in ${currentTarget.checkout}`
                    : `Open current file in ${currentTarget.checkout}`}
                </span>
              </button>
            </>
          )}
          {currentTarget?.kind === "list" && (
            <button
              type="button"
              className="btn btn-sm hairline mt-2 max-w-full"
              onClick={() => openCurrentTarget(
                currentTarget.scope,
                null,
                `Showing current changes in ${currentTarget.checkout} — not the saved turn diff.`
              )}
            >
              <span className="truncate">Review current changes in {currentTarget.checkout}</span>
            </button>
          )}
          {currentTarget?.kind === "absent" && (
            <div className="mt-2 space-y-2">
              <p className="text-meta text-fg-3">
                {currentTarget.path
                  ? `No current changes for ${currentTarget.path.split("/").at(-1)} in ${currentTarget.checkout}.`
                  : `There are no current changes in ${currentTarget.checkout}.`}
              </p>
              <div className="flex flex-wrap gap-2">
                {currentTarget.path && currentTarget.canOpenMarkdown && onOpenCurrentMarkdown && (
                  <button
                    type="button"
                    className="btn btn-sm hairline max-w-full"
                    aria-label={`Open current file ${currentTarget.path} in ${currentTarget.checkout}`}
                    onClick={() => onOpenCurrentMarkdown(currentTarget.path!)}
                  >
                    <span className="truncate">Open current file in {currentTarget.checkout}</span>
                  </button>
                )}
                {currentTarget.fallbackScope && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm max-w-full"
                    onClick={() => openCurrentTarget(
                      currentTarget.fallbackScope!,
                      null,
                      `Showing other current changes in ${currentTarget.checkout} — not the saved turn diff.`
                    )}
                  >
                    <span className="truncate">Review current changes in {currentTarget.checkout}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      ) : <>
      {currentNotice && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-surface-raised px-3 py-1.5 text-caption text-fg-2" data-craft="current-file-notice">
          <span className="min-w-0 flex-1">{currentNotice}</span>
          <button type="button" className="btn btn-ghost btn-sm shrink-0 !px-2" onClick={() => setCurrentNotice(null)}>Dismiss</button>
        </div>
      )}
      {live && summary && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-meta text-fg-3" data-craft="review-place">
          <span className="inline-flex min-w-0 items-center gap-1.5" title={`${summary.head} · ${new Date(summary.capturedAt).toLocaleString()}`}>
            {!summary.isWorktree && <><Folder aria-hidden className="h-3.5 w-3.5 shrink-0" />Main folder ·</>}
            <span className="truncate">{summary.branch} · {summary.head.slice(0, 7)}</span>
          </span>
          {threadId && onMainChange && (main || summary.isWorktree) && (
            <button type="button" aria-pressed={main} className="btn btn-sm" data-craft="main-folder"
              onClick={() => { toTop(); onMainChange(!main); }}>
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
        <div className="mb-2 flex flex-wrap items-center gap-2 text-meta text-fg-3" data-craft="scope-note">
          <span className="min-w-0 flex-1 basis-48">
            {selected.status === "stale" && "Stale · "}{selected.status === "unavailable" && "Unavailable · "}
            {previewing ? "Preview with the new base. Nothing is saved until you start fresh." : selected.note}
          </span>
          {selected.preview && (
            <button type="button" aria-pressed={previewing} className="btn btn-sm" onClick={() => setPreviewing(!previewing)}>
              {previewing ? "Back to last trusted" : "Preview"}
            </button>
          )}
          {selected.track && threadId && (
            <button type="button" disabled={tracking || !writable} className="btn btn-sm" onClick={() => void track()}
              title="This thread will start at the files as they are now. Earlier changes leave this comparison.">
              {tracking ? "Saving…" : selected.track}
            </button>
          )}
          {(selected.status === "stale" || (selected.status === "unavailable" && !selected.track)) && (
            <button type="button" className="btn btn-sm" onClick={() => void load()}>Retry</button>
          )}
        </div>
      )}
      {changes?.writer && !writable && live && <p className="mb-2 text-meta text-fg-3">{changes.writer.label} is editing this folder. Git actions wait until it finishes.</p>}
      {openKeys.length > 0 && <div className="mb-2"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(() => NOTHING)}>Collapse all</button></div>}
      </>}
      {actionError && <div className="mb-2">{errorBanner}</div>}
      <div className="space-y-2 pb-4" data-net-list role="tabpanel" aria-label={selected.label}>{shown.slice(0, rows).map(renderFile)}</div>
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
        <details open data-craft="earlier-comments" className="mb-3 rounded-lg bg-surface-raised p-2 text-meta">
          <summary className="px-1 py-1 font-medium text-fg">Earlier version comments ({drift.length})</summary>
          <div className="mt-1.5 space-y-2">
            {drift.map((c) => {
              const badge = commentSideBadge(c.side, c.lineKind, c.quote);
              const origin = c.scope ? `From ${SCOPE_LABELS[c.scope]}` : "Earlier version";
              const route = resolveCommentRoute(c, changes, scope, main, currentCheckout);
              const range = typeof c.endLine === "number" && c.endLine !== c.line ? `${c.line}–${c.endLine}` : `${c.line}`;
              return (
                <div key={c.id} className="space-y-1 rounded-md bg-surface-canvas p-2.5 hairline">
                  <div className="flex flex-wrap items-center gap-1.5 text-caption">
                    <span className="font-medium text-fg">{origin}</span>
                    <span className={c.side === "old" ? "text-diff-del-fg" : badge.label === "Added" ? "text-diff-add-fg" : "text-fg-3"}>
                      {badge.symbol} {badge.short}
                    </span>
                    <code className="text-fg-2 [overflow-wrap:anywhere]">{c.path}:{range}</code>
                  </div>
                  <code className="block truncate text-caption text-fg-3">{c.quote}</code>
                  <p className="whitespace-pre-wrap text-fg">{c.text}</p>
                  {route.kind === "blocked" && (
                    <p className="text-caption text-fg-3">
                      {route.renamedFrom ? `Renamed to ${route.path} (${route.label}). ` : `${route.label}. `}
                      {route.reason}
                    </p>
                  )}
                  {(route.kind === "other-folder" || route.kind === "absent") && (
                    <p className="text-caption text-fg-3">{route.reason}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {route.kind === "open" && (
                      <button type="button" className="btn btn-sm hairline" onClick={() => openCommentRoute(c, route)}>
                        {route.label}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => saveComments(comments.filter((other) => other.id !== c.id))}>
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      )}
      {!gone && turn !== "checking" && !main && (
        <ChangesFinish workspaceId={workspaceId} threadId={threadId} changes={changes} pending={pending} accept={accept}
          writable={writable} reload={reload} onFinished={onFinished} reviewDiff={reviewDiff} />
      )}
      {bar && (
        <div ref={barRef} className="review-bottom sticky z-[6] -mx-4 mt-auto space-y-1.5 bg-surface-sidebar px-4 pt-2">
          {undoBanner}
          {comments.length > 0 && (
            <div data-craft="comment-batch" className="flex items-center gap-2 rounded-lg bg-surface-raised py-1.5 pl-3 pr-1.5 text-meta text-fg-2 hairline">
              <span className="min-w-0 flex-1 truncate">
                {comments.length} {comments.length === 1 ? "comment" : "comments"}
                {earlierIds.size > 0 && ` · ${earlierIds.size} earlier`}
              </span>
              <button type="button" onClick={sendComments} aria-keyshortcuts="Meta+Enter" className="btn btn-primary btn-sm">
                Send to agent {!touch && <kbd className="font-sans opacity-70">⌘↩</kbd>}
              </button>
            </div>
          )}
        </div>
      )}
      {screen && screenFile && (
        <ReviewFileScreen file={screenFile} at={screenAt} total={shown.length} body={bodyOf(screenFile, true)} updates={updates}
          notice={currentNotice}
          undoBanner={undoBanner}
          actionError={errorBanner}
          viewed={isViewed(marks, screenFile.key, screenFile.fingerprint)} onToggleViewed={() => toggleViewed(screenFile)}
          onMove={(by) => { setPicked(null); if (editing) commitEditing(); const to = shown[screenAt + by]; if (to) setScreen({ ...screen, key: to.key }); }}
          onClose={() => { setPicked(null); if (editing) commitEditing(); setScreen(null); }}
          // Back to the row it was opened from (or nearest survivor). The list itself never moved.
          returnFocus={() => {
            const opener = rootRef.current?.querySelector(`[data-review-file="${CSS.escape(screen.opener)}"]`);
            const fallbackKey = !opener ? nearestKey(order.current, screen.opener, new Set(shown.map((f) => f.key))) : null;
            const row = opener ?? (fallbackKey ? rootRef.current?.querySelector(`[data-review-file="${CSS.escape(fallbackKey)}"]`) : null);
            (row?.querySelector<HTMLElement>('[data-craft="full-screen"]') ?? row?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
          }} />
      )}
    </div>
  );
}

interface RowActions extends ReviewActions {
  toggle: (file: ReviewFile) => void;
  toggleViewed: (file: ReviewFile) => void;
  full: (file: ReviewFile) => void;
}

interface FileBlockProps {
  file: ReviewFile;
  viewed: boolean;
  expanded: boolean;
  touch: boolean;
  compact: boolean;
  /** Offers the whole screen for this file. */
  full: boolean;
  act: RowActions;
  /** Only an open file has one, so a new publication does not draw the folded rows again. */
  body?: FileBodyProps;
}
const sameProps = <T extends object>(a: T, b: T) => {
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k], b[k]));
};
const sameBlock = ({ body: a, ...p }: FileBlockProps, { body: b, ...q }: FileBlockProps) => sameProps(p, q) && (a && b ? sameProps(a, b) : a === b);

const FileBlock = memo(function FileBlock({ file, viewed, expanded, touch, compact, full, act, body }: FileBlockProps) {
  const slash = file.path.lastIndexOf("/") + 1;
  return (
    <section data-review-file={file.key} data-body-key={file.row.bodyKey} className="scroll-mt-28 overflow-clip rounded-lg bg-surface-raised">
      <div className="flex items-center gap-2 py-1.5 pl-2 pr-2.5">
        <button
          type="button"
          onClick={() => act.toggle(file)}
          aria-expanded={expanded}
          aria-label={rowLabel(file)}
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          {expanded ? <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" /> : <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />}
          <span className="font-mono text-caption text-fg-3" title={file.row.uncertain ? "May have changed" : undefined}>{file.row.uncertain ? "?" : file.row.status}</span>
          <span className="flex min-w-0 flex-1 font-mono text-meta text-fg" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
            <span className="min-w-0 truncate text-fg-3">{file.oldPath && file.oldPath + " → "}{file.path.slice(0, slash)}</span>
            <span className="max-w-full shrink-0 truncate">{file.path.slice(slash)}</span>
          </span>
          <span className="shrink-0 font-mono text-caption tabular-nums">
            {file.row.label ?? <><span className="text-diff-add-fg">+{file.additions}</span> <span className="text-diff-del-fg">−{file.deletions}</span></>}
          </span>
        </button>
        <label className="flex min-h-[44px] min-w-[28px] shrink-0 cursor-default items-center justify-center gap-1.5 text-caption text-fg-3">
          <input type="checkbox" checked={viewed} onChange={() => act.toggleViewed(file)} aria-label={`Viewed ${file.path}`} />
          <span aria-hidden className={compact ? "hidden" : undefined}>Viewed</span>
        </label>
      </div>
      {expanded && (touch || full) && (
        <div className="flex items-center gap-2 border-t border-hairline py-0.5 pl-3 pr-1 text-meta text-fg-3">
          {/* No tooltip on a touch screen, so the whole path is written out. */}
          <span className="min-w-0 flex-1 py-1.5 [overflow-wrap:anywhere]">{file.oldPath && `${file.oldPath} → `}{file.path}</span>
          {full && <button type="button" data-craft="full-screen" aria-label={`Full screen ${file.path}`} className="btn-icon" onClick={() => act.full(file)}><Maximize2 className="h-4 w-4" /></button>}
        </div>
      )}
      {expanded && body && <FileBody {...body} />}
    </section>
  );
}, sameBlock);
