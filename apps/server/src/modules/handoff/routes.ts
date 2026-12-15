import { Orchestrator } from "@luka-ai-hub/core";
import { randomUUID } from "node:crypto";
import { MAX_BOT_TURNS_PER_USER_MESSAGE } from "../../db.js";
import { isHandoffAgent } from "../../handoff/capture.js";
import { estimateHandoffTokens } from "../../handoff/render.js";
import { prepareHandoff, readSentHandoffBrief } from "../../handoff/service.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";
import { isGrokPersonaAgent, resolveGrokAgentInput, resolvePersonaMeta } from "../runs/index.js";

/** `POST /api/handoff`: one agent's output handed to another. */
export function registerHandoffRoute(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const {
    adapterMap, db, defaultAutonomousTurnBudget, deps, editing, refuseAutoRunThread, resolveExecutionTarget,
    resolveWorkspaceContext, runs, selectionForTurn, writerLabel
  } = ctx;
  app.post("/api/handoff", async (c) => {
    const body = await readJsonBody<{
      from?: string;
      to?: string;
      persona?: string;
      output?: string;
      instruction?: string;
      workspaceId?: string;
      threadId?: string;
      mode?: string;
    }>(c);
    if (!body.from || !body.to || !body.output) {
      throw new HttpError(400, "from, to, and output are required");
    }
    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    refuseAutoRunThread(thread?.id, "a hand-off");
    if (thread && !runs.tryReserveThread(thread.id)) {
      throw new HttpError(409, "Another run is already in progress on this thread.");
    }
    try {
      const { workspace, store } = resolveWorkspaceContext(body.workspaceId ?? thread?.workspaceId);
      const personas = await store.listPersonas();
      const { agentInput, explicitPersona } = resolveGrokAgentInput(body.to, body.persona);
      const targetId = agentInput || body.to;
      if (isGrokPersonaAgent(body.from) && targetId === "grok") {
        throw new HttpError(409, "Loop cap: a persona reply cannot trigger another persona.");
      }
      const threadBatonBudget = thread
        ? db.getThreadBaton(thread.id, { turnBudget: defaultAutonomousTurnBudget }).turnBudget
        : MAX_BOT_TURNS_PER_USER_MESSAGE;
      if (thread && db.countBotTurnsSinceLastUserMessage(thread.id).count >= threadBatonBudget) {
        throw new HttpError(
          409,
          `Loop cap: at most ${threadBatonBudget} bot turns are allowed per user message. Send a new message to continue.`
        );
      }
      const personaMeta =
        targetId === "grok"
          ? resolvePersonaMeta(explicitPersona ?? "grok-pm", personas)
          : undefined;
      const adapter = adapterMap.get(targetId);
      if (!adapter) {
        throw new HttpError(404, `Unknown agent: ${targetId}`);
      }
      const target = await resolveExecutionTarget({
        workspace,
        thread,
        requestedMode: body.mode,
        adapterIsStub: adapter.stub,
        prompt: body.instruction
      });

      const scopedOrchestrator = new Orchestrator({
        selectionForAgent: (agent) => selectionForTurn(target.activeThread, agent),
        adapters: deps.adapters,
        contextStore: store
      });
      const { from, output } = body;
      const result = await editing.around({
        workspace, thread: target.activeThread, executionMode: adapter.stub ? "ask" : target.executionMode, cwd: target.cwd,
        runId: `handoff-${randomUUID()}`, label: writerLabel(targetId, target.activeThread)
      }, async (turn) => {
        const out = await scopedOrchestrator.handoff({
        from,
        to: targetId,
        output,
        instruction: body.instruction,
        cwd: target.cwd,
        executionMode: target.executionMode,
        gitIdentity: target.gitIdentity,
        persona: personaMeta,
        workspaceName: workspace.name
      });
        await turn?.end(out.ok ? "completed" : "error");
        return out;
      });
      for (const stepResult of result.results) {
        db.recordAgentUsage({
          agent: stepResult.resolvedAgent,
          workspaceId: workspace.id,
          threadId: thread?.id ?? null,
          kind: "handoff",
          response: stepResult.response
        });
      }
      return c.json(result, result.ok ? 200 : 502);
    } finally {
      if (thread) runs.releaseReservation(thread.id);
    }
  });
}

/** The handoff preview and the brief a turn was sent (ADR 0057). */
export function registerHandoffBriefRoutes(infra: Pick<SharedRouteDeps, "app" | "hubDir">, ctx: TurnRouteDeps) {
  const { app, hubDir } = infra;
  const { claudeOnUsageCredits, db, readHandoffIntent, refuseAutoRunThread, resolveWorkspaceContext } = ctx;
  app.get("/api/threads/:id/handoff-preview", async (c) => {
    const thread = db.getThread(c.req.param("id"));
    if (!thread) throw new HttpError(404, "Unknown thread");
    refuseAutoRunThread(thread.id, "previewing a handoff");
    const to = c.req.query("to");
    if (!isHandoffAgent(to)) throw new HttpError(400, "to must be claude, antigravity or codex");
    const intent = readHandoffIntent(c.req.query("intent"));
    const { workspace } = resolveWorkspaceContext(thread.workspaceId);
    const prepared = await prepareHandoff({
      db, hubDir, thread, cwd: thread.worktreePath ?? workspace.path,
      repoRoot: workspace.kind === "repo" ? workspace.path : undefined,
      toAgent: to, messages: db.listMessages(thread.id), intent,
      onUsageCredits: claudeOnUsageCredits(), preview: true
    });
    return c.json(prepared.payload);
  });

  /** View brief (ADR 0057 decision 3): the brief exactly as that turn's engine received it. */
  app.get("/api/threads/:id/handoffs/:turnSeq", async (c) => {
    const thread = db.getThread(c.req.param("id"));
    if (!thread) throw new HttpError(404, "Unknown thread");
    const turnSeq = Number(c.req.param("turnSeq"));
    if (!Number.isInteger(turnSeq) || turnSeq < 1) throw new HttpError(400, "turnSeq must be a turn number");
    const sent = await readSentHandoffBrief({
      db, hubDir, threadId: thread.id, turnSeq, fellBack: c.req.query("fellBack") === "1"
    });
    if (!sent) throw new HttpError(404, "The brief for this turn is no longer on disk.");
    const { syncMode, decisionReason, intent, provenance, budget } = sent.seam;
    return c.json({
      markdown: sent.markdown, syncMode, decisionReason, intent,
      fromAgent: provenance.fromAgent, toAgent: provenance.toAgent, turnSeq: provenance.turnSeq,
      estimatedTokens: estimateHandoffTokens(sent.markdown), maxTokens: budget.maxTokens
    });
  });
}
