import type { AttachmentSendItemInput, FileMark, GrokBatonContext, GrokPersonaMeta, LayeredContextStore, PersonaEntry } from "@luka-ai-hub/core";
import { isAccountAgent } from "../../accounts.js";
import { assertHeavySendApproved } from "../../attachments/send.js";
import { buildBatonAugmentationHint } from "../../baton.js";
import { buildPriorThreadContext } from "../../compact.js";
import type { MessageRecord, ThreadRecord, WorkspaceRecord } from "../../db.js";
import { createToolEvidenceCollector, isHandoffAgent } from "../../handoff/capture.js";
import { HttpError } from "../../infra/http.js";
import { personaModelPick, personaRepliesSince } from "../../personaTurn.js";
import type { PreparedTurn, TurnRouteDeps } from "../../turnRouteDeps.js";
import { resolvePersonaMeta } from "./agentRouting.js";
import { prepareTurnMarks } from "../../runFiles/turnMarks.js";

/** A send, as `POST /api/chat` and `POST /api/chat/stream` both read it. */
interface SendInput {
  workspace: WorkspaceRecord;
  store: LayeredContextStore;
  thread: ThreadRecord | null;
  promptText: string;
  requestedMode?: string;
  /** This turn runs read-only whatever the thread's mode. */
  readOnly: boolean;
  attachmentInputs: AttachmentSendItemInput[];
}

/** Who answers a send, with its files (ADR 0064) and marks (ADR 0082) prepared for that engine. */
export async function resolveSend(
  {
    adapterMap, prepareTurnFiles, resolvePictureDeliveryPolicy, resolveTurnAgentRoute, resolveTurnExecutionMode, runFiles, selectionForTurn
  }: TurnRouteDeps,
  { workspace, store, thread, promptText, agent, persona, skipMentions, requestedMode, readOnly, attachmentInputs, secretApprovals, fileMarks = [] }:
    SendInput & { agent?: string; persona?: string; skipMentions: boolean; secretApprovals: string[]; fileMarks?: readonly FileMark[] }
) {
  const resolved = await resolveTurnAgentRoute({
    workspace,
    store,
    thread,
    promptText,
    agent,
    persona,
    skipMentions
  });
  const personaEngine = resolved.personaTarget?.engine;
  const localPersonaEngine = personaEngine && personaEngine !== "grok" ? personaEngine : null;
  const previewAdapter = isAccountAgent(resolved.engine) ? adapterMap.get(resolved.engine) : undefined;
  const picturePolicy = attachmentInputs.length > 0 || fileMarks.some((mark) => mark.kind === "pin")
    ? await resolvePictureDeliveryPolicy({
        engine: resolved.engine,
        executionMode: resolveTurnExecutionMode({
          workspace,
          thread,
          requestedMode,
          adapterIsStub: Boolean(previewAdapter?.stub),
          forceReadOnly: Boolean(localPersonaEngine) || readOnly
        }),
        thread,
        modelOverride: localPersonaEngine
          ? personaModelPick(localPersonaEngine).model ??
            selectionForTurn(thread, localPersonaEngine)?.model
          : undefined,
        secretApprovals
      })
    : undefined;
  const files = await prepareTurnFiles(thread, workspace, attachmentInputs, { picturePolicy });
  const marks = await prepareTurnMarks(runFiles, { marks: fileMarks, thread, engine: resolved.engine, policy: picturePolicy, files });
  return { resolved, files, marks };
}

/** The coding agent or Grok persona that runs the turn, and where it runs. */
export async function resolveAgentTurn(
  { adapterMap, checkClaude, db, refuseFilesForAgent, resolveExecutionTarget }: TurnRouteDeps,
  { workspace, thread, promptText, requestedMode, readOnly, attachmentInputs, resolved, files, heavySendApproval }: SendInput & {
    resolved: Awaited<ReturnType<typeof resolveSend>>["resolved"]; files: Awaited<ReturnType<typeof resolveSend>>["files"];
    heavySendApproval: string | null;
  }
) {
  const { personas } = resolved;
  const route = resolved.route!;
  const explicitPersona = resolved.explicitPersona;
  await checkClaude(route.agentId);
  const adapter = adapterMap.get(route.agentId);
  if (!adapter) {
    throw new HttpError(404, `Unknown agent: ${route.agentId}`);
  }

  refuseFilesForAgent(adapter.id, files);
  if (files) {
    assertHeavySendApproved({
      engine: adapter.id,
      items: attachmentInputs,
      envelope: files.envelope,
      approvalKey: heavySendApproval
    });
  }
  const personaMeta =
    adapter.id === "grok"
      ? resolvePersonaMeta(route.personaId ?? explicitPersona ?? "grok-pm", personas)
      : undefined;

  const target = await resolveExecutionTarget({
    workspace,
    thread,
    requestedMode,
    adapterIsStub: adapter.stub,
    prompt: promptText,
    forceReadOnly: readOnly
  });

  const priorMessages = target.activeThread ? db.listMessages(target.activeThread.id) : [];
  return { route, adapter, personaMeta, target, priorMessages };
}

/** The session a turn resumes, or the handoff brief and earlier messages it starts from. */
export async function prepareSession(
  { getGrokDropPoller, pinSelectionForTurn, prepareChatHandoff }: TurnRouteDeps,
  { adapter, target, workspace, priorMessages, conversationId, intent, override }: Pick<PreparedTurn, "adapter" | "target" | "workspace"> & {
    priorMessages: MessageRecord[];
    conversationId?: string;
    intent?: Parameters<TurnRouteDeps["prepareChatHandoff"]>[0]["intent"];
    override?: string;
  }
) {
  const handoff = await prepareChatHandoff({
    thread: target.activeThread, adapter, cwd: target.cwd, messages: priorMessages,
    repoRoot: workspace.kind === "repo" ? workspace.path : undefined,
    conversationId, intent, override
  });
  const savedConversationId = handoff ? handoff.conversationId : !adapter.stub
    ? (conversationId ?? target.activeThread?.agentSessions?.[adapter.id])
    : conversationId;
  const toolEvidence = createToolEvidenceCollector();
  const savedSelection = pinSelectionForTurn(target.activeThread, adapter.id);
  const priorThreadContext =
    !handoff?.payload &&
    target.activeThread &&
    !target.activeThread.compactedSummary &&
    ((adapter.id === "grok" && !getGrokDropPoller()) || (!adapter.stub && !savedConversationId))
      ? buildPriorThreadContext(priorMessages)
      : undefined;
  return { handoff, savedConversationId, toolEvidence, savedSelection, priorThreadContext };
}

/** The baton reset for Luka's message, and the context the turn's engine gets. */
export async function prepareTurnContext(
  { adapterMap, buildResumeFallbackContext, buildTurnContext, db, defaultAutonomousTurnBudget, getGrokDropPoller, grokThreadFields }: TurnRouteDeps,
  {
    adapter, target, workspace, store, handoff, savedConversationId, priorThreadContext, priorMessages, userMessage, isGrokTurn,
    batonEngaged, personaMeta, personas, includeContext, runId, turnProvenance
  }: Pick<PreparedTurn, "adapter" | "target" | "workspace" | "store" | "handoff" | "savedConversationId"> & {
    priorThreadContext: string | undefined;
    priorMessages: MessageRecord[];
    userMessage: MessageRecord | null;
    isGrokTurn: boolean;
    batonEngaged: boolean;
    personaMeta: GrokPersonaMeta | undefined;
    personas: PersonaEntry[];
    includeContext?: boolean;
    runId: string;
    turnProvenance: Parameters<TurnRouteDeps["buildTurnContext"]>[0]["turnProvenance"];
  }
) {
  const initialBaton = target.activeThread
    ? db.resetThreadBatonForUserMessage({
        threadId: target.activeThread.id,
        userMessageId: userMessage?.id ?? null,
        defaultBudget: defaultAutonomousTurnBudget,
        sessionAgent:
          adapter.id === "claude" || adapter.id === "antigravity" ? adapter.id : undefined,
        turnsUsed: batonEngaged ? 1 : 0,
        status: isGrokTurn ? "waiting_grok" : batonEngaged ? "running" : "idle",
        currentHolder: isGrokTurn
          ? (personaMeta?.id ?? "grok-pm")
          : batonEngaged
            ? adapter.id
            : null
      })
    : null;

  const batonHint =
    !adapter.stub && batonEngaged && initialBaton
      ? buildBatonAugmentationHint({
          turnsUsed: initialBaton.turnsUsed,
          turnBudget: initialBaton.turnBudget,
          personas,
          grokAvailable: adapterMap.has("grok"),
          sessionAgent: initialBaton.sessionAgent
        })
      : undefined;

  const { context, usedChars: contextChars } = await buildTurnContext({
    store,
    workspace,
    cwd: target.cwd,
    includeContext: handoff?.payload?.intent === "critique" ? false : includeContext,
    adapterIsStub: adapter.stub,
    agentId: adapter.id,
    runId,
    turnProvenance,
    resumedSession: Boolean(!adapter.stub && savedConversationId),
    compactedSummary: target.activeThread?.compactedSummary,
    priorThreadContext,
    handoffMarkdown: handoff?.payload?.editableBriefMarkdown,
    batonHint,
    stateThreadId: isGrokTurn ? undefined : target.activeThread?.id,
    brainstormThreadId: target.activeThread?.id,
    personaReplies:
      isHandoffAgent(adapter.id) && !priorThreadContext
        ? personaRepliesSince(priorMessages, adapter.id)
        : undefined
  });
  const resumeFallbackContext = await buildResumeFallbackContext({
    adapter,
    savedConversationId,
    cwd: target.cwd,
    handoffMarkdown: handoff?.freshFallbackMarkdown,
    thread: target.activeThread,
    store,
    workspace,
    includeContext,
    runId
  });

  const grokThread =
    isGrokTurn && target.activeThread
      ? grokThreadFields(target.activeThread.id, getGrokDropPoller() ? priorMessages : [])
      : undefined;
  const grokBatonContext: GrokBatonContext | undefined =
    isGrokTurn && initialBaton
      ? {
          turnsUsed: initialBaton.turnsUsed,
          turnBudget: initialBaton.turnBudget,
          turnsLeft: Math.max(0, initialBaton.turnBudget - initialBaton.turnsUsed),
          sessionAgent: initialBaton.sessionAgent
        }
      : undefined;
  return { initialBaton, context, contextChars, resumeFallbackContext, grokThread, grokBatonContext };
}
