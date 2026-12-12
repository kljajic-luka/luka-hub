import { describe, expect, it } from "vitest";
import { digestKindLine } from "../src/components/BrainDigestCard.tsx";
import { autoStartLine, resolutionLine } from "../src/components/SayBackCard.tsx";

describe("Sunday digest card", () => {
  it("names the change and what Accept will touch", () => {
    expect(digestKindLine({ kind: "new", type: "open_question" })).toBe("New open question");
    expect(digestKindLine({ kind: "revision", type: "principle", prior: { id: "pr-2026-004", text: "", source: "core" }, editsCore: "pr-2026-004" })).toBe(
      "Revises core.md pr-2026-004 · Accept rewrites that line"
    );
    expect(digestKindLine({ kind: "conflict", type: "principle", prior: { id: "pv-1", text: "", source: "record" } })).toBe("Contradicts record pv-1");
    expect(digestKindLine({ kind: "revision", type: "principle", prior: { id: "core.md:L10", text: "", source: "core" } })).toBe("Revises core.md line 10");
  });
});

describe("Say-Back card, Slice 3 lines", () => {
  it("says what the resolver decided, and nothing for a plain new record", () => {
    expect(resolutionLine({ resolution: { class: "EXP", reason: "" } })).toBeNull();
    expect(resolutionLine({})).toBeNull();
    expect(resolutionLine({ resolution: { class: "DUP", target: "pr-2026-001", reason: "" } })).toBe("Already in the brain (pr-2026-001), so not filed");
    expect(resolutionLine({ resolution: { class: "DROP", reason: "A chore." } })).toBe("Not filed: A chore.");
    expect(resolutionLine({ resolution: { class: "CON", target: "pr-2026-001", reason: "" } })).toBe("Contradicts pr-2026-001; waits for your click on Sunday");
  });

  it("tells when the walk wraps up by itself", () => {
    const now = Date.parse("2026-12-27T10:00:00");
    expect(autoStartLine(undefined, now)).toBeNull();
    expect(autoStartLine("2026-12-27T09:59:00", now)).toBe("Wrapping up by itself now");
    expect(autoStartLine("2026-12-27T10:10:00", now)).toMatch(/^Wraps up by itself at \d{1,2}[:.]10/);
  });
});
