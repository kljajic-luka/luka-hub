import { classifyUsageSignal, type GrokBotAdapter } from "@luka-ai-hub/core";
import { extractHubBaton } from "../../baton.js";
import type { ThreadRecord } from "../../db.js";
import { extractHubQuestions } from "../../distill.js";
import { GrokDropPoller } from "../../grokDrop.js";
import { type KickoffPlan, parseKickoffReply, toKickoffPlanMeta } from "../../projects.js";
import { resolvePersonaMeta } from "../runs/index.js";
import type { TurnEngine } from "./types.js";

/** Grok persona replies: read from the drop or pasted, saved, and the baton moved on (ADR 0041). */
export function createGrokTurns(t: TurnEngine): Pick<TurnEngine, "ingestGrokReply" | "grokDropPoller" | "getGrokDropPoller"> {
  const { deps, db, resolveWorkspaceContext, adapterMap } = t;
  async function ingestGrokReply(params: Parameters<TurnEngine["ingestGrokReply"]>[0]) {
    const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
    const existingReq = db.getGrokRequest(params.id);
    if (params.source === "hub-drop" && existingReq?.status === "replied") {
      return { response: null, request: existingReq, message: null, duplicate: true };
    }

    const targetWorkspaceId = params.workspaceId ?? existingReq?.workspaceId;
    const targetThreadId = params.threadId ?? existingReq?.threadId ?? undefined;
    const { workspace, store } = resolveWorkspaceContext(targetWorkspaceId);
    const personas = await store.listPersonas();
    const personaMeta = resolvePersonaMeta(
      params.personaId ?? existingReq?.personaId,
      personas
    );

    const parsedGrok = extractHubQuestions(params.reply);
    const extractedBaton = extractHubBaton(parsedGrok.cleanedText);
    const batonDirective = params.baton ?? extractedBaton.baton;
    const invalidCard = batonDirective ? null : (params.invalidCard ?? extractedBaton.invalidCard);
    const grokCleanedReply = extractedBaton.cleanedText;

    const response =
      grok && typeof grok.submitReply === "function"
        ? await grok.submitReply(params.id, grokCleanedReply, personaMeta)
        : {
            agent: "grok",
            conversationId: params.id,
            resultPath: existingReq?.resultPath ?? `.hub/inbox/grok-${params.id}.md`,
            pending: false,
            text: grokCleanedReply,
            persona: personaMeta,
            usage: classifyUsageSignal({ agentId: "grok" })
          };
    const updatedReq = existingReq ? db.markGrokRequestReplied(params.id, grokCleanedReply) : null;

    let injectedMessage = null;
    let targetThread: ThreadRecord | null = null;
    let grokKickoffParsed: KickoffPlan | null = null;
    if (targetThreadId) {
      targetThread = db.getThread(targetThreadId);
      if (targetThread) {
        if (workspace.kind === "repo" && targetThread.title.startsWith("Kickoff:") && grokCleanedReply) {
          grokKickoffParsed = parseKickoffReply(grokCleanedReply, parsedGrok.questions);
        }
        const grokKickoffPlan = grokKickoffParsed ? toKickoffPlanMeta(grokKickoffParsed) : null;
        injectedMessage = db.addMessage({
          threadId: targetThread.id,
          role: "assistant",
          agent: "grok",
          content: grokCleanedReply,
          metadata: {
            bridge: "grok",
            grokRequestId: params.id,
            resultPath: response.resultPath,
            ...(existingReq?.requestPath ? { requestPath: existingReq.requestPath } : {}),
            ...(existingReq?.transcriptMode ? { transcriptMode: existingReq.transcriptMode } : {}),
            personaId: personaMeta?.id ?? existingReq?.personaId ?? "grok-pm",
            personaHandle: personaMeta?.handle ?? existingReq?.personaHandle ?? "@grok-pm",
            personaRole: personaMeta?.role ?? existingReq?.personaRole ?? "Product Manager",
            source: params.source ?? "manual",
            ...(params.filePath ? { dropFilePath: params.filePath } : {}),
            ...(batonDirective ? { baton: batonDirective } : {}),
            ...(invalidCard ? { turnCardInvalid: invalidCard } : {}),
            ...(parsedGrok.questions.length > 0 ? { questions: parsedGrok.questions } : {}),
            ...(grokKickoffPlan ? { kickoffPlan: grokKickoffPlan } : {})
          }
        });
      }
    }

    db.recordUsage({
      threadId: targetThreadId ?? null,
      workspaceId: workspace.id,
      agent: "grok",
      status: "ok",
      signalCode: "ok",
      outputChars: grokCleanedReply.length,
      detail: `reply:${personaMeta?.handle ?? "grok"}`,
      kind: "thread"
    });

    await store.recordTurn({
      timestamp: new Date().toISOString(),
      agent: personaMeta?.id ?? existingReq?.personaId ?? "grok",
      prompt: existingReq?.prompt ?? `(reply for ${params.id})`,
      output: grokCleanedReply
    });

    if (targetThread && grokCleanedReply) {
      const savedTo = await t.syncKickoffStateFromReply({
        workspace,
        store,
        thread: targetThread,
        cleanedText: grokCleanedReply,
        questions: parsedGrok.questions,
        precomputedPlan: grokKickoffParsed
      });
      const plan = injectedMessage?.metadata?.kickoffPlan;
      if (savedTo && injectedMessage && plan && typeof plan === "object") {
        injectedMessage = db.updateMessageMetadata(injectedMessage.id, { kickoffPlan: { ...plan, savedTo } }) ?? injectedMessage;
      }
    }

    if (targetThread) {
      await t.dispatchBatonIfNeeded({
        threadId: targetThread.id,
        currentSpeaker: personaMeta?.id ?? existingReq?.personaId ?? "grok-pm",
        replyText: grokCleanedReply,
        directive: batonDirective,
        invalidCard,
        hasQuestionsForLuka: parsedGrok.questions.length > 0 || Boolean(grokKickoffParsed),
        notifyOnHandback: params.source === "hub-drop"
      });
    }

    return { response, request: updatedReq, message: injectedMessage, duplicate: false };
  }

  const grokDropPoller = deps.grokDrop
    ? new GrokDropPoller({
        repo: deps.grokDrop.repo,
        token: deps.grokDrop.token,
        db,
        pollMs: deps.grokDrop.pollMs,
        apiBase: deps.grokDrop.apiBase,
        fetch: deps.grokDrop.fetch,
        log: deps.grokDrop.log,
        replies: deps.grokDrop.replies,
        onReply: async (input) => {
          await ingestGrokReply({
            id: input.id,
            reply: input.reply,
            workspaceId: input.workspaceId,
            threadId: input.threadId,
            personaId: input.personaId,
            source: "hub-drop",
            filePath: input.filePath,
            baton: input.baton,
            invalidCard: input.invalidCard
          });
        }
      })
    : undefined;

  const grokAdapterInstance =
    deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
  if (
    grokDropPoller &&
    grokAdapterInstance &&
    typeof grokAdapterInstance.setDropRequestWriter === "function"
  ) {
    grokAdapterInstance.setDropRequestWriter(async (input) => {
      try {
        // Sidecars first: they must exist before the request that links them.
        for (const sidecar of input.sidecars) {
          await grokDropPoller.writeRequestSidecar(sidecar);
        }
        return await grokDropPoller.writeRequestFile({
          id: input.id,
          markdown: input.markdown,
          personaHandle: input.persona?.handle
        });
      } catch (err) {
        deps.grokDrop?.log?.(
          `[grok-drop] failed to write ${input.requestPath}; falling back to inline: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        return null;
      }
    });
  }

  const getGrokDropPoller = () => grokDropPoller;
  return { ingestGrokReply, grokDropPoller, getGrokDropPoller };
}
