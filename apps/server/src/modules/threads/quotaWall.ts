import { computePictureSecretApprovalKey, type MessageAttachmentReceipt } from "@luka-ai-hub/core";
import { ACCOUNT_AGENTS, isAccountAgent } from "../../accounts.js";
import type { PreparedSentAttachments } from "../../attachments/send.js";
import { isUsageLimitCode } from "../../handoff/router.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError } from "../../infra/http.js";
import type { QuotaClock, QuotaJob } from "../../quotaClock.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";
import {
  engineName, FILES_ONLY_REQUEST, readInterruptedWork, readResumePayload, resetWaitView, resumePrompt,
  resumeRefusal, wallReading
} from "../../usage/quotaWall.js";

/** Out-of-usage cards and the waits that resend after a reset (ADR 0057 decision 4). */
export function createQuotaWall(
  {
    adapterMap, attachments, db, deps, dispatchBatonToCodingAgent, notifications, prepareTurnFiles,
    resolvePictureDeliveryPolicy, resolveTurnExecutionMode, resolveWorkspaceContext, runs, saveUserTurn
  }: Pick<TurnRouteDeps, "adapterMap" | "attachments" | "db" | "deps" | "dispatchBatonToCodingAgent" | "notifications" | "prepareTurnFiles" | "resolvePictureDeliveryPolicy" | "resolveTurnExecutionMode" | "resolveWorkspaceContext" | "runs" | "saveUserTurn">
) {
  /** The failed reply a card sits on, with what the clock knows about the limit that stopped it. */
  function quotaWallOf(threadId: string, messageId: string) {
    const thread = db.getThread(threadId);
    if (!thread) throw new HttpError(404, `Unknown thread: ${threadId}`);
    const messages = db.listMessages(threadId);
    const index = messages.findIndex((message) => message.id === messageId);
    const failed = messages[index];
    const agent = failed?.agent ?? "";
    if (!failed || failed.role !== "assistant" || !failed.metadata?.error || !isAccountAgent(agent)) {
      throw new HttpError(404, "No stopped turn here");
    }
    const usage = failed.metadata.usage as { cooldownUntil?: string; code?: unknown } | undefined;
    const asked = messages.slice(0, index).findLast((message) => message.role === "user");
    const words = asked?.content.trim() ?? "";
    // Sent again as it was sent: his words, then the lines the server wrote under them then.
    const under = [asked?.metadata?.tidyFrame, asked?.metadata?.fileMarks]
      .map((kept) => (kept as { text?: unknown } | undefined)?.text)
      .filter((text): text is string => typeof text === "string");
    const files = attachments ? ((asked?.metadata?.attachments ?? []) as MessageAttachmentReceipt[]) : [];
    const request = [words, ...under].filter(Boolean).join("\n\n") || (files.length ? FILES_ONLY_REQUEST : "");
    const found = deps.accounts?.wallRows(agent) ?? null;
    const now = Date.now();
    const reading = wallReading({
      rows: found?.rows ?? [], errorText: String(failed.metadata.error), cooldownUntil: usage?.cooldownUntil,
      turnStartedAt: Date.parse(failed.createdAt) - (Number(failed.metadata.durationMs) || 0), now
    });
    const clock = deps.accounts?.quotaClock;
    const waitId = (failed.metadata.resetWait as { jobId?: string } | undefined)?.jobId;
    const wait = waitId ? clock?.job(waitId) ?? null : null;
    const row = found?.rows.find((candidate) => candidate.pool === reading.pool && candidate.window === reading.window);
    // The clock waits only for a reset the provider itself reported.
    const waitNote = !isUsageLimitCode(usage?.code) ? "This turn did not stop on a usage limit, so there is no reset to wait for."
      : !request ? "The hub found no request to send again."
      : index !== messages.length - 1 ? "The thread has moved on."
        : !clock || !found || !row?.resetsAt || row.confidence !== "reported" ? "The provider has not confirmed when this limit resets, so the hub cannot wait for it."
          : row.resetsAt <= now ? "This limit has already reset." : null;
    return {
      thread, failed, agent, request, files, reading, wait, waitNote, clock,
      work: readInterruptedWork(failed.metadata.interruptedWork),
      key: found && reading.pool ? { ...found.key, pool: reading.pool, window: reading.window } : null
    };
  }

  function quotaWallView(wall: ReturnType<typeof quotaWallOf>) {
    const prompts: Record<string, string> = {};
    if (wall.request) {
      for (const to of ACCOUNT_AGENTS) prompts[to] = resumePrompt({ request: wall.request, from: wall.agent, to, work: wall.work });
    }
    return {
      agent: wall.agent,
      window: wall.reading.window,
      resetAt: wall.reading.resetAt ? new Date(wall.reading.resetAt).toISOString() : null,
      confirmed: wall.reading.confirmed,
      passed: wall.reading.passed,
      waitNote: wall.waitNote,
      wait: wall.wait ? resetWaitView(wall.wait) : null,
      prompts
    };
  }

  /** A waiting request is dropped the moment the thread moves on by any other turn. */
  function dropResetWaits(threadId: string | null | undefined) {
    const clock = deps.accounts?.quotaClock;
    if (!threadId || !clock) return;
    for (const job of clock.waiting("resume_request")) {
      if (readResumePayload(job.payload)?.threadId === threadId) dropResetWait(clock, job.id);
    }
  }

  /** The job and the files it holds go together. */
  function dropResetWait(clock: QuotaClock, jobId: string) {
    db.withWriteTx(() => {
      if (clock.cancel(jobId)) db.releaseFilesForReset(jobId);
    });
  }

  /**
   * The clock's runner for a waiting request. It runs at most once, one minute after the reset.
   * A refusal throws, so the job ends as failed with the sentence the card then shows.
   */
  async function resumeAfterReset(job: QuotaJob): Promise<string> {
    try {
      return await sendAfterReset(job);
    } finally {
      // Sent, refused or failed: the message (or nothing) keeps the files from here on.
      db.releaseFilesForReset(job.id);
    }
  }

  async function sendAfterReset(job: QuotaJob): Promise<string> {
    const payload = readResumePayload(job.payload);
    if (!payload || !isAccountAgent(payload.agent)) throw new Error("The stored request could not be read, so this was not sent.");
    const agent = payload.agent;
    const thread = db.getThread(payload.threadId);
    const refusal = resumeRefusal({
      threadExists: Boolean(thread) && !thread?.autoRunId,
      stillLast: thread ? db.listMessages(thread.id).at(-1)?.id === payload.messageId : false,
      busy: thread ? runs.isThreadBusy(thread.id) : false,
      guard: deps.accounts?.guardHubTurn(agent, "thread") ?? { ok: true }
    });
    const tell = (notSent: string | null) => {
      if (thread) void notifications.notifyResetWait({ threadId: thread.id, threadTitle: thread.title, agentName: engineName(agent), notSent });
    };
    if (refusal || !thread) {
      tell(refusal);
      throw new Error(refusal ?? "The thread no longer exists, so this was not sent.");
    }
    if (!adapterMap.get(agent) || adapterMap.get(agent)?.stub) {
      const text = `${engineName(agent)} is not available on this hub, so this was not sent.`;
      tell(text);
      throw new Error(text);
    }
    const items = (payload.attachmentIds ?? []).map((attachmentId, index) => ({
      attachmentId,
      ...(payload.selections?.[index] ? { selection: payload.selections[index] } : {})
    }));
    let files: PreparedSentAttachments | undefined;
    try {
      const home = resolveWorkspaceContext(thread.workspaceId).workspace;
      if (items.length && !attachments) throw new Error("Attachments feature is disabled");
      const executionMode = resolveTurnExecutionMode({
        workspace: home,
        thread,
        adapterIsStub: Boolean(adapterMap.get(agent)?.stub)
      });
      const picturePolicy = items.length
        ? await resolvePictureDeliveryPolicy({
            engine: agent,
            executionMode,
            thread,
            secretApprovals: payload.pictureSecretApprovals
          })
        : undefined;
      // Nobody waits at the screen for this one, so a slow reader may take its time.
      files = await prepareTurnFiles(thread, home, items, { pictureWaitMs: 90_000, picturePolicy });
    } catch {
      const text = "The hub could not open the files of this request, so this was not sent.";
      tell(text);
      throw new Error(text);
    }
    // The request as it was sent, in the thread, marked as the hub's own send.
    const message = {
      threadId: thread.id, content: payload.prompt, metadata: { sentAfterReset: { of: payload.messageId, agent } }
    };
    const started = await dispatchBatonToCodingAgent({
      thread, agentId: agent, fromSpeaker: "hub", replyText: "", note: "Sent after the usage limit reset",
      promptOverride: payload.prompt, bypassBatonBudget: true, skipBatonChaining: true,
      extraMessageMetadata: { resetWaitOf: payload.messageId },
      ...(files ? { files, onStarting: (runId: string) => {
        saveUserTurn({ message, workspaceId: thread.workspaceId, runId, files, turn: { clientSendId: `reset-${job.id}` } });
      } } : {})
    });
    if (!started) {
      const text = "The hub could not start the turn at the reset, so this was not sent.";
      tell(text);
      throw new Error(text);
    }
    if (!files) db.addMessage({ ...message, role: "user" });
    tell(null);
    const at = new Date();
    return `Sent to ${engineName(agent)} at ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}.`;
  }
  return { dropResetWaits, resumeAfterReset, quotaWallView, quotaWallOf, dropResetWait };
}

/** The out-of-usage card and its wait (ADR 0057 decision 4). */
export function registerQuotaWallRoutes(
  { app }: Pick<SharedRouteDeps, "app">,
  { db, dropResetWait, quotaWallOf, quotaWallView, refuseAutoRunThread }: TurnRouteDeps
) {
  app.get("/api/threads/:id/quota-wall/:messageId", (c) => {
    return c.json(quotaWallView(quotaWallOf(c.req.param("id"), c.req.param("messageId"))));
  });

  // Wait for reset: only this click stores the request, and the clock sends it once.
  app.post("/api/threads/:id/quota-wall/:messageId/wait", (c) => {
    const wall = quotaWallOf(c.req.param("id"), c.req.param("messageId"));
    refuseAutoRunThread(wall.thread.id, "a waiting request");
    if (wall.wait?.state === "waiting") return c.json(quotaWallView(wall));
    if (wall.waitNote || !wall.clock || !wall.key) {
      return c.json({ error: wall.waitNote ?? "The hub cannot wait for this limit.", code: "cannot_wait" }, 409);
    }
    const { clock, key } = wall;
    const attachmentIds = wall.files.map((file) => file.attachmentId);
    const selections = wall.files.map((file) => file.selection ?? null);
    const pictureSecretApprovals = wall.files
      .filter((file) => file.image?.secretApproved && file.image.engine === wall.agent)
      .map((file) =>
        computePictureSecretApprovalKey({
          engine: wall.agent,
          attachmentId: file.attachmentId,
          sha256: file.sha256
        })
      );
    const scheduled = db.withWriteTx(() => {
      const added = clock.schedule("resume_request", key, {
        threadId: wall.thread.id, messageId: wall.failed.id, agent: wall.agent,
        prompt: resumePrompt({ request: wall.request, from: wall.agent, to: wall.agent, work: wall.work }),
        ...(attachmentIds.length ? { attachmentIds } : {}),
        ...(selections.some(Boolean) ? { selections } : {}),
        ...(pictureSecretApprovals.length ? { pictureSecretApprovals } : {})
      });
      if (!added.ok) return added;
      db.updateMessageMetadata(wall.failed.id, { resetWait: { jobId: added.job.id } });
      if (attachmentIds.length) {
        db.holdFilesForReset(added.job.id, { workspaceId: wall.thread.workspaceId, threadId: wall.thread.id, attachmentIds });
      }
      return added;
    });
    if (!scheduled.ok) return c.json({ error: scheduled.text, code: scheduled.code }, 409);
    return c.json(quotaWallView({ ...wall, wait: scheduled.job }));
  });

  app.delete("/api/threads/:id/quota-wall/:messageId/wait", (c) => {
    const wall = quotaWallOf(c.req.param("id"), c.req.param("messageId"));
    if (wall.wait?.state === "waiting" && wall.clock) dropResetWait(wall.clock, wall.wait.id);
    return c.json(quotaWallView(quotaWallOf(wall.thread.id, wall.failed.id)));
  });
}
