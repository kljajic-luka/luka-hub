import fs from "node:fs/promises";
import path from "node:path";
import { endSession, StaleDecisionPredecessorError, type AdrInput, type AgentAdapter, type DecisionStatus, type IdeaInput, type SessionSummary } from "@luka-ai-hub/core";
import { handleContextCapture, type CaptureRequestBody, type ResolvedWorkspaceContext } from "../../capture.js";
import type { HubDatabase, WorkspaceRecord } from "../../db.js";
import type { AppHono } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import { MemoryConflictError, memoryJournalView } from "../../memoryJournal.js";
import { isFileRolePath, parseLessonsMarkdown, readRoleFile, resolveWorkspaceRoles, type RoleSourceView } from "../../workspaceMap.js";
import { memoryFilePath, memoryRootsFor, type createBrainJournal } from "./memory.js";

export type ResolveWorkspaceContext = (workspaceId?: string) => ResolvedWorkspaceContext;

interface ContextRouteDeps extends ReturnType<typeof createBrainJournal> {
  resolveWorkspaceContext: ResolveWorkspaceContext;
}

/**
 * Where a workspace's decisions or lessons live: a single Markdown file read from the
 * workspace root, or a folder of records (ADR 0009 store).
 */
async function describeRoleSource(
  workspace: WorkspaceRecord,
  role: "decisions" | "lessons"
): Promise<RoleSourceView> {
  const { roles } = resolveWorkspaceRoles(workspace);
  const rel = roles[role];
  if (workspace.kind === "repo" && isFileRolePath(rel)) {
    return readRoleFile(workspace.path, rel, role);
  }
  return { kind: "dir", role, path: rel };
}

export function registerContextRoutes(
  app: AppHono,
  { resolveWorkspaceContext, memoryJournal, journaled }: ContextRouteDeps
): void {
  app.get("/api/context", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const maxCharsParam = c.req.query("maxChars");
    let maxChars: number | undefined;
    if (maxCharsParam !== undefined) {
      const parsed = Number.parseInt(maxCharsParam, 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new HttpError(400, "maxChars must be a positive integer");
      }
      maxChars = parsed;
    }

    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const [rules, profile, state, ideas, adrs, decisions, lessons, personas, summary, bundleResult] =
      await Promise.all([
        store.readRules(),
        store.readProfile(),
        store.readState(),
        store.listIdeas(),
        store.listAdrs(),
        store.listDecisions({ status: "current" }),
        store.listLessons(),
        store.listPersonas(),
        store.getSummary(),
        store.buildContextBundleWithMeta(maxChars)
      ]);
    return c.json({
      workspaceId: workspace.id,
      workspace,
      rules,
      profile,
      state,
      ideas,
      adrs,
      decisions,
      lessons,
      personas,
      summary,
      bundle: bundleResult.bundle,
      bundleMeta: {
        usedChars: bundleResult.usedChars,
        maxChars: bundleResult.maxChars,
        truncated: bundleResult.truncated,
        sources: bundleResult.sources
      }
    });
  });

  app.get("/api/context/bundle", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const maxCharsParam = c.req.query("maxChars");
    let maxChars: number | undefined;
    if (maxCharsParam !== undefined) {
      const parsed = Number.parseInt(maxCharsParam, 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new HttpError(400, "maxChars must be a positive integer");
      }
      maxChars = parsed;
    }

    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const bundleResult = await store.buildContextBundleWithMeta(maxChars);
    return c.json({
      workspaceId: workspace.id,
      ...bundleResult
    });
  });

  app.get("/api/context/memory-file", async (c) => {
    const { workspace, store } = resolveWorkspaceContext(c.req.query("workspaceId") || undefined);
    const layer = c.req.query("layer") ?? "";
    const relPath = c.req.query("path") ?? "";
    const abs = memoryFilePath(store, layer, relPath);
    let content: string | null = null;
    try {
      content = await fs.readFile(abs, "utf8");
    } catch {
      content = null;
    }
    return c.json({ workspaceId: workspace.id, layer, path: relPath, exists: content !== null, content: content ?? "" });
  });

  app.put("/api/context/memory-file", async (c) => {
    const body = await readJsonBody<{ workspaceId?: string; threadId?: string | null; layer?: string; path?: string; content?: string }>(c);
    if (typeof body.content !== "string") throw new HttpError(400, "content is required");
    const { workspace, store } = resolveWorkspaceContext(body.workspaceId);
    const abs = memoryFilePath(store, body.layer ?? "", body.path ?? "");
    const content = body.content;
    const { entries } = await memoryJournal.around(
      { workspaceId: workspace.id, threadId: body.threadId ?? null, source: "edit", roots: memoryRootsFor(store) },
      async () => {
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, content);
      }
    );
    return c.json({ workspaceId: workspace.id, entry: entries[0] ? memoryJournalView(entries[0]) : null });
  });

  app.get("/api/context/journal", async (c) => {
    const { workspace } = resolveWorkspaceContext(c.req.query("workspaceId") || undefined);
    const entries = await memoryJournal.list({ workspaceId: workspace.id, since: c.req.query("since") ?? null });
    return c.json({ workspaceId: workspace.id, entries });
  });

  app.post("/api/context/journal/:id/undo", async (c) => {
    const id = c.req.param("id");
    const entry = await memoryJournal.get(id);
    if (!entry) throw new HttpError(404, "That change is no longer in the journal.");
    const { store } = resolveWorkspaceContext(entry.workspaceId);
    const roots = memoryRootsFor(store);
    try {
      const undone = await memoryJournal.undo(id, (layer) => roots.find((r) => r.layer === layer)?.dir ?? null);
      return c.json({ entry: memoryJournalView(undone) });
    } catch (err) {
      if (err instanceof MemoryConflictError) throw new HttpError(409, err.message);
      throw err;
    }
  });

  app.post("/api/context/state", async (c) => {
    const body = await readJsonBody<
      Partial<SessionSummary> & { adr?: AdrInput; workspaceId?: string; threadId?: string }
    >(c);
    const workspaceId = body.workspaceId ?? c.req.query("workspaceId") ?? undefined;
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const summary: SessionSummary = {
      done: Array.isArray(body.done) ? body.done : [],
      inFlight: Array.isArray(body.inFlight) ? body.inFlight : [],
      next: Array.isArray(body.next) ? body.next : [],
      openQuestions: Array.isArray(body.openQuestions) ? body.openQuestions : []
    };
    const result = await journaled(store, workspace.id, "state", body.threadId ?? null, () => endSession(store, summary, body.adr));
    return c.json({
      workspaceId: workspace.id,
      ...result,
      summary: await store.getSummary()
    });
  });

  app.post("/api/context/ideas", async (c) => {
    const body = await readJsonBody<Partial<IdeaInput> & { workspaceId?: string }>(c);
    if (!body.title?.trim() || !body.body?.trim()) {
      throw new HttpError(400, "title and body are required");
    }
    const workspaceId = body.workspaceId ?? c.req.query("workspaceId") ?? undefined;
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const created = await journaled(store, workspace.id, "idea", null, () => store.appendIdea({
      agent: body.agent || "user",
      title: body.title!,
      body: body.body!
    }));
    return c.json({ workspaceId: workspace.id, ...created }, 201);
  });

  app.post("/api/context/adr", async (c) => {
    const body = await readJsonBody<Partial<AdrInput> & { workspaceId?: string }>(c);
    if (!body.title?.trim() || !body.context?.trim() || !body.decision?.trim()) {
      throw new HttpError(400, "title, context, and decision are required");
    }
    const workspaceId = body.workspaceId ?? c.req.query("workspaceId") ?? undefined;
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const created = await journaled(store, workspace.id, "adr", null, () => store.addAdr({
      title: body.title!,
      context: body.context!,
      decision: body.decision!,
      consequences: body.consequences || "None noted."
    }));
    return c.json({ workspaceId: workspace.id, ...created }, 201);
  });

  // Decision records (with supersede history) and lessons.

  app.get("/api/decisions", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const statusParam = c.req.query("status");
    const status: DecisionStatus | "all" =
      statusParam === "all" || statusParam === "superseded" ? statusParam : "current";
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const source = await describeRoleSource(workspace, "decisions");
    if (source.kind === "file") {
      // One Markdown file (e.g. ios/DECISIONS.md) is shown as written, not parsed.
      return c.json({ workspaceId: workspace.id, decisions: [], source });
    }
    const [decisions, allDecisions] = await Promise.all([
      store.listDecisions({ status }),
      store.listDecisions({ status: "all" })
    ]);

    const topicCounts = new Map<string, { total: number; superseded: number }>();
    for (const rec of allDecisions) {
      const counts = topicCounts.get(rec.topicSlug) ?? { total: 0, superseded: 0 };
      counts.total += 1;
      if (rec.status === "superseded") counts.superseded += 1;
      topicCounts.set(rec.topicSlug, counts);
    }

    return c.json({
      workspaceId: workspace.id,
      decisions: decisions.map((d) => ({
        ...d,
        historyCount: topicCounts.get(d.topicSlug)?.total ?? 1,
        supersededCount: topicCounts.get(d.topicSlug)?.superseded ?? 0
      })),
      source
    });
  });

  app.get("/api/decisions/history", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const topic = c.req.query("topic")?.trim();
    if (!topic) {
      throw new HttpError(400, "topic query parameter is required");
    }
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const records = await store.getDecisionHistory(topic);
    return c.json({ workspaceId: workspace.id, topic, records });
  });

  app.post("/api/decisions", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      topic?: string;
      decision?: string;
      why?: string;
      supersedes?: string | null;
      changeSummary?: string | null;
      source?: string | null;
    }>(c);
    if (!body.topic?.trim() || !body.decision?.trim()) {
      throw new HttpError(400, "topic and decision are required");
    }
    const { workspace, store } = resolveWorkspaceContext(body.workspaceId);
    const decisionsSource = await describeRoleSource(workspace, "decisions");
    if (decisionsSource.kind === "file") {
      throw new HttpError(
        409,
        `Decisions for ${workspace.name} live in ${decisionsSource.path}; edit that file in the repo.`
      );
    }
    const result = await journaled(store, workspace.id, "decision", null, () => store.addDecision({
      topic: body.topic!,
      decision: body.decision!,
      why: body.why?.trim() || "Recorded in hub.",
      supersedes: body.supersedes ?? null,
      changeSummary: body.changeSummary ?? null,
      source: body.source ?? "luka"
    })).catch((err: unknown) => {
      if (err instanceof StaleDecisionPredecessorError) throw new HttpError(409, err.message);
      throw err;
    });
    return c.json(
      {
        workspaceId: workspace.id,
        ...result,
        summary: await store.getSummary()
      },
      201
    );
  });

  app.get("/api/lessons", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const source = await describeRoleSource(workspace, "lessons");
    if (source.kind === "file") {
      // Lines in the `- YYYY-MM-DD: <mistake> → <rule>` format become entries; the raw
      // Markdown is returned too, for files that don't use the format.
      return c.json({
        workspaceId: workspace.id,
        lessons: parseLessonsMarkdown(source.markdown, source.path),
        source
      });
    }
    const lessons = await store.listLessons();
    return c.json({ workspaceId: workspace.id, lessons, source });
  });

  app.post("/api/lessons", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      title?: string;
      lesson?: string;
      context?: string | null;
      source?: string | null;
    }>(c);
    if (!body.title?.trim() || !body.lesson?.trim()) {
      throw new HttpError(400, "title and lesson are required");
    }
    const { workspace, store } = resolveWorkspaceContext(body.workspaceId);
    const lessonsSource = await describeRoleSource(workspace, "lessons");
    if (lessonsSource.kind === "file") {
      throw new HttpError(
        409,
        `Lessons for ${workspace.name} live in ${lessonsSource.path}; approve a drafted lesson from a thread so it's committed with the work.`
      );
    }
    const record = await journaled(store, workspace.id, "lesson", null, () => store.addLesson({
      title: body.title!,
      lesson: body.lesson!,
      context: body.context ?? null,
      source: body.source ?? "luka"
    }));
    return c.json(
      {
        workspaceId: workspace.id,
        record,
        summary: await store.getSummary()
      },
      201
    );
  });
}

export function registerContextCaptureRoute(
  app: AppHono,
  { db, resolveWorkspaceContext, adapterMap, journaled }: Pick<ContextRouteDeps, "resolveWorkspaceContext" | "journaled"> & {
    db: HubDatabase;
    adapterMap: Map<string, AgentAdapter>;
  }
): void {
  app.post("/api/context/capture", async (c) => {
    const body = await readJsonBody<CaptureRequestBody>(c);
    const capture = resolveWorkspaceContext(body.workspaceId);
    const result = await journaled(capture.store, capture.workspace.id, "capture", body.threadId ?? null, () =>
      handleContextCapture({
        body,
        db,
        resolveWorkspaceContext,
        adapterMap
      })
    );
    return c.json(result.payload, result.status);
  });
}
