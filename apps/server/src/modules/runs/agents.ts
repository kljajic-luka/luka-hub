import { formatGrokPackedPrompt, type GrokBotAdapter, Orchestrator, type Plan } from "@luka-ai-hub/core";
import { randomUUID } from "node:crypto";
import { MAX_BOT_TURNS_PER_USER_MESSAGE } from "../../db.js";
import { buildInteractiveQuestionsHint } from "../../distill.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";
import { resolvePersonaMeta } from "./agentRouting.js";

/** `POST /api/plan` and the Grok persona list. */
export function registerPlanRoutes(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const {
    adapterMap, db, deps, editing, refuseAutoRunThread, resolveExecutionTarget, resolveWorkspaceContext, runs,
    selectionForTurn
  } = ctx;
  app.post("/api/plan", async (c) => {
    const body = await readJsonBody<
      Plan & { workspaceId?: string; threadId?: string; mode?: string }
    >(c);
    if (!Array.isArray(body.steps) || body.steps.length === 0) {
      throw new HttpError(400, "steps array is required");
    }
    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    refuseAutoRunThread(thread?.id, "running a plan");
    if (thread && !runs.tryReserveThread(thread.id)) {
      throw new HttpError(409, "Another run is already in progress on this thread.");
    }
    try {
      const { workspace, store } = resolveWorkspaceContext(body.workspaceId ?? thread?.workspaceId);
      const target = await resolveExecutionTarget({
        workspace,
        thread,
        requestedMode: body.mode,
        adapterIsStub: false
      });
      const scopedOrchestrator = new Orchestrator({
        selectionForAgent: (agent) => selectionForTurn(target.activeThread, agent),
        adapters: deps.adapters,
        contextStore: store
      });
      const result = await editing.around({
        workspace, thread: target.activeThread, executionMode: target.executionMode, cwd: target.cwd,
        runId: `plan-${randomUUID()}`, label: `A plan${target.activeThread ? ` in "${target.activeThread.title}"` : ""}`
      }, async (turn) => {
        const out = await scopedOrchestrator.runPlan(body, {
          cwd: target.cwd,
          executionMode: target.executionMode,
          gitIdentity: target.gitIdentity,
          workspaceName: workspace.name
        });
        await turn?.end(out.ok ? "completed" : "error");
        return out;
      });
      for (const stepResult of result.results) {
        if (!stepResult.response) continue;
        db.recordAgentUsage({
          agent: stepResult.resolvedAgent,
          workspaceId: workspace.id,
          threadId: thread?.id ?? null,
          kind: "plan",
          response: stepResult.response
        });
      }
      return c.json(result, result.ok ? 200 : 502);
    } finally {
      if (thread) runs.releaseReservation(thread.id);
    }
  });

  app.get("/api/agents/grok/personas", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const { store } = resolveWorkspaceContext(workspaceId);
    const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
    const personas = await store.listPersonas();
    return c.json({
      personas: personas.map((p) => ({
        ...p,
        webhookConfigured: grok?.hasWebhookForPersona?.(p.id) ?? false
      }))
    });
  });
}

/** Grok Bot requests that wait for a reply, and the pack sent to it. */
export function registerGrokPackRoutes(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const {
    adapterMap, buildBundleForAgent, db, defaultAutonomousTurnBudget, deps, grokThreadFields,
    resolveWorkspaceContext
  } = ctx;
  app.get("/api/agents/grok/pending", (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const statusParam = c.req.query("status");
    const status =
      statusParam === "all"
        ? undefined
        : statusParam === "replied"
          ? "replied"
          : "pending";
    const requests = db.listGrokRequests({ workspaceId, threadId, status });
    return c.json({ requests });
  });

  app.post("/api/agents/grok/pack", async (c) => {
    const body = await readJsonBody<{
      prompt?: string;
      persona?: string;
      workspaceId?: string;
      threadId?: string;
      includeContext?: boolean;
      createRequest?: boolean;
    }>(c);
    if (!body.prompt?.trim()) {
      throw new HttpError(400, "prompt is required");
    }
    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    const { workspace, store } = resolveWorkspaceContext(body.workspaceId ?? thread?.workspaceId);
    const personas = await store.listPersonas();
    const personaMeta = resolvePersonaMeta(body.persona || "grok-pm", personas)!;
    const bundleResult =
      body.includeContext === false ? undefined : await buildBundleForAgent(store, "grok");
    const packedContext =
      body.includeContext === false
        ? undefined
        : [bundleResult?.bundle, buildInteractiveQuestionsHint()].filter(Boolean).join("\n\n");

    const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
    const threadMessages = thread ? db.listMessages(thread.id) : [];
    const grokThread = thread ? grokThreadFields(thread.id, threadMessages) : undefined;
    if (body.createRequest && grok) {
      const turnBudget = thread ? db.countBotTurnsSinceLastUserMessage(thread.id) : null;
      const threadBatonBudget = thread
        ? db.getThreadBaton(thread.id, { turnBudget: defaultAutonomousTurnBudget }).turnBudget
        : MAX_BOT_TURNS_PER_USER_MESSAGE;
      if (turnBudget && turnBudget.count >= threadBatonBudget) {
        throw new HttpError(
          409,
          `Loop cap: at most ${threadBatonBudget} bot turns are allowed per user message. Send a new message to continue.`
        );
      }
      const response = await grok.send({
        prompt: body.prompt,
        context: packedContext,
        ...grokThread,
        persona: personaMeta,
        workspaceName: workspace.name,
        threadId: thread?.id
      });
      const reqRecord =
        response.conversationId && response.resultPath
          ? db.createGrokRequest({
              id: response.conversationId,
              workspaceId: workspace.id,
              threadId: thread?.id ?? null,
              userMessageId: turnBudget?.userMessageId ?? null,
              personaId: personaMeta.id,
              personaHandle: personaMeta.handle,
              personaRole: personaMeta.role,
              prompt: body.prompt,
              packedPrompt: response.packedPrompt ?? body.prompt,
              resultPath: response.resultPath,
              requestPath: response.requestPath ?? null,
              transcriptMode: response.transcriptMode ?? null,
              webhookTriggered: response.webhookTriggered
            })
          : null;
      return c.json({
        persona: personaMeta,
        packedPrompt: response.packedPrompt,
        request: reqRecord,
        response
      });
    }

    const packedPrompt = formatGrokPackedPrompt({
      prompt: body.prompt,
      context: packedContext,
      ...grokThread,
      persona: personaMeta,
      workspaceName: workspace.name
    });
    return c.json({
      workspaceId: workspace.id,
      persona: personaMeta,
      packedPrompt,
      contextChars: bundleResult?.usedChars ?? 0,
      webhookConfigured: grok?.hasWebhookForPersona?.(personaMeta.id) ?? false
    });
  });
}

/** Grok Bot replies: the hub-drop poll and a pasted reply. */
export function registerGrokReplyRoutes(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const { adapterMap, deps, grokDropPoller, ingestGrokReply } = ctx;
  app.post("/api/agents/grok/poll", async (c) => {
    if (!grokDropPoller) {
      return c.json({ configured: false, polled: false, ingested: 0, skipped: 0, notModified: false });
    }
    const result = await grokDropPoller.pollOnce({ force: true });
    return c.json({ ...result, status: grokDropPoller.status() });
  });

  app.post("/api/agents/grok/reply", async (c) => {
    const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
    if (!grok || typeof grok.submitReply !== "function") {
      throw new HttpError(404, "GrokBotAdapter not registered");
    }
    const body = await readJsonBody<{
      id?: string;
      reply?: string;
      workspaceId?: string;
      threadId?: string;
      personaId?: string;
    }>(c);
    if (!body.id || !body.reply) {
      throw new HttpError(400, "id and reply are required");
    }

    const result = await ingestGrokReply({
      id: body.id,
      reply: body.reply,
      workspaceId: body.workspaceId,
      threadId: body.threadId,
      personaId: body.personaId,
      source: "manual"
    });
    return c.json({
      response: result.response,
      request: result.request,
      message: result.message
    });
  });
}
