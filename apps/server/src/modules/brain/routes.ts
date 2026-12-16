import { buildRoleCards, type AgentAdapter, type GrokBotAdapter } from "@luka-ai-hub/core";
import type { BrainDeliveryService } from "../../brainDelivery.js";
import { BrainReviewError, type BrainReviewService } from "../../brainReview.js";
import type { HubDatabase } from "../../db.js";
import { getBrainSyncStatus, syncGlobalBrain } from "../../git.js";
import type { AppHono, SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import { registerContextCaptureRoute, registerContextRoutes, type ResolveWorkspaceContext } from "./contextRoutes.js";
import { registerLearningRoutes, registerReviewItemRoutes, type ThreadWriter } from "./learningRoutes.js";
import { registerLessonCheckRoutes, type LessonCheckDeps } from "./lessonCheckRoutes.js";
import { createBrainJournal } from "./memory.js";

interface BrainModuleDeps {
  db: HubDatabase;
  adapterMap: Map<string, AgentAdapter>;
  brainDir: string;
  brainReview: BrainReviewService;
  brainDelivery?: BrainDeliveryService;
  grokBotAdapter?: GrokBotAdapter;
  personalGitName?: string;
  personalGitEmail?: string;
  resolveWorkspaceContext: ResolveWorkspaceContext;
  threadWriter: ThreadWriter;
}

/** The composition root mounts each group at its original place in the HTTP stack. */
export function createBrainModule(
  { app, hubDir, expectedGithubUser }: Pick<SharedRouteDeps, "app" | "hubDir" | "expectedGithubUser">,
  deps: BrainModuleDeps
) {
  const { adapterMap, db, resolveWorkspaceContext, threadWriter } = deps;
  const { memoryJournal, journaled } = createBrainJournal(hubDir);
  return {
    registerPersonaRoutes: () => registerPersonaRoutes(app, deps),
    registerContextRoutes() {
      registerContextRoutes(app, { resolveWorkspaceContext, memoryJournal, journaled });
      registerReviewItemRoutes(app, { db, resolveWorkspaceContext });
    },
    registerDigestRoutes: () => registerDigestRoutes(app, deps),
    registerLearningRoutes(checks: Pick<LessonCheckDeps, "runs" | "createExecutionThread" | "prRunner">) {
      registerLearningRoutes(app, { db, resolveWorkspaceContext, journaled, threadWriter });
      // Lessons become checks (ADR 0072 slice 2): Add this check, its chip, a design kickoff.
      registerLessonCheckRoutes({ app, expectedGithubUser }, { db, resolveWorkspaceContext, threadWriter, ...checks });
    },
    registerCaptureRoute: () => registerContextCaptureRoute(app, { db, resolveWorkspaceContext, journaled, adapterMap }),
    registerSyncRoutes: () => registerBrainSyncRoutes(app, deps, expectedGithubUser)
  };
}

function registerPersonaRoutes(
  app: AppHono,
  deps: Pick<BrainModuleDeps, "resolveWorkspaceContext" | "grokBotAdapter" | "adapterMap">
): void {
  const { adapterMap, resolveWorkspaceContext } = deps;
  /** Role cards (ADR 0041): who can speak, separate from the engine that runs them. */
  app.get("/api/personas", async (c) => {
    const { store } = resolveWorkspaceContext(c.req.query("workspaceId") || undefined);
    const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
    return c.json({
      personas: buildRoleCards(await store.listPersonas()).map(
        ({ content: _content, instructions: _instructions, ...card }) => ({
          ...card,
          webhookConfigured: grok?.hasWebhookForPersona?.(`grok-${card.id}`) ?? false
        })
      )
    });
  });
}

function registerDigestRoutes(
  app: AppHono,
  deps: Pick<BrainModuleDeps, "brainReview" | "brainDelivery">
): void {
  const { brainReview } = deps;
  // The Sunday review: the Weekly Diff Digest on Home and the read-only lint (ADR 0042 8, 10).
  const reviewError = (err: unknown): never => {
    if (err instanceof BrainReviewError) throw new HttpError(err.status, err.message);
    throw err;
  };
  // "Copy Grok-Safe Pack" (ADR 0042 decision 11): the redacted core for a Grok Private Chat.
  app.get("/api/brain/grok-pack", async (c) => {
    const pack = await deps.brainDelivery?.grokSafePack();
    if (!pack) throw new HttpError(404, "No Grok-safe copy yet: the brain has no compiled core.md.");
    if (pack.overCap) {
      throw new HttpError(
        409,
        `The Grok-safe copy is ${pack.tokens} tokens, over the ${pack.maxTokens}-token cap. Trim core.md or mark lines <!-- not-grok -->.`
      );
    }
    return c.json(pack);
  });
  app.get("/api/brain/digest", async (c) => {
    return c.json(await brainReview.view({ force: c.req.query("force") === "1" }));
  });
  app.post("/api/brain/digest/seen", async (c) => {
    const body = await readJsonBody<{ shown?: number }>(c);
    brainReview.markSeen(typeof body.shown === "number" && body.shown >= 0 ? Math.floor(body.shown) : 0);
    return c.json({ ok: true });
  });
  app.post("/api/brain/digest/undo", async (c) => {
    const body = await readJsonBody<{ actionId?: string }>(c);
    if (!body.actionId) throw new HttpError(400, "actionId is required");
    try {
      return c.json(await brainReview.undo(body.actionId));
    } catch (err) {
      return reviewError(err);
    }
  });
  app.post("/api/brain/digest/:id/:action", async (c) => {
    const action = c.req.param("action");
    if (action !== "accept" && action !== "edit" && action !== "drop") throw new HttpError(404, "Unknown digest action");
    const body = await readJsonBody<{ statement?: string }>(c);
    try {
      return c.json(await brainReview.act(c.req.param("id"), action, action === "edit" ? { statement: body.statement } : undefined));
    } catch (err) {
      return reviewError(err);
    }
  });
  app.post("/api/brain/lint", async (c) => {
    try {
      const { report, written } = await brainReview.lint();
      return c.json({ counts: report.counts, findings: report.findings, ...(written ? { written } : {}) });
    } catch (err) {
      return reviewError(err);
    }
  });
}

function registerBrainSyncRoutes(
  app: AppHono,
  deps: Pick<BrainModuleDeps, "brainDir" | "personalGitName" | "personalGitEmail">,
  expectedGithubUser: string
): void {
  app.get("/api/brain/sync", async (c) => {
    const status = await getBrainSyncStatus(deps.brainDir, { expectedGithubUser });
    return c.json({ status });
  });

  app.post("/api/brain/sync", async (c) => {
    const body = await readJsonBody<{
      action?: string;
      commitMessage?: string;
      confirmPush?: boolean;
    }>(c);
    const action = body.action || "sync";
    if (action !== "status" && action !== "pull" && action !== "push" && action !== "sync") {
      throw new HttpError(400, "action must be 'status', 'pull', 'push', or 'sync'");
    }
    const result = await syncGlobalBrain(deps.brainDir, {
      action,
      commitMessage: body.commitMessage,
      confirmPush: Boolean(body.confirmPush),
      expectedGithubUser,
      personalGitName: deps.personalGitName,
      personalGitEmail: deps.personalGitEmail
    });
    return c.json(result);
  });
}
