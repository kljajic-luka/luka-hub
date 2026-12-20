import { GitError } from "../../git.js";
import { getBranchPrStatus, mergeBranchPr, publishBranchPr, type PrCommandRunner } from "../../gitPr.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { readJsonBody } from "../../infra/http.js";
import type { HubNotificationService } from "../../notifications.js";
import type { WorktreeCheckout } from "../worktrees/index.js";

interface PrRouteDeps {
  resolveRepoGitDir: WorktreeCheckout["resolveRepoGitDir"];
  /** One Git action a person clicks per folder: a second tap is refused, never run twice. */
  gitAction: WorktreeCheckout["gitAction"];
  notifications: HubNotificationService;
  prRunner?: PrCommandRunner;
}

export function registerPrRoutes(
  { app, expectedGithubUser }: Pick<SharedRouteDeps, "app" | "expectedGithubUser">,
  { resolveRepoGitDir, gitAction, notifications, prRunner }: PrRouteDeps
): void {
  app.get("/api/git/pr", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const { targetDir } = await resolveRepoGitDir({ workspaceId, threadId });
    const status = await getBranchPrStatus(targetDir, expectedGithubUser, prRunner);
    return c.json(status);
  });

  app.post("/api/git/pr/publish", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      threadId?: string;
      title?: string;
      body?: string;
      draft?: boolean;
    }>(c);
    const { workspace, thread, targetDir } = await resolveRepoGitDir({
      workspaceId: body.workspaceId,
      threadId: body.threadId
    });
    const result = await gitAction(targetDir, thread?.id, () => publishBranchPr(targetDir, {
      expectedUser: expectedGithubUser,
      title: body.title,
      body: body.body,
      draft: Boolean(body.draft),
      runCmd: prRunner
    }));
    if (result.pr.checkStatus === "failing") {
      void notifications.notifyPrCiFailed({
        workspaceName: workspace.name,
        threadId: thread?.id ?? null,
        prNumber: result.pr.number,
        prUrl: result.pr.url,
        failingChecks: result.pr.failingChecks
      });
    } else if (result.created || result.pr.checkStatus === "passing") {
      void notifications.notifyPrReady({
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        threadId: thread?.id ?? null,
        prNumber: result.pr.number,
        prUrl: result.pr.url,
        prTitle: result.pr.title,
        checkStatus: result.pr.checkStatus
      });
    }
    return c.json({ workspaceId: workspace.id, threadId: thread?.id ?? null, ...result });
  });

  app.post("/api/git/pr/merge", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      threadId?: string;
      prNumber?: number;
      reviewed?: { head: string; base: string; checks: string };
      waitForChecks?: boolean;
    }>(c);
    const { workspace, thread, targetDir } = await resolveRepoGitDir({
      workspaceId: body.workspaceId,
      threadId: body.threadId
    });
    try {
      const result = await gitAction(targetDir, thread?.id, () => mergeBranchPr(targetDir, {
        expectedUser: expectedGithubUser,
        prNumber: typeof body.prNumber === "number" ? body.prNumber : undefined,
        reviewed: body.reviewed,
        waitForChecks: body.waitForChecks,
        runCmd: prRunner
      }));
      if (result.status === "merged") {
        void notifications.notifyPrMerged({
          workspaceName: workspace.name,
          threadId: thread?.id ?? null,
          prNumber: result.pr.number,
          prTitle: result.pr.title
        });
      }
      return c.json({ workspaceId: workspace.id, threadId: thread?.id ?? null, ...result });
    } catch (err) {
      if (err instanceof GitError && err.status === 409) {
        const current = await getBranchPrStatus(targetDir, expectedGithubUser, prRunner).catch(() => null);
        if (current?.pr?.checkStatus === "failing") {
          void notifications.notifyPrCiFailed({
            workspaceName: workspace.name,
            threadId: thread?.id ?? null,
            prNumber: current.pr.number,
            prUrl: current.pr.url,
            failingChecks: current.pr.failingChecks
          });
        }
      }
      throw err;
    }
  });
}
