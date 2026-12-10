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
  fetchGitDiff,
  fetchGitFile,
  fetchGitStatus,
  mergeBranchPr,
  mergeWorktreeToMain,
  publishBranchPr,
  renameWorktreeBranch,
  type BranchPrInfo
} from "../api.ts";
import type { GitDiffResult, GitStatusResult } from "../types.ts";
import {
  getDiffFooterPlan,
  readDiffWrapPref,
  suggestCommitMessage,
  writeDiffWrapPref
} from "../utils/diffReview.ts";
import { copyToClipboard } from "../utils/format.ts";
import { haptic } from "../utils/haptics.ts";
import { copyOutputToClipboard, resolveDiffCopyMarkdownPath } from "../utils/outputCopy.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import { Markdown } from "./Markdown.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";

interface DiffDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceName: string;
  threadId?: string | null;
  threadTitle?: string | null;
  initialFilePath?: string | null;
  onReviewWithClaude?: () => void;
  onStatusChange?: (status: GitStatusResult) => void;
  onAfterMutate: () => Promise<void>;
}

export function DiffDrawer({
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
  threadId,
  threadTitle,
  initialFilePath,
  onReviewWithClaude,
  onStatusChange,
  onAfterMutate
}: DiffDrawerProps) {
  const [status, setStatus] = useState<GitStatusResult | null>(null);
  const [diffResult, setDiffResult] = useState<GitDiffResult | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(initialFilePath ?? null);
  const [commitMsg, setCommitMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingBranch, setEditingBranch] = useState(false);
  const [branchDraft, setBranchDraft] = useState("");
  const [hunkCursor, setHunkCursor] = useState(0);
  const [markdownContent, setMarkdownContent] = useState<string | null>(null);
  const [mdViewMode, setMdViewMode] = useState<"diff" | "reader">("diff");
  const [prInfo, setPrInfo] = useState<BranchPrInfo | null>(null);
  const [prBusy, setPrBusy] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const loadSeqRef = useRef(0);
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

  const loadGit = useCallback(async (fileFilter?: string | null) => {
    const seq = ++loadSeqRef.current;
    setBusy(true);
    setError(null);
    try {
      const [st, df] = await Promise.all([
        fetchGitStatus({ workspaceId, threadId: threadId ?? undefined }),
        fetchGitDiff({
          workspaceId,
          threadId: threadId ?? undefined,
          filePath: fileFilter ?? undefined
        })
      ]);
      if (seq !== loadSeqRef.current) return;
      setStatus(st);
      onStatusChange?.(st);
      setDiffResult(df);
      setHunkCursor(0);
      const activeBranch = st.worktreeBranch || st.branch;
      if (activeBranch && activeBranch !== "main" && activeBranch !== "master" && activeBranch !== "HEAD") {
        void fetchBranchPr(workspaceId, threadId)
          .then((res) => {
            if (seq === loadSeqRef.current) setPrInfo(res.pr);
          })
          .catch(() => {
            if (seq === loadSeqRef.current) setPrInfo(null);
          });
      } else {
        setPrInfo(null);
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to load git status/diff");
    } finally {
      if (seq === loadSeqRef.current) setBusy(false);
    }
  }, [workspaceId, threadId, onStatusChange]);

  useEffect(() => {
    if (open) {
      setNotice(null);
      setConfirmDiscard(false);
      setEditingBranch(false);
      void loadGit(selectedFile);
    }
  }, [open, loadGit, selectedFile]);

  async function handleDiscardAll() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await discardGitChanges({
        workspaceId,
        threadId: threadId ?? undefined,
        paths: selectedFile ? [selectedFile] : undefined,
        all: !selectedFile,
        includeUntracked: true
      });
      setConfirmDiscard(false);
      setNotice(selectedFile ? `Discarded ${selectedFile}` : "Discarded working changes");
      haptic("warning");
      await loadGit(null);
      setSelectedFile(null);
      await onAfterMutate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Discard failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleLocalCommit() {
    if (!commitMsg.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await commitGitChanges({
        workspaceId,
        threadId: threadId ?? undefined,
        message: commitMsg.trim(),
        all: true
      });
      setCommitMsg("");
      setNotice(`Committed locally on ${res.branch} (${res.sha}) — not pushed.`);
      haptic("success");
      await loadGit(null);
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
      await loadGit(selectedFile);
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
      haptic("success");
      await loadGit(null);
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
      haptic("success");
      await loadGit(selectedFile);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open pull request");
    } finally {
      setPrBusy(false);
    }
  }

  async function handleMergePr() {
    if (prBusy || busy) return;
    setPrBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await mergeBranchPr({
        workspaceId,
        threadId,
        prNumber: prInfo?.number,
        waitForChecks: true
      });
      setPrInfo(res.pr);
      setNotice(res.message);
      haptic("success");
      await loadGit(null);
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

  const branchDiff = status?.clean ? diffResult?.branchDiff : undefined;
  const showingBranchDiff = Boolean(branchDiff);
  const files = showingBranchDiff ? (branchDiff?.files ?? []) : (status?.files ?? []);
  const copyMarkdownPath = useMemo(
    () => resolveDiffCopyMarkdownPath(selectedFile, files),
    [selectedFile, files]
  );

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
    setMarkdownContent(null);
    setMdViewMode("diff");

    if (!open || !copyMarkdownPath) return;
    let cancelled = false;
    void fetchGitFile({
      workspaceId,
      threadId: threadId ?? undefined,
      filePath: copyMarkdownPath
    })
      .then((res) => {
        if (!cancelled) setMarkdownContent(res.content);
      })
      .catch(() => {
        // Ignore prefetch error; clicking Copy fetches on demand.
      });
    return () => {
      cancelled = true;
    };
  }, [open, copyMarkdownPath, workspaceId, threadId]);

  async function handleCopyMarkdown() {
    if (!copyMarkdownPath || copyStatus === "copying") return;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyStatus("copying");
    const res = await copyOutputToClipboard({
      outputId: copyMarkdownPath,
      cachedText: markdownContent,
      fetchText: async (filePath) => {
        const file = await fetchGitFile({
          workspaceId,
          threadId: threadId ?? undefined,
          filePath
        });
        return file.content;
      },
      copyText: copyToClipboard
    });
    if (res.ok) {
      if (res.text !== undefined) setMarkdownContent(res.text);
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
  const diffText = showingBranchDiff ? (branchDiff?.diff ?? "") : (diffResult?.diff ?? "");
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
  const totalAdd = showingBranchDiff
    ? files.reduce((sum, f) => sum + (f.additions ?? 0), 0)
    : (status?.totalAdditions ?? files.reduce((sum, f) => sum + (f.additions ?? 0), 0));
  const totalDel = showingBranchDiff
    ? files.reduce((sum, f) => sum + (f.deletions ?? 0), 0)
    : (status?.totalDeletions ?? files.reduce((sum, f) => sum + (f.deletions ?? 0), 0));
  const targetBranch = branchDiff?.baseBranch || status?.targetBranch || "main";
  const footerPlan = getDiffFooterPlan(status, threadId, showingBranchDiff);
  const suggestedCommit = footerPlan.showCommit
    ? suggestCommitMessage({
        threadTitle,
        branch: status?.worktreeBranch || status?.branch,
        files
      })
    : null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-[var(--scrim)]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="anim-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-[20px] bg-[var(--bg-surface)] shadow-[var(--shadow-elevated)] md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-full md:max-w-2xl md:rounded-none md:border-l md:border-[var(--border-hairline)]"
        >
          <SheetGrabber className="md:hidden" />

          {/* Header */}
          <div className="flex items-start justify-between gap-2 px-3.5 pb-3 pt-3 sm:gap-3 sm:px-5 md:pt-[max(1.25rem,env(safe-area-inset-top))]">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-2.5">
                <Dialog.Title className="truncate text-[17px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                  Review changes
                </Dialog.Title>
                {files.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 font-mono text-[12px]">
                    <span className="text-[var(--text-muted)]">
                      {files.length} {files.length === 1 ? "file" : "files"}
                    </span>
                    <span className="text-[var(--diff-add-fg)]">+{totalAdd}</span>
                    <span className="text-[var(--diff-del-fg)]">−{totalDel}</span>
                  </span>
                )}
              </div>
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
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
                        className="h-8 w-full min-w-0 max-w-52 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] pl-2 pr-8 font-mono text-[16px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none sm:h-7 sm:text-[12px]"
                      />
                    </FieldWithCopy>
                    <button
                      type="submit"
                      disabled={busy || !branchDraft.trim()}
                      aria-label="Save branch name"
                      className="btn-icon btn-icon-sm !h-7 !w-7 text-[var(--status-ok)]"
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
                    className="hit-44 inline-flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <span className="truncate">{status.worktreeBranch || status.branch || "—"}</span>
                    <Pencil className="h-3 w-3 shrink-0 opacity-65" />
                  </button>
                ) : (
                  <span className="truncate font-mono text-[12px]">
                    {status?.worktreeBranch || status?.branch || "—"}
                  </span>
                )}
                {status?.isWorktree && !editingBranch && (
                  <span className="shrink-0 rounded-md bg-[var(--accent-soft)] px-1.5 py-px text-[11px] font-medium text-[var(--accent-fg)]">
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
                      className="hit-44 px-2 text-[12px]"
                    >
                      Diff
                    </button>
                    <button
                      type="button"
                      data-active={mdViewMode === "reader" ? "true" : undefined}
                      onClick={() => setMdViewMode("reader")}
                      className="hit-44 px-2 text-[12px]"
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
                      <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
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
                  <span className="font-mono text-[11px] tabular-nums text-[var(--text-subtle)]">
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
                className={`btn-icon ${wrapLines ? "bg-[var(--bg-hover)] text-[var(--text-primary)]" : ""}`}
              >
                <WrapText className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void loadGit(selectedFile)}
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

          {/* Alerts */}
          {(error || notice) && (
            <div className="mx-3.5 mb-2 flex items-start gap-2 rounded-xl bg-[var(--bg-card)] px-3.5 py-2.5 text-[13px] text-[var(--text-secondary)] sm:mx-5">
              {error ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-err)]" />
              ) : (
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-ok)]" />
              )}
              <span>{error ?? notice}</span>
            </div>
          )}

          {branchDiff && (
            <div className="mx-3.5 mb-2 flex items-center gap-2 rounded-xl bg-[var(--diff-add-bg)] px-3.5 py-2 text-[12.5px] text-[var(--status-ok)] sm:mx-5">
              <GitMerge className="h-3.5 w-3.5 shrink-0" />
              <span>
                {branchDiff.aheadCommits} {branchDiff.aheadCommits === 1 ? "commit" : "commits"} ahead of{" "}
                <span className="font-mono">{branchDiff.baseBranch}</span> — committed and ready to ship.
              </span>
            </div>
          )}

          {status && (status.worktreeBranch || status.branch) && !["main", "master", "HEAD"].includes(status.worktreeBranch || status.branch) && (branchDiff || prInfo || status.ahead > 0) && (
            <div className="mx-3.5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-card)] px-3.5 py-2.5 text-[12.5px] sm:mx-5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <GitPullRequest className="h-3.5 w-3.5 shrink-0 text-[var(--accent-fg)]" />
                {prInfo ? (
                  <>
                    <a
                      href={prInfo.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] underline decoration-[var(--border-strong)] underline-offset-2"
                    >
                      PR #{prInfo.number}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        prInfo.checkStatus === "failing"
                          ? "bg-[var(--diff-del-bg)] text-[var(--status-err)]"
                          : prInfo.checkStatus === "pending"
                            ? "bg-[var(--bg-active)] text-[var(--status-warn)]"
                            : "bg-[var(--diff-add-bg)] text-[var(--status-ok)]"
                      }`}
                    >
                      {prInfo.checkStatus === "none" ? "Ready" : `Checks: ${prInfo.checkStatus}`}
                    </span>
                  </>
                ) : (
                  <span className="text-[var(--text-secondary)]">No pull request opened yet</span>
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
                {prInfo && prInfo.state === "OPEN" && (
                  <button
                    type="button"
                    disabled={prBusy || busy || prInfo.checkStatus === "failing"}
                    onClick={() => void handleMergePr()}
                    className="btn btn-primary btn-sm min-h-[44px] sm:min-h-0"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    {prInfo.checkStatus === "pending" ? "Auto-merge" : "Squash & merge"}
                  </button>
                )}
              </div>
            </div>
          )}

          {onReviewWithClaude && (files.length > 0 || branchDiff) && (
            <div className="mx-3.5 mb-2 shrink-0 sm:mx-5">
              <button type="button" onClick={onReviewWithClaude} className="btn btn-ghost btn-sm min-h-11 bg-[var(--accent-soft)] text-[var(--accent-fg)] sm:min-h-8">
                <ScanSearch aria-hidden className="h-3.5 w-3.5" />
                Review diff with Claude
              </button>
            </div>
          )}

          {/* File filter */}
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-3.5 pb-3 no-scrollbar sm:px-5">
            <button
              type="button"
              onClick={() => setSelectedFile(null)}
              className={`hit-44 h-8 shrink-0 rounded-lg px-3 text-[12.5px] font-medium transition-colors ${
                selectedFile === null
                  ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                  : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              All files · {files.length}
            </button>
            {files.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => setSelectedFile(f.path)}
                title={f.path}
                className={`hit-44 inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-3 font-mono text-[12px] transition-colors ${
                  selectedFile === f.path
                    ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                    : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <span>{f.status}</span>
                <span className="max-w-[220px] truncate">{f.path.split("/").pop()}</span>
                {(f.additions > 0 || f.deletions > 0) && (
                  <span className="text-[11px]">
                    +{f.additions} −{f.deletions}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Unified diff or Markdown reader */}
          <div ref={diffScrollRef} className="min-h-[30vh] flex-1 overflow-auto thin-scroll border-y border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-[12px] leading-[1.65]">
            {copyMarkdownPath && mdViewMode === "reader" ? (
              <div className="min-h-full bg-[var(--bg-surface)] px-4 py-4 font-sans text-[14px] leading-relaxed sm:px-6">
                {markdownContent !== null ? (
                  <div className="mx-auto max-w-3xl break-words">
                    <Markdown>{markdownContent}</Markdown>
                  </div>
                ) : (
                  <p className="text-[13px] text-[var(--text-muted)]">Loading {copyMarkdownPath}…</p>
                )}
              </div>
            ) : !hasDiffText ? (
              <div className="flex h-full min-h-[30vh] flex-col items-center justify-center gap-1 px-6 text-center">
                <span className="font-sans text-[14px] text-[var(--text-secondary)]">Working tree is clean</span>
                {status?.isWorktree && (
                  <span className="font-sans text-[12.5px] text-[var(--text-muted)]">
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
                  let cls = "text-[var(--text-muted)]";
                  if (line.startsWith("+") && !line.startsWith("+++")) {
                    cls = "bg-[var(--diff-add-bg)] text-[var(--status-ok)]";
                  } else if (line.startsWith("-") && !line.startsWith("---")) {
                    cls = "bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]";
                  } else if (line.startsWith("@@")) {
                    cls = "text-[var(--text-subtle)]";
                  } else if (line.startsWith("diff --git")) {
                    cls = "mt-4 pt-3 font-semibold text-[var(--text-primary)] border-t border-[var(--border-hairline)] first:mt-0 first:border-t-0 first:pt-0";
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
                  {!commitMsg.trim() && suggestedCommit && (
                    <div className="flex items-center">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setCommitMsg(suggestedCommit);
                          haptic("selection");
                        }}
                        className="hit-44 inline-flex max-w-full items-center gap-1.5 rounded-lg bg-[var(--bg-card)] px-2.5 py-1.5 text-left text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <GitCommit className="h-3.5 w-3.5 shrink-0 text-[var(--accent-fg)]" aria-hidden />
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
                        <span className="text-[12.5px] text-[var(--text-secondary)]">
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
