import fs from "node:fs/promises";
import type { AttachmentDraftStore } from "../../attachments/draftStore.js";
import type { AttachmentStorage } from "../../attachments/storage.js";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import {
  isProjectColor, PROJECT_COLORS, type CreateThreadInput, type HubDatabase,
  type ThreadRecord, type WorkspaceRolePaths
} from "../../db.js";
import {
  batchAheadCommits, getGitStatus, getHeadBranch, getWorktreeActivity, GitError,
  isGitRepoWithHead, type ThreadWorktreeSummary
} from "../../git.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import { createProjectRepo, MAX_INTENTION_CHARS } from "../../projects.js";
import type { RepoGuardCard, RepoGuardDecision, RepoGuardStore } from "../../repoGuard.js";
import { assertRolePathsInsideRoot, resolveWorkspaceRoles, validateRolePaths } from "../../workspaceMap.js";
import { WorkspaceSecurityError, type WorkspaceRegistry } from "../../workspaces.js";

export function registerRepoGuardRoute(
  { app }: Pick<SharedRouteDeps, "app">,
  db: HubDatabase,
  store: RepoGuardStore | undefined
): void {
  // ADR 0051 decision 4: a repo's hooks and servers the hub has not seen are off for hub
  // turns and shown once, as a card in the thread whose turn found them.
  store?.setAskListener((threadId, card) => {
    if (!db.getThread(threadId)) return;
    const what = [
      card.items.some((i) => i.kind === "hooks") ? "hooks" : null,
      ...card.items.filter((i) => i.kind === "mcp").map((i) => `the MCP server ${i.name}`)
    ].filter(Boolean).join(" and ");
    db.addMessage({
      threadId,
      role: "system",
      agent: "hub",
      content: `${card.repoName} has ${what} that Claude would run. They stay off for hub turns until you allow them.`,
      metadata: { repoGuard: card }
    });
  });

  app.post("/api/repo-guard/decide", async (c) => {
    if (!store) throw new HttpError(404, "The repo preflight is off");
    const body = await readJsonBody<{ messageId?: string; itemId?: string; decision?: string }>(c);
    const message = typeof body.messageId === "string" ? db.getMessage(body.messageId) : null;
    const card = message?.metadata?.repoGuard as RepoGuardCard | undefined;
    const item = card?.items?.find((i) => i.id === body.itemId);
    if (!message || !card || !item) throw new HttpError(404, "This card could not be found");
    if (body.decision !== "allow" && body.decision !== "block") throw new HttpError(400, "decision must be allow or block");
    const decision: RepoGuardDecision = body.decision;
    store.decide(card.repoRoot, item, decision);
    const previous = (message.metadata?.repoGuardDecisions ?? {}) as Record<string, RepoGuardDecision>;
    const updated = db.updateMessageMetadata(message.id, { repoGuardDecisions: { ...previous, [item.id]: decision } });
    return c.json({ message: updated });
  });
}

interface WorkspaceRouteDeps {
  workspaces: WorkspaceRegistry;
  db: HubDatabase;
  resolveWorkspaceContext: (workspaceId?: string) => ResolvedWorkspaceContext;
  createExecutionThread: (input: CreateThreadInput) => ThreadRecord;
  personalGitName?: string;
  personalGitEmail?: string;
  attachmentDrafts?: Pick<AttachmentDraftStore, "deleteWorkspaceDrafts">;
  attachments?: Pick<AttachmentStorage, "releaseWorkspaceRefs">;
}

export function registerWorkspaceRoutes(
  { app, adapterMap, alwaysEdit }: Pick<SharedRouteDeps, "app" | "adapterMap" | "alwaysEdit">,
  deps: WorkspaceRouteDeps
): void {
  const { workspaces, db, resolveWorkspaceContext, createExecutionThread, attachmentDrafts, attachments } = deps;

  app.get("/api/workspaces", async (c) => {
    const list = workspaces.listWorkspaces();
    const enriched = await Promise.all(
      list.map(async (ws) => {
        const pendingGrokCount = db.countPendingGrokRequests(ws.id);
        let summary;
        try {
          const { store } = resolveWorkspaceContext(ws.id);
          summary = await store.getSummary();
        } catch {
          summary = {
            stateHeadline: "Unavailable",
            openQuestionsCount: 0,
            ideasCount: 0,
            adrsCount: 0,
            decisionsCount: 0,
            lessonsCount: 0,
            lastUpdated: null
          };
        }
        let gitChangedCount = 0;
        let worktrees: ThreadWorktreeSummary[] = [];
        if (ws.kind === "repo") {
          try {
            if (await isGitRepoWithHead(ws.path)) {
              const [gitStatus, targetBranch] = await Promise.all([
                getGitStatus(ws.path),
                getHeadBranch(ws.path)
              ]);
              const wtThreads = db
                .listThreads(ws.id)
                .filter((t) => !t.autoRunId && t.worktreePath && t.worktreeBranch);
              const aheadMap = wtThreads.length > 0 ? await batchAheadCommits(ws.path, targetBranch) : null;
              const wtResults = await Promise.all(
                wtThreads.map((t) =>
                  getWorktreeActivity({
                    repoPath: ws.path,
                    threadId: t.id,
                    worktreePath: t.worktreePath!,
                    worktreeBranch: t.worktreeBranch!,
                    targetBranch,
                    ...(aheadMap ? { precomputedAheadCommits: aheadMap.get(t.worktreeBranch!) ?? 0 } : {})
                  }).catch(() => null)
                )
              );
              worktrees = wtResults.filter(
                (w): w is ThreadWorktreeSummary =>
                  Boolean(w && (w.changedCount > 0 || w.aheadCommits > 0))
              );
              gitChangedCount =
                gitStatus.changedCount +
                worktrees.reduce((sum, w) => sum + w.changedCount, 0);
            }
          } catch {
            gitChangedCount = 0;
            worktrees = [];
          }
        }
        const { roles, source: rolesSource } = resolveWorkspaceRoles(ws);
        return {
          ...ws,
          roles,
          rolesSource,
          summary,
          pendingGrokCount,
          gitChangedCount,
          unmergedWorktreeCount: worktrees.length,
          worktrees
        };
      })
    );
    const discover = c.req.query("discover") === "1";
    if (discover) {
      return c.json({ workspaces: enriched, discovered: workspaces.discoverRepos() });
    }
    return c.json({ workspaces: enriched });
  });

  app.post("/api/workspaces", async (c) => {
    const body = await readJsonBody<{
      name?: string;
      path?: string;
      defaultAgent?: string;
    }>(c);
    if (!body.path?.trim()) {
      throw new HttpError(400, "path is required");
    }
    try {
      const workspace = workspaces.registerWorkspace({
        name: body.name,
        path: body.path,
        defaultAgent: body.defaultAgent
      });
      return c.json({ workspace }, 201);
    } catch (err) {
      if (err instanceof WorkspaceSecurityError) {
        return c.json({ error: err.message }, 403);
      }
      throw new HttpError(400, err instanceof Error ? err.message : "Invalid workspace");
    }
  });

  /**
   * Day one: one sentence of intention becomes a project (git repo with a seeded STATE.md under the
   * projects root), a registered workspace and a kickoff thread. The caller sends `kickoffPrompt`
   * as the first turn so progress streams like any other run.
   */
  app.post("/api/projects", async (c) => {
    const body = await readJsonBody<{ intention?: string; name?: string; defaultAgent?: string }>(c);
    const intention = body.intention?.trim() ?? "";
    if (!intention) {
      throw new HttpError(400, "Say what you want to start, in a sentence or two.");
    }
    if (intention.length > MAX_INTENTION_CHARS) {
      throw new HttpError(400, `Keep the intention under ${MAX_INTENTION_CHARS} characters.`);
    }
    const requestedAgent = body.defaultAgent?.trim();
    if (requestedAgent) {
      const adapter = adapterMap.get(requestedAgent);
      if (!adapter) throw new HttpError(400, `Unknown agent: ${requestedAgent}`);
      // Telemetry may have changed since the picker opened. Stop before reserving a folder.
      if (!(await adapter.available().catch(() => false))) {
        throw new HttpError(409, "This teammate is unavailable. Choose another or try again.");
      }
    }
    let project;
    try {
      project = await createProjectRepo({
        projectsRoot: workspaces.projectsRoot,
        intention,
        name: body.name,
        personalGitName: deps.personalGitName,
        personalGitEmail: deps.personalGitEmail
      });
    } catch (err) {
      throw new HttpError(
        err instanceof GitError ? 400 : 500,
        err instanceof Error ? err.message : "Could not create the project"
      );
    }
    try {
      const workspace = workspaces.registerWorkspace({
        name: project.name,
        path: project.path,
        defaultAgent: requestedAgent
      });
      const thread = createExecutionThread({
        workspaceId: workspace.id,
        title: `Kickoff: ${project.name}`,
        activeAgent: workspace.defaultAgent,
        mode: alwaysEdit ? "edit" : "ask"
      });
      return c.json({ workspace, thread, kickoffPrompt: project.kickoffPrompt }, 201);
    } catch (err) {
      await fs.rm(project.path, { recursive: true, force: true });
      if (err instanceof WorkspaceSecurityError) {
        return c.json({ error: err.message }, 403);
      }
      throw new HttpError(400, err instanceof Error ? err.message : "Could not register the project");
    }
  });

  /**
   * Edits a repo workspace's role map (ADR 0014). `roles: null` clears the saved map so the
   * workspace falls back to its preset or the hub conventions.
   */
  app.patch("/api/workspaces/:id", async (c) => {
    const id = c.req.param("id");
    const body = await readJsonBody<{ roles?: unknown; color?: unknown }>(c);
    const workspace = workspaces.getWorkspace(id);
    if (!workspace) {
      throw new HttpError(404, `Unknown workspace: ${id}`);
    }
    if ("color" in body && !("roles" in body)) {
      // The optional sidebar dot (ADR 0048 B1): one of the project colours, or null to clear.
      if (body.color !== null && !isProjectColor(body.color)) {
        throw new HttpError(400, `color must be one of ${PROJECT_COLORS.join(", ")}, or null`);
      }
      const updated = db.updateWorkspaceColor(id, body.color ?? null)!;
      const { roles, source: rolesSource } = resolveWorkspaceRoles(updated);
      return c.json({ workspace: { ...updated, roles, rolesSource } });
    }
    if (workspace.kind !== "repo") {
      throw new HttpError(400, "The Global Brain layout is fixed; only repo workspaces have a file map");
    }
    if (!("roles" in body)) {
      throw new HttpError(400, "roles is required (or null to reset)");
    }
    const root = workspaces.assertWorkspaceAllowed(workspace);
    let nextRoles: WorkspaceRolePaths | null = null;
    if (body.roles !== null) {
      nextRoles = validateRolePaths(body.roles);
      assertRolePathsInsideRoot(root, nextRoles);
    }
    const updated = db.updateWorkspaceRolePaths(id, nextRoles)!;
    const { roles, source: rolesSource } = resolveWorkspaceRoles(updated);
    return c.json({ workspace: { ...updated, roles, rolesSource } });
  });

  app.delete("/api/workspaces/:id", async (c) => {
    const id = c.req.param("id");
    if (id === "global") {
      throw new HttpError(400, "Cannot remove the global workspace");
    }
    const removed = workspaces.removeWorkspace(id);
    if (!removed) {
      throw new HttpError(404, `Unknown workspace: ${id}`);
    }
    attachmentDrafts?.deleteWorkspaceDrafts(id);
    await attachments?.releaseWorkspaceRefs(id);
    return c.json({ ok: true });
  });
}
