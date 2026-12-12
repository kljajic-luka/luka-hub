import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  claudeAbsolutePathRule,
  claudeProtectedFileDenies,
  ENV_SECRET_FILE_PATTERNS,
  hubProtectedFiles
} from "../src/adapters/agentGuards.js";
import { ClaudeCodeAdapter } from "../src/adapters/claudeCodeAdapter.js";

/**
 * ADR 0042 decision 12: hub Claude turns may not read secret env files or change `core.md`
 * and the CLI settings files. The real CLI was checked once by hand (2.1.340, bypassPermissions:
 * Read, Edit, Write and the matching Bash commands all refused); these tests keep the rules
 * the hub sends from drifting.
 */

const REPO = "/work/repo";
const BRAIN = "/scratch/brain";
const CLAUDE_CFG = "/scratch/claude-personal";
const CODEX = "/scratch/codex";
const HOME = "/scratch/home";

/** Resolves a Claude permission rule's path the way the CLI does for these two forms. */
function ruleGlob(rule: string): { tool: string; glob: string } {
  const m = /^(Read|Edit)\((.*)\)$/.exec(rule);
  if (!m) throw new Error(`not a file rule: ${rule}`);
  const raw = m[2];
  const glob = raw.startsWith("//") ? `/${raw.slice(2)}` : path.join(REPO, raw);
  return { tool: m[1], glob };
}

/** True when some rule for this tool denies the file. */
function denied(rules: string[], tool: "Read" | "Edit", file: string): boolean {
  return rules
    .filter((r) => r.startsWith(`${tool}(`))
    .map(ruleGlob)
    .some(({ glob }) => path.matchesGlob(file, glob));
}

function args(opts: { protectedFiles?: string[]; persona?: boolean; mode?: "ask" | "edit" } = {}): string[] {
  const adapter = new ClaudeCodeAdapter({
    requireIsolatedConfig: false,
    allowPrWorkflow: true,
    protectedFiles: opts.protectedFiles ?? hubProtectedFiles({ brainDir: BRAIN, claudeConfigDir: CLAUDE_CFG, codexHome: CODEX, home: HOME })
  });
  return adapter.buildArgs({
    prompt: "hi",
    executionMode: opts.mode ?? "edit",
    ...(opts.persona ? { personaTools: ["read"] } : {})
  } as Parameters<ClaudeCodeAdapter["buildArgs"]>[0]);
}

function disallowed(a: string[]): string[] {
  const start = a.indexOf("--disallowedTools") + 1;
  const out: string[] = [];
  for (let i = start; i < a.length && !a[i].startsWith("--"); i += 1) out.push(a[i]);
  return out;
}

describe("hub CLI deny rules (ADR 0042 decision 12)", () => {
  const rules = disallowed(args());

  it.each([
    `${REPO}/.env`,
    `${REPO}/apps/server/.env`,
    `${REPO}/.env.local`,
    `${REPO}/.env.production.local`,
    `${REPO}/.env.production`,
    `${REPO}/.env.prod`,
    `${REPO}/.env.development`,
    `${REPO}/.env.staging`,
    `${REPO}/.env.test`,
    `${REPO}/.env.keys`
  ])("blocks reading %s", (file) => {
    expect(denied(rules, "Read", file)).toBe(true);
  });

  it.each([
    path.join(BRAIN, "core.md"),
    path.join(CLAUDE_CFG, "settings.json"),
    path.join(CLAUDE_CFG, "settings.local.json"),
    path.join(CODEX, "config.toml"),
    path.join(HOME, ".gemini", "settings.json"),
    `${REPO}/.claude/settings.json`,
    `${REPO}/.claude/settings.local.json`,
    `${REPO}/.gemini/settings.json`,
    `${REPO}/.codex/config.toml`
  ])("blocks writing %s", (file) => {
    expect(denied(rules, "Edit", file)).toBe(true);
  });

  it("keeps full repo coding access: templates, code, docs and the rest of the brain stay open", () => {
    for (const file of [`${REPO}/.env.example`, `${REPO}/.env.sample`, `${REPO}/.env.template`, `${REPO}/src/env.ts`, `${REPO}/README.md`]) {
      expect(denied(rules, "Read", file), file).toBe(false);
      expect(denied(rules, "Edit", file), file).toBe(false);
    }
    expect(denied(rules, "Read", path.join(BRAIN, "core.md"))).toBe(false);
    expect(denied(rules, "Edit", path.join(BRAIN, "topics", "product-taste.md"))).toBe(false);
    expect(denied(rules, "Edit", `${REPO}/.claude/agents/reviewer.md`)).toBe(false);
  });

  it("goes on every turn: edit, ask and persona", () => {
    for (const a of [args({ mode: "edit" }), args({ mode: "ask" }), args({ persona: true })]) {
      const r = disallowed(a);
      expect(r).toContain("Read(**/.env)");
      expect(r).toContain(claudeAbsolutePathRule("Edit", path.join(BRAIN, "core.md")));
      // The push guards are still there next to them.
      expect(r).toContain("Bash(git push --force:*)");
    }
  });

  it("still denies secret reads when no protected files are configured", () => {
    const r = disallowed(args({ protectedFiles: [] }));
    expect(r.filter((x) => x.startsWith("Read("))).toHaveLength(ENV_SECRET_FILE_PATTERNS.length);
    expect(r.some((x) => x.includes("core.md"))).toBe(false);
  });

  it("writes absolute rules with the CLI's // prefix", () => {
    expect(claudeAbsolutePathRule("Edit", "/Users/x/luka-brain/core.md")).toBe("Edit(//Users/x/luka-brain/core.md)");
    expect(claudeProtectedFileDenies(["/a/b"]).at(-1)).toBe("Edit(//a/b)");
  });

  it("takes every home path as an option and invents none", () => {
    expect(hubProtectedFiles({})).toEqual([]);
    expect(hubProtectedFiles({ brainDir: BRAIN })).toEqual([path.join(BRAIN, "core.md")]);
  });
});

describe("the core rides the system prompt on every Claude turn, resumes included", () => {
  it("passes --append-system-prompt-file on a resumed session and adds no SessionStart hook", () => {
    const adapter = new ClaudeCodeAdapter({ requireIsolatedConfig: false });
    const a = adapter.buildArgs({
      prompt: "go on",
      executionMode: "edit",
      conversationId: "11111111-2222-3333-4444-555555555555",
      systemPromptFile: "/scratch/brain/generated/claude/system-append.md"
    } as Parameters<ClaudeCodeAdapter["buildArgs"]>[0]);
    expect(a).toContain("--resume");
    expect(a[a.indexOf("--append-system-prompt-file") + 1]).toBe("/scratch/brain/generated/claude/system-append.md");
    expect(a.join(" ")).not.toContain("SessionStart");
  });
});
