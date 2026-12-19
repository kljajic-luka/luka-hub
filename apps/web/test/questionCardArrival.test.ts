import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { InteractiveQuestionCard } from "../src/components/InteractiveQuestionCard.tsx";
import { QuestionFlow } from "../src/components/questions/QuestionFlow.tsx";
import type { InteractiveQuestion, ThreadMessage } from "../src/types.ts";
import {
  AnswerNotStored,
  AnswerUnconfirmed,
  NOT_STORED,
  answerArrival,
  heldAnswer,
  holdAnswer,
  newSendId,
  sendAnswerOnce,
  settleAnswer,
  type ReplyCheck
} from "../src/utils/replyArrival.ts";

const questions: InteractiveQuestion[] = [
  { id: "q4", question: "Load-in time?", options: [{ label: "Five", recommended: true }, { label: "Six" }] }
];
const ask = { id: "a1", threadId: "t1", role: "assistant", content: "", metadata: { questions } } as ThreadMessage;
const answered = (sendId?: string): ThreadMessage[] => [
  { ...ask, metadata: { questions, questionAnswers: { q4: "Six" } } } as ThreadMessage,
  { id: "u1", threadId: "t1", role: "user", content: "Six", metadata: { questionReplyTo: "a1", ...(sendId ? { clientSendId: sendId } : {}) } } as ThreadMessage
];

describe("the question card after a lost acknowledgement (ADR 0079 decision 3)", () => {
  it("settles by reading the thread again, the same way as Reply, and never sends", async () => {
    let reads = 0;
    const reread = (messages: ThreadMessage[]) => async () => {
      reads += 1;
      return messages;
    };
    expect(await answerArrival(reread(answered("card-1")), "a1", "card-1")).toBe("ours");
    expect(await answerArrival(reread(answered("reply-9")), "a1", "card-1")).toBe("elsewhere");
    expect(await answerArrival(reread([ask]), "a1", "card-1")).toBe("missing");
    // A read that fails is no verdict: the card holds Send back and offers Retry.
    expect(await answerArrival(async () => { throw new TypeError("Failed to fetch"); }, "a1", "card-1")).toBeNull();
    expect(reads).toBe(3);
  });

  it("gives each send its own id, named for where it was sent from", () => {
    const a = newSendId("card");
    expect(a).toMatch(/^card-\d+-[a-z0-9]+$/);
    expect(newSendId("card")).not.toBe(a);
    expect(newSendId("reply")).toMatch(/^reply-/);
  });

  it("says nothing was stored calmly, never as a network error", () => {
    const err = new AnswerNotStored();
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe(NOT_STORED);
    expect(err.message).not.toMatch(/Failed to fetch/);
  });

  const card = (check: ReplyCheck | null) =>
    renderToStaticMarkup(createElement(QuestionFlow, {
      variant: "inline",
      messageId: "a1",
      questions,
      heading: "Decision",
      busy: false,
      onSubmit: async () => undefined,
      check,
      onRetryCheck: () => undefined
    }));

  it("holds the options and Send back while it checks, with Retry once the check fails", () => {
    const checking = card("checking");
    expect(checking).toContain('data-question-card="true"');
    expect(checking).toContain("Checking whether your answer arrived…");
    expect(checking).not.toContain("data-option");
    expect(checking).not.toContain("data-submit");
    expect(checking).not.toContain("data-retry-check");
    const failed = card("failed");
    expect(failed).toContain('data-question-card="true"');
    expect(failed).toContain("data-retry-check");
    expect(failed).toContain("It is not sent again.");
    expect(failed).not.toContain("data-option");
    expect(failed).not.toContain("data-submit");
    expect(failed).not.toMatch(/Failed to fetch|role="alert"/);
  });

  it("shows the picks again with a calm word once the thread says nothing arrived", () => {
    const missing = card("missing");
    expect(missing).toContain("data-option");
    expect(missing).toContain("data-submit");
    expect(missing).toContain(NOT_STORED);
    expect(missing).toContain('data-reply-note="missing"');
    expect(missing).not.toContain('role="alert"');
    expect(card(null)).not.toContain(NOT_STORED);
  });

  it("starts as the plain card", () => {
    const html = renderToStaticMarkup(createElement(InteractiveQuestionCard, {
      messageId: "a1",
      questions,
      busy: false,
      onSubmitAnswers: async () => undefined,
      onCheckAnswer: async () => "ours"
    }));
    expect(html).toContain("data-submit");
    expect(html).not.toContain("data-retry-check");
  });
});

describe("the card's lost answer survives leaving the thread (ADR 0079 decision 3)", () => {
  afterEach(() => {
    holdAnswer("t1", null);
    holdAnswer("t2", null);
  });

  /** The card as it mounts again when the thread comes back on screen. */
  const mounted = (threadId = "t1") => renderToStaticMarkup(createElement(InteractiveQuestionCard, {
    messageId: "a1",
    questions,
    busy: false,
    threadId,
    onSubmitAnswers: async () => undefined,
    onCheckAnswer: async () => null
  }));
  const failing = async (): Promise<readonly ThreadMessage[]> => {
    throw new TypeError("Failed to fetch");
  };

  it("comes back held with Retry while the hub is still out of reach, never with a second Send", async () => {
    expect(await settleAnswer("t1", "a1", "card-1", failing)).toBeNull();
    expect(heldAnswer("t1")).toEqual({ messageId: "a1", sendId: "card-1", phase: "failed" });
    const back = mounted();
    expect(back).toContain("data-retry-check");
    expect(back).toContain("It is not sent again.");
    expect(back).not.toContain("data-submit");
    expect(back).not.toContain("data-option");
    expect(back).not.toMatch(/Failed to fetch|role="alert"/);
    // Another thread's card is its own.
    expect(mounted("t2")).toContain("data-submit");
  });

  it("comes back still checking while the check is on its way", async () => {
    let release!: () => void;
    const slow = settleAnswer("t1", "a1", "card-1", () => new Promise((resolve) => (release = () => resolve([ask]))));
    const back = mounted();
    expect(back).toContain("Checking whether your answer arrived…");
    expect(back).not.toContain("data-submit");
    release();
    expect(await slow).toBe("missing");
    // Settled as never stored: the picks and Send come back with the calm line.
    const missing = mounted();
    expect(missing).toContain("data-submit");
    expect(missing).toContain(NOT_STORED);
  });

  it("lets the held answer go once the thread holds it, ours or another's", async () => {
    await settleAnswer("t1", "a1", "card-1", failing);
    expect(await settleAnswer("t1", "a1", "card-1", async () => answered("card-1"))).toBe("ours");
    expect(heldAnswer("t1")).toBeUndefined();
    await settleAnswer("t1", "a1", "card-2", failing);
    expect(await settleAnswer("t1", "a1", "card-2", async () => answered("reply-9"))).toBe("elsewhere");
    expect(heldAnswer("t1")).toBeUndefined();
    expect(mounted()).toContain("data-submit");
  });

  it("is shared with Reply: an answer held from the dock holds the card too", async () => {
    await settleAnswer("t1", "a1", "reply-1", failing);
    expect(mounted()).toContain("data-retry-check");
    // A held answer of an earlier question leaves this one alone.
    holdAnswer("t1", { messageId: "a0", sendId: "card-0", phase: "failed" });
    expect(mounted()).toContain("data-submit");
  });

  it("a new send starts clean, and a check that settles late never overwrites it", async () => {
    let release!: () => void;
    const late = settleAnswer("t1", "a1", "card-1", () => new Promise((_, reject) => (release = () => reject(new TypeError("Failed to fetch")))));
    const lost = () => Promise.reject(new AnswerUnconfirmed("Failed to fetch"));
    const again = sendAnswerOnce({ threadId: "t1", from: "card", send: lost, settle: (id) => settleAnswer("t1", "a1", id, async () => [ask]) });
    await expect(again).rejects.toBeInstanceOf(AnswerNotStored);
    const newer = heldAnswer("t1");
    expect(newer?.phase).toBe("missing");
    release();
    expect(await late).toBeNull();
    expect(heldAnswer("t1")).toEqual(newer);
  });
});
