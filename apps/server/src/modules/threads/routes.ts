import { isPlaceholderText } from "../../branchName.js";
import type { CreateThreadInput, RunOutputRecord, ThreadMode } from "../../db.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { threadCreateReply } from "../../infra/db/createReservations.js";
import { HttpError, readJsonBody, readOptionalString } from "../../infra/http.js";
import { markMissingOutputs } from "../../outputs.js";
import { fallbackThreadTitle } from "../../threadNaming.js";
import { registerMessageSearchRoute } from "./search.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";

/** List, create and open threads. */
export function registerThreadRoutes(
  { app, hubDir }: Pick<SharedRouteDeps, "app" | "hubDir">,
  {
    adapterMap, createExecutionThread, db, defaultAutonomousTurnBudget, deps, readPersonaEngine, runFiles, runs,
    startCodexAhead, workspaces
  }: TurnRouteDeps
) {
  registerMessageSearchRoute(app, db);
  app.get("/api/threads", (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threads = db.listThreads(workspaceId);
    return c.json({ threads });
  });

  app.post("/api/threads", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      title?: string;
      titlePrompt?: string;
      activeAgent?: string;
      mode?: string;
      /** "prompt": the title is the placeholder cut from the first prompt (ADR 0038). */
      titleSource?: string;
      personaEngine?: string | null;
      clientCreateId?: unknown;
    }>(c);
    const workspaceId = body.workspaceId || "global";
    const workspace = workspaces.getWorkspace(workspaceId);
    if (!workspace) {
      throw new HttpError(404, `Unknown workspace: ${workspaceId}`);
    }
    const mode = (deps.alwaysEdit ? "edit" : (body.mode ?? "ask")) as ThreadMode;
    if (mode !== "ask" && mode !== "edit") {
      throw new HttpError(400, "mode must be 'ask' or 'edit'");
    }
    const explicitTitle = body.title?.trim();
    const titlePrompt = readOptionalString(body.titlePrompt, "titlePrompt");
    const promptTitle = !explicitTitle && titlePrompt ? fallbackThreadTitle(titlePrompt) : undefined;
    const title = explicitTitle || promptTitle || "New thread";
    const titleSource = promptTitle || body.titleSource === "prompt" ? "prompt" : "manual";
    const input: CreateThreadInput = {
      workspaceId: workspace.id,
      title,
      activeAgent: body.activeAgent?.trim() || workspace.defaultAgent,
      mode,
      personaEngine: readPersonaEngine(body.personaEngine) ?? null,
      titleSource: promptTitle || !isPlaceholderText(title) ? titleSource : undefined
    };
    if (body.clientCreateId === undefined) return c.json({ thread: createExecutionThread(input) }, 201);
    // Named by the client (Calm 10b): the same id after a lost answer gives the same thread back.
    const reply = threadCreateReply(db.threadCreateRequests.createOnce(body.clientCreateId, input, createExecutionThread));
    return c.json(reply.body, reply.status);
  });

  app.get("/api/threads/:id", async (c) => {
    const id = c.req.param("id");
    const thread = db.getThread(id);
    if (!thread) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    const messages = db.listMessages(id);
    const attached = messages.flatMap(m => Array.isArray(m.metadata?.outputs) ? m.metadata.outputs as RunOutputRecord[] : []);
    if (attached.length) await markMissingOutputs(hubDir, attached);
    runFiles.refresh(attached);
    const activeRun = runs.activeForThreadWithState(id) ?? null;
    const baton = db.getThreadBaton(id, { turnBudget: defaultAutonomousTurnBudget });
    // A thread that opens on Codex (or with a card that offers Codex) gets its next child now.
    if (!activeRun && !adapterMap.get("codex")?.hasAhead?.(id)) void startCodexAhead(id);
    return c.json({ thread, messages, activeRun, baton });
  });
}

/** A thread's shared state and its baton. */
export function registerThreadStateRoutes(
  { app }: Pick<SharedRouteDeps, "app">,
  { db, defaultAutonomousTurnBudget, runs, threadStateView }: TurnRouteDeps
) {
  app.get("/api/threads/:id/state", (c) => {
    const id = c.req.param("id");
    if (!db.getThread(id)) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    return c.json({ state: threadStateView(id) });
  });

  app.get("/api/threads/:id/baton", (c) => {
    const id = c.req.param("id");
    if (!db.getThread(id)) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    const baton = db.getThreadBaton(id, { turnBudget: defaultAutonomousTurnBudget });
    return c.json({ baton });
  });

  app.patch("/api/threads/:id/baton", async (c) => {
    const id = c.req.param("id");
    if (!db.getThread(id)) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    const body = await readJsonBody<{
      enabled?: boolean;
      turnBudget?: number;
      sessionAgent?: string;
    }>(c);
    if (
      body.turnBudget !== undefined &&
      (!Number.isInteger(body.turnBudget) || body.turnBudget < 1 || body.turnBudget > 20)
    ) {
      throw new HttpError(400, "turnBudget must be an integer between 1 and 20");
    }
    if (
      body.sessionAgent !== undefined &&
      body.sessionAgent !== "claude" &&
      body.sessionAgent !== "antigravity"
    ) {
      throw new HttpError(400, "sessionAgent must be 'claude' or 'antigravity'");
    }
    const current = db.getThreadBaton(id, { turnBudget: defaultAutonomousTurnBudget });
    const nextStatus =
      body.enabled === true && current.status === "stopped"
        ? "paused_luka"
        : body.enabled === false && current.status === "idle"
          ? "stopped"
          : undefined;
    const baton = db.upsertThreadBaton(
      id,
      {
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        ...(body.turnBudget !== undefined ? { turnBudget: body.turnBudget } : {}),
        ...(body.sessionAgent !== undefined ? { sessionAgent: body.sessionAgent } : {}),
        ...(nextStatus ? { status: nextStatus, lastStopReason: body.enabled ? null : "paused_by_user" } : {})
      },
      { turnBudget: defaultAutonomousTurnBudget }
    );
    return c.json({ baton });
  });

  app.post("/api/threads/:id/baton/stop", (c) => {
    const id = c.req.param("id");
    if (!db.getThread(id)) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    const active = runs.activeForThread(id);
    const cancelledRun = active ? runs.cancel(active.id) : false;
    const baton = db.upsertThreadBaton(
      id,
      {
        enabled: false,
        status: "stopped",
        currentHolder: null,
        lastStopReason: "stopped_by_user",
        pendingGrokRequestId: null
      },
      { turnBudget: defaultAutonomousTurnBudget }
    );
    return c.json({ baton, cancelledRun });
  });
}

/** Thread status, review mark, edits and delete. */
export function registerThreadEditRoutes(
  { app }: Pick<SharedRouteDeps, "app">,
  {
    attachmentDrafts, attachments, autoRun, commands, db, deps, history, proof, readPersonaEngine,
    refuseAutoRunThread, runs, workspaces
  }: TurnRouteDeps & { proof: { stop: (threadId: string) => Promise<void> } }
) {
  /** Thread status events from the client (ADR 0048 A5): the run footer was seen, or Luka dismissed it. */
  app.post("/api/threads/:id/status", async (c) => {
    const id = c.req.param("id");
    if (!db.getThread(id)) throw new HttpError(404, `Unknown thread: ${id}`);
    const body = await readJsonBody<{ event?: string }>(c);
    if (body.event !== "reviewed" && body.event !== "dismissed") {
      throw new HttpError(400, "event must be reviewed or dismissed");
    }
    db.threadStatus.apply(id, { type: body.event });
    return c.json({ threadId: id, ...db.threadStatus.get(id) });
  });

  app.post("/api/threads/:id/reviewed", (c) => {
    const id = c.req.param("id");
    if (!db.getThread(id)) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    db.markThreadReviewed(id);
    return c.json({ ok: true });
  });

  app.patch("/api/threads/:id", async (c) => {
    const id = c.req.param("id");
    const body = await readJsonBody<{
      title?: string;
      titlePrompt?: string;
      activeAgent?: string;
      mode?: string;
      titleSource?: string;
      /** "auto" or null: this thread's personas run on a fast local engine again. */
      personaEngine?: string | null;
      /** ADR 0048 B4: pin to the sidebar, archive, or move to another project. */
      pinned?: boolean;
      /** With `pinned: true`: the pin's earlier time, so Undo after Archive keeps the pins' order (ADR 0079 decision 5). */
      pinnedAt?: string;
      archived?: boolean;
      workspaceId?: string;
      /** The Brainstorm chip (ADR 0042): a walk gets the End-of-Walk Say-Back. */
      kind?: string;
      /** `had_preference_correction` (ADR 0042 decision 14): one tap, read by the Sunday CUSUM. */
      preferenceCorrection?: boolean;
    }>(c);
    if (body.kind !== undefined && body.kind !== "brainstorm" && body.kind !== "execution") {
      throw new HttpError(400, "kind must be 'brainstorm' or 'execution'");
    }
    if (body.mode !== undefined && body.mode !== "ask" && body.mode !== "edit") {
      throw new HttpError(400, "mode must be 'ask' or 'edit'");
    }
    const titlePrompt = readOptionalString(body.titlePrompt, "titlePrompt");
    const pinTime = body.pinned === true ? readPinTime(body.pinnedAt) : undefined;
    const current = db.getThread(id);
    if (!current) throw new HttpError(404, `Unknown thread: ${id}`);
    if (body.workspaceId !== undefined && body.workspaceId !== current.workspaceId) {
      refuseAutoRunThread(id, "moving it");
      const target = workspaces.getWorkspace(body.workspaceId);
      if (!target) throw new HttpError(404, `Unknown workspace: ${body.workspaceId}`);
      if (current.worktreePath) throw new HttpError(409, "This thread has its own worktree. Merge or discard it before moving the thread.");
      if (runs.listActive().some((r) => r.threadId === id)) throw new HttpError(409, "Wait for the active turn to finish, then move the thread.");
      db.moveThread(id, target.id);
      // Another project is another folder: the old start no longer describes this thread.
      await history.forget(id);
      if (target.kind !== "repo" && current.mode === "edit") db.updateThread(id, { mode: "ask", keepUpdatedAt: true });
    }
    if (body.kind === "brainstorm" || body.kind === "execution") db.setThreadKind(id, body.kind);
    if (typeof body.archived === "boolean") db.setThreadArchived(id, body.archived);
    if (typeof body.preferenceCorrection === "boolean") db.setThreadPreferenceCorrection(id, body.preferenceCorrection);
    if (typeof body.pinned === "boolean") db.setThreadPinned(id, body.pinned, pinTime);
    const explicitTitle = body.title?.trim().replace(/\s+/g, " ").slice(0, 120);
    const promptTitle = !explicitTitle && titlePrompt && current.title === "New thread" && current.titleSource !== "manual"
      ? fallbackThreadTitle(titlePrompt)
      : undefined;
    const newTitle = explicitTitle || promptTitle;
    const titleSource = promptTitle || body.titleSource === "prompt" ? "prompt" : "manual";
    const touchesThread =
      newTitle !== undefined || Boolean(body.activeAgent?.trim()) || body.mode !== undefined || body.personaEngine !== undefined;
    const thread = !touchesThread ? db.getThread(id) : db.updateThread(id, {
      title: newTitle,
      // A title typed by Luka is never replaced by a model name (ADR 0038).
      titleSource: newTitle ? titleSource : undefined,
      activeAgent: body.activeAgent?.trim() || undefined,
      mode: (deps.alwaysEdit && body.mode !== undefined ? "edit" : body.mode) as ThreadMode | undefined,
      personaEngine: readPersonaEngine(body.personaEngine)
    });
    if (!thread) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    return c.json({ thread });
  });

  app.delete("/api/threads/:id", (c) => {
    const id = c.req.param("id");
    const autoRunId = db.getThread(id)?.autoRunId;
    if (autoRunId && autoRun?.runner.isLive(autoRunId)) {
      throw new HttpError(409, "This auto-run is still working. Stop it first.");
    }
    const saved = history.state(id);
    const deleted = db.deleteThread(id);
    if (!deleted) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    attachmentDrafts?.deleteThreadDrafts(id);
    attachments?.releaseThreadRefs(id);
    void commands.stopThread(id);
    void proof.stop(id);
    void history.forget(id, saved);
    return c.json({ ok: true });
  });
}

/** An earlier pin time to put back: a real moment, not in the future. */
function readPinTime(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(at) || at > Date.now()) throw new HttpError(400, "pinnedAt must be an earlier ISO time");
  return new Date(at).toISOString();
}
