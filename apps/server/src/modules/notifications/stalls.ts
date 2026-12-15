import type { AgentAdapter } from "@luka-ai-hub/core";
import type { AppServerDeps } from "../../appServerDeps.js";
import type { HubDatabase } from "../../db.js";
import type { HubNotificationService } from "../../notifications.js";
import type { RunManager } from "../../runs.js";
import type { WorkspaceRegistry } from "../../workspaces.js";

/** A push when a run has been silent for the stall threshold (ADR 0039); returns the stop. */
export function startStallWatch(
  deps: AppServerDeps,
  { db, runs, workspaces, adapterMap, notifications }: {
    db: HubDatabase; runs: RunManager; workspaces: WorkspaceRegistry; adapterMap: ReadonlyMap<string, AgentAdapter>;
    notifications: HubNotificationService;
  }
): () => void {
  const stallThresholdMs = deps.stallThresholdMs ?? 4 * 60_000;
  const checkStalledRuns = () => {
    for (const check of deps.accounts?.resetChecks ?? []) check.reconcileWake();
    const nowMs = Date.now();
    for (const run of runs.listActive()) {
      if (!run.threadId) continue;
      const thread = db.getThread(run.threadId);
      if (thread?.autoRunId) continue;
      const events = runs.getEvents(run.id);
      const lastTs = events[events.length - 1]?.ts ?? Date.parse(run.startedAt);
      if (Number.isFinite(lastTs) && nowMs - lastTs >= stallThresholdMs) {
        const ws = workspaces.getWorkspace(run.workspaceId);
        const agentLabel = adapterMap.get(run.agent)?.displayName ?? run.agent;
        void notifications.notifyRunStalled({
          runId: run.id,
          threadId: run.threadId,
          threadTitle: thread?.title,
          workspaceName: ws?.name,
          agentName: agentLabel,
          idleMinutes: Math.max(1, Math.round((nowMs - lastTs) / 60_000))
        });
      }
    }
  };
  const stallTimer = setInterval(checkStalledRuns, Math.min(60_000, Math.max(5_000, Math.floor(stallThresholdMs / 2))));
  stallTimer.unref?.();
  return () => clearInterval(stallTimer);
}
