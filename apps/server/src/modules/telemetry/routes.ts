import type { HubDatabase, UsageStatus } from "../../db.js";
import { formatCooldownLabel } from "@luka-ai-hub/core";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import type { GrokDropPoller } from "../../grokDrop.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import type { PersonalToolsMonitor } from "../../tools.js";
import { resolveContextInjectionMode, rootHasAgentsMd } from "../../workspaceMap.js";

function computeHonestStatusLabel(opts: {
  available: boolean;
  pendingCount?: number;
  lastStatus?: UsageStatus;
  lastCooldownUntil?: string | null;
}): string {
  if (!opts.available) return "Unavailable";
  if ((opts.pendingCount ?? 0) > 0) return "Pending";
  if (opts.lastStatus === "rate_limited") {
    if (opts.lastCooldownUntil) {
      const ts = new Date(opts.lastCooldownUntil);
      if (!Number.isNaN(ts.getTime()) && ts.getTime() > Date.now()) {
        return formatCooldownLabel(opts.lastCooldownUntil);
      }
    }
    return "Rate-limited";
  }
  if (opts.lastStatus === "error") return "Error";
  if (opts.lastStatus === "pending") return "Pending";
  return "Ready";
}

/** Host tools and the honest per-agent telemetry the Usage view reads. */
export function registerTelemetryRoutes(
  { app, listAgentSummaries }: Pick<SharedRouteDeps, "app" | "listAgentSummaries">,
  { db, toolsMonitor, resolveWorkspaceContext, grokDropPoller, accounts }: {
    db: HubDatabase; toolsMonitor: PersonalToolsMonitor; resolveWorkspaceContext: (workspaceId?: string) => ResolvedWorkspaceContext;
    grokDropPoller: GrokDropPoller | undefined;
    /** What the engine's own last account read said (S12), so Health and Usage never disagree. */
    accounts?: { readinessError(agent: string): string | null };
  }
): void {
  app.get("/api/tools", async (c) => {
    const refresh = c.req.query("refresh") === "1" || c.req.query("refresh") === "true";
    const tools = await toolsMonitor.getStatus(refresh);
    return c.json({ tools });
  });

  app.get("/api/telemetry", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const refreshTools = c.req.query("refresh") === "1";
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const hasRootAgentsMd =
      workspace.kind === "repo" ? await rootHasAgentsMd(workspace.path) : false;
    const injectionMode = resolveContextInjectionMode({
      workspaceKind: workspace.kind,
      rootHasAgentsMd: hasRootAgentsMd
    });
    const bundleInjected = injectionMode !== "none";
    const [agentSummaries, usageSummary, bundleMeta, personas, tools] = await Promise.all([
      listAgentSummaries(),
      Promise.resolve(db.getUsageSummary(workspace.id)),
      store.buildContextBundleWithMeta(undefined, {
        mode: injectionMode === "global-only" ? "global-only" : "full"
      }),
      store.listPersonas(),
      toolsMonitor.getStatus(refreshTools)
    ]);

    const usageByAgent = new Map(usageSummary.map((u) => [u.agent, u]));
    const pendingGrokCount = db.countPendingGrokRequests(workspace.id);

    const agents = agentSummaries.map((agent) => {
      const usage = usageByAgent.get(agent.id);
      const pendingCount = agent.id === "grok" ? pendingGrokCount : 0;
      // S12: an installed command is not a ready engine when its own read failed.
      const readinessError = agent.available ? accounts?.readinessError(agent.id) ?? null : null;
      const statusLabel = readinessError ? "Not ready" : computeHonestStatusLabel({
        available: agent.available,
        pendingCount,
        lastStatus: usage?.lastStatus,
        lastCooldownUntil: usage?.lastCooldownUntil
      });
      return {
        ...agent,
        turns: usage?.turns ?? 0,
        rateLimitedCount: usage?.rateLimitedCount ?? 0,
        errorCount: usage?.errorCount ?? 0,
        totalContextChars: usage?.totalContextChars ?? 0,
        totalOutputChars: usage?.totalOutputChars ?? 0,
        lastStatus: usage?.lastStatus ?? "ok",
        lastSignalCode: usage?.lastSignalCode ?? "ok",
        lastCooldownUntil: usage?.lastCooldownUntil ?? null,
        lastHint: usage?.lastHint ?? null,
        suggestedHandoffTo: usage?.suggestedHandoffTo ?? null,
        lastUsedAt: usage?.lastUsedAt ?? null,
        pendingCount,
        statusLabel,
        readinessError
      };
    });

    return c.json({
      workspaceId: workspace.id,
      agents,
      contextBudget: {
        usedChars: bundleInjected ? bundleMeta.usedChars : 0,
        maxChars: bundleMeta.maxChars,
        truncated: bundleInjected ? bundleMeta.truncated : false,
        sources: bundleInjected ? bundleMeta.sources : [],
        injected: bundleInjected,
        injectionMode,
        rootHasAgentsMd: hasRootAgentsMd
      },
      grok: {
        pendingCount: pendingGrokCount,
        drop: grokDropPoller?.status() ?? { configured: false },
        personas: personas.map((p) => ({
          id: p.id,
          handle: p.handle,
          name: p.name,
          role: p.role
        }))
      },
      tools
    });
  });
}
