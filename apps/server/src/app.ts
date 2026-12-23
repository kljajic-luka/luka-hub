import type { AppServerDeps } from "./appServerDeps.js";
import { AttachmentStorageError } from "./attachments/storage.js";
import { CaptureHttpError } from "./capture.js";
import { QuestionConflict } from "./db.js";
import { GitError } from "./git.js";
import { createManagedHttpServer, registerCoreHttpMiddleware, registerFallbackRoutes, registerHttpErrorHandler } from "./infra/http.js";
import { startRetroScheduler } from "./retro.js";
import { BOOT_ID } from "./selfUpdate.js";
import { RolePathError } from "./workspaceMap.js";
import { WorkspaceSecurityError } from "./workspaces.js";
import { WriterBusy } from "./writers.js";
import { registerAccountRoutes } from "./modules/accounts/index.js";
import { registerAttachmentRoutes, registerOutputRoutes } from "./modules/attachments/index.js";
import { registerAutoRunRoutes, registerFindingRoutes } from "./modules/autoRun/index.js";
import { createBrainModule } from "./modules/brain/index.js";
import { createChangesModule } from "./modules/changes/index.js";
import { commandTargets, registerCommandRoutes } from "./modules/commands/index.js";
import { createCompanyServices, registerCompanyRoutes } from "./modules/company/index.js";
import { registerCraftRoutes } from "./modules/craft/index.js";
import { registerHandoffBriefRoutes, registerHandoffRoute } from "./modules/handoff/index.js";
import { createHomeActionDeps, registerHomeActionRoutes } from "./modules/homeActions/index.js";
import { createHubServices } from "./modules/hub/index.js";
import { registerNeedsYouRoutes, registerNotificationRoutes, startStallWatch } from "./modules/notifications/index.js";
import { registerProofRoutes } from "./modules/proof/index.js";
import { registerPrRoutes, registerRepoGuardRoute, registerWorkspaceRoutes } from "./modules/repos/index.js";
import { registerResearchRoutes } from "./modules/research/index.js";
import {
  registerBtwRoute, registerChatRoute, registerChatStreamRoute, registerGrokPackRoutes, registerGrokReplyRoutes,
  registerPlanRoutes, registerRoutingRoute, registerRunRoutes, registerUsageRoutes
} from "./modules/runs/index.js";
import { registerSottoRoutes } from "./modules/sotto/index.js";
import { registerTelemetryRoutes } from "./modules/telemetry/index.js";
import {
  registerAnswerRoute, registerFollowUpRoutes, registerQuotaWallRoutes, registerRetroRoutes, registerSayBackRoutes,
  registerThreadEditRoutes, registerThreadRoutes, registerThreadSessionRoutes, registerThreadStateRoutes
} from "./modules/threads/index.js";
import { registerTidyRoutes } from "./modules/tidy/index.js";
import { createTurnEngine } from "./modules/turns/index.js";
import { createUpdater, registerUpdateRoutes } from "./modules/updates/index.js";
import { registerWatchRoutes } from "./modules/watch/index.js";
import { createWorktreeModule } from "./modules/worktrees/index.js";

export type { AppServerDeps } from "./appServerDeps.js";

/**
 * The hub's composition root (ADR 0070 A8): services, the turn engine, then every route group
 * in the order the inline server registered them, since Hono matches in that order.
 */
export function createAppServer(deps: AppServerDeps) {
  const hub = createHubServices(deps);
  const { db, runs, routeInfra, autoRun, notifications, resolveWorkspaceContext, workspaces, adapterMap } = hub;
  const { app, heartbeatMs } = routeInfra;
  const brain = createBrainModule(routeInfra, {
    db, adapterMap, brainDir: workspaces.brainDir, brainReview: hub.brainReview, brainDelivery: deps.brainDelivery,
    grokBotAdapter: deps.grokBotAdapter, personalGitName: deps.personalGitName, personalGitEmail: deps.personalGitEmail,
    resolveWorkspaceContext, threadWriter: hub.threadWriter
  });
  registerCoreHttpMiddleware(routeInfra, {
    ...deps,
    allowLocalFixture: deps.hubToken === undefined, pingDb: () => db.ping(), bootId: BOOT_ID,
    getCommit: () => updater?.runningCommit
  });
  const t = createTurnEngine(hub);
  t.homeActionDeps = createHomeActionDeps({ ...hub, app, refuseAutoRunThread: t.refuseAutoRunThread });

  registerRoutingRoute(routeInfra, t);
  registerChatRoute(routeInfra, t);
  registerChatStreamRoute(routeInfra, t);
  registerRepoGuardRoute(routeInfra, db, deps.repoGuard);
  // What waits on Luka, oldest first, for the Mac Dock badge and menu bar (ADR 0048 B2/B3).
  registerNeedsYouRoutes(routeInfra, { db, adapters: deps.adapters, brainDelivery: deps.brainDelivery });
  registerHomeActionRoutes(app, t.homeActionDeps);
  registerRunRoutes(routeInfra, t);
  registerFollowUpRoutes(routeInfra, t);
  registerBtwRoute(routeInfra, t);
  registerTidyRoutes(routeInfra, t);
  registerHandoffRoute(routeInfra, t);
  registerPlanRoutes(routeInfra, t);
  brain.registerPersonaRoutes();
  registerGrokPackRoutes(routeInfra, t);
  registerResearchRoutes(routeInfra, t);
  registerGrokReplyRoutes(routeInfra, t);
  registerAnswerRoute(routeInfra, t);
  brain.registerContextRoutes();
  t.runRetroForThread = registerSayBackRoutes(routeInfra, t).runRetroForThread;
  brain.registerDigestRoutes();
  registerRetroRoutes(routeInfra, t);
  const stopRetroScheduler = deps.retroScheduler
    ? startRetroScheduler({
        db, hasActiveRun: (threadId) => Boolean(runs.activeForThread(threadId)), run: (thread) => t.runRetroForThread(thread, "idle"),
        ...(typeof deps.retroScheduler === "object" ? deps.retroScheduler : {}), logWarn: (msg) => console.warn(msg)
      })
    : undefined;
  brain.registerLearningRoutes({ runs, createExecutionThread: t.createExecutionThread, prRunner: deps.prRunner });
  registerOutputRoutes(routeInfra, db, hub.runFiles);
  hub.voice.registerRoutes(routeInfra);
  registerSottoRoutes(routeInfra, { enabled: Boolean(deps.sottoRelay) });
  // Subscription accounts: 5-hour / weekly usage and model + thinking pickers.
  registerAccountRoutes(routeInfra, {
    selections: hub.accountSelections, connection: deps.connection, onConnectionChanged: () => autoRun?.changed(true)
  });
  brain.registerCaptureRoute();
  registerWorkspaceRoutes(routeInfra, { ...hub, createExecutionThread: t.createExecutionThread, personalGitName: deps.personalGitName, personalGitEmail: deps.personalGitEmail });
  registerThreadRoutes(routeInfra, t);
  registerQuotaWallRoutes(routeInfra, t);
  registerThreadStateRoutes(routeInfra, t);
  registerCraftRoutes(routeInfra, { db, autoRun, craftLabSave: deps.craftLabSave });
  registerThreadEditRoutes(routeInfra, t);
  registerHandoffBriefRoutes(routeInfra, t);
  registerThreadSessionRoutes(routeInfra, t);
  registerUsageRoutes(routeInfra, t);
  const worktreeRoutes = createWorktreeModule(routeInfra, {
    ...hub, refuseAutoRunThread: t.refuseAutoRunThread, personalGitName: deps.personalGitName, personalGitEmail: deps.personalGitEmail
  });
  const changesRoutes = createChangesModule(routeInfra, { ...hub, checkout: worktreeRoutes.checkout });
  worktreeRoutes.registerGitMiddleware();
  changesRoutes.registerChangesRoutes();
  worktreeRoutes.registerWorktreeRoutes();
  changesRoutes.registerHunkRoutes();
  worktreeRoutes.registerWorktreeFinishRoutes();
  registerPrRoutes(routeInfra, { resolveRepoGitDir: worktreeRoutes.checkout.resolveRepoGitDir, gitAction: worktreeRoutes.checkout.gitAction, notifications, prRunner: deps.prRunner });
  registerNotificationRoutes(routeInfra, notifications);
  brain.registerSyncRoutes();
  registerTelemetryRoutes(routeInfra, { ...hub, grokDropPoller: t.grokDropPoller, accounts: deps.accounts });
  registerWatchRoutes(app, deps.watch);
  const { builder, company, routes: companyRoutes } = createCompanyServices(deps, db, () => Boolean(updater?.isUpdating()));
  registerCompanyRoutes(app, companyRoutes);
  registerAutoRunRoutes(app, autoRun, { heartbeatMs });
  registerCommandRoutes(app, hub.commands, commandTargets({ ...hub, refuseAutoRunThread: t.refuseAutoRunThread }));
  registerProofRoutes(routeInfra, hub);
  registerFindingRoutes(app, db, autoRun, undefined, { nameJob: (id, note) => void hub.jobNamer.name(id, note) });
  const updater = createUpdater(deps, { autoRun, runs, db, sweeps: () => [...(company?.busy() ?? []), ...(builder?.busy() ?? [])] });
  registerUpdateRoutes(app, updater);
  registerAttachmentRoutes(routeInfra, { ...t, config: deps });
  registerFallbackRoutes(app, deps.webDistDir);
  registerHttpErrorHandler(app, {
    structuredErrors: [AttachmentStorageError], statusErrors: [QuestionConflict, CaptureHttpError, GitError, WriterBusy, WorkspaceSecurityError, RolePathError]
  });
  const stopStallWatch = startStallWatch(deps, hub);
  const server = createManagedHttpServer(app, () => { hub.stop(); stopStallWatch(); });

  return {
    app, server, db, workspaces, orchestrator: hub.orchestrator, adapterMap, runs, autoRun, updater, commands: hub.commands, proof: hub.proof,
    company, builder, stopRetroScheduler, grokDropPoller: t.grokDropPoller, researchService: t.researchService,
    resumeAfterReset: t.resumeAfterReset, pictures: hub.pictures, historyRecovery: hub.historyRecovery, cancelHistoryRecovery: hub.cancelHistoryRecovery
  };
}
