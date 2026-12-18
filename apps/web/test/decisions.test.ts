import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { InteractiveQuestionCard } from "../src/components/InteractiveQuestionCard.tsx";
import { KickoffPlanCard } from "../src/components/KickoffPlanCard.tsx";
import { MessageList } from "../src/components/MessageList.tsx";
import type { BarAnswerHost } from "../src/hooks/useBarAnswer.ts";
import type { InteractiveQuestion, KickoffPlanData, ThreadMessage } from "../src/types.ts";
import { BAR_ANSWER_IDLE, barAnswerReducer, barBinding, type BarAnswerSession } from "../src/utils/barAnswer.ts";
import { calmStatus } from "../src/utils/calmStatus.ts";
import { barAnswerKey, decisionWait, isLiveQuestionCard, planCardKey } from "../src/utils/decisions.ts";
import { deriveMascotMood } from "../src/utils/mascot.ts";
import { blurNativeComposer, buildComposerMenu } from "../src/utils/nativeComposer.ts";
import { OTHER_KEY, ownAnswerName, withOwnAnswer } from "../src/utils/questionCard.ts";

// Build order session 13: decisions inside a thread (ADR 0075 F34, ADR 0073 F72 A, S02).

const at = (n: number) => `2026-12-17T10:00:0${n}.000Z`;
const user = (id: string, n: number, metadata?: ThreadMessage["metadata"]): ThreadMessage =>
  ({ id, threadId: "t1", role: "user", content: "Go", createdAt: at(n), ...(metadata ? { metadata } : {}) });
const reply = (id: string, n: number, metadata?: ThreadMessage["metadata"]): ThreadMessage =>
  ({ id, threadId: "t1", role: "assistant", agent: "claude", content: "Here.", createdAt: at(n), ...(metadata ? { metadata } : {}) });

const plan: KickoffPlanData = {
  v1Summary: "Week two of the **beginner** lessons",
  startingStep: "Write Monday's `rudiments` lesson",
  nextSteps: ["Wednesday: a **first** groove", "Friday: recap"]
};
const question: InteractiveQuestion = {
  id: "q1", question: "Use the woodblock or the rimshot for the click?",
  options: [{ label: "Woodblock", recommended: true }, { label: "Rimshot" }]
};

describe("what the thread waits on (the hub's waitOf, S02)", () => {
  it("is the open card, else a plan nothing acted on", () => {
    expect(decisionWait([user("u1", 1), reply("a1", 2, { questions: [question] })])).toMatchObject({ kind: "question", message: { id: "a1" } });
    expect(decisionWait([user("u1", 1), reply("a1", 2, { kickoffPlan: plan })])).toMatchObject({ kind: "plan", message: { id: "a1" } });
    // Open questions on a plan come first, as on the hub.
    expect(decisionWait([reply("a1", 2, { kickoffPlan: plan, questions: [question] })])?.kind).toBe("question");
  });

  it("is nothing after Luka's turn, a failure, a stop or a replaced card", () => {
    expect(decisionWait([reply("a1", 1, { kickoffPlan: plan }), user("u2", 2)])).toBeNull();
    for (const meta of [{ error: "boom" }, { cancelled: true }, { interrupted: true }, { questionSupersededBy: "u9" }]) {
      expect(decisionWait([reply("a1", 1, { kickoffPlan: plan, questions: [question], ...meta })])).toBeNull();
    }
    // Answered questions on the last turn leave the plan as what waits.
    expect(decisionWait([reply("a1", 1, { kickoffPlan: plan, questions: [question], questionAnswers: { q1: "Woodblock" } })])?.kind).toBe("plan");
    // A system note after the card changes nothing.
    const note = { ...reply("s1", 3), role: "system" as const };
    expect(decisionWait([reply("a1", 1, { questions: [question] }), note])?.kind).toBe("question");
  });

  it("names only the card the thread waits on as live", () => {
    const thread = [reply("a1", 1, { questions: [question] }), user("u2", 2), reply("a2", 3, { questions: [question] })];
    expect(isLiveQuestionCard(thread, "a2")).toBe(true);
    // An old screen still showing a1 cannot answer it.
    expect(isLiveQuestionCard(thread, "a1")).toBe(false);
    expect(isLiveQuestionCard([...thread, user("u3", 4)], "a2")).toBe(false);
  });

  it("says Needs you for a waiting plan in the status slot and through Soot", () => {
    const base = { streaming: false, activity: [], hasError: false, errorRecoverable: false, pendingQuestions: 0, isPendingGrok: false, recentlyFinished: true, changedFiles: 0 };
    expect(calmStatus(base).kind).toBe("done");
    const waiting = calmStatus({ ...base, planWaiting: true });
    expect(waiting).toMatchObject({ kind: "needs-you", text: "Needs you · Plan waiting for your approval" });
    // A question still leads.
    expect(calmStatus({ ...base, planWaiting: true, pendingQuestions: 1, question: "Allow a rest day?" }).text).toBe("Needs you · Allow a rest day?");
    expect(deriveMascotMood({ streaming: false, activity: [], elapsedSec: 0, planWaiting: true })).toMatchObject({ state: "waiting", tone: "amber" });
    expect(deriveMascotMood({ streaming: false, activity: [], elapsedSec: 0, planWaiting: true, pendingQuestionsCount: 1 }).narration).toContain("1 question");
  });
});

describe("the plan card (ADR 0075 F34)", () => {
  const render = (props: Partial<Parameters<typeof KickoffPlanCard>[0]> = {}) =>
    renderToStaticMarkup(createElement(KickoffPlanCard, {
      plan, busy: false, buildStarted: false, hasUnansweredQuestions: false, waiting: true, mode: "edit",
      canStartBuild: true, onStartBuilding: async () => undefined, ...props
    }));

  it("leads with the goal, the first step and Review plan, and renders Markdown", () => {
    const html = render();
    expect(html).toContain("Waiting for your approval");
    expect(html).toContain("<strong>beginner</strong>");
    expect(html).toContain("<code>rudiments</code>");
    expect(html).not.toContain("**");
    expect(html).toMatch(/<button[^>]*data-plan-review[^>]*aria-expanded="false"[^>]*>.*Review plan/);
    // The rest is folded in place: out of reach until Review plan opens it.
    expect(html).toMatch(/data-expanded="false" inert=""/);
    expect(html.indexOf("Review plan")).toBeLessThan(html.indexOf("Start building"));
    expect(html).toContain("3 steps");
  });

  it("names where the plan was saved only when the hub saved it, inside the plan", () => {
    expect(render()).not.toContain("Saved to");
    const saved = render({ plan: { ...plan, savedTo: "STATE.md" }, defaultOpen: true });
    expect(saved).toContain("Saved to STATE.md");
    expect(saved).toMatch(/data-expanded="true"/);
    expect(saved).toMatch(/aria-expanded="true"[^>]*>.*Hide plan/);
  });

  it("waits for approval only when the thread waits on it", () => {
    const later = render({ waiting: false });
    expect(later).not.toContain("Waiting for your approval");
    expect(later).not.toContain("data-question-card");
    expect(later).toContain("Start building");
    expect(render({ buildStarted: true })).toContain("Plan · Started");
    expect(render({ buildStarted: true })).not.toContain("Start building");
    expect(render({ hasUnansweredQuestions: true })).not.toContain("Waiting for your approval");
    // Plain words for the worktree.
    expect(render()).toContain("Builds in a separate copy of the project");
  });

  it("approves on a fresh ⏎ on the card only: never a held key, a button or Review plan", () => {
    const k = (over: Partial<Parameters<typeof planCardKey>[0]>) =>
      planCardKey({ key: "Enter", repeat: false, modified: false, onCard: true, awaiting: true, ...over });
    expect(k({})).toBe("approve");
    expect(k({ repeat: true })).toBeNull();
    expect(k({ onCard: false })).toBeNull();
    expect(k({ awaiting: false })).toBeNull();
    expect(k({ modified: true })).toBeNull();
    expect(k({ key: "Escape" })).toBe("composer");
    expect(k({ key: " " })).toBeNull();
  });

  it("is waiting in a thread only on the plan that is the last turn", () => {
    const list = (messages: ThreadMessage[]) => renderToStaticMarkup(createElement(MessageList, {
      messages, pendingGrokRequests: [], personas: [], busy: false, streamingMessageId: null, threadId: "t1", canEdit: true,
      threadMode: "edit", onStartKickoffStep: async () => undefined, onHandoff: async () => undefined,
      onCaptureFromMessage: async () => undefined, onCopyForGrok: async () => undefined, onSubmitGrokReply: async () => undefined,
      onOpenFileDiff: () => undefined, onOpenOutput: () => undefined, onSaveWhatWeLearned: () => undefined,
      onAnswerQuestions: async () => undefined, preserveAnchorDuringToggle: (_p: HTMLElement | null, t: () => void) => t()
    }));
    expect(list([user("u1", 1), reply("a1", 2, { kickoffPlan: plan })])).toContain("Waiting for your approval");
    // Answered decisions, then a reply: the hub no longer waits, so neither does the card.
    const answered = list([
      user("u1", 1), reply("a1", 2, { kickoffPlan: plan, questions: [question], questionAnswers: { q1: "Woodblock" } }),
      user("u2", 3, { questionReplyTo: "a1" }), reply("a2", 4)
    ]);
    expect(answered).not.toContain("Waiting for your approval");
    expect(answered).toContain("Review plan");
  });
});

describe("a card's answer in the message bar (ADR 0073 F72 A)", () => {
  const session = (ticket: number, over: Partial<BarAnswerSession> = {}): BarAnswerSession => ({
    ticket, threadId: "t1", messageId: "a1", questionId: "q1", question: question.question, multiSelect: false, ...over
  });
  const on = (threadId: string | null) => ({
    threadId, draftKey: "t1", draftText: "Half a thought about the release",
    answerText: (m: string, q: string) => (m === "a1" && q === "q1" ? "Try a softer woodblock" : "")
  });

  it("binds the bar to one card, question and thread, and leaves the draft as it was", () => {
    const idle = barBinding(BAR_ANSWER_IDLE, on("t1"));
    expect(idle).toEqual({ key: "t1", text: "Half a thought about the release", answering: null });
    const lent = barAnswerReducer(BAR_ANSWER_IDLE, { type: "borrow", session: session(1) });
    const answering = barBinding(lent, on("t1"));
    expect(answering.key).toBe(barAnswerKey("a1", "q1"));
    expect(answering.key).toBe("answer:a1:q1");
    expect(answering.text).toBe("Try a softer woodblock");
    // Another thread on screen never shows this answer in its bar.
    expect(barBinding(lent, on("t2"))).toMatchObject({ key: "t1", answering: null });
    expect(barBinding(lent, on(null)).answering).toBeNull();
    // Cancel gives back the exact draft.
    expect(barBinding(barAnswerReducer(lent, { type: "release", ticket: 1 }), on("t1"))).toEqual(idle);
  });

  it("keeps the answer and the session after a failed send, and ignores an older borrow's results", () => {
    let state = barAnswerReducer(BAR_ANSWER_IDLE, { type: "borrow", session: session(1) });
    state = barAnswerReducer(state, { type: "sending", ticket: 1 });
    expect(state.sending).toBe(true);
    state = barAnswerReducer(state, { type: "failed", ticket: 1, error: "These questions have already been answered" });
    expect(state).toMatchObject({ sending: false, error: "These questions have already been answered", session: { ticket: 1 } });
    // A newer question took the bar: the first borrow's late release or result changes nothing.
    state = barAnswerReducer(state, { type: "borrow", session: session(2, { messageId: "a2" }) });
    expect(barAnswerReducer(state, { type: "release", ticket: 1 })).toBe(state);
    expect(barAnswerReducer(state, { type: "failed", ticket: 1, error: "late" })).toBe(state);
    expect(barAnswerReducer(state, { type: "sending", ticket: 1 })).toBe(state);
    expect(state.error).toBeNull();
  });

  it("writes the bar's words beside the pick, which stays picked (ADR 0079 decision 4)", () => {
    const draft = { selected: { q1: ["Woodblock"] }, customText: {} };
    expect(withOwnAnswer(draft, { id: "q1" }, "Softer")).toEqual({ selected: { q1: ["Woodblock"] }, customText: { q1: "Softer" } });
    expect(withOwnAnswer({ selected: { q1: ["Woodblock", OTHER_KEY] }, customText: {} }, { id: "q1", multiSelect: true }, "Softer").selected.q1).toEqual(["Woodblock"]);
  });

  it("names the own-answer row by the words on screen first (WCAG 2.5.3, the craft gate's axe run)", () => {
    // The page's visible words, lower-cased with punctuation gone, must sit inside the name, as axe checks.
    const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
    const cases = [
      { text: "", held: false, chosen: false, shown: "Write my own answer" },
      { text: "", held: true, chosen: false, shown: "Write my own answer In the message bar" },
      { text: " Softer ", held: false, chosen: true, shown: "Softer" },
      { text: "Softer", held: true, chosen: true, shown: "Softer In the message bar" }
    ];
    for (const c of cases) {
      const name = ownAnswerName({ text: c.text, question: question.question, chosen: c.chosen, held: c.held });
      expect(plain(name).startsWith(plain(c.shown)), `${name} / ${c.shown}`).toBe(true);
    }
    expect(ownAnswerName({ text: "Softer", question: question.question, chosen: true, held: false })).toBe("Softer. Your own answer, chosen. Edit in the message bar");
  });

  it("turns the card's own-answer field into a button that lends the bar", () => {
    const host: BarAnswerHost = { holder: null, borrow: () => 1, release: () => undefined };
    const card = (answerInBar?: BarAnswerHost) => renderToStaticMarkup(createElement(InteractiveQuestionCard, {
      messageId: "a1", questions: [question], busy: false, threadId: "t1", answerInBar,
      onSubmitAnswers: async () => undefined
    }));
    const phone = card(host);
    expect(phone).toContain('data-own-answer="q1"');
    expect(phone).toContain(`aria-label="Write my own answer in the message bar, to ${question.question}"`);
    expect(phone).not.toContain("<textarea");
    // The Mac keeps the field inside the card, beside the picks (ADR 0079 decision 4).
    const mac = card(undefined);
    expect(mac).toMatch(/<textarea data-own-answer="q1"[^>]*placeholder="Or say or type your own answer…"/);
    // While the bar holds it, the row says so.
    expect(card({ ...host, holder: { messageId: "a1", questionId: "q1" } })).toContain("In the message bar");
  });

  it("draws a question with no options as a field alone, and one option as one choice", () => {
    const card = (options: { label: string }[]) => renderToStaticMarkup(createElement(InteractiveQuestionCard, {
      messageId: `n${options.length}`, questions: [{ id: "q1", question: "What should it say?", options }], busy: false,
      onSubmitAnswers: async () => undefined
    }));
    const none = card([]);
    expect(none).not.toContain("data-option=");
    expect(none).toContain("Type or say your answer.");
    expect(none).toMatch(/<textarea data-own-answer="q1"[^>]*placeholder="Say or type your answer…"/);
    expect(none).not.toContain('type="search"');
    const one = card([{ label: "Keep it" }]);
    expect(one.match(/data-option="/g)).toHaveLength(1);
    expect(one).toContain('placeholder="Or say or type your own answer…"');
  });

  it("gives the bar nothing to attach or tidy, and can take the keyboard away", () => {
    const menu = buildComposerMenu({
      agents: [{ id: "claude", name: "Claude", available: true }], selectedAgent: "claude", account: null, mode: "edit",
      alwaysEdit: false, editLocked: false, running: false, canStop: false, hasText: true, tidyWorking: false,
      hasRecordings: true, contextFraction: 0.5, attachmentsEnabled: true, answering: true
    });
    expect(menu).toEqual([]);
    const posted: unknown[] = [];
    const win = { __lukaNativeComposer: 2, webkit: { messageHandlers: { lukaApp: { postMessage: vi.fn((m: unknown) => posted.push(m)) } } } } as unknown as Window;
    blurNativeComposer(win);
    expect(posted).toEqual([{ cmd: "composerBlur" }]);
  });
});
