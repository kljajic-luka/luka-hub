import { ChevronDown, ChevronRight, GitCommit, RefreshCw } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fetchBranchDiff, fetchGitDiff } from "../../api.ts";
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

/**
 * The Changes drill-in (ADR 0048 D3, report 5.4): a scope selector (Last turn / All / Branch),
 * every file's unified diff with per-file collapse, "N of M viewed", and split view when the
 * pane is at least 900 px wide. `renderHunkTools` and `renderLineTools` let D4 add hunk actions
 * and line comments without this file knowing about them.
 */
export function ChangesReview({
  workspaceId,
  threadId,
  lastTurnPaths,
  changedPaths,
  refreshKey,
  focusFile,
  onOpenCommit,
  renderHunkTools,
  renderLineTools,
  footer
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
  renderHunkTools?: (file: ReviewFile, hunk: DiffHunk, reload: () => void) => ReactNode;
  renderLineTools?: (file: ReviewFile, line: DiffLine) => ReactNode;
  footer?: ReactNode;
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

  useEffect(() => {
    setMarks(readViewed(threadId));
    setOpen({});
  }, [threadId]);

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

  return (
    <div ref={rootRef} data-craft="changes-review" data-split={split ? "true" : "false"} className="flex min-h-full flex-col">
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

      {error && <p className="rounded-lg bg-surface-raised p-3 text-ui text-danger-fg">{error}</p>}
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
              hunkTools={renderHunkTools ? (h) => renderHunkTools(f, h, () => void load()) : undefined}
              lineTools={renderLineTools ? (l) => renderLineTools(f, l) : undefined}
            />
          );
        })}
        {loaded?.truncated && <p className="text-meta text-fg-3">The diff is too large to show in full.</p>}
      </div>
      {footer}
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
        <div key={i} role="row" data-kind={l.kind} className={`group/line relative flex ${rowClass(l.kind)}`}>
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
              className={`group/line relative flex min-w-0 ${side === 1 ? "border-l border-hairline" : ""} ${rowClass(l && l.kind !== "ctx" ? l.kind : null)}`}
            >
              <span className="w-9 shrink-0 select-none pr-1 text-right text-fg-3 tabular-nums">
                {l ? (side === 0 ? l.oldNo : l.newNo) ?? "" : ""}
              </span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap px-2 text-fg-2 [overflow-wrap:anywhere]">{l?.text ?? ""}</span>
              {l && side === 1 && lineTools?.(l)}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
