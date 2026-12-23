import type { AttachmentDraftRecord, AttachmentSendItemInput, QueuedFollowUp, QueuedFollowUpOptions } from "@luka-ai-hub/core/attachments";
import type { FileMark } from "@luka-ai-hub/core/fileMarks";
import type { ProjectStart, TidyFrameChoice } from "@luka-ai-hub/core/tidyFrame";
import type { HandoffOptions } from "../types/messages.ts";
import type { RunSnapshotWithState, StreamEvent } from "../types/runs.ts";
import type { ThreadMode } from "../types/workspace.ts";
import { ApiError, apiJson, buildHeaders, readErrorBody } from "./client.ts";
import { noteHubAnswer, trackHub } from "./reach.ts";

interface SseFrame {
  type: StreamEvent["type"];
  data: Record<string, unknown>;
  id?: number;
}

/** The hub sends a heartbeat every 15 s on runs and 10 s on changes. Silence for longer is a dead connection. */
const STREAM_STALL_MS = 45_000;
export const CHANGES_STALL_MS = 25_000;

/**
 * Cancels a reader that has gone silent. A phone that slept can keep a dead connection open for
 * minutes without an error, so coming back to the page checks the clock as well.
 */
function stallWatchdog(ms: number, onStall: () => void) {
  let heard = Date.now();
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    clearTimeout(timer);
    const left = heard + ms - Date.now();
    if (left <= 0) onStall();
    else timer = setTimeout(check, left);
  };
  const onVisibility = () => { if (document.visibilityState === "visible") check(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  timer = setTimeout(check, ms);
  return {
    heard: () => { heard = Date.now(); },
    stop: () => {
      clearTimeout(timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}

export async function* readSseFrames(res: Response, signal?: AbortSignal, stallMs = STREAM_STALL_MS): AsyncIterable<SseFrame> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const watchdog = stallWatchdog(stallMs, () => void reader.cancel().catch(() => undefined));
  const decoder = new TextDecoder();
  let buffer = "";
  let reachedEof = false;
  let seenEnd = false;
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    while (!signal?.aborted) {
      let readRes: ReadableStreamReadResult<Uint8Array>;
      if (seenEnd) {
        // Give the server a brief moment to close the HTTP body cleanly after `end`
        // so Chrome does not report net::ERR_ABORTED on an early reader.cancel().
        readRes = await Promise.race([
          reader.read(),
          sleep(300, signal).then(() => ({ done: true as const, value: undefined }))
        ]);
      } else {
        readRes = await reader.read();
      }
      const { done, value } = readRes;
      if (done) {
        reachedEof = true;
        break;
      }
      watchdog.heard();
      noteHubAnswer();
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        if (!frame.trim()) continue;
        let eventType: StreamEvent["type"] = "message";
        let dataStr = "";
        let id: number | undefined;
        for (const line of frame.split("\n")) {
          if (line.startsWith("event:")) {
            eventType = line.slice(6).trim() as StreamEvent["type"];
          } else if (line.startsWith("data:")) {
            dataStr += line.slice(5).trim();
          } else if (line.startsWith("id:")) {
            const parsed = Number.parseInt(line.slice(3).trim(), 10);
            if (Number.isFinite(parsed)) id = parsed;
          }
        }
        if (dataStr) {
          if (eventType === "end") seenEnd = true;
          try {
            const parsed = JSON.parse(dataStr) as Record<string, unknown>;
            yield { type: eventType, data: parsed, id };
          } catch {
            // Skip malformed or keepalive SSE payloads without aborting stream
          }
        }
      }
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    watchdog.stop();
    if (!reachedEof && signal?.aborted) {
      void reader.cancel().catch(() => undefined);
    }
  }
}

/** Removes its abort listener either way: a stream that lives all day waits thousands of times. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Resolves once the page is visible again (iOS suspends hidden PWAs). */
export function waitUntilVisible(signal?: AbortSignal): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState === "visible") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      document.removeEventListener("visibilitychange", onChange);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const onChange = () => { if (document.visibilityState === "visible") done(); };
    document.addEventListener("visibilitychange", onChange);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Follows a server-side run until it ends, re-attaching after dropped connections
 * (screen lock, app switch, flaky network) and replaying only missed events.
 * Aborting `signal` stops listening; it does NOT cancel the run (use cancelRun).
 */
async function* followRun(
  firstResponse: Response | null,
  runIdHint: string | undefined,
  signal?: AbortSignal,
  afterSeq = 0
): AsyncIterable<StreamEvent> {
  let runId = runIdHint;
  let lastSeq = afterSeq;
  let response = firstResponse;
  let failures = 0;
  let dropped = false;

  while (!signal?.aborted) {
    if (!response) {
      if (!runId) return;
      await waitUntilVisible(signal);
      if (signal?.aborted) return;
      try {
        response = await trackHub(fetch(`/api/runs/${encodeURIComponent(runId)}/stream?after=${lastSeq}`, {
          headers: buildHeaders(),
          signal
        }));
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        response = null;
      }
      if (response && response.status === 404) {
        // Run expired from the server buffer; its result is already persisted.
        yield { type: "end", data: { runId, status: "expired" } };
        return;
      }
      if (!response || !response.ok) {
        response = null;
        failures += 1;
        if (failures > 120) {
          throw new ApiError(0, "Lost connection to the hub; the agent keeps running on the server.");
        }
        await sleep(Math.min(1000 * failures, 5000), signal);
        continue;
      }
      if (dropped) yield { type: "reconnected", data: { runId } };
    }
    dropped = false;

    let ended = false;
    try {
      for await (const frame of readSseFrames(response, signal)) {
        failures = 0;
        if (frame.id !== undefined) lastSeq = Math.max(lastSeq, frame.id);
        if (frame.type === "run" && typeof frame.data.runId === "string") {
          runId = frame.data.runId;
        }
        if (frame.type === "ping") continue;
        if (frame.type === "end") ended = true;
        yield { type: frame.type, data: frame.data };
      }
      if (ended) return;
    } catch (err) {
      if ((err as Error).name === "AbortError" || signal?.aborted) return;
    }
    response = null;
    if (!ended && runId) {
      dropped = true;
      yield { type: "reconnecting", data: { runId } };
    }
    if (!runId) return;
  }
}

export async function* streamChat(
  req: {
    agent: string;
    persona?: string;
    prompt: string;
    conversationId?: string;
    threadId?: string;
    workspaceId?: string;
    mode?: ThreadMode;
    /** Dictated, typed or pasted (ADR 0042); walk capture reads only Luka's own turns. */
    provenance?: "owner_voice" | "owner_text" | "third_party";
    observedQuestionId?: string | null;
    clientSendId?: string;
    questionReply?: { messageId: string; answers: Record<string, string | string[]>; notes?: Record<string, string> };
    /** `agent` is final: mentions quoted inside the prompt do not reroute it. */
    explicitTarget?: boolean;
    /** Send and continue on another engine (ADR 0057): the thread moves to `agent` with this turn. */
    switchAgent?: boolean;
    /** Tidy up's frame (ADR 0061): the choice only; the server builds the lines and adds them. */
    tidyFrame?: TidyFrameChoice;
    /** What he marked in files of this thread (ADR 0082): the server looks them up and writes the lines. */
    fileMarks?: readonly FileMark[];
    projectStart?: ProjectStart;
    /** Files by id, in order (ADR 0064). Their contents never go through this request. */
    attachments?: AttachmentSendItemInput[];
    /** The draft these came from: the hub clears that revision once it accepts the message. */
    draftRevision?: number;
    preThreadKey?: string;
    /** Approval key matching the heavy-send check when Luka confirmed sending it. */
    heavySendApproval?: string;
    /** Approval keys for masked pictures Luka chose to send natively. */
    pictureSecretApprovals?: string[];
    /** A follow-up the hub holds: it sends its own copy. `auto`: the page sends it, not a tap. */
    followUp?: { id: string; auto: boolean };
  } & HandoffOptions,
  signal?: AbortSignal
): AsyncIterable<StreamEvent> {
  // Sent once. A lost answer is never sent again from here: the app reconciles by clientSendId.
  const res = await trackHub(fetch("/api/chat/stream", {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify(req),
    signal
  }));
  if (!res.ok || !res.body) {
    const { text, body } = await readErrorBody(res);
    throw new ApiError(res.status, text || `Stream failed (${res.status})`, body);
  }
  yield* followRun(res, undefined, signal);
}

export interface SentHandoffBrief {
  markdown: string;
  syncMode: "fresh_ledger" | "resume_delta";
  decisionReason: string;
  intent: string;
  fromAgent: string | null;
  toAgent: string;
  turnSeq: number;
  estimatedTokens: number;
  maxTokens: number;
}

/** The brief exactly as one turn's engine received it (ADR 0057). */
export async function fetchSentHandoffBrief(threadId: string, turnSeq: number, fellBack = false): Promise<SentHandoffBrief> {
  return apiJson<SentHandoffBrief>(
    `/api/threads/${encodeURIComponent(threadId)}/handoffs/${turnSeq}${fellBack ? "?fellBack=1" : ""}`
  );
}

/** Re-attaches to a run that is still executing on the server (e.g. after an app reload). */
export function streamRun(runId: string, signal?: AbortSignal, afterSeq = 0): AsyncIterable<StreamEvent> {
  return followRun(null, runId, signal, afterSeq);
}

/** `nextFollowUpId`: the follow-up that goes next (Steer). Without it, what waits is paused. */
export async function cancelRun(runId: string, nextFollowUpId?: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/cancel`, {
    method: "POST",
    body: JSON.stringify(nextFollowUpId ? { nextFollowUpId } : {})
  });
}

const followUpsPath = (threadId: string, id?: string) =>
  `/api/threads/${encodeURIComponent(threadId)}/follow-ups${id ? `/${encodeURIComponent(id)}` : ""}`;

/** Hands a follow-up with files to the hub (ADR 0064). The same id again returns the first one. */
export async function queueFollowUp(threadId: string, payload: {
  id: string;
  text: string;
  attachments: AttachmentSendItemInput[];
  options: QueuedFollowUpOptions;
  deviceId: string;
  draftRevision?: number;
}): Promise<{ item: QueuedFollowUp | null; sent: boolean }> {
  return apiJson(followUpsPath(threadId), { method: "POST", body: JSON.stringify(payload) });
}

/** Back into the draft. `item: null`: it was gone already; `draft` then says whether it is in the composer. */
export async function takeBackFollowUp(threadId: string, id: string, deviceId: string):
  Promise<{ item: QueuedFollowUp | null; draft: AttachmentDraftRecord; sent: boolean }> {
  return apiJson(`${followUpsPath(threadId, id)}/take-back`, { method: "POST", body: JSON.stringify({ deviceId }) });
}

export async function removeFollowUp(threadId: string, id: string): Promise<{ removed: boolean; sent: boolean }> {
  return apiJson(followUpsPath(threadId, id), { method: "DELETE" });
}

export async function fetchActiveRun(threadId: string): Promise<RunSnapshotWithState | null> {
  const data = await apiJson<{ run: RunSnapshotWithState | null }>(
    `/api/threads/${encodeURIComponent(threadId)}/run`
  );
  return data.run;
}
