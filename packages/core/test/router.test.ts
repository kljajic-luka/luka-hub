import { describe, expect, it } from "vitest";
import { routePrompt } from "../src/router.js";

describe("routePrompt", () => {
  it("honors explicit @agent mention overrides", () => {
    const decision = routePrompt("Refactor this TypeScript unit test @grok");
    expect(decision.agentId).toBe("grok");
    expect(decision.explicitOverride).toBe(true);
    expect(decision.reason).toContain("@grok");
  });

  it("maps @agy alias to antigravity and recognizes @grok-model", () => {
    expect(routePrompt("@agy summarize").agentId).toBe("antigravity");
    expect(
      routePrompt("@grok-model explain quantum keys", {
        availableAgents: ["claude", "antigravity", "grok", "grok-model"]
      }).agentId
    ).toBe("grok-model");
  });

  it("routes scoped coding/edit/refactor/test prompts to antigravity per PROFILE.md", () => {
    const decision = routePrompt("Refactor the auth module and add unit test coverage");
    expect(decision.agentId).toBe("antigravity");
    expect(decision.explicitOverride).toBe(false);
  });

  it("routes UI/UX, architecture, and design prompts to claude per PROFILE.md", () => {
    const decision = routePrompt("Design the UI layout and architecture for the inbox view");
    expect(decision.agentId).toBe("claude");
    expect(decision.explicitOverride).toBe(false);
  });

  it("routes large repo scan prompts to antigravity", () => {
    const decision = routePrompt("Scan the entire repo codebase and audit all files");
    expect(decision.agentId).toBe("antigravity");
  });

  it("routes research/summarize/ideas prompts to grok", () => {
    const decision = routePrompt("Research and summarize 5 ideas with pros and cons");
    expect(decision.agentId).toBe("grok");
  });

  it("falls back to next available agent when preferred agent is unavailable", () => {
    const decision = routePrompt("Refactor and test this function", {
      availableAgents: ["claude", "grok"]
    });
    expect(decision.agentId).toBe("claude");
    expect(decision.reason).toContain("unavailable");
  });

  it("avoids agents on cooldown or low quota when a healthy alternative exists", () => {
    const decision = routePrompt("Refactor and implement this module", {
      availableAgents: ["antigravity", "claude"],
      agentHealth: { antigravity: { cooldownActive: true } }
    });
    expect(decision.agentId).toBe("claude");
    expect(decision.reason).toMatch(/quota\/cooldown/);
  });

  it("does not treat email addresses like user@claude.ai as explicit overrides", () => {
    const decision = routePrompt("Email user@claude.ai about the unit test build", {
      availableAgents: ["antigravity", "claude"]
    });
    expect(decision.explicitOverride).toBe(false);
    expect(decision.agentId).toBe("antigravity");
  });

  it("routes @grok-pm, @grok-critic, @grok-ops, and custom persona mentions to grok with persona metadata", () => {
    const critic = routePrompt("@grok-critic review this architecture");
    expect(critic.agentId).toBe("grok");
    expect(critic.personaId).toBe("grok-critic");
    expect(critic.personaHandle).toBe("@grok-critic");
    expect(critic.explicitOverride).toBe(true);

    const custom = routePrompt("@growth-lead plan launch", {
      knownPersonaIds: ["grok-pm", "growth-lead"]
    });
    expect(custom.agentId).toBe("grok");
    expect(custom.personaId).toBe("growth-lead");
    expect(custom.personaHandle).toBe("@growth-lead");
  });

  it("falls back gracefully on neutral prompts", () => {
    const decision = routePrompt("hello there", {
      availableAgents: ["grok"]
    });
    expect(decision.agentId).toBe("grok");
    expect(decision.reason).toContain("Default fallback");
  });
});
