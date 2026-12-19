import { useState } from "react";
import type { InteractiveQuestion } from "../types.ts";
import type { BarAnswerHost } from "../hooks/useBarAnswer.ts";
import type { SendTarget } from "../utils/sendTargets.ts";
import { AnswerNotStored, AnswerUnconfirmed, newSendId, type ReplyArrival, type ReplyCheck } from "../utils/replyArrival.ts";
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
   * or null when the read fails. Never sends.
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
  /** Where an unconfirmed send stands: being checked, the check failed, or it never arrived. */
  const [check, setCheck] = useState<{ phase: ReplyCheck; sendId: string } | null>(null);

  async function settle(sendId: string): Promise<ReplyArrival | null> {
    if (!onCheckAnswer) return null;
    setCheck({ phase: "checking", sendId });
    const arrival = await onCheckAnswer(messageId, sendId);
    // Ours or elsewhere: the thread now holds the answer and shows its receipt in this card's place.
    setCheck(arrival === null ? { phase: "failed", sendId } : arrival === "missing" ? { phase: "missing", sendId } : null);
    return arrival;
  }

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
      check={check?.phase ?? null}
      onRetryCheck={() => {
        if (check) void settle(check.sendId);
      }}
      onSubmit={async (answers, formatted, target, notes) => {
        setCheck(null);
        const sendId = newSendId("card");
        try {
          await onSubmitAnswers(messageId, answers, formatted, target, notes, sendId);
        } catch (err) {
          // The hub may hold it though the page never heard: only this send id can say it is ours.
          if (!(err instanceof AnswerUnconfirmed) || !onCheckAnswer) throw err;
          // A failed check holds the card (Retry, no Send); ours or elsewhere settle into the receipt.
          if ((await settle(sendId)) === "missing") throw new AnswerNotStored();
        }
      }}
    />
  );
}
