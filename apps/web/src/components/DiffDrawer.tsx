import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertTriangle,
  Check,
  GitBranch,
  GitCommit,
  GitMerge,
  Pencil,
  RefreshCw,
  Trash2,
  X
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  commitGitChanges,
  discardGitChanges,
  fetchGitDiff,
  fetchGitStatus,
  mergeWorktreeToMain,
  renameWorktreeBranch
} from "../api.ts";
import type { GitDiffResult, GitStatusResult } from "../types.ts";
import { SheetGrabber } from "./SheetGrabber.tsx";

interface DiffDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceName: string;
  threadId?: string | null;
  initialFilePath?: string | null;
  onStatusChange?: (status: GitStatusResult) => void;
  onAfterMutate: () => Promise<void>;
}

export function DiffDrawer({
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
  threadId,
  initialFilePath,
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

  useEffect(() => {
    setSelectedFile(initialFilePath ?? null);
  }, [initialFilePath]);

  async function loadGit(fileFilter?: string | null) {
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
      setStatus(st);
      onStatusChange?.(st);
      setDiffResult(df);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load git status/diff");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (open) {
      setNotice(null);
      setConfirmDiscard(false);
      setEditingBranch(false);
      void loadGit(selectedFile);
    }
  }, [open, workspaceId, threadId, selectedFile]);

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
      await loadGit(null);
      await onAfterMutate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Merge failed");
    } finally {
      setBusy(false);
    }
  }

  const branchDiff = status?.clean ? diffResult?.branchDiff : undefined;
  const showingBranchDiff = Boolean(branchDiff);
  const files = showingBranchDiff ? (branchDiff?.files ?? []) : (status?.files ?? []);
  const diffLines = (showingBranchDiff ? (branchDiff?.diff ?? "") : (diffResult?.diff ?? "")).split("\n");
  const hasDiffText = Boolean(showingBranchDiff ? branchDiff?.diff : diffResult?.diff);
  const totalAdd = showingBranchDiff
    ? files.reduce((sum, f) => sum + (f.additions ?? 0), 0)
    : (status?.totalAdditions ?? files.reduce((sum, f) => sum + (f.additions ?? 0), 0));
  const totalDel = showingBranchDiff
    ? files.reduce((sum, f) => sum + (f.deletions ?? 0), 0)
    : (status?.totalDeletions ?? files.reduce((sum, f) => sum + (f.deletions ?? 0), 0));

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
          <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-3 md:pt-[max(1.25rem,env(safe-area-inset-top))]">
            <div className="min-w-0">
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
                      className="h-8 min-w-0 max-w-48 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2 font-mono text-[16px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none sm:h-7 sm:text-[12px]"
                    />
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

            <div className="flex items-center gap-0.5">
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
            <div className="mx-5 mb-2 flex items-start gap-2 rounded-xl bg-[var(--bg-card)] px-3.5 py-2.5 text-[13px] text-[var(--text-secondary)]">
              {error ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-err)]" />
              ) : (
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-ok)]" />
              )}
              <span>{error ?? notice}</span>
            </div>
          )}

          {branchDiff && (
            <div className="mx-5 mb-2 flex items-center gap-2 rounded-xl bg-[var(--diff-add-bg)] px-3.5 py-2 text-[12.5px] text-[var(--status-ok)]">
              <GitMerge className="h-3.5 w-3.5 shrink-0" />
              <span>
                {branchDiff.aheadCommits} {branchDiff.aheadCommits === 1 ? "commit" : "commits"} ahead of{" "}
                <span className="font-mono">{branchDiff.baseBranch}</span> — committed and ready to merge.
              </span>
            </div>
          )}

          {/* File filter */}
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-5 pb-3 no-scrollbar">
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
                <span className="opacity-60">{f.status}</span>
                <span className="max-w-[220px] truncate">{f.path.split("/").pop()}</span>
                {(f.additions > 0 || f.deletions > 0) && (
                  <span className="text-[11px] opacity-70">
                    +{f.additions} −{f.deletions}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Unified diff */}
          <div className="min-h-[30vh] flex-1 overflow-auto thin-scroll border-y border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-[12px] leading-[1.65]">
            {!hasDiffText ? (
              <div className="flex h-full min-h-[30vh] flex-col items-center justify-center gap-1 px-6 text-center">
                <span className="font-sans text-[14px] text-[var(--text-secondary)]">Working tree is clean</span>
                {status?.isWorktree && (
                  <span className="font-sans text-[12.5px] text-[var(--text-muted)]">
                    Ready to merge this worktree into main.
                  </span>
                )}
              </div>
            ) : (
              <pre className="m-0 min-w-max py-3 whitespace-pre">
                {diffLines.map((line, idx) => {
                  let cls = "text-[var(--text-muted)]";
                  if (line.startsWith("+") && !line.startsWith("+++")) {
                    cls = "bg-[var(--diff-add-bg)] text-[var(--diff-add-fg)]";
                  } else if (line.startsWith("-") && !line.startsWith("---")) {
                    cls = "bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]";
                  } else if (line.startsWith("@@")) {
                    cls = "text-[var(--text-subtle)]";
                  } else if (line.startsWith("diff --git")) {
                    cls = "mt-4 pt-3 font-semibold text-[var(--text-primary)] border-t border-[var(--border-hairline)] first:mt-0 first:border-t-0 first:pt-0";
                  }
                  return (
                    <span key={idx} className={`block px-5 ${cls}`}>
                      {line || " "}
                    </span>
                  );
                })}
              </pre>
            )}
          </div>

          {/* Actions (never pushes) */}
          <div className="safe-pb space-y-2.5 px-5 pt-3.5">
            <div className="flex items-center gap-2">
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
                className="field min-w-0 flex-1"
              />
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

            <div className="flex flex-wrap items-center justify-between gap-2">
              {!confirmDiscard ? (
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
                  <button type="button" onClick={() => setConfirmDiscard(false)} className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-0">
                    Cancel
                  </button>
                </div>
              )}

              {status?.isWorktree && threadId && (
                <button
                  type="button"
                  disabled={busy || !status.clean}
                  onClick={() => void handleMergeToMain()}
                  title={
                    status.clean
                      ? "Merge this worktree branch into main locally. Pushing stays manual."
                      : "Commit or discard worktree changes first"
                  }
                  className="btn btn-sm min-h-[44px] sm:min-h-0"
                >
                  <GitMerge className="h-3.5 w-3.5" />
                  Merge into main
                </button>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
