/**
 * What the hub offers Home in one tap (ADR 0067 decision 3, Calm slice 10c). The hub decides;
 * the app only shows an offer and sends back its ids. Mirrors
 * `apps/server/src/modules/homeActions/eligibility.ts`.
 */

export interface HomeAnswerOffer {
  threadId: string;
  workspaceId: string;
  messageId: string;
  questionId: string;
  question: string;
  options: [{ id: "a"; label: string }, { id: "b"; label: string }];
  /** The wait and option set this offer was made for. */
  revision: string;
  /** The hub runs the answer read-only: it can reply, never edit. */
  effect: "reply-only";
}

export interface HomeRetryOffer {
  threadId: string;
  workspaceId: string;
  failedMessageId: string;
  agent: string;
  diagnosis: string;
  unit: "turn";
  sideEffects: "none-recorded";
  revision: string;
}

export interface HomeOffers {
  answers: HomeAnswerOffer[];
  retries: HomeRetryOffer[];
  /** Waits and failures Home shows but cannot act on: Context or Inspect. */
  refused: Array<{ threadId: string; kind: "answer" | "retry"; reason: string }>;
}

/** The hub's answer to a command: accepted, or why not, with where the thread stands now. */
export interface HomeActionReply {
  outcome?: "accepted";
  duplicate?: boolean;
  code?: string;
  reason?: string;
  error?: string;
  status?: string;
  runId?: string | null;
  attemptId?: string | null;
}
