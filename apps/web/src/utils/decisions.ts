// Decisions inside a thread (build order session 13: ADR 0075 F34, ADR 0073 F72 A, S02).
// Pure: no DOM, no timers.
import type { ThreadMessage } from "../types.ts";

/**
 * What the thread's last turn waits for. The same rule as the hub's `waitOf`
 * (`apps/server/src/threadStatusStore.ts`), so the card, Soot, the status slot, Home and the
 * sidebar all say Needs you for the same turns: an unanswered question card, or else a plan
 * nothing has acted on. A later turn from Luka, a failure, a stop or a superseded card waits
 * for nothing.
 */
export type DecisionWait =
  | { kind: "question"; message: ThreadMessage }
  | { kind: "plan"; message: ThreadMessage };

export function decisionWait(messages: readonly ThreadMessage[]): DecisionWait | null {
  const latest = messages.findLast((m) => m.role === "user" || m.role === "assistant");
  if (!latest || latest.role !== "assistant") return null;
  const meta = latest.metadata;
  if (!meta || meta.questionSupersededBy || meta.error || meta.interrupted || meta.cancelled) return null;
  if (meta.questions?.length && meta.questionAnswers == null) return { kind: "question", message: latest };
  if (meta.kickoffPlan) return { kind: "plan", message: latest };
  return null;
}

/** True while `messageId` is the card the thread waits on: an answer to anything else is stale. */
export function isLiveQuestionCard(messages: readonly ThreadMessage[], messageId: string): boolean {
  const wait = decisionWait(messages);
  return wait?.kind === "question" && wait.message.id === messageId;
}

/**
 * The message bar's draft key while it holds a card's typed answer (ADR 0073 F72 A). Never a
 * thread's, a project's or Home's key, so the draft, its caret and its files stay where they
 * are. The iPhone app reads the prefix (`ComposerLogic.isAnswerKey`).
 */
export function barAnswerKey(messageId: string, questionId: string): string {
  return `answer:${messageId}:${questionId}`;
}

export type PlanCardKey = "approve" | "composer" | null;

/**
 * What a key does on a plan card waiting for approval (ADR 0048 C5): ⏎ on the card itself
 * approves, Esc goes to the composer. A held ⏎ never approves: the press that opened the
 * thread ("Review plan" on Home) can repeat into the card it focused.
 */
export function planCardKey(e: {
  key: string;
  repeat: boolean;
  modified: boolean;
  onCard: boolean;
  awaiting: boolean;
}): PlanCardKey {
  if (!e.awaiting || e.modified) return null;
  if (e.key === "Escape") return "composer";
  if (e.key === "Enter" && e.onCard && !e.repeat) return "approve";
  return null;
}
