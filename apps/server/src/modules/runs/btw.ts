import type { AgentActivityItem, AgentAdapter, AgentResponse } from "@luka-ai-hub/core";
import { isAccountAgent } from "../../accounts.js";
import {
  btwAgentName,
  type BtwModelCatalog,
  type BtwPreset,
  btwPresetQuestion,
  buildBtwModelPrompt,
  buildInstantBtwSummary,
  extractRunActivitySnapshot,
  friendlyBtwError,
  resolveFastBtwModel
} from "../../btw.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";

/** A `/btw` model question is dropped after this long. */
const BTW_MODEL_TIMEOUT_MS = 120_000;

function isValidBtwPreset(value: unknown): value is BtwPreset {
  return value === "doing" || value === "stuck" || value === "summary";
}

/** `POST /api/btw`: a side question that never enters the thread. */
export function registerBtwRoute(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const { adapterMap, db, deps, resolveWorkspaceContext, runs } = ctx;
  app.post("/api/btw", async (c) => {
    const body = await readJsonBody<{
      threadId?: string;
      runId?: string;
      workspaceId?: string;
      agent?: string;
      /** Which agent should answer a model question; defaults to the run's agent. */
      answerAgent?: string;
      preset?: string;
      question?: string;
      activity?: AgentActivityItem[];
      partialText?: string;
      startedAt?: string;
      forceModel?: boolean;
    }>(c);

    const preset = isValidBtwPreset(body.preset) ? body.preset : undefined;
    const question = typeof body.question === "string" ? body.question.trim().slice(0, 2000) : "";
    if (!preset && !question) {
      throw new HttpError(400, "Either preset ('doing' | 'stuck' | 'summary') or question is required");
    }

    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }

    const activeRun =
      (body.runId ? runs.get(body.runId) : undefined) ??
      (thread ? runs.activeForThread(thread.id) : undefined);
    const events = activeRun ? runs.getEvents(activeRun.id) : [];

    const snapshot = extractRunActivitySnapshot({
      run: activeRun,
      events,
      fallbackActivity: Array.isArray(body.activity) ? body.activity : undefined,
      fallbackPartialText: body.partialText,
      fallbackStartedAt: body.startedAt,
      fallbackAgent: body.agent ?? thread?.activeAgent ?? null
    });

    const recentMessages = thread ? db.listMessages(thread.id).slice(-6) : [];
    const fallback = buildInstantBtwSummary(preset ?? "doing", snapshot, recentMessages);

    if (preset && !body.forceModel) {
      return c.json({
        mode: "instant" as const,
        preset,
        status: fallback.verdict,
        answer: fallback.answer,
        card: fallback.card,
        agent: snapshot.agent
      });
    }

    const { workspace } = resolveWorkspaceContext(body.workspaceId ?? thread?.workspaceId);
    const wanted = typeof body.answerAgent === "string" && body.answerAgent ? body.answerAgent : undefined;
    const candidateIds = [
      wanted,
      body.agent,
      snapshot.agent ?? undefined,
      thread?.activeAgent,
      "claude",
      "antigravity"
    ].filter((id): id is string => Boolean(id));

    let chosenAdapter: AgentAdapter | undefined;
    for (const id of [...new Set(candidateIds)]) {
      const candidate = adapterMap.get(id);
      if (candidate && !candidate.stub && (await candidate.available())) {
        chosenAdapter = candidate;
        break;
      }
    }

    const effectiveQuestion = question || btwPresetQuestion(preset ?? "doing");

    if (!chosenAdapter) {
      return c.json({
        mode: "model" as const,
        ...(preset ? { preset } : {}),
        status: "error" as const,
        answer: "",
        error: "No agent is available to answer right now (Claude Code and Antigravity both look offline).",
        card: fallback.card,
        agent: null
      });
    }

    const catalog: BtwModelCatalog | undefined =
      deps.accounts && isAccountAgent(chosenAdapter.id)
        ? await deps.accounts.modelCatalog(chosenAdapter.id).catch(() => undefined)
        : undefined;
    const fast = resolveFastBtwModel(chosenAdapter.id, catalog);
    const prompt = buildBtwModelPrompt({
      question: effectiveQuestion,
      snapshot,
      recentMessages,
      workspaceName: workspace.name
    });

    // Side questions are short: stop after two minutes, or as soon as the browser gives up.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new Error("timed out")), BTW_MODEL_TIMEOUT_MS);
    const onClientGone = () => abort.abort(new Error("cancelled"));
    c.req.raw.signal?.addEventListener("abort", onClientGone, { once: true });
    const startedAt = Date.now();
    let response: AgentResponse;
    try {
      response = await chosenAdapter.send({
        prompt,
        cwd: workspace.path,
        executionMode: "ask",
        workspaceName: workspace.name,
        sideQuestion: true,
        signal: abort.signal,
        ...(fast.model ? { model: fast.model } : {}),
        ...(fast.effort ? { effort: fast.effort } : {})
      });
    } catch (err) {
      response = { agent: chosenAdapter.id, text: "", error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
      c.req.raw.signal?.removeEventListener("abort", onClientGone);
    }
    db.recordAgentUsage({
      agent: chosenAdapter.id,
      workspaceId: workspace.id,
      threadId: thread?.id ?? null,
      model: fast.model ?? null,
      kind: "btw",
      response,
      durationMs: Date.now() - startedAt
    });
    if (response.error && abort.signal.aborted) {
      const reason = abort.signal.reason instanceof Error ? abort.signal.reason.message : "cancelled";
      response = { ...response, error: reason };
    }

    const meta = {
      agent: chosenAdapter.id,
      agentName: btwAgentName(chosenAdapter.id),
      ...(fast.label ? { modelLabel: fast.label } : {}),
      ...(wanted && wanted !== chosenAdapter.id ? { requestedAgent: wanted } : {}),
      durationMs: Date.now() - startedAt
    };
    const text = response.text.trim();
    if (response.error && !text) {
      return c.json({
        mode: "model" as const,
        ...(preset ? { preset } : {}),
        status: "error" as const,
        answer: "",
        error: friendlyBtwError(chosenAdapter.id, response.error),
        errorDetail: response.error.slice(0, 600),
        card: fallback.card,
        ...meta
      });
    }

    return c.json({
      mode: "model" as const,
      ...(preset ? { preset } : {}),
      status: snapshot.hasError ? ("error" as const) : ("active" as const),
      answer: text || "(The agent returned an empty answer.)",
      ...(response.error ? { warning: friendlyBtwError(chosenAdapter.id, response.error) } : {}),
      ...meta
    });
  });
}
