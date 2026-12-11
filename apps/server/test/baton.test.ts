import { describe, expect, it } from "vitest";
import {
  buildBatonAugmentationHint,
  buildGrokThreadTranscript,
  clampBatonTurnBudget,
  DEFAULT_BATON_TURN_BUDGET,
  extractHubBaton,
  normalizeBatonSpeaker,
  resolveBatonTransition,
  type ThreadBatonRecord
} from "../src/baton.js";
import type { MessageRecord } from "../src/db.js";

function makeState(overrides: Partial<ThreadBatonRecord> = {}): ThreadBatonRecord {
  return {
    threadId: "t1",
    enabled: true,
    status: "running",
    turnBudget: DEFAULT_BATON_TURN_BUDGET,
    turnsUsed: 1,
    sessionAgent: "claude",
    currentHolder: "grok-pm",
    lastSpeaker: "luka",
    lastNote: null,
    lastStopReason: null,
    userMessageId: "u1",
    pendingGrokRequestId: null,
    updatedAt: "2026-12-10T12:00:00.000Z",
    ...overrides
  };
}

describe("baton protocol helpers", () => {
  it("does not offer grok-<name> in the baton hint when Grok Bot is off", () => {
    const base = { turnsUsed: 1, turnBudget: 8, personas: [{ id: "pm" }], sessionAgent: "claude" };
    expect(buildBatonAugmentationHint(base)).toContain("grok-<name>");
    expect(buildBatonAugmentationHint({ ...base, grokAvailable: false })).not.toContain("grok");
  });

  it("normalizes speaker aliases and clamps turn budget (default 8, 1..20)", () => {
    expect(DEFAULT_BATON_TURN_BUDGET).toBe(8);
    expect(clampBatonTurnBudget(undefined)).toBe(8);
    expect(clampBatonTurnBudget(0)).toBe(1);
    expect(clampBatonTurnBudget(99)).toBe(20);
    expect(clampBatonTurnBudget(5)).toBe(5);

    expect(normalizeBatonSpeaker("@Grok-PM")).toBe("grok-pm");
    expect(normalizeBatonSpeaker("user")).toBe("luka");
    expect(normalizeBatonSpeaker("human")).toBe("luka");
    expect(normalizeBatonSpeaker("stop")).toBe("none");
    expect(normalizeBatonSpeaker("agy")).toBe("antigravity");
    expect(normalizeBatonSpeaker("claude-code")).toBe("claude");
  });

  it("extracts and strips valid hub-baton JSON blocks while preserving malformed ones", () => {
    const valid = [
      "Here is the plan.",
      "",
      "```hub-baton",
      '{"next":"@grok-critic","turns_left":4,"note":"Check edge cases"}',
      "```"
    ].join("\n");
    const res = extractHubBaton(valid);
    expect(res.cleanedText).toBe("Here is the plan.");
    // ADR 0041: the old block is read as a version-1 turn card with the same fields.
    expect(res.baton).toMatchObject({
      version: 1,
      next: "grok-critic",
      turnsLeft: 4,
      note: "Check edge cases",
      act: null
    });
    expect(res.invalidCard).toBeNull();

    const malformed = "Reply\n\n```hub-baton\n{bad json\n```";
    const badRes = extractHubBaton(malformed);
    expect(badRes.baton).toBeNull();
    expect(badRes.cleanedText).toBe(malformed);
    expect(badRes.invalidCard?.errors[0]).toMatch(/not valid JSON/);
  });

  it("builds chronological transcript skipping pending placeholders and baton notices", () => {
    const messages: MessageRecord[] = [
      {
        id: "m1",
        threadId: "t1",
        role: "user",
        agent: null,
        content: "Let us design autonomous threads.",
        metadata: null,
        createdAt: "2026-12-10T10:00:00Z"
      },
      {
        id: "m2",
        threadId: "t1",
        role: "assistant",
        agent: "grok",
        content: "Webhook triggered...",
        metadata: { pending: true },
        createdAt: "2026-12-10T10:00:01Z"
      },
      {
        id: "m3",
        threadId: "t1",
        role: "assistant",
        agent: "grok",
        content: "Pick drop_pointer first.",
        metadata: {
          personaHandle: "@grok-pm",
          questions: [{ id: "q1", question: "Default turns?" }],
          questionAnswers: { q1: "8 turns" }
        },
        createdAt: "2026-12-10T10:01:00Z"
      },
      {
        id: "m4",
        threadId: "t1",
        role: "system",
        agent: "hub",
        content: "Autonomous turn budget reached.",
        metadata: { batonNotice: true },
        createdAt: "2026-12-10T10:02:00Z"
      }
    ];

    const transcript = buildGrokThreadTranscript(messages);
    expect(transcript).toContain("### Luka");
    expect(transcript).toContain("### @grok-pm");
    expect(transcript).toContain("[Answered questions: Default turns? -> 8 turns]");
    expect(transcript).not.toContain("Webhook triggered...");
    expect(transcript).not.toContain("Autonomous turn budget reached.");
  });

  it("enforces safety gates in resolveBatonTransition", () => {
    const personas = ["grok-pm", "grok-critic", "grok-ops"];
    const agents = ["claude", "antigravity", "grok"];

    // 1. Stopped by user
    expect(
      resolveBatonTransition({
        directive: { next: "session", turnsLeft: 3, note: null },
        currentSpeaker: "grok-pm",
        state: makeState({ enabled: false, status: "stopped" }),
        hasQuestionsForLuka: false,
        knownPersonaIds: personas,
        availableAgents: agents
      })
    ).toMatchObject({ action: "handback", status: "stopped", reason: "paused_by_user" });

    // 2. hub-questions overrides baton
    expect(
      resolveBatonTransition({
        directive: { next: "session", turnsLeft: 5, note: "Implement" },
        currentSpeaker: "grok-pm",
        state: makeState(),
        hasQuestionsForLuka: true,
        knownPersonaIds: personas,
        availableAgents: agents
      })
    ).toMatchObject({ action: "handback", status: "paused_luka", reason: "questions_for_luka" });

    // 3. Omitted baton defaults to Luka
    expect(
      resolveBatonTransition({
        directive: null,
        currentSpeaker: "grok-pm",
        state: makeState(),
        hasQuestionsForLuka: false,
        knownPersonaIds: personas,
        availableAgents: agents
      })
    ).toMatchObject({ action: "handback", status: "paused_luka", reason: "no_baton_specified" });

    // 4. turnsLeft === 0 hands back
    expect(
      resolveBatonTransition({
        directive: { next: "session", turnsLeft: 0, note: "Done" },
        currentSpeaker: "grok-pm",
        state: makeState(),
        hasQuestionsForLuka: false,
        knownPersonaIds: personas,
        availableAgents: agents
      })
    ).toMatchObject({ action: "handback", status: "paused_luka", reason: "speaker_ended_budget" });

    // 5. Self-loop blocked
    expect(
      resolveBatonTransition({
        directive: { next: "grok-pm", turnsLeft: 4, note: null },
        currentSpeaker: "grok-pm",
        state: makeState(),
        hasQuestionsForLuka: false,
        knownPersonaIds: personas,
        availableAgents: agents
      })
    ).toMatchObject({ action: "handback", status: "paused_luka", reason: "self_loop_blocked" });

    // 6. Authoritative turn cap
    expect(
      resolveBatonTransition({
        directive: { next: "session", turnsLeft: 4, note: null },
        currentSpeaker: "grok-pm",
        state: makeState({ turnsUsed: 8, turnBudget: 8 }),
        hasQuestionsForLuka: false,
        knownPersonaIds: personas,
        availableAgents: agents
      })
    ).toMatchObject({ action: "handback", status: "budget_exhausted", reason: "turn_budget_reached" });

    // 7. Valid dispatch to session coding agent
    expect(
      resolveBatonTransition({
        directive: { next: "session", turnsLeft: 4, note: "Wire endpoint" },
        currentSpeaker: "grok-pm",
        state: makeState({ sessionAgent: "antigravity" }),
        hasQuestionsForLuka: false,
        knownPersonaIds: personas,
        availableAgents: agents
      })
    ).toEqual({
      action: "dispatch",
      target: { speaker: "antigravity", agentId: "antigravity" },
      note: "Wire endpoint"
    });

    // 8. Valid dispatch to Grok persona
    expect(
      resolveBatonTransition({
        directive: { next: "@grok-critic", turnsLeft: 3, note: "Critique" },
        currentSpeaker: "claude",
        state: makeState(),
        hasQuestionsForLuka: false,
        knownPersonaIds: personas,
        availableAgents: agents
      })
    ).toEqual({
      action: "dispatch",
      target: { speaker: "grok-critic", agentId: "grok", personaId: "grok-critic" },
      note: "Critique"
    });
  });
});
