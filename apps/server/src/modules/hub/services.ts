import { type AgentAdapter, LayeredContextStore, Orchestrator } from "@luka-ai-hub/core";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AppServerDeps } from "../../appServerDeps.js";
import { clampBatonTurnBudget } from "../../baton.js";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import { HubDatabase, type ThreadMode, type ThreadRecord } from "../../db.js";
import { createSharedRouteDeps, resolveHubDir, resolveNotificationStateDir } from "../../infra/context.js";
import { HttpError } from "../../infra/http.js";
import { HubNotificationService } from "../../notifications.js";
import { createRunFiles } from "../../runFiles/service.js";
import { RunManager } from "../../runs.js";
import { PersonalToolsMonitor } from "../../tools.js";
import { isFileRolePath, resolveWorkspaceRoles } from "../../workspaceMap.js";
import { WorkspaceRegistry } from "../../workspaces.js";
import type { Writer } from "../../writers.js";
import { createAccountSelections } from "../accounts/index.js";
import { createAttachmentServices } from "../attachments/index.js";
import { createAutoRun } from "../autoRun/index.js";
import { createBrainServices } from "../brain/index.js";
import { createChangeServices } from "../changes/index.js";
import { createCommandRunner } from "../commands/index.js";
import { createProofServices } from "../proof/index.js";
import { createTidyFrame } from "../tidy/index.js";
import { createVoiceModule } from "../voice/index.js";
import { createNaming } from "./naming.js";

/**
 * The hub's long-lived services, built once at start in the order the inline server built them
 * (ADR 0070 A8). Turn helpers and routes take them from here.
 */
export function createHubServices(deps: AppServerDeps) {
  const hubDir = resolveHubDir(deps);
  const db = deps.db ?? new HubDatabase(deps.dbPath ?? ":memory:");
  const { tidyFrameContext, tidyIndexFor } = createTidyFrame({ db, hubDir });
  const voice = createVoiceModule({ hubDir, transcriber: deps.transcriber, retentionMs: deps.voiceRetentionMs });
  const files = createAttachmentServices(deps, db, hubDir);
  const runFiles = createRunFiles({
    hubDir, db, filesInReply: Boolean(deps.filesInReply), imageTools: deps.attachmentsStorage?.imageTools, stillTools: deps.stillTools
  });
  db.walkCaptures.failStaleRuns();
  const changes = createChangeServices(deps, db, hubDir);
  const { writers, watches } = changes;
  /** A click that writes into a thread's folder: refused with the reason while a run edits it. */
  const threadWriter = async <T>(threadId: string | null | undefined, label: string, fn: () => Promise<T>): Promise<T> => {
    const dir = threadId ? db.getThread(threadId)?.worktreePath : null;
    if (!dir || !(await fs.stat(dir).then((st) => st.isDirectory(), () => false))) return fn();
    return writers.now(dir, { label, threadId }, fn).finally(() => watches.touch(dir));
  };
  /** Explain a wait for the folder in the run's own words. */
  const waitNarration = (emitRaw: (event: string, data: string) => void) => (holder: Writer) =>
    emitRaw("narration", JSON.stringify({ text: `Waiting for ${holder.label} to finish in this folder.`, phase: "waiting", at: new Date().toISOString() }));
  const writerLabel = (agentId: string, thread: ThreadRecord | null | undefined) =>
    `${adapterMap.get(agentId)?.displayName ?? agentId}${thread ? ` in "${thread.title}"` : ""}`;
  const brainServices = createBrainServices(deps, db);
  const workspaces = new WorkspaceRegistry({
    db,
    brainDir: deps.brainDir ?? path.join(os.homedir(), "luka-brain"),
    projectsRoot: deps.projectsRoot ?? path.join(os.homedir(), "projects"),
    extraAllowedRoots: deps.extraAllowedRoots,
    workspaceRepos: deps.workspaceRepos,
    scratchDir: path.join(hubDir, ".hub", "scratch")
  });
  workspaces.ensureGlobalWorkspace();
  workspaces.ensureScratchWorkspace();

  const defaultMaxChars = deps.contextMaxChars ?? 16000;
  const defaultAutonomousTurnBudget = clampBatonTurnBudget(deps.autonomousTurnBudget);
  const expectedGithubUser = deps.expectedGithubUser || "kljajic-luka";
  const notificationStateDir = resolveNotificationStateDir(deps, hubDir);
  const notifications = new HubNotificationService({
    stateDir: notificationStateDir,
    push: deps.push,
    publicUrl: deps.publicUrl,
    open: deps.pushOpen
  });
  const accountSelections = createAccountSelections({ accounts: deps.accounts, db });
  const { requireAccounts, selectionForTurn, pinSelectionForTurn, saveThreadSelection } = accountSelections;
  const toolsMonitor =
    deps.toolsMonitor ??
    new PersonalToolsMonitor({
      expectedGithubUser,
      cloudflareMcpUrl: deps.cloudflareMcpUrl,
      personalGitName: deps.personalGitName,
      personalGitEmail: deps.personalGitEmail
    });

  const resolveWorkspaceContext = (workspaceId?: string): ResolvedWorkspaceContext => {
    const targetId = workspaceId?.trim() || "global";
    const workspace = workspaces.getWorkspace(targetId);
    if (!workspace) {
      throw new HttpError(404, `Unknown workspace: ${targetId}`);
    }
    const safePath = workspaces.assertWorkspaceAllowed(workspace);
    const { roles } = resolveWorkspaceRoles(workspace);
    const projectLayout =
      workspace.kind === "repo"
        ? {
            statePath: roles.state,
            handoffPath: roles.handoff,
            ...(isFileRolePath(roles.decisions)
              ? { decisionsFilePath: roles.decisions }
              : { decisionsDir: roles.decisions }),
            ...(isFileRolePath(roles.lessons)
              ? { lessonsFilePath: roles.lessons }
              : { lessonsDir: roles.lessons })
          }
        : undefined;
    const store = new LayeredContextStore({
      brainDir: workspaces.brainDir,
      projectDir: workspace.kind === "repo" ? safePath : undefined,
      projectLayout,
      defaultMaxChars
    });
    return { workspace, store };
  };

  const defaultMode: ThreadMode = deps.alwaysEdit ? "edit" : "ask";
  const globalContextStore =
    deps.contextStore ??
    new LayeredContextStore({
      brainDir: workspaces.brainDir,
      defaultMaxChars
    });

  const adapterMap = new Map<string, AgentAdapter>(
    deps.adapters.map((adapter) => [adapter.id, adapter])
  );
  const orchestrator = new Orchestrator({
    adapters: deps.adapters,
    contextStore: globalContextStore
  });
  const naming = createNaming(deps, { db, adapterMap, workspaces, onJobNamed: () => autoRun?.findingsChanged() });
  const runs = deps.runs ?? new RunManager();
  const routeInfra = createSharedRouteDeps({
    deps,
    hubDir,
    expectedGithubUser,
    defaultMaxChars,
    adapterMap,
    orchestrator,
    runs
  });
  // Five-state thread status (ADR 0048 A5): a restart ends every live run, and each run's
  // start and end move its thread. The end reads the reply the run saved.
  db.threadStatus.settleAfterRestart();
  runs.onLifecycle((event) => {
    if (event.phase === "start") {
      db.threadStatus.apply(event.threadId, { type: "run-started" });
      return;
    }
    const error = event.status === "error" ? "The run failed" : db.threadStatus.lastError(event.threadId, event.startedAt);
    db.threadStatus.apply(event.threadId, {
      type: "run-finished",
      outcome: event.status === "cancelled" ? "cancelled" : error ? "error" : "done",
      wait: event.status === "done" ? db.threadStatus.waitOf(event.threadId) : null,
      ...(error ? { error } : {})
    });
  });
  const autoRun = createAutoRun(deps, {
    db, runs, editing: changes.editing, adapterMap, workspaces, nameJob: (id, note) => naming.jobNamer.name(id, note)
  });
  const commands = createCommandRunner(deps);
  const proofs = createProofServices(deps, { ...changes, db, workspaces, hubDir });
  const stop = () => {
    voice.close();
    files.stopAttachments();
    runFiles.close();
    brainServices.stopBrain();
    changes.stopChanges();
  };
  return {
    deps, hubDir, db, tidyFrameContext, tidyIndexFor, voice, ...files, runFiles, ...changes, threadWriter, waitNarration, writerLabel,
    ...brainServices, workspaces, defaultMaxChars, defaultAutonomousTurnBudget, expectedGithubUser, notifications,
    accountSelections, requireAccounts, selectionForTurn, pinSelectionForTurn, saveThreadSelection, toolsMonitor,
    resolveWorkspaceContext, defaultMode, globalContextStore, adapterMap, orchestrator, ...naming, runs, routeInfra, autoRun,
    commands, ...proofs, stop
  };
}

export type HubServices = ReturnType<typeof createHubServices>;
