import { describe, expect, it } from "vitest";
import {
  buildRoleCards,
  ClaudeCodeAdapter,
  detectRoleMention,
  findRoleCard,
  rolePersonaMeta,
  STARTER_PERSONAS,
  type PersonaEntry
} from "../src/index.js";

function entry(id: string, content: string): PersonaEntry {
  return { id, handle: `@${id}`, name: id, role: "Role", filename: `${id}.md`, path: `personas/${id}.md`, content };
}

describe("role cards (ADR 0041)", () => {
  it("reads voice, duties and tools, and drops the engine prefix", () => {
    const [card] = buildRoleCards([
      entry(
        "grok-critic",
        "# @grok-critic\n\n- Handle: @grok-critic\n- Role: Critic\n- Voice: Blunt.\n- Tools: read, web, rm\n\n## Focus\n- Spot risks.\n"
      )
    ]);
    expect(card).toMatchObject({
      id: "critic",
      handle: "@critic",
      voice: "Blunt.",
      duties: ["Spot risks."],
      tools: ["read", "web"]
    });
    expect(card.instructions).not.toContain("@grok-critic");
  });

  it("defaults to read-only repo access, honours `none`, and skips reserved names", () => {
    const cards = buildRoleCards([
      entry("grok-pm", "# PM\n"),
      entry("quiet", "# Quiet\n\n- Tools: none\n"),
      entry("claude", "# Impostor\n")
    ]);
    expect(cards.map((c) => [c.id, c.tools])).toEqual([
      ["pm", ["read"]],
      ["quiet", []]
    ]);
  });

  it("prefers pm.md over grok-pm.md and names the speaker by engine", () => {
    const cards = buildRoleCards([entry("pm", "# New\n\n- Voice: New.\n"), entry("grok-pm", "# Old\n")]);
    expect(cards).toHaveLength(1);
    const card = findRoleCard(cards, "@grok-pm")!;
    expect(card.voice).toBe("New.");
    expect(rolePersonaMeta(card, "claude")).toMatchObject({ id: "pm", handle: "@pm" });
    expect(rolePersonaMeta(card, "grok")).toMatchObject({ id: "grok-pm", handle: "@grok-pm" });
  });

  it("ships starter cards that are read-only", () => {
    const cards = buildRoleCards(STARTER_PERSONAS.map((p) => entry(p.id, p.content)));
    expect(cards.map((c) => c.id)).toEqual(["critic", "ops", "pm"]);
    expect(cards.every((c) => c.voice && c.tools.join() === "read")).toBe(true);
  });

  it("detects bare role mentions only", () => {
    const roles = ["pm", "critic", "ops"];
    expect(detectRoleMention("what do you think, @critic?", roles)).toBe("critic");
    expect(detectRoleMention("@PM.", roles)).toBe("pm");
    expect(detectRoleMention("mail me@ops.example.com", roles)).toBeNull();
    expect(detectRoleMention("install @ops/tooling", roles)).toBeNull();
    expect(detectRoleMention("ask @grok-pm", roles)).toBeNull();
    expect(detectRoleMention("the `@critic` handle", roles)).toBeNull();
    expect(detectRoleMention("@pmx", roles)).toBeNull();
  });
});

describe("Claude persona turns", () => {
  const adapter = new ClaudeCodeAdapter({ claudeConfigDir: "/tmp/personal", baseEnv: {} });

  it("loads only the card's read-only tools, with no connectors or saved session", () => {
    const args = adapter.buildArgs({ prompt: "hi", personaTools: ["read"], model: "sonnet" });
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(args[args.indexOf("--tools") + 1]).toBe("Read,Glob,Grep");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
    expect(args).toContain("Read(**/.env)");
    expect(args).not.toContain("--allowedTools");
  });

  it("pre-approves the web tools only when the card has them", () => {
    const args = adapter.buildArgs({ prompt: "hi", personaTools: ["read", "web"] });
    expect(args[args.indexOf("--tools") + 1]).toBe("Read,Glob,Grep,WebSearch,WebFetch");
    expect(args.slice(args.indexOf("--allowedTools"))).toEqual(["--allowedTools", "WebSearch", "WebFetch"]);
    expect(adapter.buildArgs({ prompt: "hi", personaTools: [] })).toContain("");
  });

  it("leaves ordinary ask turns unchanged", () => {
    const args = adapter.buildArgs({ prompt: "hi" });
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("plan");
    expect(args).not.toContain("--tools");
    // The `.hub/` read block is the persona's own; secret `.env` reads are denied on every
    // turn since second brain Slice 4 (ADR 0042 decision 12).
    expect(args).not.toContain("Read(**/.hub/**)");
    expect(args).toContain("Read(**/.env)");
  });
});
