import { useCallback, useLayoutEffect, useMemo, useReducer, useRef, type RefObject } from "react";
import { setQuestionDraft, useQuestionDraft } from "../utils/questionDrafts.ts";
import { withOwnAnswer } from "../utils/questionCard.ts";
import {
  BAR_ANSWER_IDLE,
  barAnswerReducer,
  barBinding,
  type BarAnswerSession,
  type BarAnswerTarget
} from "../utils/barAnswer.ts";

/** What a question card hands the bar when Luka writes his own answer (ADR 0073 F72 A). */
export interface BarAnswerRequest extends BarAnswerTarget {
  /**
   * The card's own send: one question sends the card, a batch moves to the next question.
   * Resolves to why it did not go, or null once it went.
   */
  submit: () => Promise<string | null>;
  /** The bar gave the answer back unsent (Cancel): the card takes focus back. */
  onCancel: () => void;
}

/** What a card sees of the bar: who holds it, and how to borrow and give it back. */
export interface BarAnswerHost {
  holder: { messageId: string; questionId: string } | null;
  borrow: (request: BarAnswerRequest) => number;
  release: (ticket: number) => void;
}

export interface BarAnswer {
  key: string;
  text: string;
  question: string;
  sending: boolean;
  error: string | null;
  setText: (text: string) => void;
  /** The bar's send. `accepted` drops the iPhone keyboard while the bar still holds the answer. */
  submit: (accepted?: (target: string) => void) => Promise<void>;
  cancel: () => void;
}

/**
 * The message bar, lent to one question card at a time. `enabled` on a phone's bar only: the
 * Mac keeps the field inside the card. Returns the host the cards borrow from, and the bar's
 * binding: the answer while borrowed (`answer`), else the thread's own draft untouched.
 */
export function useBarAnswer(opts: {
  enabled: boolean;
  threadId: string | null;
  draftKey: string;
  draftText: string;
  /** The page's own field, when it has one: its caret comes back after the answer. */
  field?: RefObject<HTMLTextAreaElement | null>;
}) {
  const { enabled, threadId, draftKey, draftText, field } = opts;
  const [state, dispatch] = useReducer(barAnswerReducer, BAR_ANSWER_IDLE);
  const stateRef = useRef(state);
  stateRef.current = state;
  const requests = useRef(new Map<number, BarAnswerRequest>());
  const accepted = useRef<{ ticket: number; done: (target: string) => void } | null>(null);
  const nextTicket = useRef(0);
  const caret = useRef<{ key: string; text: string; start: number; end: number } | null>(null);
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;

  const borrow = useCallback((request: BarAnswerRequest) => {
    const ticket = ++nextTicket.current;
    requests.current.clear();
    requests.current.set(ticket, request);
    const el = field?.current;
    caret.current = el ? { key: draftKeyRef.current, text: el.value, start: el.selectionStart, end: el.selectionEnd } : null;
    const session: BarAnswerSession = {
      ticket, threadId: request.threadId, messageId: request.messageId, questionId: request.questionId,
      question: request.question, multiSelect: request.multiSelect
    };
    dispatch({ type: "borrow", session });
    return ticket;
  }, [field]);

  const release = useCallback((ticket: number) => {
    // Sent from the bar and now gone (the card turned into its record): the keyboard goes too.
    if (accepted.current?.ticket === ticket && stateRef.current.sending) accepted.current.done("answer");
    if (accepted.current?.ticket === ticket) accepted.current = null;
    requests.current.delete(ticket);
    dispatch({ type: "release", ticket });
  }, []);

  const holdingMessage = state.session?.messageId ?? null;
  const holdingQuestion = state.session?.questionId ?? null;
  const host = useMemo<BarAnswerHost | undefined>(
    () => enabled
      ? { holder: holdingMessage && holdingQuestion ? { messageId: holdingMessage, questionId: holdingQuestion } : null, borrow, release }
      : undefined,
    [enabled, holdingMessage, holdingQuestion, borrow, release]
  );

  const [answerDraft] = useQuestionDraft(state.session?.messageId ?? "");
  const binding = barBinding(state, {
    threadId: enabled ? threadId : null,
    draftKey,
    draftText,
    answerText: (_m, q) => answerDraft.customText[q] ?? ""
  });
  const session = binding.answering;

  // Back from an answer: the page's own field gets its caret where it was, if nothing changed.
  const wasAnswering = useRef(false);
  useLayoutEffect(() => {
    const answering = Boolean(session);
    if (wasAnswering.current && !answering) {
      const saved = caret.current;
      const el = field?.current;
      caret.current = null;
      if (saved && el && saved.key === draftKey && el.value === saved.text) {
        try {
          el.setSelectionRange(saved.start, saved.end);
        } catch {
          // A field that is not in the page has no selection to restore.
        }
      }
    }
    wasAnswering.current = answering;
  }, [session, field, draftKey]);

  const setText = useCallback((text: string) => {
    const s = stateRef.current.session;
    if (!s) return;
    setQuestionDraft(s.messageId, (prev) => withOwnAnswer(prev, { id: s.questionId, multiSelect: s.multiSelect }, text));
  }, []);

  const submit = useCallback(async (done?: (target: string) => void) => {
    const { session: s, sending } = stateRef.current;
    const request = s ? requests.current.get(s.ticket) : undefined;
    if (!s || !request || sending) return;
    accepted.current = done ? { ticket: s.ticket, done } : null;
    dispatch({ type: "sending", ticket: s.ticket });
    let error: string | null;
    try {
      error = await request.submit();
    } catch (err) {
      error = err instanceof Error ? err.message : "Could not send the answer.";
    }
    if (stateRef.current.session?.ticket !== s.ticket) return;
    if (error) {
      accepted.current = null;
      dispatch({ type: "failed", ticket: s.ticket, error });
      return;
    }
    accepted.current?.done("answer");
    accepted.current = null;
    requests.current.delete(s.ticket);
    dispatch({ type: "release", ticket: s.ticket });
  }, []);

  const cancel = useCallback(() => {
    const s = stateRef.current.session;
    // A send on its way cannot be called back: Cancel waits for its result.
    if (!s || stateRef.current.sending) return;
    const request = requests.current.get(s.ticket);
    release(s.ticket);
    request?.onCancel();
  }, [release]);

  const answer: BarAnswer | null = session
    ? { key: binding.key, text: binding.text, question: session.question, sending: state.sending, error: state.error, setText, submit, cancel }
    : null;
  return { host, answer };
}
