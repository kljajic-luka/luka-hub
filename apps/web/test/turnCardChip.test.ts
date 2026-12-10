import { describe, expect, it } from "vitest";
import { formatTurnCardChip, formatTurnCardTitle } from "../src/components/TurnCardChip.tsx";

describe("turn card chip (ADR 0041)", () => {
  it("keeps the ADR 0040 baton label for version-1 cards", () => {
    expect(formatTurnCardChip({ next: "grok-critic" })).toBe("Baton → @grok-critic");
    expect(formatTurnCardChip({ next: "none", version: 1, act: null })).toBe("Baton → Luka");
    expect(formatTurnCardChip({ next: "session" })).toBe("Baton → session");
  });

  it("shows act, confidence and the next speaker for v2 cards", () => {
    expect(formatTurnCardChip({ next: "grok-critic", version: 2, act: "propose", confidence: 0.8 })).toBe(
      "Proposes · 80% → @grok-critic"
    );
    expect(formatTurnCardChip({ next: "claude", version: 2, act: "critique", confidence: null })).toBe(
      "Critiques → Claude"
    );
    expect(formatTurnCardChip({ next: "luka", version: 2, act: "ask_luka", confidence: 0.3 })).toBe("Asks Luka · 30%");
    expect(formatTurnCardChip({ next: "none", version: 2, act: "done" })).toBe("Done");
  });

  it("puts the note, artifacts and state ops in the tooltip", () => {
    expect(
      formatTurnCardTitle({
        next: "grok-critic",
        note: "Check retries",
        artifacts: ["PR #81"],
        stateOps: [
          { op: "add_decision", text: "Cards in hub-baton" },
          { op: "set_plan", steps: ["a", "b"] }
        ],
        turnsLeft: 3
      })
    ).toBe('Check retries\nArtifacts: PR #81\nState: add_decision "Cards in hub-baton"; set_plan (2 steps)\nTurns left: 3');
    expect(formatTurnCardTitle({ next: "luka" })).toBeUndefined();
  });
});
