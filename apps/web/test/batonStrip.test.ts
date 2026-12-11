import { describe, expect, it } from "vitest";
import {
  formatBatonSpeakerLabel,
  formatBatonSummary,
  shouldShowBatonStrip
} from "../src/components/BatonStrip.tsx";
import type { ThreadBatonState } from "../src/types.ts";

function makeBaton(overrides: Partial<ThreadBatonState> = {}): ThreadBatonState {
  return {
    threadId: "t1",
    enabled: true,
    status: "idle",
    turnBudget: 8,
    turnsUsed: 0,
    sessionAgent: "claude",
    currentHolder: null,
    lastSpeaker: null,
    lastNote: null,
    lastStopReason: null,
    userMessageId: null,
    pendingGrokRequestId: null,
    updatedAt: "2026-12-10T12:00:00.000Z",
    ...overrides
  };
}

describe("BatonStrip helpers", () => {
  it("stays hidden when idle with zero autonomous turns used", () => {
    expect(shouldShowBatonStrip(null)).toBe(false);
    expect(shouldShowBatonStrip(makeBaton({ status: "idle", turnsUsed: 0 }))).toBe(false);
    expect(shouldShowBatonStrip(makeBaton({ status: "paused_luka", turnsUsed: 0 }))).toBe(false);
  });

  it("stays hidden for a plain session-agent reply (one turn, no handoff)", () => {
    expect(shouldShowBatonStrip(makeBaton({ status: "running", turnsUsed: 1 }))).toBe(false);
    expect(shouldShowBatonStrip(makeBaton({ status: "paused_luka", turnsUsed: 1 }))).toBe(false);
    expect(shouldShowBatonStrip(makeBaton({ status: "error", turnsUsed: 1 }))).toBe(false);
    expect(shouldShowBatonStrip(makeBaton({ status: "stopped", turnsUsed: 1 }))).toBe(false);
  });

  it("shows once agents hand off, while waiting on Grok, at the cap, or when switched off", () => {
    expect(shouldShowBatonStrip(makeBaton({ status: "running", turnsUsed: 2 }))).toBe(true);
    expect(shouldShowBatonStrip(makeBaton({ status: "waiting_grok", turnsUsed: 1 }))).toBe(true);
    expect(shouldShowBatonStrip(makeBaton({ status: "paused_luka", turnsUsed: 2 }))).toBe(true);
    expect(shouldShowBatonStrip(makeBaton({ status: "error", turnsUsed: 3 }))).toBe(true);
    expect(shouldShowBatonStrip(makeBaton({ status: "budget_exhausted", turnsUsed: 8 }))).toBe(true);
    expect(
      shouldShowBatonStrip(makeBaton({ status: "stopped", enabled: false, turnsUsed: 0 }))
    ).toBe(true);
  });

  it("formats speaker labels and status summaries cleanly", () => {
    expect(formatBatonSpeakerLabel("claude")).toBe("Claude");
    expect(formatBatonSpeakerLabel("antigravity")).toBe("Antigravity");
    expect(formatBatonSpeakerLabel("grok-pm")).toBe("@grok-pm");
    expect(formatBatonSummary(makeBaton({ status: "waiting_grok", currentHolder: "grok-pm" }))).toBe(
      "Autonomous turn · Waiting for @grok-pm"
    );
    expect(
      formatBatonSummary(makeBaton({ status: "budget_exhausted", turnsUsed: 8, turnBudget: 8 }))
    ).toBe("Turn cap reached (8/8) · Back to you");
  });
});
