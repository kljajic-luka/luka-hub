import { isAccountAgent, SelectionError } from "../../accounts.js";
import { compactThreadSession } from "../../compact.js";
import type { ThreadRecord } from "../../db.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";

/** Reset or compact a thread's session, and the capacity switch (ADR 0012, ADR 0013). */
export function registerThreadSessionRoutes(
  { app, hubDir }: Pick<SharedRouteDeps, "app" | "hubDir">,
  { db, deps, refuseAutoRunThread, requireAccounts, resolveWorkspaceContext, runs, saveThreadSelection }: TurnRouteDeps
) {
  /** Runs `work` on a thread no run holds, after the auto-run and unknown-thread refusals. */
  async function onIdleThread<T>(id: string, what: string, busy: string, work: (thread: ThreadRecord) => Promise<T>): Promise<T> {
    refuseAutoRunThread(id, what);
    const existing = db.getThread(id);
    if (!existing) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    if (!runs.tryReserveThread(id)) {
      throw new HttpError(409, busy);
    }
    try {
      return await work(existing);
    } finally {
      runs.releaseReservation(id);
    }
  }

  app.post("/api/threads/:id/reset-session", (c) => {
    const id = c.req.param("id");
    return onIdleThread(id, "resetting its session", "Cannot reset session while a run is active on this thread.", async (existing) => {
      const body = await readJsonBody<{ agent?: string }>(c).catch(() => ({ agent: undefined }));
      const nextSessions = { ...existing.agentSessions };
      const nextAgentContextUsage = { ...existing.agentContextUsage };
      if (body.agent) {
        delete nextSessions[body.agent];
        delete nextAgentContextUsage[body.agent];
      } else {
        for (const k of Object.keys(nextSessions)) delete nextSessions[k];
        for (const k of Object.keys(nextAgentContextUsage)) delete nextAgentContextUsage[k];
      }
      const clearContext = !body.agent || existing.contextUsage?.agent === body.agent;
      const thread = db.withWriteTx(() => {
        db.handoffs.clearCursors(id, body.agent);
        return db.updateThread(id, {
          agentSessions: nextSessions,
          agentContextUsage: nextAgentContextUsage,
          ...(clearContext ? { contextUsage: null } : {}),
          compactedSummary: null,
          compactedAt: null
        });
      });
      return c.json({ thread });
    });
  });

  app.post("/api/threads/:id/compact", (c) =>
    onIdleThread(c.req.param("id"), "compacting it", "Cannot compact session while a run is active on this thread.", async (existing) => {
      const body = await readJsonBody<{ agent?: string }>(c).catch(() => ({ agent: undefined }));
      const { workspace } = resolveWorkspaceContext(existing.workspaceId);
      const result = await compactThreadSession({
        db,
        thread: existing,
        workspace,
        agent: body.agent,
        hubDir,
        agyEnv: () => deps.accounts?.agyTurnEnv() ?? process.env
      });
      return c.json(result);
    })
  );

  /**
   * Smart Capacity Switcher (ADR 0012 + 0013). Never automatic: the UI calls this on Luka's click.
   * - `account` (Antigravity): makes that Google account the one agy turns run on. The thread
   *   keeps its `agy --conversation`; the next turn copies the conversation's files to the new
   *   account and tries to resume, and if agy refuses, reruns fresh with a handoff brief.
   * - Same agent (agy quota-pool hop, or a model/effort change): saves the pick and keeps the
   *   thread's CLI session, so the next turn continues the same `agy --conversation`.
   * - Another agent: moves the thread to the selected agent on the same worktree. Both
   *   engines keep their sessions (ADR 0057 decision 2); the next turn goes through the same
   *   seam as any switch, so it resumes warm with a delta or starts fresh with the brief.
   */
  app.post("/api/threads/:id/switch-capacity", async (c) => {
    const id = c.req.param("id");
    refuseAutoRunThread(id, "switching its account");
    const existing = db.getThread(id);
    if (!existing) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    if (!runs.tryReserveThread(id)) {
      throw new HttpError(409, "Cannot switch capacity while a run is active on this thread.");
    }
    try {
      const body = await readJsonBody<{ targetAgent?: unknown; model?: unknown; effort?: unknown; account?: unknown }>(c);
      const targetAgent = typeof body.targetAgent === "string" ? body.targetAgent.trim() : "";
      if (!targetAgent) throw new HttpError(400, "targetAgent is required");
      if (!isAccountAgent(targetAgent)) {
        throw new HttpError(400, `Capacity switch supports claude, antigravity and codex, not: ${targetAgent}`);
      }
      if (!deps.adapters.some((a) => a.id === targetAgent)) {
        throw new HttpError(400, `Agent is not configured on this hub: ${targetAgent}`);
      }
      const wantsAccount = body.account !== undefined && body.account !== null;
      if (wantsAccount && targetAgent !== "antigravity") {
        throw new HttpError(400, "Only Antigravity has more than one Google account to switch to");
      }
      const accounts = requireAccounts();
      const hasPick = (body.model !== undefined && body.model !== null && body.model !== "") ||
        (body.effort !== undefined && body.effort !== null);
      const fromAgent = existing.activeAgent;

      // Validate and apply the account and the pick first, so a bad choice never costs a compaction.
      let account = null;
      let accountChanged = false;
      try {
        if (wantsAccount) {
          const before = accounts.activeAgySlot();
          account = await accounts.setActiveAgyAccount(body.account);
          accountChanged = before !== accounts.activeAgySlot();
        }
        if (hasPick) {
          account = await saveThreadSelection(id, targetAgent, { model: body.model || undefined, effort: body.effort ?? undefined });
        }
      } catch (err) {
        if (err instanceof SelectionError) throw new HttpError(400, err.message);
        throw err;
      }

      if (fromAgent === targetAgent) {
        if (!hasPick && !wantsAccount) {
          throw new HttpError(400, "Nothing to switch: pass an account, a model or an effort for the current agent");
        }
        return c.json({
          switchType: accountChanged ? ("account_switch" as const) : ("pool_hop" as const),
          fromAgent,
          thread: db.getThread(id)!,
          account,
          summary: null,
          message: null
        });
      }

      const thread = db.updateThread(id, { activeAgent: targetAgent }) ?? existing;
      return c.json({
        switchType: "cross_agent" as const,
        fromAgent,
        thread,
        account: account ?? (targetAgent === "claude" ? await accounts.snapshot(targetAgent).catch(() => null) : null),
        summary: null,
        message: null
      });
    } finally {
      runs.releaseReservation(id);
    }
  });
}
