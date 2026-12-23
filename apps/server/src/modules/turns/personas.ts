import { randomUUID } from "node:crypto";
import { type AgentActivityItem, appendProgressText, buildUserPromptWithAttachments, classifyUsageSignal,
  finalTurnText, rolePersonaMeta, TurnRequestMeter, type UsageSignal, withFileMarks, withTidyFrame } from "@luka-ai-hub/core";
import { buildBatonAugmentationHint, buildGrokThreadTranscript, extractHubBaton } from "../../baton.js";
import { HttpError } from "../../infra/http.js";
import { buildPersonaRoleBlock, PERSONA_TRANSCRIPT, personaModelPick } from "../../personaTurn.js";
import { upsertRunActivity } from "../../runs.js";
import type { PersonaTurnResult } from "../../turnRouteDeps.js";
import { withMarksKept } from "../../runFiles/turnMarks.js";
import { tidyFrameMetadata } from "../tidy/index.js";
import type { TurnEngine } from "./types.js";

/** A persona's turn on a local engine (ADR 0041). */
export function createPersonaTurns(t: TurnEngine): Pick<TurnEngine, "startPersonaRun" | "startPersonaChatTurn"> {
  const { db, tidyFrameContext, defaultAutonomousTurnBudget, selectionForTurn, adapterMap, runs, threadNamer } = t;
  /**
   * One persona turn on a local engine (ADR 0041): the role card, the shared thread
   * state and a recent transcript, run read-only with no saved CLI session. It streams
   * like any other run, and its turn card moves the baton.
   */
  async function startPersonaRun(opts: Parameters<TurnEngine["startPersonaRun"]>[0]) {
    const { workspace, store, thread, card, engine, files, marks } = opts;
    const adapter = adapterMap.get(engine);
    if (!adapter) {
      throw new HttpError(404, `Unknown agent: ${engine}`);
    }
    const personaMeta = rolePersonaMeta(card, engine);
    const runId = opts.runId ?? randomUUID();
    const pick = personaModelPick(engine);
    const saved = selectionForTurn(thread, engine);
    const model = pick.model ?? saved?.model;
    const effort = pick.effort ?? saved?.effort;
    const built = await t.buildTurnContext({
      store,
      workspace,
      cwd: opts.cwd,
      // The read-only variant: no output-folder instructions, since a persona writes nothing.
      adapterIsStub: true,
      runId,
      priorThreadContext: buildGrokThreadTranscript(opts.priorMessages, PERSONA_TRANSCRIPT),
      stateThreadId: thread?.id
    });
    const context = [
      built.context,
      buildPersonaRoleBlock(card, engine),
      ...(opts.baton
        ? [
            buildBatonAugmentationHint({
              turnsUsed: opts.baton.turnsUsed,
              turnBudget: opts.baton.turnBudget,
              personas: opts.cards,
              grokAvailable: adapterMap.has("grok"),
              sessionAgent: opts.baton.sessionAgent
            })
          ]
        : [])
    ]
      .filter(Boolean)
      .join("\n\n");
    const route = {
      agentId: engine as string,
      reason: opts.reason,
      scores: {},
      explicitOverride: true,
      personaId: personaMeta.id,
      personaHandle: personaMeta.handle,
      personaRole: personaMeta.role,
      personaEngine: engine,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {})
    };

    let settle: (result: PersonaTurnResult) => void = () => undefined;
    const done = new Promise<PersonaTurnResult>((resolve) => {
      settle = resolve;
    });

    const run = runs.start(
      {
        id: runId,
        threadId: thread?.id ?? null,
        workspaceId: workspace.id,
        agent: engine,
        ...(opts.baton?.userMessageId ? { userMessageId: opts.baton.userMessageId } : {})
      },
      async (emitRaw, signal) => {
        const tracking = adapter.stub ? null : t.runFiles.track({ runId, workspaceId: workspace.id, threadId: thread?.id ?? null, agent: engine }, emitRaw);
        let result: PersonaTurnResult = { text: "", questions: [] };
        try {
          emitRaw("route", JSON.stringify(route));
          const startedAt = Date.now();
          let progressText = "";
          let doneText: string | undefined;
          let errorMsg: string | undefined;
          let usage: UsageSignal | undefined;
          let resolvedModel = model;
          let doneEvent: Record<string, unknown> | null = null;
          const activity: AgentActivityItem[] = [];
          const requestMeter = new TurnRequestMeter();
          try {
            for await (const ev of adapter.stream({
              prompt: buildUserPromptWithAttachments(withFileMarks(opts.prompt, marks?.text ?? ""), files?.envelope),
              ...t.turnAttachmentFields(files, marks),
              ...(marks ? { addDirs: marks.dirs } : {}),
              context,
              cwd: opts.cwd,
              executionMode: "ask",
              personaTools: card.tools,
              model, effort,
              persona: personaMeta,
              workspaceName: workspace.name,
              threadId: thread?.id,
              signal
            })) {
              requestMeter.add(ev);
              if (ev.model) resolvedModel = ev.model;
              if (ev.usage) usage = ev.usage;
              if (ev.type === "thinking" || ev.type === "tool") upsertRunActivity(activity, ev, 200);
              if (ev.type === "delta" || ev.type === "message") {
                progressText = appendProgressText(progressText, ev);
              }
              if (ev.type === "done" && ev.text) doneText = ev.text;
              if (ev.type === "error" && !signal.aborted && ev.error) errorMsg = ev.error;
              if (ev.type === "error" && signal.aborted) continue;
              // The CLI's conversation id is dropped: a persona turn is never resumed.
              const { conversationId: _conversationId, raw: _raw, ...safe } = ev;
              if (ev.type === "tool") tracking?.tool(ev);
              if (ev.type === "done") {
                doneEvent = safe;
                continue;
              }
              emitRaw(ev.type, JSON.stringify(safe));
            }
          } catch (err) {
            if (!signal.aborted) {
              errorMsg = err instanceof Error ? err.message : "Stream error";
              usage = classifyUsageSignal({ agentId: engine, error: errorMsg });
              emitRaw("error", JSON.stringify({ type: "error", agent: engine, error: errorMsg, usage }));
            }
          }
          const finalUsage = usage ?? classifyUsageSignal({ agentId: engine, error: errorMsg });
          const rawText = finalTurnText(progressText, doneText) || "";
          const hasCard = (() => {
            if (signal.aborted || errorMsg || !thread) return false;
            const found = extractHubBaton(rawText);
            return Boolean(found.baton || found.invalidCard);
          })();
          tracking?.stop();
          const finalized = await t.finalizeCompletedTurn({
            workspace,
            store,
            thread,
            agentId: engine,
            adapterIsStub: adapter.stub,
            personaMeta,
            personaEngine: engine,
            promptText: opts.prompt,
            rawText,
            errorMsg: signal.aborted ? undefined : errorMsg,
            cancelled: signal.aborted,
            runId,
            usageSignal: finalUsage,
            contextChars: built.usedChars,
            durationMs: Date.now() - startedAt,
            requests: requestMeter.summary(),
            activity,
            model: resolvedModel,
            effort: effort ?? undefined,
            suppressDoneNotification: opts.viaBaton || hasCard
          });
          result = {
            text: finalized.cleanedText,
            questions: finalized.questions,
            ...(errorMsg && !signal.aborted ? { error: errorMsg } : {})
          };
          if (!doneEvent && tracking) emitRaw("outputs", finalized.files);
          if (doneEvent) {
            emitRaw(
              "done",
              JSON.stringify({
                ...doneEvent,
                ...finalized.files,
                ...(finalized.messageId ? { messageId: finalized.messageId } : {}),
                ...(finalized.cleanedText ? { text: finalized.cleanedText } : {}),
                persona: personaMeta,
                ...(resolvedModel ? { model: resolvedModel } : {}),
                ...(effort ? { effort } : {}),
                ...(finalized.questions.length > 0 ? { questions: finalized.questions } : {}),
                usage: finalUsage
              })
            );
          }
          if (!thread) return;
          if (signal.aborted || errorMsg || finalized.questions.length > 0) {
            db.upsertThreadBaton(thread.id, {
              status: signal.aborted ? "stopped" : errorMsg ? "error" : "paused_luka",
              currentHolder: null,
              lastSpeaker: card.id,
              lastStopReason: signal.aborted
                ? "stopped_by_user"
                : (errorMsg ?? "questions_for_luka")
            });
          } else if (opts.viaBaton || finalized.baton || finalized.invalidCard) {
            // Scheduled after the executor returns so the thread is free again.
            setTimeout(() => {
              void t.dispatchBatonIfNeeded({
                threadId: thread.id,
                currentSpeaker: card.id,
                replyText: finalized.cleanedText,
                directive: finalized.baton,
                invalidCard: finalized.invalidCard,
                hasQuestionsForLuka: false,
                notifyOnHandback: true
              }).catch((err: unknown) => {
                console.warn("[baton] persona dispatch failed:", err instanceof Error ? err.message : err);
              });
            }, 0);
          } else {
            db.upsertThreadBaton(thread.id, {
              status: "idle",
              currentHolder: null,
              lastSpeaker: card.id
            });
          }
        } finally {
          t.releaseTurnFiles(runId, files);
          settle(result);
        }
      }
    );
    return { run, done, route, personaMeta };
  }

  /** Luka's message to a persona on a local engine: saves it, then starts the turn. */
  async function startPersonaChatTurn(opts: Parameters<TurnEngine["startPersonaChatTurn"]>[0]) {
    const { workspace, store, thread, card, reply, files, runId } = opts;
    const target = await t.resolveExecutionTarget({
      workspace,
      thread,
      adapterIsStub: false,
      prompt: opts.prompt,
      forceReadOnly: true
    });
    const priorMessages = thread ? db.listMessages(thread.id) : [];
    if (reply) {
      const answered = priorMessages.find((message) => message.id === reply.messageId);
      if (answered) answered.metadata = { ...answered.metadata, questionAnswers: reply.answers, ...(reply.notes && Object.keys(reply.notes).length ? { questionAnswerNotes: reply.notes } : {}) };
    }
    const tidyContext = await tidyFrameContext(workspace, opts.engine, opts.tidyFrame ?? null);
    const saved = !thread
      ? null
      : reply
        ? db.addQuestionReply({ ...reply, threadId: thread.id }, { content: opts.prompt, runId, clientSendId: opts.clientSendId })
        : await t.saveUserTurn({
            message: { threadId: thread.id, content: opts.prompt, ...withMarksKept(tidyFrameMetadata(opts.tidyFrame, tidyContext), opts.marks) },
            workspace, workspaceId: workspace.id, runId, files,
            turn: { ...opts.origin, clientSendId: opts.clientSendId, observedQuestionId: opts.observedQuestionId }
          });
    if (saved?.duplicate) return { duplicate: saved.duplicate };
    t.dropResetWaits(thread?.id);
    const userMessage = saved?.message ?? null;
    if (thread && opts.prompt) void threadNamer.schedule(thread.id);
    if (thread && reply) {
      await t.syncResolvedQuestionsToState({
        workspace,
        store,
        thread,
        questions: reply.questions,
        answers: reply.answers
      });
    }
    const baton = thread
      ? db.resetThreadBatonForUserMessage({
          threadId: thread.id,
          userMessageId: userMessage?.id ?? null,
          defaultBudget: defaultAutonomousTurnBudget,
          turnsUsed: 1,
          status: "running",
          currentHolder: card.id
        })
      : null;
    const started = await startPersonaRun({
      ...opts,
      prompt: withTidyFrame(opts.prompt, opts.tidyFrame, tidyContext),
      cwd: target.cwd,
      priorMessages,
      baton,
      reason: `${card.handle} on ${opts.engine}`,
      viaBaton: false
    });
    return { ...started, duplicate: null };
  }
  return { startPersonaRun, startPersonaChatTurn };
}
