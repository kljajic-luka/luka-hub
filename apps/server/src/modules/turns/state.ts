import fs from "node:fs/promises";
import path from "node:path";
import type { LayeredContextStore} from "@luka-ai-hub/core";
import { parseStateMarkdown, STATE_ITEMS_DIR } from "@luka-ai-hub/core";
import type { WorkspaceRecord } from "../../db.js";
import { commitLocalFileIfClean } from "../../git.js";
import { applyKickoffPlanToState, parseKickoffReply, resolveQuestionsInState } from "../../projects.js";
import { resolveRolePath, resolveWorkspaceRoles } from "../../workspaceMap.js";
import type { TurnEngine } from "./types.js";

/** A kickoff plan and answered questions written back into the repository's STATE.md. */
export function createTurnState(t: TurnEngine): Pick<TurnEngine, "syncKickoffStateFromReply" | "syncResolvedQuestionsToState"> {
  const { deps, writers } = t;
  async function persistWorkspaceState(opts: {
    workspace: WorkspaceRecord;
    store: LayeredContextStore;
    nextState: string;
    commitMessage: string;
    worktreePath?: string | null;
  }): Promise<string> {
    if (await opts.store.projectStore?.hasGeneratedState()) {
      await opts.store.writeState(parseStateMarkdown(opts.nextState));
      return STATE_ITEMS_DIR;
    }
    const { roles } = resolveWorkspaceRoles(opts.workspace);
    const stateRel = roles.state || "STATE.md";
    const statePath = resolveRolePath(opts.workspace.path, stateRel, "state");
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, opts.nextState, "utf8");
    await fs.rename(tmpPath, statePath);
    await commitLocalFileIfClean({
      repoPath: opts.workspace.path,
      relPath: stateRel,
      commitMessage: opts.commitMessage,
      worktreePath: opts.worktreePath,
      personalGitName: deps.personalGitName,
      personalGitEmail: deps.personalGitEmail,
      inWorktree: (dir, fn) => writers.run(dir, { label: "Updating STATE.md" }, fn)
    });
    return stateRel;
  }

  /** Writes the plan into the project's state. Returns where it landed, or null when it did not. */
  async function syncKickoffStateFromReply(opts: Parameters<TurnEngine["syncKickoffStateFromReply"]>[0]) {
    if (opts.workspace.kind !== "repo" || !opts.thread?.title.startsWith("Kickoff:") || !opts.cleanedText.trim()) {
      return null;
    }
    try {
      const currentState = await opts.store.readState();
      const plan = opts.precomputedPlan ?? parseKickoffReply(opts.cleanedText, opts.questions);
      const nextState = applyKickoffPlanToState(currentState, plan);
      if (!nextState) return null;
      return await persistWorkspaceState({
        workspace: opts.workspace,
        store: opts.store,
        nextState,
        commitMessage: "chore: record kickoff plan in STATE.md",
        worktreePath: opts.thread.worktreePath
      });
    } catch {
      // Never fail a completed turn because post-turn STATE sync hit a filesystem/git snag.
      return null;
    }
  }

  async function syncResolvedQuestionsToState(opts: Parameters<TurnEngine["syncResolvedQuestionsToState"]>[0]) {
    if (opts.workspace.kind !== "repo" || opts.questions.length === 0) return;
    const resolved = opts.questions.flatMap((q) => {
      const val = opts.answers[q.id];
      const answer = Array.isArray(val) ? val.join(", ").trim() : typeof val === "string" ? val.trim() : "";
      return answer ? [{ question: q.question, answer }] : [];
    });
    if (resolved.length === 0) return;
    try {
      const currentState = await opts.store.readState();
      const nextState = resolveQuestionsInState(currentState, resolved);
      if (!nextState) return;
      await persistWorkspaceState({
        workspace: opts.workspace,
        store: opts.store,
        nextState,
        commitMessage: "chore: record kickoff decisions in STATE.md",
        worktreePath: opts.thread?.worktreePath
      });
    } catch {
      // Best-effort sync; question answers are already persisted in SQLite.
    }
  }
  return { syncKickoffStateFromReply, syncResolvedQuestionsToState };
}
