import { resolveQuestionsInState } from "../../projects.js";
import type { Orchestrator } from "@luka-ai-hub/core";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import type { HubDatabase } from "../../db.js";
import { isUsageLimitCode } from "../../handoff/router.js";
import type { AppEnv, AppHono } from "../../infra/context.js";
import type { RunManager } from "../../runs.js";
import type { HomeActionDeps } from "./routes.js";

/** Home's answer and retry, and the menu bar's answer: one owner (Calm 10c, ADR 0048 B3). */
export function createHomeActionDeps({ app, db, runs, orchestrator, resolveWorkspaceContext, refuseAutoRunThread }: {
  app: AppHono; db: HubDatabase; runs: RunManager; orchestrator: Orchestrator;
  resolveWorkspaceContext: (workspaceId?: string) => ResolvedWorkspaceContext; refuseAutoRunThread: HomeActionDeps["refuseAutoRun"];
}): HomeActionDeps {
  return {
    getThread: (id) => db.getThread(id),
    listMessages: (id) => db.listMessages(id),
    getMessage: (id) => db.getMessage(id),
    statuses: () => db.threadStatus.list(),
    statusOf: (id) => db.threadStatus.get(id),
    waitOf: (id) => db.threadStatus.waitOf(id),
    activeRun: (id) => runs.activeForThread(id),
    earlierSend: (id, sendId) => db.getChatSendIdempotency(id, sendId),
    isUsageLimit: isUsageLimitCode,
    isResearchDecision: (id) => Boolean(db.researchRuns.findByDecisionMessageId(id)),
    recordsDecision: async (thread, question) => {
      const { workspace, store } = resolveWorkspaceContext(thread.workspaceId);
      return workspace.kind === "repo" && Boolean(resolveQuestionsInState(await store.readState(), [{ question, answer: "-" }]));
    },
    isRepo: (id) => db.listWorkspaces().some((w) => w.id === id && w.kind === "repo"),
    availableAgents: () => orchestrator.getAvailableAgentIds(),
    refuseAutoRun: refuseAutoRunThread,
    dispatch: (c, payload) => {
      const headers = new Headers(c.req.raw.headers);
      headers.set("content-type", "application/json");
      headers.delete("content-length");
      return Promise.resolve(app.request("/api/chat/stream", { method: "POST", headers, body: JSON.stringify(payload) }, c.env as AppEnv["Bindings"]));
    }
  };
}
