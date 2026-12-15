import type { AgentAdapter, EffortLevel } from "@luka-ai-hub/core";
import type { AppServerDeps } from "../../appServerDeps.js";
import { isAccountAgent } from "../../accounts.js";
import { createJobNamer } from "../../autoRun/jobTitle.js";
import { resolveFastBtwModel, type BtwModelCatalog } from "../../btw.js";
import type { HubDatabase } from "../../db.js";
import { isBranchPublished, renameWorktreeBranch, resolveUniqueBranchName } from "../../git.js";
import { createThreadNamer } from "../../threadNaming.js";
import type { WorkspaceRegistry } from "../../workspaces.js";

/** The cheap fast model that names threads and auto-run jobs (ADR 0065). */
export function createNaming(
  deps: AppServerDeps,
  { db, adapterMap, workspaces, onJobNamed }: {
    db: HubDatabase; adapterMap: ReadonlyMap<string, AgentAdapter>; workspaces: WorkspaceRegistry; onJobNamed: () => void;
  }
) {
  const namingOpts = deps.threadNaming ? (deps.threadNaming === true ? {} : deps.threadNaming) : null;
  /** The cheap fast model that names threads and auto-run jobs; null when naming is off or none is free. */
  const pickNamingModel = async (): Promise<{ adapter: AgentAdapter; model?: string; effort?: EffortLevel } | null> => {
    if (!namingOpts) return null;
    if (namingOpts.adapter) return { adapter: namingOpts.adapter };
    for (const id of ["claude", "antigravity"]) {
      const candidate = adapterMap.get(id);
      if (!candidate || candidate.stub || !(await candidate.available().catch(() => false))) continue;
      if (deps.accounts?.guardHubTurn(candidate.id, "naming").ok === false) continue;
      const catalog: BtwModelCatalog | undefined =
        deps.accounts && isAccountAgent(candidate.id)
          ? await deps.accounts.modelCatalog(candidate.id).catch(() => undefined)
          : undefined;
      const fast = resolveFastBtwModel(candidate.id, catalog);
      return { adapter: candidate, ...(fast.model ? { model: fast.model } : {}), ...(fast.effort ? { effort: fast.effort } : {}) };
    }
    return null;
  };
  const threadNamer = createThreadNamer({
    getThread: (id) => db.getThread(id),
    firstUserPrompt: (threadId) => db.listMessages(threadId).find((m) => m.role === "user")?.content ?? null,
    updateThread: (id, patch) => db.updateThread(id, patch),
    pickModel: pickNamingModel,
    workspaceFor: (thread) => {
      const ws = workspaces.getWorkspace(thread.workspaceId);
      return ws ? { name: ws.name, path: ws.kind === "repo" ? ws.path : workspaces.brainDir, isRepo: ws.kind === "repo" } : null;
    },
    isBranchPublished,
    uniqueBranch: resolveUniqueBranchName,
    renameBranch: async (opts) => {
      const res = await renameWorktreeBranch(opts);
      // The same commits under a new name: a saved session may still resume warm.
      db.handoffs.renameBranch(opts.worktreePath, opts.currentBranch, res.branch);
      return res;
    },
    recordUsage: ({ agent, threadId, model, response, durationMs }) => {
      const thread = db.getThread(threadId);
      db.recordAgentUsage({
        agent,
        workspaceId: thread?.workspaceId ?? null,
        threadId,
        model,
        kind: "thread_name",
        response,
        durationMs
      });
    },
    log: (message) => console.warn(message),
    ...(namingOpts?.timeoutMs ? { timeoutMs: namingOpts.timeoutMs } : {})
  });
  // A job's short title for the card (ADR 0065), written by the same fast model that names threads.
  const jobNamer = createJobNamer({
    pickModel: pickNamingModel,
    save: (id, title) => db.findings.setShortTitle(id, title) !== null,
    cwd: workspaces.brainDir,
    recordUsage: ({ agent, model, response, durationMs }) =>
      db.recordAgentUsage({ agent, workspaceId: null, threadId: null, model, kind: "job_title", response, durationMs }),
    onNamed: onJobNamed,
    log: (message) => console.warn(message),
    ...(namingOpts?.timeoutMs ? { timeoutMs: namingOpts.timeoutMs } : {})
  });
  return { pickNamingModel, threadNamer, jobNamer };
}
