import { commitGitChanges, discardGitChanges, ensureThreadWorktree, mergeThreadWorktreeToMain, renameWorktreeBranch } from "../../git.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import type { Reviews } from "../../uncommitted.js";
import { createWorktreeCheckout } from "./checkout.js";
import { registerCheckoutReadRoutes } from "./checkoutRoutes.js";

type WorktreeRouteDeps = Parameters<typeof createWorktreeCheckout>[0] & {
  reviews: Reviews;
  refuseAutoRunThread: (threadId: string | undefined, what: string) => void;
  personalGitName?: string;
  personalGitEmail?: string;
};

export function createWorktreeModule({ app }: Pick<SharedRouteDeps, "app">, deps: WorktreeRouteDeps) {
  const { db, runs, reviews, resolveWorkspaceContext, refuseAutoRunThread } = deps;
  const checkout = createWorktreeCheckout(deps);
  const { resolveRepoGitDir, selection, gitAction, checkWrite } = checkout;

  function registerGitMiddleware() {
    app.use("/api/git/*", async (c, next) => {
      if (c.req.method === "POST") {
        let threadId: string | undefined;
        try {
          const parsed = JSON.parse((await c.req.text()) || "{}") as { threadId?: unknown };
          threadId = typeof parsed.threadId === "string" ? parsed.threadId : undefined;
        } catch {
          threadId = undefined;
        }
        refuseAutoRunThread(threadId, "changing its branch");
      }
      await next();
    });
  }

  function registerWorktreeRoutes() {
    registerCheckoutReadRoutes(app, resolveRepoGitDir);

    app.post("/api/git/worktree", async (c) => {
      const body = await readJsonBody<{
        workspaceId?: string;
        threadId?: string;
        prompt?: string;
        branch?: string;
      }>(c);
      if (!body.threadId) {
        throw new HttpError(400, "threadId is required");
      }
      const thread = db.getThread(body.threadId);
      if (!thread) {
        throw new HttpError(404, `Unknown thread: ${body.threadId}`);
      }
      const { workspace } = resolveWorkspaceContext(body.workspaceId ?? thread.workspaceId);
      if (workspace.kind !== "repo") {
        throw new HttpError(400, "Worktrees are only supported for repository workspaces");
      }
      const wt = await ensureThreadWorktree({
        repoPath: workspace.path,
        threadId: thread.id,
        threadTitle: thread.title,
        prompt: body.prompt,
        requestedBranch: body.branch,
        preferredBranch: thread.branchSource === "manual" ? null : thread.suggestedBranch,
        existingWorktreePath: thread.worktreePath,
        existingWorktreeBranch: thread.worktreeBranch
      });
      const updatedThread = db.updateThread(thread.id, {
        mode: "edit",
        worktreePath: wt.worktreePath,
        worktreeBranch: wt.worktreeBranch,
        ...(wt.branchSource ? { branchSource: wt.branchSource } : {})
      });
      return c.json({
        workspaceId: workspace.id,
        thread: updatedThread,
        ...wt
      });
    });

    app.post("/api/git/branch/rename", async (c) => {
      const body = await readJsonBody<{
        workspaceId?: string;
        threadId?: string;
        branch?: string;
      }>(c);
      if (!body.threadId) {
        throw new HttpError(400, "threadId is required");
      }
      if (!body.branch?.trim()) {
        throw new HttpError(400, "branch is required");
      }
      const thread = db.getThread(body.threadId);
      if (!thread) {
        throw new HttpError(404, `Unknown thread: ${body.threadId}`);
      }
      const { workspace } = resolveWorkspaceContext(body.workspaceId ?? thread.workspaceId);
      if (workspace.kind !== "repo") {
        throw new HttpError(400, "Branch rename is only supported for repository workspaces");
      }
      if (!thread.worktreePath || !thread.worktreeBranch) {
        throw new HttpError(400, "Thread does not have an active worktree branch to rename");
      }
      const { worktreePath, worktreeBranch } = thread;
      const newBranch = body.branch;
      const res = await gitAction(worktreePath, thread.id, () => renameWorktreeBranch({
        repoPath: workspace.path,
        worktreePath,
        currentBranch: worktreeBranch,
        newBranch
      }));
      const updatedThread =
        db.updateThread(thread.id, { worktreeBranch: res.branch, branchSource: "manual" }) ?? thread;
      return c.json({
        ok: true,
        workspaceId: workspace.id,
        threadId: thread.id,
        oldBranch: res.oldBranch,
        branch: res.branch,
        renamed: res.renamed,
        thread: updatedThread
      });
    });

    app.post("/api/git/discard", async (c) => {
      const body = await readJsonBody<{
        id: string;
        workspaceId?: string;
        threadId?: string;
        paths?: string[];
        all?: boolean;
        includeUntracked?: boolean;
      }>(c);
      if (!body.threadId) {
        throw new HttpError(400, "threadId is required so git discard never mutates the main repository checkout directly");
      }
      if (runs.activeForThread(body.threadId)) {
        throw new HttpError(409, "Wait for the active run on this thread to finish before discarding changes.");
      }
      const { workspace, thread, targetDir } = await resolveRepoGitDir({
        workspaceId: body.workspaceId,
        threadId: body.threadId
      });
      if (!thread?.worktreePath || targetDir !== thread.worktreePath) {
        throw new HttpError(400, "Thread does not have an isolated edit worktree");
      }
      const status = await gitAction(targetDir, thread.id, () => discardGitChanges(targetDir, {
        guard: async () => {
          const s = selection({ workspace, thread, targetDir });
          await reviews.guard(s, body.id);
          checkWrite(s);
        },
        paths: body.paths,
        all: body.all,
        includeUntracked: body.includeUntracked
      }));
      return c.json({ workspaceId: workspace.id, threadId: thread.id, ...status });
    });
  }

  // Changes registers its hunk routes between these two groups.
  function registerWorktreeFinishRoutes() {
    app.post("/api/git/commit", async (c) => {
      const body = await readJsonBody<{
        id: string;
        workspaceId?: string;
        threadId?: string;
        message?: string;
        paths?: string[];
        all?: boolean;
      }>(c);
      if (!body.threadId) {
        throw new HttpError(400, "threadId is required so git commit never mutates the main repository checkout directly");
      }
      if (!body.message?.trim()) {
        throw new HttpError(400, "message is required");
      }
      if (runs.activeForThread(body.threadId)) {
        throw new HttpError(409, "Wait for the active run on this thread to finish before committing changes.");
      }
      const { workspace, thread, targetDir } = await resolveRepoGitDir({
        workspaceId: body.workspaceId,
        threadId: body.threadId
      });
      if (!thread?.worktreePath || targetDir !== thread.worktreePath) {
        throw new HttpError(400, "Thread does not have an isolated edit worktree");
      }
      const message = body.message;
      const result = await gitAction(targetDir, thread.id, () => commitGitChanges(targetDir, {
        guard: async () => {
          const s = selection({ workspace, thread, targetDir });
          await reviews.guard(s, body.id);
          checkWrite(s);
        },
        message,
        paths: body.paths,
        all: body.all,
        personalGitName: deps.personalGitName,
        personalGitEmail: deps.personalGitEmail
      }));
      return c.json({ workspaceId: workspace.id, threadId: thread.id, ...result });
    });

    app.post("/api/git/merge", async (c) => {
      const body = await readJsonBody<{
        workspaceId?: string;
        threadId?: string;
        message?: string;
        cleanupWorktree?: boolean;
        expected?: { head?: unknown; targetBranch?: unknown };
      }>(c);
      if (!body.threadId) {
        throw new HttpError(400, "threadId is required");
      }
      if (runs.activeForThread(body.threadId)) {
        throw new HttpError(409, "Wait for the active run on this thread to finish before merging.");
      }
      const expected = body.expected === undefined ? undefined
        : { head: String(body.expected?.head ?? ""), targetBranch: String(body.expected?.targetBranch ?? "") };
      const thread = db.getThread(body.threadId);
      if (!thread) {
        throw new HttpError(404, `Unknown thread: ${body.threadId}`);
      }
      const { workspace } = resolveWorkspaceContext(body.workspaceId ?? thread.workspaceId);
      if (workspace.kind !== "repo") {
        throw new HttpError(400, "Merge is only valid for repository workspaces");
      }
      if (!thread.worktreePath || !thread.worktreeBranch) {
        throw new HttpError(400, "Thread does not have an active isolated worktree to merge");
      }
      const { worktreePath, worktreeBranch } = thread;
      const mergeResult = await gitAction(worktreePath, thread.id, () => gitAction(workspace.path, thread.id, () => mergeThreadWorktreeToMain({
        repoPath: workspace.path,
        worktreePath,
        worktreeBranch,
        message: body.message,
        cleanupWorktree: body.cleanupWorktree,
        expected,
        personalGitName: deps.personalGitName,
        personalGitEmail: deps.personalGitEmail
      })));
      if (mergeResult.cleanedUp) {
        db.updateThread(thread.id, { worktreePath: null, worktreeBranch: null });
      }
      return c.json({
        workspaceId: workspace.id,
        threadId: thread.id,
        ...mergeResult
      });
    });
  }

  return { checkout, registerGitMiddleware, registerWorktreeRoutes, registerWorktreeFinishRoutes };
}
