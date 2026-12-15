import fsSync from "node:fs";
import type { ExecutionMode } from "@luka-ai-hub/core";
import { isAccountAgent } from "../../accounts.js";
import { wantsCodexAhead } from "../../codexAhead.js";
import type { CreateThreadInput, MessageRecord, ThreadRecord, WorkspaceRecord } from "../../db.js";
import { assertPersonalGitIdentity, ensureThreadWorktree, isGitRepoWithHead } from "../../git.js";
import { HttpError, readOptionalString } from "../../infra/http.js";
import { personaModelPick } from "../../personaTurn.js";
import { fallbackThreadTitle } from "../../threadNaming.js";
import type { TurnEngine } from "./types.js";

/** Where and how a turn runs: its thread, folder, mode and the engines it may use (ADR 0070 A8). */
export function createExecution(t: TurnEngine): Pick<TurnEngine, "createExecutionThread" | "resolveExecutionTarget" | "buildAgentRouteHealth" | "claudeOnUsageCredits" | "startCodexAhead" | "shouldInjectBatonHint" | "refuseAutoRunThread" | "resolvePreviewDelivery"> {
  const { deps, db, workspaces, selectionForTurn, resolveWorkspaceContext, defaultMode, adapterMap } = t;
  function createExecutionThread(input: CreateThreadInput) {
    const agent = input.activeAgent ?? "claude";
    const pick = isAccountAgent(agent) ? deps.accounts?.getSelection(agent) : undefined;
    return db.createThread({
      ...input,
      ...(pick?.model ? { modelSelections: { [agent]: { model: pick.model, effort: pick.effort ?? null } } } : {})
    });
  }

  /**
   * Resolves where (cwd) and how (ask/edit) an agent turn runs.
   * Edit mode on a real CLI ALWAYS runs inside the thread's isolated worktree with a
   * verified personal git identity; it is refused otherwise (never the main checkout).
   */
  const resolveExecutionTarget = async (opts: Parameters<TurnEngine["resolveExecutionTarget"]>[0]): Promise<{
    executionMode: ExecutionMode;
    cwd?: string;
    worktreePath?: string;
    worktreeBranch?: string;
    gitIdentity?: { name: string; email: string };
    activeThread: ThreadRecord | null;
  }> => {
    const requested = opts.requestedMode ?? opts.thread?.mode ?? defaultMode;
    if (requested !== "ask" && requested !== "edit") {
      throw new HttpError(400, "mode must be 'ask' or 'edit'");
    }
    const rawMode: ExecutionMode = opts.forceReadOnly ? "ask" : deps.alwaysEdit ? "edit" : requested;

    if (opts.workspace.kind === "scratch") {
      // Scratch (ADR 0048 B4): brainstorming in its own folder, always read-only.
      return { executionMode: "ask", cwd: opts.workspace.path, activeThread: opts.thread };
    }
    if (opts.workspace.kind !== "repo") {
      // Global Brain (Markdown, no worktree). Read-only unless alwaysEdit is on, in which
      // case agents edit the brain in place with the personal git identity.
      if (rawMode === "edit" && !opts.adapterIsStub && deps.personalGitName && deps.personalGitEmail) {
        return {
          executionMode: "edit",
          cwd: workspaces.brainDir,
          gitIdentity: { name: deps.personalGitName, email: deps.personalGitEmail },
          activeThread: opts.thread
        };
      }
      return { executionMode: "ask", cwd: workspaces.brainDir, activeThread: opts.thread };
    }

    if (rawMode === "ask" || opts.adapterIsStub) {
      return { executionMode: "ask", cwd: opts.thread?.worktreePath ?? opts.workspace.path, activeThread: opts.thread };
    }

    let activeThread = opts.thread;
    if (!activeThread && deps.alwaysEdit) {
      // Every edit needs its own worktree, which hangs off a thread: create one.
      const hasPrompt = Boolean(opts.prompt?.trim());
      activeThread = createExecutionThread({
        workspaceId: opts.workspace.id,
        title: hasPrompt ? fallbackThreadTitle(opts.prompt ?? "") : "Quick task",
        activeAgent: opts.workspace.defaultAgent,
        mode: "edit",
        ...(hasPrompt ? { titleSource: "prompt" as const } : {})
      });
    }
    if (!activeThread) {
      throw new HttpError(
        400,
        "Edit mode needs a thread (each thread gets its own isolated git worktree). Create a thread or use Ask mode."
      );
    }
    if (!(await isGitRepoWithHead(opts.workspace.path))) {
      throw new HttpError(
        409,
        "Edit mode needs a git repo with at least one commit so it can create an isolated worktree."
      );
    }
    const gitIdentity = await assertPersonalGitIdentity(opts.workspace.path, {
      name: deps.personalGitName,
      email: deps.personalGitEmail
    });
    const wt = await ensureThreadWorktree({
      repoPath: opts.workspace.path,
      threadId: activeThread.id,
      threadTitle: activeThread.title,
      prompt: opts.prompt,
      preferredBranch: activeThread.branchSource === "manual" ? null : activeThread.suggestedBranch,
      existingWorktreePath: activeThread.worktreePath,
      existingWorktreeBranch: activeThread.worktreeBranch
    });
    if (
      activeThread.worktreePath !== wt.worktreePath ||
      activeThread.worktreeBranch !== wt.worktreeBranch
    ) {
      activeThread =
        db.updateThread(activeThread.id, {
          worktreePath: wt.worktreePath,
          worktreeBranch: wt.worktreeBranch,
          ...(wt.branchSource ? { branchSource: wt.branchSource } : {}),
          ...(activeThread.suggestedBranch ? { suggestedBranch: null } : {})
        }) ?? activeThread;
    }
    return {
      executionMode: "edit",
      cwd: wt.worktreePath,
      worktreePath: wt.worktreePath,
      worktreeBranch: wt.worktreeBranch,
      gitIdentity,
      activeThread
    };
  };

  const buildAgentRouteHealth = (workspaceId: string) => {
    const summary = db.getUsageSummary(workspaceId);
    const nowMs = Date.now();
    const health: Record<string, { cooldownActive?: boolean; lowQuota?: boolean }> = {};
    for (const entry of summary) {
      const cooldownActive = Boolean(
        entry.lastCooldownUntil &&
          Number.isFinite(Date.parse(entry.lastCooldownUntil)) &&
          Date.parse(entry.lastCooldownUntil) > nowMs
      );
      health[entry.agent] = { cooldownActive };
    }
    if (deps.accounts) {
      const claudeLeft = deps.accounts.claudeFiveHourLeft();
      if (claudeLeft && claudeLeft.left <= 0.08) {
        health.claude = { ...health.claude, lowQuota: true };
      }
      const agySnap = deps.accounts.cachedAgyQuota();
      if (agySnap?.groups.some((g) => g.windows.some((w) => w.usedFraction >= 0.92))) {
        health.antigravity = { ...health.antigravity, lowQuota: true };
      }
    }
    return health;
  };

  const claudeOnUsageCredits = () => Boolean(
    process.env.PERSONAL_ANTHROPIC_API_KEY?.trim() || deps.accounts?.claudeQuotaSnapshot()?.usingOverage
  );

  /**
   * Where the next turn of a thread would run, without creating anything: the same answer as
   * `resolveExecutionTarget`, or null when that turn would first have to create the thread's
   * worktree. A wrong guess costs only speed: the adapter compares the real turn's inputs.
   */
  const peekExecutionTarget = async (
    workspace: WorkspaceRecord,
    thread: ThreadRecord
  ): Promise<{ executionMode: ExecutionMode; cwd?: string; gitIdentity?: { name: string; email: string } } | null> => {
    const mode: ExecutionMode = deps.alwaysEdit ? "edit" : thread.mode === "edit" ? "edit" : "ask";
    if (workspace.kind === "scratch") return { executionMode: "ask", cwd: workspace.path };
    if (workspace.kind !== "repo") {
      if (mode === "edit" && deps.personalGitName && deps.personalGitEmail) {
        return { executionMode: "edit", cwd: workspaces.brainDir, gitIdentity: { name: deps.personalGitName, email: deps.personalGitEmail } };
      }
      return { executionMode: "ask", cwd: workspaces.brainDir };
    }
    if (mode === "ask") return { executionMode: "ask", cwd: thread.worktreePath ?? workspace.path };
    if (!thread.worktreePath || !thread.worktreeBranch || !fsSync.existsSync(thread.worktreePath)) return null;
    const gitIdentity = await assertPersonalGitIdentity(workspace.path, { name: deps.personalGitName, email: deps.personalGitEmail });
    return { executionMode: "edit", cwd: thread.worktreePath, gitIdentity };
  };

  /**
   * Codex starts ahead (ADR 0057, slice b2): when a thread's next turn may run on Codex, its
   * child is started now and waits, so the turn skips the spawn and the first sign-in read.
   * Best effort: anything missing or failing here only means the turn starts as before.
   */
  const startCodexAhead = async (threadId: string): Promise<void> => {
    const codex = adapterMap.get("codex");
    if (!codex?.startAhead) return;
    try {
      const thread = db.getThread(threadId);
      if (!thread || !wantsCodexAhead(thread, db.listMessages(threadId))) return;
      const { workspace } = resolveWorkspaceContext(thread.workspaceId);
      const target = await peekExecutionTarget(workspace, thread);
      if (target) codex.startAhead({ threadId, ...target });
    } catch {
      // A turn resolves the same inputs again and reports any problem itself.
    }
  };

  const shouldInjectBatonHint = (
    threadId: string,
    priorMessages: readonly MessageRecord[],
    prompt: string
  ): boolean => {
    if (/@(grok-[a-z0-9_-]+|pm|critic|ops)\b/i.test(prompt)) return true;
    // Only a live loop keeps the baton on. A single session-agent reply sets
    // turnsUsed to 1, and counting that made every later plain message engage it.
    const existing = db.getThreadBatonIfExists(threadId);
    if (
      existing &&
      (existing.turnsUsed > 1 || existing.status === "waiting_grok" || existing.status === "running")
    ) {
      return true;
    }
    return priorMessages.some(
      (m) =>
        m.agent === "grok" ||
        Boolean(m.metadata?.personaId) ||
        Boolean(m.metadata?.grokRequestId) ||
        Boolean(m.metadata?.baton)
    );
  };

  /** Auto-run threads only move through the runner, so its guardrails always apply. */
  const refuseAutoRunThread = (threadId: string | null | undefined, what: string) => {
    const thread = threadId ? db.getThread(threadId) : null;
    if (thread?.autoRunId) {
      throw new HttpError(409, `This is an auto-run thread, so ${what} goes through the runner (ADR 0027). Use Steer, Stop or Discard in the supervisor.`);
    }
  };

  /** What a send would deliver to its engine, for the attachment preview (ADR 0064). */
  const resolvePreviewDelivery: TurnEngine["resolvePreviewDelivery"] = async ({
    workspace, store, thread, promptText, agent, persona, skipMentions, requestedMode, secretApprovals
  }) => {
    const resolved = await t.resolveTurnAgentRoute({
      workspace, store, thread, promptText, agent, persona, skipMentions
    });
    const personaEngine = resolved.personaTarget?.engine;
    const localPersonaEngine = personaEngine && personaEngine !== "grok" ? personaEngine : null;
    const adapter = isAccountAgent(resolved.engine) ? adapterMap.get(resolved.engine) : undefined;
    const executionMode = t.resolveTurnExecutionMode({
      workspace,
      thread,
      requestedMode: readOptionalString(requestedMode, "mode"),
      adapterIsStub: Boolean(adapter?.stub),
      forceReadOnly: Boolean(localPersonaEngine)
    });
    const modelOverride = localPersonaEngine
      ? personaModelPick(localPersonaEngine).model ??
        selectionForTurn(thread, localPersonaEngine)?.model
      : undefined;
    const picturePolicy = await t.resolvePictureDeliveryPolicy({
      engine: resolved.engine,
      executionMode,
      thread,
      modelOverride,
      secretApprovals,
      isPreview: true
    });
    return { engine: resolved.engine, picturePolicy };
  };
  return { createExecutionThread, resolveExecutionTarget, buildAgentRouteHealth, claudeOnUsageCredits,
  startCodexAhead, shouldInjectBatonHint, refuseAutoRunThread, resolvePreviewDelivery };
}
