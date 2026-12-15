import type { FileChangeSummary } from "./messages.ts";

export interface GitStatusResult {
  workspaceId?: string;
  threadId?: string | null;
  branch: string;
  clean: boolean;
  ahead: number;
  behind: number;
  worktreePath: string | null;
  worktreeBranch: string | null;
  isWorktree: boolean;
  aheadCommits?: number;
  targetBranch?: string;
  files: FileChangeSummary[];
  changedCount: number;
  totalAdditions?: number;
  totalDeletions?: number;
}

export interface GitDiffResult {
  workspaceId: string;
  threadId: string | null;
  worktreePath: string | null;
  worktreeBranch: string | null;
  diff: string;
  files: FileChangeSummary[];
  truncated: boolean;
  branchDiff?: {
    baseBranch: string;
    aheadCommits: number;
    diff: string;
    files: FileChangeSummary[];
    truncated: boolean;
  };
}

export interface ReviewRow extends FileChangeSummary {
  side: "net" | "staged" | "work" | "thread" | "turn" | "branch";
  bodyKey: string;
  size: number;
  oldPath: string | null;
  label: string | null;
}
export interface Uncommitted extends GitStatusResult {
  workspaceId: string;
  threadId: string | null;
  scope: "Uncommitted";
  id: string;
  generation: string;
  revision: number;
  checkout: string;
  index: string;
  head: string;
  target: string;
  capturedAt: number;
  files: ReviewRow[];
  staged: ReviewRow[];
  work: ReviewRow[];
}

/** One frozen comparison. Its bodies are read with the same id. */
export interface ComparisonView {
  id: string;
  capturedAt: number;
  files: ReviewRow[];
  totalAdditions: number;
  totalDeletions: number;
}
export interface ThreadScope {
  state: "ready" | "none" | "legacy" | "failed" | "expired" | "armed" | "moved" | "replaced" | "stale";
  reason?: string;
  since?: number;
  view: ComparisonView | null;
  preview?: ComparisonView | null;
}
export interface TurnScope {
  state: "ready" | "none" | "unavailable";
  reason?: string;
  runId?: string;
  status?: "completed" | "cancelled" | "error";
  startedAt?: number;
  endedAt?: number;
  moved?: boolean;
  interrupted?: boolean;
  view: ComparisonView | null;
}
export interface BranchScope {
  state: "ready" | "unavailable";
  reason?: string;
  target?: string;
  view: ComparisonView | null;
}
/** Every comparison of one thread (or of the main folder), from one capture (ADR 0058, slice 3). */
export interface ChangesPublication {
  workspaceId: string;
  threadId: string | null;
  folder: "thread" | "main";
  generation: string;
  revision: number;
  capturedAt: number;
  error: string | null;
  /** The error is a lost race with a writer: what is on screen stays, and the next try follows. */
  raced?: boolean;
  uncommitted: Uncommitted | null;
  thread: ThreadScope | null;
  last: TurnScope | null;
  branch: BranchScope | null;
  targetBranch?: string;
  aheadCommits?: number;
  writer: { label: string } | null;
}
