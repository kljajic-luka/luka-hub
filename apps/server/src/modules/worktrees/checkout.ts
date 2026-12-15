import fs from "node:fs/promises";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import type { CheckoutWatches } from "../../checkoutWatch.js";
import type { HubDatabase, ThreadRecord, WorkspaceRecord } from "../../db.js";
import { HttpError } from "../../infra/http.js";
import type { RunManager } from "../../runs.js";
import type { Selection } from "../../uncommitted.js";
import type { WriterQueue } from "../../writers.js";

interface WorktreeCheckoutDeps {
  db: HubDatabase;
  resolveWorkspaceContext: (workspaceId?: string) => ResolvedWorkspaceContext;
  runs: RunManager;
  writers: WriterQueue;
  watches: CheckoutWatches;
}

export function createWorktreeCheckout({ db, resolveWorkspaceContext, runs, writers, watches }: WorktreeCheckoutDeps) {
  const resolveRepoGitDir = async (opts: {
    workspaceId?: string;
    threadId?: string;
  }): Promise<{ workspace: WorkspaceRecord; thread: ThreadRecord | null; targetDir: string }> => {
    const thread = opts.threadId ? db.getThread(opts.threadId) : null;
    if (opts.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${opts.threadId}`);
    }
    const resolvedWsId = opts.workspaceId || thread?.workspaceId;
    if (!resolvedWsId) {
      throw new HttpError(400, "workspaceId or threadId is required");
    }
    const { workspace } = resolveWorkspaceContext(resolvedWsId);
    if (workspace.kind !== "repo") {
      throw new HttpError(400, "Git worktree operations are only valid for repo workspaces");
    }
    if (thread && thread.workspaceId !== workspace.id) throw new HttpError(409, "Thread belongs to a different workspace.");
    const targetDir = thread?.worktreePath ?? workspace.path;
    if (Boolean(thread?.worktreePath) !== Boolean(thread?.worktreeBranch) ||
        !(await fs.lstat(targetDir).catch(() => null))?.isDirectory()) {
      throw new HttpError(409, "Checkout unavailable. Reload Changes.");
    }
    return { workspace, thread, targetDir };
  };

  const selection = ({ workspace, thread, targetDir }: Awaited<ReturnType<typeof resolveRepoGitDir>>): Selection => ({
    workspaceId: workspace.id, threadId: thread?.id ?? null, root: workspace.path,
    cwd: targetDir, branch: thread?.worktreeBranch ?? null
  });

  /** Git actions a person clicks: refused with the reason while an agent edits the folder. */
  const gitAction = <T>(dir: string, threadId: string | null | undefined, fn: () => Promise<T>) =>
    writers.now(dir, { label: "Your Git action", threadId }, fn).finally(() => watches.touch(dir));

  function checkWrite(s: Selection) {
    const current = s.threadId && db.getThread(s.threadId);
    if (!current || current.workspaceId !== s.workspaceId || (current.worktreePath ?? s.root) !== s.cwd ||
        (current.worktreeBranch ?? null) !== s.branch || current.autoRunId || runs.activeForThread(current.id)) {
      throw new HttpError(409, "Checkout changed or a run is active. Reload Changes.");
    }
  }

  return { resolveRepoGitDir, selection, gitAction, checkWrite };
}

export type WorktreeCheckout = ReturnType<typeof createWorktreeCheckout>;
