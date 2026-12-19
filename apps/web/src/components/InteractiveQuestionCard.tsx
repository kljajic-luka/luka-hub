import { useEffect } from "react";
import type { InteractiveQuestion } from "../types.ts";
import type { BarAnswerHost } from "../hooks/useBarAnswer.ts";
import type { SendTarget } from "../utils/sendTargets.ts";
import { holdsSend, sendAnswerOnce, useHeldAnswer, type ReplyArrival } from "../utils/replyArrival.ts";
import { QuestionFlow } from "./questions/QuestionFlow.tsx";

interface InteractiveQuestionCardProps {
  messageId: string;
  questions: InteractiveQuestion[];
  busy: boolean;
  onSubmitAnswers: (
    messageId: string,
    answers: Record<string, string | string[]>,
    formattedReply: string,
    /** Send and continue on this engine (ADR 0057); absent = the thread's own engine. */
    targetAgent?: string,
    /** Words beside a pick, by question (ADR 0079). */
    notes?: Record<string, string>,
    /** This card's id for the send: the thread, read again, proves an answer arrived by it. */
    clientSendId?: string
  ) => Promise<void>;
  /**
   * Reads the thread again after a send the hub never acknowledged and says where the answer went,
   * or null when the read fails. Never sends. It keeps the thread's held answer (`settleAnswer`).
   */
  onCheckAnswer?: (messageId: string, sendId: string) => Promise<ReplyArrival | null>;
  /** The other engines the answer can go to: Send becomes a split control. */
  sendTargets?: SendTarget[];
  /** The thread the card is in: a borrowed bar answers this card in this thread only. */
  threadId?: string;
  /** On a phone, the card's words borrow the message bar (ADR 0073 F72 A). Absent on the Mac. */
  answerInBar?: BarAnswerHost;
}

/**
 * A question card at the end of a thread (ADR 0048 C5, ADR 0079 decision 4). It carries
 * `data-question-card`, which Needs you jumps to, and is the same flow as Reply in the dock: one
 * draft per card, so an answer started in either place carries on in the other. A send the hub
 * never acknowledged is settled the way Reply settles it (decision 3): the thread, read again,
 * says whether this card's answer arrived; the card never sends it twice.
 */
export function InteractiveQuestionCard({ messageId, questions, busy, onSubmitAnswers, onCheckAnswer, sendTargets, threadId, answerInBar }: InteractiveQuestionCardProps) {
  /**
   * Where an unconfirmed send of this card stands, kept by thread beside Reply's: leaving the
   * thread and coming back finds it still checking or held with Retry, never a second Send.
   */
  const heldKey = threadId ?? `card:${messageId}`;
  const held = useHeldAnswer(heldKey);
  const own = held?.messageId === messageId ? held : undefined;

  // Back in the thread with a check that failed: it reads the thread again before anything else.
  useEffect(() => {
    if (own?.phase === "failed" && onCheckAnswer) void onCheckAnswer(messageId, own.sendId);
    // Once per mount: Retry is the way to check again after this.
  }, []);

  return (
    <QuestionFlow
      variant="inline"
      messageId={messageId}
      questions={questions}
      heading={questions.length === 1 ? "Decision" : `${questions.length} decisions`}
      busy={busy}
      sendTargets={sendTargets}
      threadId={threadId}
      answerInBar={answerInBar}
      micPlace="the question card"
      autoFocus
      check={own?.phase ?? null}
      onRetryCheck={() => {
        if (own && holdsSend(own) && onCheckAnswer) void onCheckAnswer(messageId, own.sendId);
      }}
      onSubmit={async (answers, formatted, target, notes) => {
        // A failed check holds the card (Retry, no Send); ours or elsewhere settle into the receipt.
        await sendAnswerOnce({
          threadId: heldKey,
          from: "card",
          send: (sendId) => onSubmitAnswers(messageId, answers, formatted, target, notes, sendId),
          settle: onCheckAnswer && ((sendId) => onCheckAnswer(messageId, sendId))
        });
      }}
    />
  );
}
