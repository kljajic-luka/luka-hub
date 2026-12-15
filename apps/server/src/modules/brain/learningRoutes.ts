import fsSync from "node:fs";
import { MAX_ACTIVE_LESSONS, MAX_ACTIVE_LESSON_TOKENS } from "../../autoRun/lessonGovernance.js";
import type { HubDatabase, ReviewItemStatus } from "../../db.js";
import { approveReviewItem, evaluateReviewItemCandidate, graduateReviewItem } from "../../distill.js";
import type { AppHono } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import { resolveWorkspaceRoles } from "../../workspaceMap.js";
import type { ResolveWorkspaceContext } from "./contextRoutes.js";
import type { createBrainJournal } from "./memory.js";

export type ThreadWriter = <T>(threadId: string | null | undefined, label: string, fn: () => Promise<T>) => Promise<T>;

interface ReviewQueueDeps {
  db: HubDatabase;
  resolveWorkspaceContext: ResolveWorkspaceContext;
}

export function registerReviewItemRoutes(app: AppHono, { db, resolveWorkspaceContext }: ReviewQueueDeps): void {
  app.get("/api/review-items", (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const statusParam = c.req.query("status");
    const status: ReviewItemStatus | "all" =
      statusParam === "all" || statusParam === "approved" || statusParam === "dropped"
        ? statusParam
        : "pending";
    const items = db.listReviewItems({ workspaceId, threadId, status });
    return c.json({ workspaceId: workspaceId ?? null, items });
  });

  app.post("/api/review-items", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      threadId?: string | null;
      kind?: string;
      origin?: string;
      title?: string;
      payload?: Record<string, unknown>;
      proposedBy?: string | null;
    }>(c);
    if (body.kind !== "decision" && body.kind !== "idea" && body.kind !== "lesson") {
      throw new HttpError(400, "kind must be 'decision', 'idea', or 'lesson'");
    }
    if (!body.title?.trim() || !body.payload || typeof body.payload !== "object") {
      throw new HttpError(400, "title and payload are required");
    }
    const { workspace } = resolveWorkspaceContext(body.workspaceId);
    const origin = body.origin === "after_turn" ? "after_turn" : "distill";
    const item = db.addReviewItem({
      workspaceId: workspace.id,
      threadId: body.threadId ?? null,
      kind: body.kind,
      origin,
      title: body.title.trim(),
      payload: body.payload,
      proposedBy: body.proposedBy ?? null
    });
    return c.json({ item }, 201);
  });
}

export function registerLearningRoutes(
  app: AppHono,
  { db, resolveWorkspaceContext, journaled, threadWriter }: ReviewQueueDeps & {
    journaled: ReturnType<typeof createBrainJournal>["journaled"];
    threadWriter: ThreadWriter;
  }
): void {
  app.post("/api/review-items/:id/approve", async (c) => {
    const itemId = c.req.param("id");
    const existing = db.getReviewItem(itemId);
    if (!existing) {
      throw new HttpError(404, `Unknown review item: ${itemId}`);
    }
    const body = await readJsonBody<{
      title?: string;
      payload?: Record<string, unknown>;
    }>(c).catch(() => ({}));
    const { workspace, store } = resolveWorkspaceContext(existing.workspaceId);
    const result = await threadWriter(existing.threadId, "Saving a lesson", () => journaled(store, workspace.id, "review", existing.threadId ?? null, () => approveReviewItem({
      db,
      store,
      workspace,
      itemId,
      edits: body
    })));
    return c.json(result);
  });

  app.post("/api/review-items/:id/drop", (c) => {
    const itemId = c.req.param("id");
    const existing = db.getReviewItem(itemId);
    if (!existing) {
      throw new HttpError(404, `Unknown review item: ${itemId}`);
    }
    if (existing.status !== "pending") {
      throw new HttpError(409, `Review item ${itemId} is already ${existing.status}`);
    }
    const item = db.updateReviewItem(itemId, {
      status: "dropped",
      resolvedAt: new Date().toISOString()
    });
    return c.json({ item });
  });

  app.post("/api/review-items/:id/graduate", async (c) => {
    const itemId = c.req.param("id");
    const existing = db.getReviewItem(itemId);
    if (!existing) {
      throw new HttpError(404, `Unknown review item: ${itemId}`);
    }
    const body = await readJsonBody<{ target?: "agents-rule" | "verify-check" }>(c).catch(() => ({
      target: undefined
    }));
    const { workspace, store } = resolveWorkspaceContext(existing.workspaceId);
    const result = await threadWriter(existing.threadId, "Saving a rule", () => journaled(store, workspace.id, "review", existing.threadId ?? null, () => graduateReviewItem({
      db,
      store,
      workspace,
      itemId,
      target: body.target === "verify-check" ? "verify-check" : "agents-rule"
    })));
    return c.json(result);
  });

  app.post("/api/review-items/:id/evaluate", async (c) => {
    const itemId = c.req.param("id");
    const body = await readJsonBody<{
      title?: string;
      payload?: Record<string, unknown>;
    }>(c).catch(() => ({}));
    return c.json(evaluateReviewItemCandidate({ db, itemId, edits: body }));
  });

  app.get("/api/lessons/versions", (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const { workspace } = resolveWorkspaceContext(workspaceId);
    return c.json({
      workspaceId: workspace.id,
      maxRules: MAX_ACTIVE_LESSONS,
      maxTokens: MAX_ACTIVE_LESSON_TOKENS,
      active: db.lessonGovernance.listActive(workspace.id),
      versions: db.lessonGovernance.listVersions(workspace.id),
      evalCases: db.lessonGovernance.collectFrozenCases(workspace.id)
    });
  });

  app.post("/api/lessons/eval-cases", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      caseId?: string;
      kind?: "regression" | "control";
      journey?: string;
      findingId?: number;
      runId?: string;
      title?: string;
      symptom?: string;
      proofReceiptRef?: string;
      expectedSignals?: string[];
      mustPreserveTokens?: string[];
      protectedJourneys?: string[];
    }>(c);
    if (body.kind !== "regression" && body.kind !== "control") {
      throw new HttpError(400, "kind must be 'regression' or 'control'");
    }
    if (!body.title?.trim() || !body.symptom?.trim()) {
      throw new HttpError(400, "title and symptom are required");
    }
    const { workspace } = resolveWorkspaceContext(body.workspaceId);
    const evalCase = db.lessonGovernance.addEvalCase({
      workspaceId: workspace.id,
      caseId: body.caseId,
      kind: body.kind,
      journey: body.journey?.trim() || "global",
      findingId: typeof body.findingId === "number" ? body.findingId : undefined,
      runId: body.runId,
      title: body.title.trim(),
      symptom: body.symptom.trim(),
      proofReceiptRef: body.proofReceiptRef ?? null,
      expectedSignals: Array.isArray(body.expectedSignals) ? body.expectedSignals : [],
      mustPreserveTokens: Array.isArray(body.mustPreserveTokens) ? body.mustPreserveTokens : [],
      protectedJourneys: Array.isArray(body.protectedJourneys) ? body.protectedJourneys : []
    });
    return c.json({ evalCase }, 201);
  });

  app.post("/api/lessons/versions/:id/rollback", async (c) => {
    const versionId = c.req.param("id");
    const existing = db.lessonGovernance.getVersion(versionId);
    if (!existing) {
      throw new HttpError(404, `Unknown lesson version: ${versionId}`);
    }
    const body = await readJsonBody<{ reason?: string }>(c).catch(() => ({ reason: undefined }));
    const { workspace } = resolveWorkspaceContext(existing.workspaceId);
    const { roles } = resolveWorkspaceRoles(workspace);
    const reviewItem = existing.reviewItemId ? db.getReviewItem(existing.reviewItemId) : null;
    const thread = reviewItem?.threadId ? db.getThread(reviewItem.threadId) : null;
    const worktreePath =
      thread?.worktreePath && fsSync.existsSync(thread.worktreePath) ? thread.worktreePath : null;
    try {
      const result = await db.lessonGovernance.rollbackVersion({
        workspaceId: workspace.id,
        versionId,
        reason: body.reason,
        worktreePath,
        lessonsRelPath: roles.lessons
      });
      return c.json({
        workspaceId: workspace.id,
        ...result,
        versions: db.lessonGovernance.listVersions(workspace.id)
      });
    } catch (err) {
      throw new HttpError(409, err instanceof Error ? err.message : String(err));
    }
  });

  app.get("/api/learning/metrics", (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    return c.json({
      workspaceId: workspaceId ?? null,
      metrics: db.getLearningMetrics(workspaceId)
    });
  });
}
