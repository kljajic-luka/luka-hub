import type { ThreadMessage } from "../types.ts";
import { isLiveQuestionCard } from "./decisions.ts";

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
