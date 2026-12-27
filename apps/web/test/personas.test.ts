import { describe, expect, it } from "vitest";
import { formatBatonSpeakerLabel } from "../src/components/BatonStrip.tsx";
import {
  detectComposerPersona,
  isPersonaSelection,
  personaTargetOf,
  roleIdOf,
  turnPersonaFor
} from "../src/utils/personas.ts";

const ROLES = ["pm", "critic", "ops"];

describe("persona selection (ADR 0041)", () => {
  it("sends the role id for the thread's engine and the grok- id for a Grok pin", () => {
    expect(turnPersonaFor("persona", "pm")).toBe("pm");
    expect(turnPersonaFor("grok", "pm")).toBe("grok-pm");
    expect(turnPersonaFor("grok", "grok-pm")).toBe("grok-pm");
    expect(turnPersonaFor("claude", "pm")).toBeUndefined();
    expect(roleIdOf("@grok-Critic")).toBe("critic");
    expect(isPersonaSelection("persona")).toBe(true);
    expect(isPersonaSelection("grok")).toBe(true);
    expect(isPersonaSelection("antigravity")).toBe(false);
  });

  it("reads @role and @grok-role from the draft, ignoring code and look-alikes", () => {
    expect(detectComposerPersona("@critic is this safe?", ROLES)).toEqual({
      agent: "persona",
      role: "critic"
    });
    expect(detectComposerPersona("ask @grok-ops, then @pm", ROLES)).toEqual({
      agent: "grok",
      role: "ops"
    });
    expect(detectComposerPersona("run `@pm` and\n```\n@critic\n```", ROLES)).toBeNull();
    expect(detectComposerPersona("mail a@pm.example.com or @ops/web or @pm.md", ROLES)).toBeNull();
    expect(detectComposerPersona("@grok-nobody hello", ROLES)).toBeNull();
  });

  it("retries a persona's message as that persona, not as its engine", () => {
    expect(personaTargetOf({ metadata: { personaId: "critic" } })).toEqual({
      agent: "persona",
      persona: "critic"
    });
    expect(personaTargetOf({ metadata: { personaId: "grok-pm" } })).toEqual({
      agent: "grok",
      persona: "grok-pm"
    });
    expect(personaTargetOf({ metadata: null })).toBeNull();
  });

  it("labels role speakers with their handle", () => {
    expect(formatBatonSpeakerLabel("critic")).toBe("@critic");
    expect(formatBatonSpeakerLabel("session")).toBe("session");
  });
});
