import fs from "node:fs/promises";
import type { AppServerDeps } from "../../appServerDeps.js";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import { CommandRunner } from "../../commandRuns.js";
import type { HubDatabase } from "../../db.js";
import { getHeadBranch } from "../../git.js";
import { HttpError } from "../../infra/http.js";
import type { WriterQueue } from "../../writers.js";
import type { CommandTarget } from "./routes.js";

/** Commands Luka runs from a thread (ADR 0054), with the personal git identity when it is known. */
export function createCommandRunner(deps: AppServerDeps) {
  return new CommandRunner({
    ...(deps.personalGitName && deps.personalGitEmail ? { gitIdentity: { name: deps.personalGitName, email: deps.personalGitEmail } } : {}),
    ...deps.commands
  });
}

/** The folder a thread's command runs in, never an auto-run's (ADR 0027). */
export function commandTargets({ db, writers, resolveWorkspaceContext, refuseAutoRunThread }: {
  db: HubDatabase; writers: WriterQueue; resolveWorkspaceContext: (workspaceId?: string) => ResolvedWorkspaceContext;
  refuseAutoRunThread: (threadId: string | null | undefined, what: string) => void;
}) {
  return async (threadId: string): Promise<CommandTarget> => {
    const thread = db.getThread(threadId);
    if (!thread) throw new HttpError(404, `Unknown thread: ${threadId}`);
    refuseAutoRunThread(thread.id, "running a command");
    const { workspace } = resolveWorkspaceContext(thread.workspaceId);
    const worktree = thread.worktreePath ? await fs.stat(thread.worktreePath).then((s) => s.isDirectory(), () => false) : false;
    const cwd = worktree ? thread.worktreePath! : workspace.path;
    return {
      cwd, folder: workspace.name, branch: workspace.kind === "repo" ? await getHeadBranch(cwd).catch(() => null) : null,
      // A command waits for an agent editing this folder, then runs without holding it.
      wait: async (signal: AbortSignal, note: (text: string) => void) => {
        const holder = await writers.holder(cwd);
        if (!holder) return;
        note(`Waiting for ${holder.label} to finish in this folder.\n`);
        (await writers.acquire(cwd, { label: "Your command", threadId: thread.id }, { signal }))();
      }
    };
  };
}
