import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitMerge,
  GitPullRequest,
  Pencil,
  RefreshCw,
  ScanSearch,
  Trash2,
  WrapText,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  commitGitChanges,
  discardGitChanges,
  fetchBranchPr,
  fetchReviewBody,
  mergeBranchPr,
  mergeWorktreeToMain,
  publishBranchPr,
  renameWorktreeBranch,
  type BranchPrInfo
} from "../api.ts";
import { useReviewBody } from "../hooks/useChanges.ts";
import { isPartial, isUnread } from "../utils/reviewRows.ts";
import { LineTotals } from "./LineTotals.tsx";
import type { Uncommitted } from "../types.ts";
import {
  getDiffFooterPlan,
  readDiffWrapPref,
  suggestCommitMessage,
  writeDiffWrapPref
} from "../utils/diffReview.ts";
import { copyToClipboard } from "../utils/format.ts";
import { haptic, hapticFor } from "../utils/haptics.ts";
import { copyOutputToClipboard, resolveDiffCopyMarkdownPath } from "../utils/outputCopy.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import { Markdown } from "./Markdown.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";
import { useNativeSheet } from "../hooks/useNativeSheet.ts";

interface DiffDrawerProps {
  calmReview?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceName: string;
  threadId?: string | null;
  threadTitle?: string | null;
  initialFilePath?: string | null;
  /** Review this diff with another engine (S22), named on the button; absent when none can run. */
  onReview?: () => void;
  /** The engine Review uses, by name ("Claude"). */
  reviewWith?: string;
  /** Why the usual reviewer is not on offer ("Claude is not available on the Mac."), S19. */
  reviewNote?: string;
  status: Uncommitted | null;
  statusError?: string;
  reload: () => Promise<void>;
  onAfterMutate: () => Promise<void>;
}

export function DiffDrawer({
  calmReview = false,
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
  threadId,
  threadTitle,
  initialFilePath,
  onReview,
  reviewWith,
  reviewNote,
  status,
  statusError,
  reload,
  onAfterMutate
}: DiffDrawerProps) {
  // On the iPhone the app's one sheet shows it, over the inspector when it came from there (ADR 0075 F36, F40).
  const sheetRoot = useNativeSheet(open, () => onOpenChange(false), { id: "review", detent: "large" });
  const [selectedFile, setSelectedFile] = useState<string | null>(initialFilePath ?? null);
  const [commitMsg, setCommitMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingBranch, setEditingBranch] = useState(false);
  const [branchDraft, setBranchDraft] = useState("");
  const [hunkCursor, setHunkCursor] = useState(0);
  const [mdViewMode, setMdViewMode] = useState<"diff" | "reader">("diff");
  const [prInfo, setPrInfo] = useState<BranchPrInfo | null>(null);
  const [confirmPr, setConfirmPr] = useState<BranchPrInfo | null>(null);
  const reviewable = prInfo && prInfo.headRefOid && !prInfo.isDraft && prInfo.mergeable === "MERGEABLE" &&
    (prInfo.checkStatus === "passing" || prInfo.checkStatus === "pending");
  const [prBusy, setPrBusy] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const diffScrollRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [wrapLines, setWrapLines] = useState(() =>
    readDiffWrapPref(
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(max-width: 639px)").matches
        : false
    )
  );

  useEffect(() => {
    setSelectedFile(initialFilePath ?? null);
  }, [initialFilePath]);

  useEffect(() => {
    let live = true;
    const branch = status?.branch;
    setPrInfo(null);
    if (open && branch && !["main", "master", "HEAD"].includes(branch)) {
      void fetchBranchPr(workspaceId, threadId).then(res => {
        if (live) setPrInfo(res.pr);
      }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [open, workspaceId, threadId, status?.branch, status?.head]);

  async function handleDiscardAll() {
    if (!status || statusError) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await discardGitChanges({
        id: status.id,
        workspaceId,
        threadId: threadId ?? undefined,
        paths: selectedFile ? [selectedFile] : undefined,
        all: !selectedFile,
        includeUntracked: true
      });
      setConfirmDiscard(false);
      setNotice(selectedFile ? `Discarded ${selectedFile}` : "Discarded working changes");
      hapticFor("destructive");
      await reload();
      setSelectedFile(null);
      await onAfterMutate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discard failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleLocalCommit() {
    if (!commitMsg.trim() || !status || statusError) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await commitGitChanges({
        id: status.id,
        workspaceId,
        threadId: threadId ?? undefined,
        message: commitMsg.trim(),
        all: true
      });
      setCommitMsg("");
      setNotice(`Committed locally on ${res.branch} (${res.sha}) — not pushed.`);
      hapticFor("commit");
      await reload();
      setSelectedFile(null);
      await onAfterMutate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Local commit failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleRenameBranch() {
    if (!threadId || !branchDraft.trim() || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await renameWorktreeBranch({
        workspaceId,
        threadId,
        branch: branchDraft.trim()
      });
      setEditingBranch(false);
      setNotice(res.renamed ? `Renamed branch to ${res.branch}` : `Branch is already ${res.branch}`);
      await reload();
      await onAfterMutate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename branch");
    } finally {
      setBusy(false);
    }
  }

  async function handleMergeToMain() {
    if (!threadId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await mergeWorktreeToMain({
        workspaceId,
        threadId,
        cleanupWorktree: true
      });
      setNotice(
        `Merged ${res.sourceBranch} → ${res.targetBranch} (${res.mergeSha}) locally. Push remains manual.`
      );
      hapticFor("commit");
      await reload();
      await onAfterMutate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Merge failed");
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishPr() {
    if (prBusy || busy) return;
    setPrBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await publishBranchPr({
        workspaceId,
        threadId,
        title: threadTitle?.trim() || undefined
      });
      setPrInfo(res.pr);
      setNotice(res.created ? `Opened PR #${res.pr.number}` : `Pushed updates to PR #${res.pr.number}`);
      hapticFor("commit");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open pull request");
    } finally {
      setPrBusy(false);
    }
  }

  async function handleMergePr() {
    if (prBusy || busy || !prInfo) return;
    if (calmReview) {
      if (!reviewable) return;
      if (confirmPr !== prInfo) {
        setConfirmPr(prInfo);
        return;
      }
      setConfirmPr(null);
    }
    setPrBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await mergeBranchPr({
        workspaceId,
        threadId,
        prNumber: prInfo.number,
        ...(calmReview ? {reviewed:{head:prInfo.headRefOid!,base:prInfo.baseRefName,checks:prInfo.checkStatus}} : {}),
        waitForChecks: true
      });
      setPrInfo(res.pr);
      setNotice(res.message);
      hapticFor("commit");
      await reload();
      await onAfterMutate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not merge pull request");
    } finally {
      setPrBusy(false);
    }
  }

  function toggleWrapLines() {
    setWrapLines((prev) => {
      const next = !prev;
      writeDiffWrapPref(next);
      return next;
    });
    haptic("selection");
  }

  const branchDiff = status?.clean && status.aheadCommits
    ? { baseBranch: status.targetBranch, aheadCommits: status.aheadCommits } : undefined;
  const files = status?.files ?? [];
  const selected = files.find(f => f.path === selectedFile);
  const copyMarkdownPath = selected ? resolveDiffCopyMarkdownPath(selected.path, files) : null;
  const detail = useReviewBody(status, selected, Boolean(copyMarkdownPath));
  const markdownContent = detail?.body?.content ?? null;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyStatus("idle");
    setMdViewMode("diff");
    setHunkCursor(0);
    setConfirmDiscard(false);
  }, [selectedFile, status?.id]);

  async function handleCopyMarkdown() {
    if (!selected || !status || !copyMarkdownPath || copyStatus === "copying") return;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyStatus("copying");
    const res = await copyOutputToClipboard({
      outputId: copyMarkdownPath,
      cachedText: markdownContent,
      fetchText: async () => {
        const body = await fetchReviewBody(status, selected.bodyKey, true, new AbortController().signal);
        if (body.id !== status.id || body.key !== selected.bodyKey || body.content === undefined) throw new Error("Expired");
        return body.content;
      },
      copyText: copyToClipboard
    });
    if (res.ok) {
      setCopyStatus("copied");
      haptic("selection");
      copyTimerRef.current = setTimeout(() => {
        setCopyStatus("idle");
        copyTimerRef.current = null;
      }, 2000);
    } else {
      setCopyStatus("error");
      copyTimerRef.current = setTimeout(() => {
        setCopyStatus("idle");
        copyTimerRef.current = null;
      }, 2500);
    }
  }
  const diffText = detail?.body?.diff ?? "";
  const diffLines = useMemo(() => diffText.split("\n"), [diffText]);
  const hunkIndices = useMemo(() => {
    const out: number[] = [];
    for (let i = 0; i < diffLines.length; i += 1) {
      if (diffLines[i]?.startsWith("@@")) out.push(i);
    }
    return out;
  }, [diffLines]);
  const jumpToHunk = useCallback((nextIdx: number) => {
    if (hunkIndices.length === 0) return;
    const clamped = ((nextIdx % hunkIndices.length) + hunkIndices.length) % hunkIndices.length;
    setHunkCursor(clamped);
    const lineIdx = hunkIndices[clamped];
    const el = diffScrollRef.current?.querySelector<HTMLElement>(`[data-diff-line="${lineIdx}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [hunkIndices]);
  const hasDiffText = Boolean(diffText);
  const totalAdd = status?.totalAdditions;
  const totalDel = status?.totalDeletions;
  const targetBranch = status?.targetBranch || "main";
  const footerPlan = getDiffFooterPlan(statusError ? null : status, threadId, Boolean(branchDiff));
  const suggestedCommit = footerPlan.showCommit
    ? suggestCommitMessage({
        threadTitle,
        branch: status?.worktreeBranch || status?.branch,
        files
      })
    : null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal={!sheetRoot}>
      <Dialog.Portal container={sheetRoot ?? undefined}>
        {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-[var(--scrim)]" />}
        <Dialog.Content
          aria-describedby={undefined}
          data-review-drawer={status?.id} data-revision={status?.revision}
          onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
          className={
            sheetRoot
              ? "native-sheet-content mdfile-sheet"
              : "anim-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-2xl bg-surface-raised shadow-[var(--shadow-elevated)] md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-full md:max-w-2xl md:rounded-none md:border-l md:border-hairline"
          }
        >
          {!sheetRoot && <SheetGrabber className="md:hidden" />}

          {/* Header */}
          <div className="flex items-start justify-between gap-2 px-3.5 pb-3 pt-3 sm:gap-3 sm:px-5 md:pt-[max(1.25rem,env(safe-area-inset-top))]">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-2.5">
                <Dialog.Title className="truncate text-title font-semibold tracking-[-0.01em] text-fg">
                  Uncommitted
                </Dialog.Title>
                {status && (
                  <span className="inline-flex items-center gap-1.5 font-mono text-meta">
                    <span className="text-fg-3">
                      {files.length} {files.length === 1 ? "file" : "files"}
                    </span>
                    <LineTotals additions={totalAdd ?? 0} deletions={totalDel ?? 0} partial={isPartial(files)} />
                  </span>
                )}
              </div>
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-meta text-fg-3">
                <span className="truncate">{workspaceName}</span>
                <span>·</span>
                <GitBranch className="h-3.5 w-3.5 shrink-0" />
                {editingBranch && status?.isWorktree && threadId ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleRenameBranch();
                    }}
                    className="flex items-center gap-1"
                  >
                    <FieldWithCopy value={branchDraft} label="branch name" className="min-w-0 flex-1">
                      <input
                        type="text"
                        value={branchDraft}
                        onChange={(e) => setBranchDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            setEditingBranch(false);
                          }
                        }}
                        autoFocus
                        aria-label="New branch name"
                        placeholder="feat/concise-slug"
                        className="h-8 w-full min-w-0 max-w-52 rounded-md border border-hairline-strong bg-surface-raised pl-2 pr-8 font-mono text-input text-fg focus:border-accent-fg focus:outline-none sm:h-7 sm:text-meta"
                      />
                    </FieldWithCopy>
                    <button
                      type="submit"
                      disabled={busy || !branchDraft.trim()}
                      aria-label="Save branch name"
                      className="btn-icon btn-icon-sm !h-7 !w-7 text-success-fg"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingBranch(false)}
                      aria-label="Cancel rename"
                      className="btn-icon btn-icon-sm !h-7 !w-7"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : status?.isWorktree && threadId ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBranchDraft(status.worktreeBranch || status.branch || "");
                      setEditingBranch(true);
                    }}
                    title="Click to rename session branch"
                    className="hit-44 inline-flex min-w-0 items-center gap-1 rounded-sm px-1.5 py-0.5 font-mono text-meta text-fg-2 transition-colors hover:bg-surface-hover hover:text-fg"
                  >
                    <span className="truncate">{status.worktreeBranch || status.branch || "—"}</span>
                    <Pencil className="h-3 w-3 shrink-0 opacity-65" />
                  </button>
                ) : (
                  <span className="truncate font-mono text-meta">
                    {status?.worktreeBranch || status?.branch || "—"}
                  </span>
                )}
                {status?.isWorktree && !editingBranch && (
                  <span className="shrink-0 rounded-sm bg-accent-tint px-1.5 py-px text-caption font-medium text-accent-fg">
                    worktree
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              {copyMarkdownPath && (
                <>
                  <div className="segmented mr-1 inline-flex">
                    <button
                      type="button"
                      data-active={mdViewMode === "diff" ? "true" : undefined}
                      onClick={() => setMdViewMode("diff")}
                      className="hit-44 px-2 text-meta"
                    >
                      Diff
                    </button>
                    <button
                      type="button"
                      data-active={mdViewMode === "reader" ? "true" : undefined}
                      onClick={() => setMdViewMode("reader")}
                      className="hit-44 px-2 text-meta"
                    >
                      Read
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={copyStatus === "copying"}
                    onClick={() => void handleCopyMarkdown()}
                    aria-label={
                      copyStatus === "copied"
                        ? `Copied ${copyMarkdownPath}`
                        : copyStatus === "error"
                          ? `Copy failed for ${copyMarkdownPath}`
                          : `Copy ${copyMarkdownPath}`
                    }
                    title={
                      copyStatus === "copied"
                        ? "Copied Markdown to clipboard"
                        : copyStatus === "error"
                          ? "Copy failed"
                          : `Copy ${copyMarkdownPath}`
                    }
                    className="btn btn-ghost btn-sm hit-44 mr-0.5 min-h-[44px] sm:min-h-0"
                  >
                    {copyStatus === "copied" ? (
                      <Check className="h-3.5 w-3.5 text-success-fg" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {copyStatus === "copied"
                        ? "Copied"
                        : copyStatus === "error"
                          ? "Copy failed"
                          : "Copy"}
                    </span>
                  </button>
                </>
              )}
              {hunkIndices.length > 1 && (
                <div className="flex items-center gap-0.5 pr-1">
                  <button
                    type="button"
                    onClick={() => jumpToHunk(hunkCursor - 1)}
                    aria-label="Previous change hunk"
                    title="Previous hunk"
                    className="btn-icon"
                  >
                    <ChevronUp className="h-4 w-4" />
                  </button>
                  <span className="font-mono text-caption tabular-nums text-fg-3">
                    {hunkCursor + 1}/{hunkIndices.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpToHunk(hunkCursor + 1)}
                    aria-label="Next change hunk"
                    title="Next hunk"
                    className="btn-icon"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={toggleWrapLines}
                aria-pressed={wrapLines}
                aria-label={wrapLines ? "Scroll long diff lines horizontally" : "Wrap long diff lines"}
                title={wrapLines ? "Wrapping long lines (tap to scroll horizontally)" : "Scrolling horizontally (tap to wrap lines)"}
                className={`btn-icon ${wrapLines ? "bg-surface-hover text-fg" : ""}`}
              >
                <WrapText className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void reload()}
                aria-label="Refresh git diff"
                className="btn-icon"
              >
                <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
              </button>
              <Dialog.Close asChild>
                <button type="button" aria-label="Close diff drawer" className="btn-icon">
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
          </div>

          {statusError && <p role="alert" className="px-4 text-meta">{status ? "Stale" : "Unavailable"} · {statusError}</p>}
          {Boolean(status?.staged.length) && <p className="px-4 text-meta">{status?.staged.length} staged · Commit includes all working changes</p>}
          {/* Alerts */}
          {(error || notice) && (
            <div className="mx-3.5 mb-2 flex items-start gap-2 rounded-lg bg-surface-raised px-3.5 py-2.5 text-ui text-fg-2 sm:mx-5">
              {error ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger-fg" />
              ) : (
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-fg" />
              )}
              <span>{error ?? notice}</span>
            </div>
          )}

          {branchDiff && (
            <div className="mx-3.5 mb-2 flex items-center gap-2 rounded-lg bg-diff-add-bg px-3.5 py-2 text-meta text-success-fg sm:mx-5">
              <GitMerge className="h-3.5 w-3.5 shrink-0" />
              <span>
                {branchDiff.aheadCommits} {branchDiff.aheadCommits === 1 ? "commit" : "commits"} ahead of{" "}
                <span className="font-mono">{branchDiff.baseBranch}</span> — committed and ready to ship.
              </span>
            </div>
          )}

          {status && (status.worktreeBranch || status.branch) && !["main", "master", "HEAD"].includes(status.worktreeBranch || status.branch) && (branchDiff || prInfo || status.ahead > 0) && (
            <div className="mx-3.5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-raised px-3.5 py-2.5 text-meta sm:mx-5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <GitPullRequest className="h-3.5 w-3.5 shrink-0 text-accent-fg" />
                {prInfo ? (
                  <>
                    <a
                      href={prInfo.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-fg underline decoration-hairline-strong underline-offset-2"
                    >
                      PR #{prInfo.number}{calmReview && prInfo.headRefOid && " · " + prInfo.headRefOid.slice(0, 8) + " → " + prInfo.baseRefName}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <span
                      className={`rounded-full px-2 py-0.5 text-caption font-medium ${
                        prInfo.checkStatus === "failing"
                          ? "bg-diff-del-bg text-danger-fg"
                          : prInfo.checkStatus === "pending" || (calmReview && prInfo.checkStatus === "none")
                            ? "bg-surface-selected text-attention"
                            : "bg-diff-add-bg text-success-fg"
                      }`}
                    >
                      {prInfo.checkStatus === "none" ? (calmReview ? "Checks unknown" : "Ready") : `Checks: ${prInfo.checkStatus}`}
                    </span>
                  </>
                ) : (
                  <span className="text-fg-2">No pull request opened yet</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={prBusy || busy}
                  onClick={() => void handlePublishPr()}
                  className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-0"
                >
                  <GitPullRequest className="h-3.5 w-3.5" />
                  {prInfo ? "Push update" : "Open PR"}
                </button>
                {calmReview && prInfo && !reviewable && <span>Check the latest status on GitHub before merging.</span>}
                {calmReview && prInfo && confirmPr === prInfo && <button type="button" className="btn btn-sm" onClick={()=>setConfirmPr(null)}>Cancel</button>}
                {prInfo && prInfo.state === "OPEN" && (
                  <button
                    type="button"
                    disabled={prBusy || busy || prInfo.checkStatus === "failing" || (calmReview && !reviewable)}
                    onClick={() => void handleMergePr()}
                    className="btn btn-primary btn-sm min-h-[44px] sm:min-h-0"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    {calmReview && confirmPr === prInfo ? "Confirm " : ""}{prInfo.checkStatus === "pending" ? "Auto-merge" : "Squash & merge"}
                  </button>
                )}
              </div>
            </div>
          )}

          {(onReview || reviewNote) && (files.length > 0 || branchDiff) && (
            <div data-review-diff="" className="mx-3.5 mb-2 flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 sm:mx-5">
              {onReview && reviewWith && (
                <button type="button" onClick={onReview} className="btn btn-ghost btn-sm min-h-11 bg-accent-tint text-accent-fg sm:min-h-8">
                  <ScanSearch aria-hidden className="h-3.5 w-3.5" />
                  Review diff with {reviewWith}
                </button>
              )}
              {reviewNote && <span className="text-meta text-fg-3">{reviewNote}</span>}
            </div>
          )}

          {/* File filter */}
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-3.5 pb-3 no-scrollbar sm:px-5">
            <button
              type="button"
              onClick={() => setSelectedFile(null)}
              className={`hit-44 h-8 shrink-0 rounded-md px-3 text-meta font-medium transition-colors ${
                selectedFile === null
                  ? "bg-fg text-surface-canvas"
                  : "bg-surface-raised text-fg-2 hover:bg-surface-hover"
              }`}
            >
              All files {status && `· ${files.length}`}
            </button>
            {files.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => setSelectedFile(f.path)}
                title={f.path}
                className={`hit-44 inline-flex h-8 shrink-0 items-center gap-2 rounded-md px-3 font-mono text-meta transition-colors ${
                  selectedFile === f.path
                    ? "bg-fg text-surface-canvas"
                    : "bg-surface-raised text-fg-2 hover:bg-surface-hover"
                }`}
              >
                <span>{f.status}</span>
                <span className="max-w-[220px] truncate">{f.path.split("/").pop()}</span>
                {(f.additions > 0 || f.deletions > 0) && (
                  <span className="text-caption">
                    +{f.additions} −{f.deletions}
                  </span>
                )}
                {isUnread(f) && <span className="font-sans text-caption">{f.label}</span>}
              </button>
            ))}
          </div>

          {/* Unified diff or Markdown reader */}
          <div ref={diffScrollRef} className="min-h-[30vh] flex-1 overflow-auto thin-scroll border-y border-hairline bg-surface-canvas font-mono text-meta leading-[1.65]">
            {detail?.error ? <p role="alert" className="p-4">{detail.error}</p> : copyMarkdownPath && mdViewMode === "reader" ? (
              <div className="min-h-full bg-surface-raised px-4 py-4 font-sans text-ui leading-relaxed sm:px-6">
                {markdownContent !== null ? (
                  <div className="mx-auto max-w-3xl break-words">
                    <Markdown>{markdownContent}</Markdown>
                  </div>
                ) : (
                  <p className="text-ui text-fg-3">Loading {copyMarkdownPath}…</p>
                )}
              </div>
            ) : !hasDiffText ? (
              <div className="flex h-full min-h-[30vh] flex-col items-center justify-center gap-1 px-6 text-center">
                <span className="font-sans text-ui text-fg-2">
                  {!status ? (statusError ? "Unavailable" : "Loading changes…") : selected ? "Loading lines…" :
                    files.length ? "Choose a file to review" : statusError ? "Stale" : status.staged.length ? "No net changes" : "Working tree is clean"}
                </span>
                {status?.isWorktree && status.clean && !statusError && (
                  <span className="font-sans text-meta text-fg-3">
                    Ready to merge this worktree into {targetBranch}.
                  </span>
                )}
              </div>
            ) : (
              <pre
                className={
                  wrapLines
                    ? "m-0 py-3 whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                    : "m-0 min-w-max py-3 whitespace-pre"
                }
              >
                {diffLines.map((line, idx) => {
                  let cls = "text-fg-3";
                  if (line.startsWith("+") && !line.startsWith("+++")) {
                    cls = "bg-diff-add-bg text-success-fg";
                  } else if (line.startsWith("-") && !line.startsWith("---")) {
                    cls = "bg-diff-del-bg text-diff-del-fg";
                  } else if (line.startsWith("@@")) {
                    cls = "text-fg-3";
                  } else if (line.startsWith("diff --git")) {
                    cls = "mt-4 pt-3 font-semibold text-fg border-t border-hairline first:mt-0 first:border-t-0 first:pt-0";
                  }
                  return (
                    <span key={idx} data-diff-line={line.startsWith("@@") ? idx : undefined} className={`block px-3.5 sm:px-5 ${cls}`}>
                      {line || " "}
                    </span>
                  );
                })}
              </pre>
            )}
          </div>

          {/* Actions (never pushes) */}
          {footerPlan.showCommit || footerPlan.showDiscard || footerPlan.showMerge ? (
            <div className="safe-pb space-y-2.5 px-3.5 pt-3 sm:px-5 sm:pt-3.5">
              {footerPlan.showCommit && (
                <>
                  {isPartial(files) && (
                    <p className="text-meta text-fg-2 [overflow-wrap:anywhere]" data-craft="commit-unread">
                      Commit includes files nobody can review here: {files.filter(isUnread).map((f) => f.path).join(", ")}
                    </p>
                  )}
                  {!commitMsg.trim() && suggestedCommit && (
                    <div className="flex items-center">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setCommitMsg(suggestedCommit);
                          haptic("selection");
                        }}
                        className="hit-44 inline-flex max-w-full items-center gap-1.5 rounded-md bg-surface-raised px-2.5 py-1.5 text-left text-meta text-fg-2 transition-colors hover:bg-surface-hover hover:text-fg"
                      >
                        <GitCommit className="h-3.5 w-3.5 shrink-0 text-accent-fg" aria-hidden />
                        <span className="truncate font-mono">Use “{suggestedCommit}”</span>
                      </button>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <FieldWithCopy value={commitMsg} label="commit message" className="min-w-0 flex-1">
                      <input
                        type="text"
                        placeholder="Commit message"
                        value={commitMsg}
                        onChange={(e) => setCommitMsg(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && commitMsg.trim() && !busy && !status?.clean) {
                            e.preventDefault();
                            void handleLocalCommit();
                          }
                        }}
                        className="field w-full min-w-0 pr-9"
                      />
                    </FieldWithCopy>
                    <button
                      type="button"
                      disabled={busy || !commitMsg.trim() || status?.clean}
                      onClick={() => void handleLocalCommit()}
                      className="btn btn-primary min-h-[44px] sm:min-h-0"
                      title="Commit locally. Nothing is pushed."
                    >
                      <GitCommit className="h-4 w-4" />
                      Commit
                    </button>
                  </div>
                </>
              )}

              {(footerPlan.showDiscard || footerPlan.showMerge) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {footerPlan.showDiscard &&
                    (!confirmDiscard ? (
                      <button
                        type="button"
                        disabled={busy || status?.clean}
                        onClick={() => setConfirmDiscard(true)}
                        className="btn btn-danger btn-sm min-h-[44px] sm:min-h-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {selectedFile ? "Discard file" : "Discard all"}
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-meta text-fg-2">
                          {selectedFile ? "Discard this file?" : "Discard every change?"}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDiscardAll()}
                          className="btn btn-danger-solid btn-sm min-h-[44px] sm:min-h-0"
                        >
                          Discard
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDiscard(false)}
                          className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-0"
                        >
                          Cancel
                        </button>
                      </div>
                    ))}

                  {footerPlan.showMerge && (
                    <button
                      type="button"
                      disabled={busy || !footerPlan.canMerge}
                      onClick={() => void handleMergeToMain()}
                      title={
                        footerPlan.canMerge
                          ? `Merge this worktree branch into ${targetBranch} locally. Pushing stays manual.`
                          : "Commit or discard worktree changes first"
                      }
                      className={
                        footerPlan.mergePrimary
                          ? "btn btn-primary min-h-[44px] w-full sm:ml-auto sm:w-auto sm:min-h-0"
                          : "btn btn-sm min-h-[44px] sm:min-h-0"
                      }
                    >
                      <GitMerge className="h-3.5 w-3.5" />
                      Merge into {targetBranch}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="safe-pb px-3.5 pt-1 sm:px-5" />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
