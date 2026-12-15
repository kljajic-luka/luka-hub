import type { AgentAdapter } from "@luka-ai-hub/core";
import fsSync from "node:fs";
import type { AppServerDeps } from "../../appServerDeps.js";
import { AutoRunService, type AutoRunServiceOptions } from "../../autoRun/service.js";
import type { HubDatabase } from "../../db.js";
import type { EditingTurns } from "../../editingTurns.js";
import { assertPersonalGitIdentity } from "../../git.js";
import type { RunManager } from "../../runs.js";
import type { WorkspaceRegistry } from "../../workspaces.js";

/** The auto-run supervisor (ADR 0027); undefined where this hub runs none. */
export function createAutoRun(
  deps: AppServerDeps,
  { db, runs, editing, adapterMap, workspaces, nameJob }: {
    db: HubDatabase; runs: RunManager; editing: EditingTurns; adapterMap: ReadonlyMap<string, AgentAdapter>;
    workspaces: WorkspaceRegistry; nameJob: NonNullable<AutoRunServiceOptions["nameJob"]>;
  }
) {
  return deps.autoRun
    ? new AutoRunService({
        ...deps.autoRun,
        db,
        runs,
        editing,
        accounts: deps.accounts,
        narratorAdapter: () => adapterMap.get("antigravity"),
        claudeReviewAdapter: () => adapterMap.get("claude"),
        // Old jobs get their short title at hub start, from the same namer as new ones (ADR 0065).
        nameJob,
        resolveGitIdentity: () =>
          assertPersonalGitIdentity(deps.autoRun!.repoDir, { name: deps.personalGitName, email: deps.personalGitEmail }),
        ensureWorkspace: () => {
          try {
            const repo = fsSync.realpathSync(deps.autoRun!.repoDir);
            const found = workspaces.listWorkspaces().find((w) => {
              try {
                return fsSync.realpathSync(w.path) === repo;
              } catch {
                return false;
              }
            });
            const ws = found ?? workspaces.registerWorkspace({ path: repo, name: "Luka Hub" });
            return { id: ws.id, name: ws.name };
          } catch {
            return null;
          }
        }
      })
    : undefined;
}
