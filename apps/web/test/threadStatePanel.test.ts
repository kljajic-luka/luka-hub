import { describe, expect, it } from "vitest";
import { formatThreadStateSummary, hasThreadState } from "../src/components/ThreadStatePanel.tsx";
import type { ThreadStateView } from "../src/types.ts";

const empty: ThreadStateView = {
  version: 1,
  holder: "luka",
  goal: null,
  decisions: [],
  plan: [],
  openQuestions: [],
  lastSpeaker: "claude",
  next: "luka",
  updatedAt: "2026-12-10T10:00:00Z"
};

describe("thread state panel (ADR 0041)", () => {
  it("stays hidden until something is recorded", () => {
    expect(hasThreadState(null)).toBe(false);
    expect(hasThreadState(empty)).toBe(false);
    expect(hasThreadState({ ...empty, plan: ["a"] })).toBe(true);
  });

  it("summarises by goal, or by what was recorded", () => {
    expect(formatThreadStateSummary({ ...empty, goal: "Ship it", plan: ["a"] })).toBe("Ship it");
    expect(
      formatThreadStateSummary({
        ...empty,
        decisions: [{ id: "d1", text: "x", by: "claude" }],
        openQuestions: [
          { id: "q1", text: "y", by: "claude" },
          { id: "q2", text: "z", by: "claude" }
        ]
      })
    ).toBe("1 decision · 2 open questions");
  });
});
