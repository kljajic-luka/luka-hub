import type { ThreadMessage } from "../types.ts";
import { isLiveQuestionCard } from "./decisions.ts";
import { clearQuestionDraft } from "./questionDrafts.ts";

/**
 * The answer went out and no word came back from the hub: no acknowledgement, no refusal. It may
 * be stored. Only the thread, read again, can say (ADR 0079 decision 3).
 */
export class AnswerUnconfirmed extends Error {
  override readonly name = "AnswerUnconfirmed";
}

/**
 * Where an answer stands once the thread is read after its send went quiet:
 * `ours` the thread holds an answer with this send id, so this page sent it;
 * `elsewhere` the question took another answer (another tab, another device);
 * `missing` the question still waits, so nothing arrived and it can be sent again.
 */
export type ReplyArrival = "ours" | "elsewhere" | "missing";

export function replyArrival(messages: readonly ThreadMessage[], questionId: string, sendId: string): ReplyArrival {
  if (messages.some((m) => m.role === "user" && m.metadata?.clientSendId === sendId)) return "ours";
  return isLiveQuestionCard(messages, questionId) ? "missing" : "elsewhere";
}

export const NOT_STORED = "Your answer did not reach the hub. Nothing was stored, so you can send it again.";

/**
 * The thread, read again, said the question still waits: nothing was stored. The card shows this
 * calmly in place of a network error and keeps the picks and the note for the next Send.
 */
export class AnswerNotStored extends Error {
  override readonly name = "AnswerNotStored";
  constructor() {
    super(NOT_STORED);
  }
}

/** A fresh id for one send of an answer, `reply-…` from the dock or `card-…` from the thread. */
export function newSendId(from: "reply" | "card"): string {
  return `${from}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Reads the thread again and says where an unconfirmed answer went, or null when the read fails.
 * Never sends. An answer found by its own send id was taken, so its draft goes as it would have
 * with the acknowledgement. Reply and the card in the thread both settle through this.
 */
export async function answerArrival(
  reread: () => Promise<readonly ThreadMessage[] | undefined>,
  messageId: string,
  sendId: string
): Promise<ReplyArrival | null> {
  let messages: readonly ThreadMessage[] | undefined;
  try {
    messages = await reread();
  } catch {
    return null;
  }
  const arrival = replyArrival(messages ?? [], messageId, sendId);
  if (arrival === "ours") clearQuestionDraft(messageId);
  return arrival;
}

/** The Reply panel while it checks an unconfirmed answer, or after the check said it never arrived. */
export type ReplyCheck = "checking" | "failed" | "missing";

/** The panel's line when it shows no card: why, and whether a Retry of the check belongs beside it. */
export function replyPanelNote(o: { check: ReplyCheck | null; loading: boolean; loadError: string | null; arrived: boolean }): { text: string; busy: boolean; retry: boolean } {
  if (o.check === "checking") return { text: "Checking whether your answer arrived…", busy: true, retry: false };
  if (o.check === "failed") return { text: "Could not reach the hub to check whether your answer arrived. It is not sent again.", busy: false, retry: true };
  if (o.loading && !o.loadError) return { text: "Loading the question…", busy: true, retry: false };
  if (o.loadError) return { text: o.loadError, busy: false, retry: false };
  if (o.arrived) return { text: "Your answer arrived. Nothing else waits for an answer here.", busy: false, retry: false };
  return { text: "Nothing waits for an answer here now. It may have been answered somewhere else.", busy: false, retry: false };
}
