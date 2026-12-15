/**
 * Push notification settings, the test push and presence (ADR 0039), and the list of what waits
 * on Luka for the Mac Dock badge and menu bar (ADR 0048 B2/B3).
 */
import type { AgentAdapter } from "@luka-ai-hub/core";
import type { BrainDeliveryService } from "../../brainDelivery.js";
import type { HubDatabase } from "../../db.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import { listNeedsYou } from "../../needsYou.js";
import type { HubNotificationService, NotificationSettingsPatch } from "../../notifications.js";

export interface NeedsYouRouteDeps {
  db: Pick<HubDatabase, "listWorkspaces" | "listThreadQuestionPreviews" | "threadStatus" | "getThread" | "listMessages">;
  adapters: readonly AgentAdapter[];
  brainDelivery?: Pick<BrainDeliveryService, "issues">;
}

export function registerNeedsYouRoutes(infra: Pick<SharedRouteDeps, "app">, deps: NeedsYouRouteDeps): void {
  const { db } = deps;
  const lastAssistantMessage = (threadId: string) =>
    db.listMessages(threadId).findLast((m) => m.role === "assistant") ?? null;

  infra.app.get("/api/needs-you", (c) => {
    const workspaceList = db.listWorkspaces();
    const names = new Map(workspaceList.map((w) => [w.id, w.name]));
    const repos = new Set(workspaceList.filter((w) => w.kind === "repo").map((w) => w.id));
    const questions = new Map(db.listThreadQuestionPreviews().map((q) => [q.threadId, q.question]));
    const items = listNeedsYou({
      statuses: db.threadStatus.list(),
      thread: (id) => db.getThread(id),
      workspaceName: (id) => names.get(id),
      questions,
      lastAssistant: lastAssistantMessage,
      isRepo: (id) => repos.has(id)
    });
    // Hub-wide alarms (the Claude `--bare` alarm, a lost sign-in) count as needing Luka too.
    const alerts = [
      ...deps.adapters.flatMap((a) => (a.guardAlerts?.() ?? []).map((alert) => ({ agent: a.id, ...alert }))),
      // A refused or over-cap brain file (ADR 0042 decision 12) needs Luka too.
      ...(deps.brainDelivery?.issues() ?? []).map((issue) => ({ agent: "brain", since: "", ...issue }))
    ];
    return c.json({ count: items.length + alerts.length, items, alerts });
  });
}

export function registerNotificationRoutes(
  infra: Pick<SharedRouteDeps, "app">,
  notifications: HubNotificationService
): void {
  const { app } = infra;

  app.get("/api/notifications/settings", (c) => {
    return c.json(notifications.getStatus());
  });

  app.put("/api/notifications/settings", async (c) => {
    const patch = await readJsonBody<NotificationSettingsPatch>(c);
    const settings = await notifications.updateSettings(patch);
    return c.json({ ...notifications.getStatus(), settings });
  });

  app.post("/api/notifications/test", async (c) => {
    try {
      await notifications.sendTest();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Test notification failed";
      throw new HttpError(notifications.getStatus().configured ? 502 : 503, msg);
    }
    return c.json({ ok: true });
  });

  app.post("/api/notifications/presence", async (c) => {
    const body = await readJsonBody<{ threadId?: string | null; visible?: boolean }>(c);
    notifications.recordPresence(
      typeof body.threadId === "string" ? body.threadId : null,
      Boolean(body.visible)
    );
    return c.json({ ok: true });
  });
}
