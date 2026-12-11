import { describe, expect, it } from "vitest";
import { buildKickoffBuildPrompt } from "../../web/src/utils/dayOne.ts";
import { formatAnswerReply } from "../../web/src/utils/questionCard.ts";
import { kickoffBuildPrompt, listNeedsYou, menuAnswerTurn, quickChoices } from "../src/needsYou.js";
import type { ThreadStatusView } from "../src/threadStatusStore.js";

describe("Needs-you list for the Mac Dock badge and menu bar (ADR 0048 B2)", () => {
  const view = (threadId: string, status: ThreadStatusView["status"], reason: string | null, since: string): ThreadStatusView => ({ threadId, status, reason, since });
  const threads: Record<string, { id: string; title: string; workspaceId: string; autoRunId?: string | null }> = {
    a: { id: "a", title: "Metronome click sound", workspaceId: "rhythm" },
    b: { id: "b", title: "Lesson plan", workspaceId: "rhythm" },
    c: { id: "c", title: "Failing sync", workspaceId: "rhythm" },
    d: { id: "d", title: "Auto-run", workspaceId: "rhythm", autoRunId: "x" }
  };

  it("lists question and plan waits oldest first, with the project and one line each", () => {
    const items = listNeedsYou({
      statuses: [
        view("a", "needs-you", "question", "2026-12-11T10:05:00.000Z"),
        view("b", "needs-you", "plan", "2026-12-11T10:00:00.000Z"),
        view("c", "error", "boom", "2026-12-11T09:00:00.000Z"),
        view("d", "needs-you", "question", "2026-12-11T08:00:00.000Z"),
        view("gone", "needs-you", "question", "2026-12-11T08:00:00.000Z")
      ],
      thread: (id) => threads[id] ?? null,
      workspaceName: (id) => (id === "rhythm" ? "Rhythm" : undefined),
      questions: new Map([["a", "Woodblock or rimshot?"]])
    });
    expect(items).toEqual([
      { threadId: "b", title: "Lesson plan", workspaceId: "rhythm", workspaceName: "Rhythm", wait: "plan", line: "Plan waiting for your approval", since: "2026-12-11T10:00:00.000Z", messageId: null, choices: [] },
      { threadId: "a", title: "Metronome click sound", workspaceId: "rhythm", workspaceName: "Rhythm", wait: "question", line: "Asks: Woodblock or rimshot?", since: "2026-12-11T10:05:00.000Z", messageId: null, choices: [] }
    ]);
  });

  describe("one-click menu bar answers (ADR 0048 B3)", () => {
    const q = (options: string[], extra: Record<string, unknown> = {}) => ({ id: "q1", question: "Which?", options: options.map((label) => ({ label })), ...extra });
    const msg = (metadata: Record<string, unknown>) => ({ id: "m1", metadata });

    it("offers a single single-choice question with two or three options", () => {
      expect(quickChoices(msg({ questions: [q(["Yes", "No"])] }), { repo: false }).map((c) => c.label)).toEqual(["Yes", "No"]);
      expect(quickChoices(msg({ questions: [q(["A", "B", "C"])] }), { repo: false })).toHaveLength(3);
      expect(quickChoices(msg({ questions: [q(["A", "B", "C", "D"])] }), { repo: false })).toEqual([]);
      expect(quickChoices(msg({ questions: [q(["A"])] }), { repo: false })).toEqual([]);
      expect(quickChoices(msg({ questions: [q(["A", "B"], { multiSelect: true })] }), { repo: false })).toEqual([]);
      expect(quickChoices(msg({ questions: [q(["A", "B"]), { ...q(["C", "D"]), id: "q2" }] }), { repo: false })).toEqual([]);
      expect(quickChoices(msg({ questions: [q(["A", "B"])], questionAnswers: { q1: "A" } }), { repo: false })).toEqual([]);
    });

    it("offers plan approval only in repo projects, once its questions are answered", () => {
      const plan = { kickoffPlan: { v1Summary: "A drum trainer", startingStep: "Metronome", nextSteps: [] } };
      expect(quickChoices(msg(plan), { repo: true })).toEqual([{ id: "approve", label: "Approve plan", recommended: true }]);
      expect(quickChoices(msg(plan), { repo: false })).toEqual([]);
      expect(quickChoices(msg({ ...plan, questions: [q(["Yes", "No"])] }), { repo: true }).map((c) => c.id)).toEqual(["Yes", "No"]);
    });

    it("turns a choice into the same reply the app sends", () => {
      expect(menuAnswerTurn(msg({ questions: [q(["Yes", "No"])] }), "No", { repo: false }))
        .toEqual({ kind: "question", prompt: 'My choice for "Which?": No', answers: { q1: "No" } });
      expect(menuAnswerTurn(msg({ questions: [q(["Yes", "No"])] }), "Maybe", { repo: false })).toBeNull();
      // The question card (ADR 0048 C5) builds its reply in one place; the menu must match it.
      const card = [q(["Yes", "No"])];
      expect(menuAnswerTurn(msg({ questions: card }), "No", { repo: false })?.prompt)
        .toBe(formatAnswerReply(card as never, { q1: "No" }));
      const planned = msg({ kickoffPlan: { v1Summary: "A drum trainer", startingStep: "Metronome", nextSteps: [] }, questions: [q(["Web", "iOS"])], questionAnswers: { q1: "iOS" } });
      expect(menuAnswerTurn(planned, "approve", { repo: true })).toEqual({
        kind: "plan",
        prompt: buildKickoffBuildPrompt({ v1Summary: "A drum trainer", startingStep: "Metronome", nextSteps: [] }, [{ question: "Which?", answer: "iOS" }])
      });
    });

    it("builds the plan prompt exactly like the app's Start building", () => {
      for (const plan of [
        { v1Summary: "A", startingStep: "B", nextSteps: [] },
        { v1Summary: "A", startingStep: null, nextSteps: [] },
        { v1Summary: null, startingStep: null, nextSteps: [] }
      ]) {
        expect(kickoffBuildPrompt(plan, [{ question: "Q", answer: "x" }])).toBe(buildKickoffBuildPrompt(plan, [{ question: "Q", answer: "x" }]));
      }
    });
  });
});
