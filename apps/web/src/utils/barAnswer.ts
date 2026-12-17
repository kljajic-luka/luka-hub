// Answer in the bar (ADR 0073 F72 A, motion kickoff M12). On a phone, "Write my own answer"
// borrows the message bar instead of a field inside the card: no second keyboard bar and no
// page pan. The bar is bound to one card, one question and one thread. The thread's own draft
// (its words, caret and files) is never written while the bar is borrowed, so cancel, a failed
// send, a newer question or an answer from another device all give it back exactly. Pure.
import { barAnswerKey } from "./decisions.ts";

export interface BarAnswerTarget {
  threadId: string;
  messageId: string;
  questionId: string;
  question: string;
  multiSelect: boolean;
}

export interface BarAnswerSession extends BarAnswerTarget {
  /** Each borrow gets a new ticket: a late release or result from an earlier one changes nothing. */
  ticket: number;
}

export interface BarAnswerState {
  session: BarAnswerSession | null;
  sending: boolean;
  /** Why the last send from the bar did not go, in plain words. */
  error: string | null;
}

export type BarAnswerEvent =
  | { type: "borrow"; session: BarAnswerSession }
  /** Cancel, the card left the screen (answered, replaced, another thread), or the answer went. */
  | { type: "release"; ticket: number }
  | { type: "sending"; ticket: number }
  | { type: "failed"; ticket: number; error: string };

export const BAR_ANSWER_IDLE: BarAnswerState = { session: null, sending: false, error: null };

export function barAnswerReducer(state: BarAnswerState, event: BarAnswerEvent): BarAnswerState {
  switch (event.type) {
    case "borrow":
      return { session: event.session, sending: false, error: null };
    case "release":
      return state.session?.ticket === event.ticket ? BAR_ANSWER_IDLE : state;
    case "sending":
      return state.session?.ticket === event.ticket ? { ...state, sending: true, error: null } : state;
    case "failed":
      return state.session?.ticket === event.ticket ? { ...state, sending: false, error: event.error } : state;
  }
}

export interface BarBinding {
  /** The key the bar writes under: the answer's while it is borrowed, else the thread's draft. */
  key: string;
  text: string;
  /** The borrowed session, when it belongs to the thread on screen. */
  answering: BarAnswerSession | null;
}

/**
 * What the message bar holds now. Only a session for the thread on screen borrows it: a
 * session left over from another thread never shows its answer in this thread's bar.
 */
export function barBinding(
  state: BarAnswerState,
  on: { threadId: string | null; draftKey: string; draftText: string; answerText: (messageId: string, questionId: string) => string }
): BarBinding {
  const s = state.session;
  if (!s || !on.threadId || s.threadId !== on.threadId) return { key: on.draftKey, text: on.draftText, answering: null };
  return { key: barAnswerKey(s.messageId, s.questionId), text: on.answerText(s.messageId, s.questionId), answering: s };
}
