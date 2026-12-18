import type { ReactNode } from "react";
import type { InteractiveQuestion } from "../types.ts";
import type { BarAnswerHost } from "../hooks/useBarAnswer.ts";
import type { SendTarget } from "../utils/sendTargets.ts";
import { QuestionFlow, type MicSlot } from "./questions/QuestionFlow.tsx";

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
    notes?: Record<string, string>
  ) => Promise<void>;
  /** The other engines the answer can go to: Send becomes a split control. */
  sendTargets?: SendTarget[];
  /** The thread the card is in: a borrowed bar answers this card in this thread only. */
  threadId?: string;
  /** On a phone, the card's words borrow the message bar (ADR 0073 F72 A). Absent on the Mac. */
  answerInBar?: BarAnswerHost;
  /** The microphone beside the card's field (ADR 0079). */
  mic?: (slot: MicSlot) => ReactNode;
}

/**
 * A question card at the end of a thread (ADR 0048 C5, ADR 0079 decision 4). It carries
 * `data-question-card`, which Needs you jumps to, and is the same flow as Reply in the dock: one
 * draft per card, so an answer started in either place carries on in the other.
 */
export function InteractiveQuestionCard({ messageId, questions, busy, onSubmitAnswers, sendTargets, threadId, answerInBar, mic }: InteractiveQuestionCardProps) {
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
      mic={mic}
      autoFocus
      onSubmit={(answers, formatted, target, notes) => onSubmitAnswers(messageId, answers, formatted, target, notes)}
    />
  );
}
