/**
 * Home's one-tap answer and retry (ADR 0067, Calm slice 10c), and the menu bar's answer
 * (ADR 0048 B3), which share one owner: the thread's own turn, started through
 * `/api/chat/stream`. Nothing here records an answer or starts a run by itself; the chat route
 * does both, under its thread reservation, so two devices can never both act.
 *
 * Every request names what it saw (workspace, thread, message, question, revision). The hub
 * checks each against the current state and refuses with a code when anything moved, so the
 * client fetches the current state instead of guessing.
 */
import type { Env, Hono } from "hono";
import type { RunSnapshot } from "../../runs.js";
import { menuAnswerTurn, type WaitingMessage } from "../../needsYou.js";
import {
  homeAnswerOffer,
  homeAnswerTurn,
  homeRetryOffer,
  retrySendId,
  type HomeAnswerOffer,
  type HomeAnswerRefusal,
  type HomeRetryOffer,
  type HomeRetryRefusal,
  type MessageFacts,
  type ThreadFacts
} from "./eligibility.js";

interface Thread extends ThreadFacts {
  activeAgent: string;
  mode: string;
}

interface Message extends MessageFacts {
  threadId: string;
  role: string;
  content: string;
}

export interface HomeActionDeps {
  getThread(id: string): Thread | null;
  listMessages(threadId: string): readonly Message[];
  getMessage(id: string): Message | null;
  /** The hub's status of every thread that is not idle. */
  statuses(): ReadonlyArray<{ threadId: string; status: string; reason: string | null; since: string }>;
  statusOf(threadId: string): { status: string; reason: string | null; since: string };
  /** What the latest reply waits for, read from the message itself. */
  waitOf(threadId: string): "question" | "plan" | null;
  activeRun(threadId: string): RunSnapshot | undefined;
  /** The turn an earlier request with this send id started. */
  earlierSend(threadId: string, clientSendId: string): { userMessageId: string; runId: string } | null;
  isUsageLimit(code: unknown): boolean;
  /** A Deep Research decision card: answering it rewrites a ledger (ADR 0044), so never from Home. */
  isResearchDecision(messageId: string): boolean;
  /** Answering this would also record a decision in the project's STATE.md (a commit), so never from Home. */
  recordsDecision(thread: Thread, question: string): Promise<boolean>;
  isRepo(workspaceId: string): boolean;
  availableAgents(): Promise<string[]>;
  /** Throws when the thread belongs to the auto-run supervisor. */
  refuseAutoRun(threadId: string, what: string): void;
  /** Starts a turn through the chat route with this request's headers; returns its response. */
  /** `c` is the route's request (for its headers) and the server's env. */
  dispatch(c: { req: { raw: Request; json(): Promise<unknown> }; env: unknown }, payload: Record<string, unknown>): Promise<Response>;
}

export interface HomeOffers {
  answers: HomeAnswerOffer[];
  retries: HomeRetryOffer[];
  /** Waits and failures Home cannot act on: it shows them and opens Context or Inspect. */
  refused: Array<{ threadId: string; kind: "answer"; reason: HomeAnswerRefusal } | { threadId: string; kind: "retry"; reason: HomeRetryRefusal }>;
}

const SEND_ID = /^[A-Za-z0-9_.:-]{1,100}$/;

/** The latest assistant message, and the user turn just before it. System notices are skipped. */
function lastExchange(messages: readonly Message[]): { reply: Message | null; request: Message | null } {
  const conversational = messages.filter((m) => m.role === "assistant" || m.role === "user");
  const last = conversational.at(-1) ?? null;
  if (!last || last.role !== "assistant") return { reply: null, request: null };
  const before = conversational.at(-2) ?? null;
  return { reply: last, request: before?.role === "user" ? before : null };
}

function answerDecision(deps: HomeActionDeps, thread: Thread) {
  const status = deps.statusOf(thread.id);
  // Both must agree: the hub's status says it waits, and the message itself still asks.
  const wait = status.status === "needs-you" ? deps.waitOf(thread.id) : null;
  const { reply } = lastExchange(deps.listMessages(thread.id));
  const decision = homeAnswerOffer({ thread, wait: wait ? { reason: wait, since: status.since } : null, message: reply });
  return decision.ok && deps.isResearchDecision(decision.offer.messageId) ? { ok: false as const, reason: "other-card" as const } : decision;
}

/** The decision and the request it was made on, read once, so the retry sends exactly what was checked. */
function retryDecision(deps: HomeActionDeps, thread: Thread) {
  if (deps.statusOf(thread.id).status !== "error" || deps.activeRun(thread.id)) {
    return { ok: false as const, reason: "not-failed" as const };
  }
  const { reply, request } = lastExchange(deps.listMessages(thread.id));
  const decision = homeRetryOffer({ thread, failed: reply, request, isUsageLimit: deps.isUsageLimit });
  return decision.ok && request ? { ...decision, request } : decision.ok ? { ok: false as const, reason: "no-request" as const } : decision;
}

/** Every wait and failure Home could act on now, for the activity poll. Auto-run threads are left out. */
export function homeOffers(deps: HomeActionDeps): HomeOffers {
  const out: HomeOffers = { answers: [], retries: [], refused: [] };
  for (const s of deps.statuses()) {
    if (s.status !== "needs-you" && s.status !== "error") continue;
    const thread = deps.getThread(s.threadId);
    if (!thread || thread.autoRunId || thread.archivedAt) continue;
    if (s.status === "needs-you") {
      const d = answerDecision(deps, thread);
      if (d.ok) out.answers.push(d.offer);
      else out.refused.push({ threadId: thread.id, kind: "answer", reason: d.reason });
    } else {
      const d = retryDecision(deps, thread);
      if (d.ok) out.retries.push(d.offer);
      else out.refused.push({ threadId: thread.id, kind: "retry", reason: d.reason });
    }
  }
  return out;
}

type Body = Record<string, unknown>;
const str = (body: Body, key: string) => (typeof body[key] === "string" ? (body[key] as string) : "");

async function readBody(c: { req: { json(): Promise<unknown> } }): Promise<Body | null> {
  try {
    const body = (await c.req.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Body) : null;
  } catch {
    return null;
  }
}

/** Where things stand on a thread after an action, so a client never has to guess. */
function current(deps: HomeActionDeps, threadId: string) {
  const status = deps.statusOf(threadId);
  const run = deps.activeRun(threadId);
  return { status: status.status, since: status.since, runId: run?.id ?? null };
}

/** The chat route's refusal, kept as a typed conflict. */
async function refused(res: Response): Promise<{ error: string }> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return { error: body.error ?? "The hub refused this" };
}

export function registerHomeActionRoutes<E extends Env>(app: Hono<E>, deps: HomeActionDeps): void {
  // Home's answer: ids only. The words, the option labels and the reply are the hub's own, so no
  // draft, file, default or typed reply from any device can ride along.
  app.post("/api/home/answer", async (c) => {
    const body = await readBody(c);
    if (!body) return c.json({ error: "A JSON body is required", code: "bad_request" }, 400);
    const threadId = str(body, "threadId");
    const clientSendId = str(body, "clientSendId");
    if (!SEND_ID.test(clientSendId)) return c.json({ error: "clientSendId is required", code: "bad_request" }, 400);
    const thread = deps.getThread(threadId);
    if (!thread) return c.json({ error: "This thread is gone", code: "thread_gone" }, 404);
    if (thread.workspaceId !== str(body, "workspaceId")) {
      return c.json({ error: "This thread belongs to another project", code: "wrong_workspace" }, 409);
    }

    // The same tap again, from this device or a lost answer: the first acceptance stands.
    const messageId = str(body, "messageId");
    const asked = deps.getMessage(messageId);
    const mine = asked?.threadId === thread.id
      ? deps.listMessages(thread.id).find((m) => m.role === "user" && m.metadata?.questionReplyTo === messageId && m.metadata?.clientSendId === clientSendId)
      : undefined;
    if (mine) return c.json({ outcome: "accepted", duplicate: true, userMessageId: mine.id, ...current(deps, thread.id) });

    const decision = answerDecision(deps, thread);
    if (!decision.ok) {
      const code = decision.reason === "not-waiting" || decision.reason === "answered" ? "moved_on" : "not_offered";
      return c.json({ error: code === "moved_on" ? "This question was already answered or has moved on" : "Answer this one in the thread", code, reason: decision.reason, ...current(deps, thread.id) }, 409);
    }
    const offer = decision.offer;
    if (offer.messageId !== messageId || offer.questionId !== str(body, "questionId") || offer.revision !== str(body, "revision")) {
      return c.json({ error: "The question changed. Here is the current one", code: "stale", offer, ...current(deps, thread.id) }, 409);
    }
    const turn = homeAnswerTurn(offer, str(body, "optionId"));
    if (!turn) return c.json({ error: "That choice is not one of the two offered", code: "bad_option" }, 400);
    if (await deps.recordsDecision(thread, offer.question)) {
      return c.json({ error: "Answer this one in the thread", code: "not_offered", reason: "records-decision", ...current(deps, thread.id) }, 409);
    }

    const res = await deps.dispatch(c, {
      prompt: turn.prompt,
      threadId: thread.id,
      workspaceId: thread.workspaceId,
      agent: thread.activeAgent,
      mode: thread.mode,
      explicitTarget: true,
      readOnly: true,
      clientSendId,
      questionReply: { messageId: offer.messageId, answers: turn.answers }
    });
    if (!res.ok) {
      // Another device may have won the race: look again before calling it a conflict.
      const winner = deps.listMessages(thread.id).find((m) => m.role === "user" && m.metadata?.questionReplyTo === messageId);
      if (winner?.metadata?.clientSendId === clientSendId) {
        return c.json({ outcome: "accepted", duplicate: true, userMessageId: winner.id, ...current(deps, thread.id) });
      }
      const why = await refused(res);
      return c.json({ ...why, code: winner ? "answered_elsewhere" : "conflict", ...current(deps, thread.id) }, res.status === 400 ? 400 : 409);
    }
    // The run lives on in the hub; closing the stream only stops watching it.
    await res.body?.cancel().catch(() => undefined);
    const accepted = deps.listMessages(thread.id).find((m) => m.role === "user" && m.metadata?.questionReplyTo === messageId);
    return c.json({ outcome: "accepted", duplicate: false, userMessageId: accepted?.id ?? null, ...current(deps, thread.id) });
  });

  // Home's retry: the failed turn's own words again, once. The send id comes from the failure,
  // so every device that taps Retry names the same attempt and the hub runs it once.
  app.post("/api/home/retry", async (c) => {
    const body = await readBody(c);
    if (!body) return c.json({ error: "A JSON body is required", code: "bad_request" }, 400);
    const thread = deps.getThread(str(body, "threadId"));
    if (!thread) return c.json({ error: "This thread is gone", code: "thread_gone" }, 404);
    if (thread.workspaceId !== str(body, "workspaceId")) {
      return c.json({ error: "This thread belongs to another project", code: "wrong_workspace" }, 409);
    }
    const failedMessageId = str(body, "failedMessageId");
    if (!failedMessageId) return c.json({ error: "failedMessageId is required", code: "bad_request" }, 400);
    const sendId = retrySendId(failedMessageId);
    const earlier = deps.earlierSend(thread.id, sendId);
    if (earlier) return c.json({ outcome: "accepted", duplicate: true, attemptId: earlier.runId, userMessageId: earlier.userMessageId, ...current(deps, thread.id) });

    const decision = retryDecision(deps, thread);
    if (!decision.ok) {
      return c.json({ error: "Open the failure to see what happened", code: "inspect", reason: decision.reason, ...current(deps, thread.id) }, 409);
    }
    const offer = decision.offer;
    if (offer.failedMessageId !== failedMessageId || offer.revision !== str(body, "revision")) {
      return c.json({ error: "This failure has moved on", code: "stale", offer, ...current(deps, thread.id) }, 409);
    }
    const { request } = decision;
    const res = await deps.dispatch(c, {
      prompt: request.content,
      threadId: thread.id,
      workspaceId: thread.workspaceId,
      agent: offer.agent,
      mode: thread.mode,
      explicitTarget: true,
      clientSendId: sendId,
      ...(request.metadata?.projectStart ? { projectStart: request.metadata.projectStart } : {}),
      ...(request.metadata?.tidyFrame ? { tidyFrame: request.metadata.tidyFrame } : {}),
      ...(request.metadata?.fileMarks ? { fileMarks: request.metadata.fileMarks } : {})
    });
    if (!res.ok) {
      const again = deps.earlierSend(thread.id, sendId);
      if (again) return c.json({ outcome: "accepted", duplicate: true, attemptId: again.runId, userMessageId: again.userMessageId, ...current(deps, thread.id) });
      return c.json({ ...(await refused(res)), code: "conflict", ...current(deps, thread.id) }, res.status === 400 ? 400 : 409);
    }
    await res.body?.cancel().catch(() => undefined);
    const started = deps.earlierSend(thread.id, sendId);
    return c.json({ outcome: "accepted", duplicate: false, attemptId: started?.runId ?? null, userMessageId: started?.userMessageId ?? null, ...current(deps, thread.id) });
  });

  // One-click answer from the Mac menu bar (ADR 0048 B3): a plan approval or a short
  // single-choice question, sent as the same turn the app would send, without opening it.
  // Kept as it was; only moved here so answers have one owner.
  app.post("/api/needs-you/:threadId/answer", async (c) => {
    const threadId = c.req.param("threadId");
    const body = (await readBody(c)) as { messageId?: string; choice?: string } | null;
    if (!body) return c.json({ error: "Invalid JSON body" }, 400);
    const thread = deps.getThread(threadId);
    if (!thread) return c.json({ error: `Unknown thread: ${threadId}` }, 404);
    deps.refuseAutoRun(thread.id, "a menu bar answer");
    const message = deps.listMessages(thread.id).findLast((m) => m.role === "assistant") ?? null;
    if (!message || message.id !== body.messageId || !deps.waitOf(threadId)) {
      return c.json({ error: "This thread has moved on. Open it to see the latest reply." }, 409);
    }
    const turn = typeof body.choice === "string" ? menuAnswerTurn(message as WaitingMessage, body.choice, { repo: deps.isRepo(thread.workspaceId) }) : null;
    if (!turn) return c.json({ error: "Answer this one in the app." }, 400);

    let agent: string = thread.activeAgent;
    if (turn.kind === "plan" && agent !== "claude" && agent !== "antigravity" && agent !== "codex") {
      // Building needs a coding agent, as "Start building" picks in the app.
      const coder = (await deps.availableAgents()).find((id) => id === "antigravity" || id === "claude");
      if (!coder) return c.json({ error: "Sign in to Antigravity or Claude first to edit code." }, 409);
      agent = coder;
    }
    const res = await deps.dispatch(c, {
      prompt: turn.prompt,
      threadId: thread.id,
      workspaceId: thread.workspaceId,
      agent,
      mode: turn.kind === "plan" ? "edit" : thread.mode,
      explicitTarget: true,
      ...(turn.kind === "question"
        ? { questionReply: { messageId: message.id, answers: turn.answers } }
        : { projectStart: { kind: "build", planId: message.id } })
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      return c.json({ error: err.error ?? "Could not send the answer" }, res.status as 400 | 404 | 409 | 500);
    }
    // The run lives on in the hub; closing the stream only stops watching it.
    await res.body?.cancel().catch(() => undefined);
    return c.json({ ok: true, threadId: thread.id });
  });
}
