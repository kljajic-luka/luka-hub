import { routePrompt } from "@luka-ai-hub/core";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";
import { startOfLocalDay } from "../../usage/kinds.js";
import { homeOffers } from "../homeActions/index.js";

/** `POST /api/route`: the agent the router would pick for a prompt. */
export function registerRoutingRoute(infra: Pick<SharedRouteDeps, "app" | "orchestrator">, ctx: TurnRouteDeps) {
  const { app, orchestrator } = infra;
  const { buildAgentRouteHealth, resolveWorkspaceContext } = ctx;
  app.post("/api/route", async (c) => {
    const body = await readJsonBody<{ prompt?: string; workspaceId?: string }>(c);
    if (!body.prompt?.trim()) {
      throw new HttpError(400, "prompt is required");
    }
    const { workspace, store } = resolveWorkspaceContext(body.workspaceId);
    const [availableAgents, personas] = await Promise.all([
      orchestrator.getAvailableAgentIds(),
      store.listPersonas()
    ]);
    const decision = routePrompt(body.prompt, {
      availableAgents,
      knownPersonaIds: personas.map((p) => p.id),
      agentHealth: buildAgentRouteHealth(workspace.id)
    });
    return c.json(decision);
  });
}

/** `/api/runs/*`: the activity feed, a run's state, its replay from a cursor and cancel. */
export function registerRunRoutes(infra: Pick<SharedRouteDeps, "app" | "pipeRunToSSE">, ctx: TurnRouteDeps) {
  const { app, pipeRunToSSE } = infra;
  const { db, followUps, homeActionDeps, runs, threadNamer } = ctx;
  app.get("/api/runs/active", (c) => {
    // Auto-run turns are watched in the supervisor (ADR 0027): keeping them out of the
    // activity feed avoids a "finished" notification and sound for every agent turn.
    const autoRunThreads = new Set<string>();
    const isAutoRun = (threadId: string | null | undefined) => {
      if (!threadId) return false;
      if (autoRunThreads.has(threadId)) return true;
      if (db.getThread(threadId)?.autoRunId) {
        autoRunThreads.add(threadId);
        return true;
      }
      return false;
    };
    return c.json({
      runs: runs.listActive().filter((r) => !isAutoRun(r.threadId)),
      needsReplyThreadIds: db.listThreadsAwaitingReply().filter((id) => !isAutoRun(id)),
      needsReply: db.listThreadQuestionPreviews().filter((q) => !isAutoRun(q.threadId)),
      threadStatuses: db.threadStatus.list().filter((s) => !isAutoRun(s.threadId)),
      // Current values, not the namer's snapshot: a later manual rename must win.
      threadNames: threadNamer.recent().flatMap((e) => {
        const t = db.getThread(e.threadId);
        return t ? [{ threadId: t.id, title: t.title, titleSource: t.titleSource ?? null, worktreeBranch: t.worktreeBranch, at: e.at }] : [];
      }),
      unseenUpdates: db.listUnseenUpdates().filter((u) => !isAutoRun(u.threadId)),
      batonThreads: db.listActiveThreadBatons().filter((b) => !isAutoRun(b.threadId)),
      ...(followUps ? { followUps: followUps.list() } : {}),
      home: homeOffers(homeActionDeps),
      pendingReviewItems: db
        .listReviewItems({ status: "pending" })
        .filter((item) => !isAutoRun(item.threadId))
        .map((item) => ({
          id: item.id,
          workspaceId: item.workspaceId,
          threadId: item.threadId,
          kind: item.kind,
          source: item.kind === "lesson" && item.payload.source === "retro" ? "retro" : item.origin,
          title: item.title,
          createdAt: item.createdAt
        }))
    });
  });

  app.get("/api/runs/:id/stream", (c) => {
    const id = c.req.param("id");
    if (!runs.get(id)) {
      throw new HttpError(404, `Unknown or expired run: ${id}`);
    }
    const after = Number.parseInt(c.req.query("after") ?? "0", 10);
    return pipeRunToSSE(c, id, Number.isFinite(after) && after > 0 ? after : 0);
  });

  app.get("/api/runs/:id", (c) => {
    const run = runs.getWithState(c.req.param("id"));
    if (!run) {
      throw new HttpError(404, `Unknown or expired run: ${c.req.param("id")}`);
    }
    return c.json({ run });
  });

  app.post("/api/runs/:id/cancel", async (c) => {
    const id = c.req.param("id");
    const run = runs.get(id);
    if (followUps && run?.threadId && run.status === "running") {
      // Before the run ends, or another device would send what he just paused.
      const body = (await c.req.json().catch(() => null)) as { nextFollowUpId?: unknown } | null;
      if (typeof body?.nextFollowUpId === "string") followUps.moveToFront(body.nextFollowUpId, run.threadId);
      else followUps.pauseThread(run.threadId);
    }
    return c.json({ ok: runs.cancel(id) });
  });
}

/** `/api/usage`: agent usage, and the usage of background work. */
export function registerUsageRoutes(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const { db } = ctx;
  app.get("/api/usage", (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const summary = db.getUsageSummary(workspaceId);
    return c.json({ summary });
  });

  /** The hub's own model calls today (its local day), by engine and kind. */
  app.get("/api/usage/background", (c) => {
    const since = startOfLocalDay(new Date());
    return c.json({ since: since.toISOString(), rows: db.backgroundSpend(since) });
  });
}
