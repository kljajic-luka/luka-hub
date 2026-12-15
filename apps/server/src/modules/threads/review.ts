import { SayBackError } from "../../brainCapture.js";
import type { ThreadRecord } from "../../db.js";
import { distillThread, type InteractiveQuestion } from "../../distill.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import { runSessionRetro } from "../../retro.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";

/** `POST /api/messages/:id/answers`: answers to a question card. */
export function registerAnswerRoute(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const {
    db, onResearchDecisionAnswered, resolveWorkspaceContext, syncResolvedQuestionsToState,
    validateQuestionReply
  } = ctx;
  app.post("/api/messages/:id/answers", async (c) => {
    const id = c.req.param("id");
    const existing = db.getMessage(id);
    if (!existing) {
      throw new HttpError(404, `Unknown message: ${id}`);
    }
    const body = await readJsonBody<{ answers?: Record<string, string | string[]> }>(c);
    if (!body.answers || typeof body.answers !== "object" || Array.isArray(body.answers)) {
      throw new HttpError(400, "answers object is required");
    }
    // Legacy callers can send a single choice as a one-element array.
    const normalized = { ...body.answers };
    const questions = existing.metadata?.questions as InteractiveQuestion[] | undefined;
    if (Array.isArray(questions)) for (const q of questions) {
      const value = normalized[q.id];
      if (!q.multiSelect && Array.isArray(value) && value.length === 1) normalized[q.id] = value[0]!;
    }
    validateQuestionReply(existing.threadId, { messageId: id, answers: normalized });
    const message = db.saveQuestionAnswers(id, existing.threadId, body.answers);
    const msgQuestions = existing.metadata?.questions as InteractiveQuestion[] | undefined;
    if (Array.isArray(msgQuestions) && msgQuestions.length > 0) {
      const thread = db.getThread(existing.threadId);
      if (thread) {
        const { workspace, store } = resolveWorkspaceContext(thread.workspaceId);
        await syncResolvedQuestionsToState({
          workspace,
          store,
          thread,
          questions: msgQuestions,
          answers: body.answers
        });
        await onResearchDecisionAnswered({
          messageId: id,
          workspace,
          thread,
          questions: msgQuestions,
          answers: body.answers
        });
      }
    }
    return c.json({ message });
  });
}

/** Distill, and the end-of-walk Say-Back (ADR 0042). */
export function registerSayBackRoutes(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const { adapterMap, brainCapture, db, deps, resolveWorkspaceContext } = ctx;
  app.post("/api/threads/:id/distill", async (c) => {
    const threadId = c.req.param("id");
    const thread = db.getThread(threadId);
    if (!thread) {
      throw new HttpError(404, `Unknown thread: ${threadId}`);
    }
    const body = await readJsonBody<{ agent?: string }>(c).catch(() => ({ agent: undefined }));
    const { workspace, store } = resolveWorkspaceContext(thread.workspaceId);
    const result = await distillThread({
      db,
      store,
      workspace,
      thread,
      adapterMap,
      requestedAgent: body.agent
    });
    return c.json({
      workspaceId: workspace.id,
      threadId: thread.id,
      ...result
    });
  });

  const runRetroForThread = (thread: ThreadRecord, trigger: "idle" | "manual") => {
    const { workspace, store } = resolveWorkspaceContext(thread.workspaceId);
    return runSessionRetro({
      db,
      store,
      workspace,
      thread,
      adapterMap,
      accounts: deps.accounts,
      trigger,
      logWarn: (msg) => console.warn(msg)
    });
  };

  // End session (ADR 0025): run the retro now on what happened since the last one.
  // End-of-Walk Say-Back (ADR 0042 decision 8): the local model reads the walk, the card
  // shows what it heard, and up to 3 provisional records are filed, each one tap from revert.
  const sayBackError = (err: unknown): never => {
    if (err instanceof SayBackError) throw new HttpError(err.status, err.message);
    throw err;
  };
  app.get("/api/threads/:id/say-back", (c) => {
    const id = c.req.param("id");
    if (!db.getThread(id)) throw new HttpError(404, `Unknown thread: ${id}`);
    const autoAt = brainCapture.autoAt(id);
    return c.json({ card: brainCapture.get(id), ...brainCapture.status(), ...(autoAt ? { autoAt } : {}) });
  });
  app.post("/api/threads/:id/say-back", (c) => {
    try {
      const { card } = brainCapture.start(c.req.param("id"));
      return c.json({ card }, 202);
    } catch (err) {
      return sayBackError(err);
    }
  });
  app.post("/api/threads/:id/say-back/:action", async (c) => {
    const action = c.req.param("action");
    if (action !== "file" && action !== "revert") throw new HttpError(404, "Unknown Say-Back action");
    const body = await readJsonBody<{ key?: string }>(c);
    if (!body.key) throw new HttpError(400, "key is required");
    try {
      const card = action === "file" ? await brainCapture.file(c.req.param("id"), body.key) : await brainCapture.revert(c.req.param("id"), body.key);
      return c.json({ card });
    } catch (err) {
      return sayBackError(err);
    }
  });
  return { runRetroForThread };
}

/** The session retro, run now or read (ADR 0025). */
export function registerRetroRoutes(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const { db, refuseAutoRunThread, runRetroForThread, runs } = ctx;
  app.post("/api/threads/:id/retro", async (c) => {
    const threadId = c.req.param("id");
    const thread = db.getThread(threadId);
    if (!thread) {
      throw new HttpError(404, `Unknown thread: ${threadId}`);
    }
    refuseAutoRunThread(threadId, "running a session retro");
    if (runs.activeForThread(threadId)) {
      throw new HttpError(409, "The agent is still working in this thread. End the session after the run finishes.");
    }
    const result = await runRetroForThread(thread, "manual");
    return c.json({ threadId, ...result });
  });

  app.get("/api/threads/:id/retro", (c) => {
    const threadId = c.req.param("id");
    if (!db.getThread(threadId)) {
      throw new HttpError(404, `Unknown thread: ${threadId}`);
    }
    return c.json({ threadId, retro: db.latestSessionRetro(threadId) });
  });
}
