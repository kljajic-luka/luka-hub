import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LayeredContextStore } from "@luka-ai-hub/core";
import { BrainDeliveryService } from "../src/brainDelivery.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function tmp(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function brainWithCore(): Promise<string> {
  const brain = await tmp("brain-");
  await fs.writeFile(
    path.join(brain, "core.md"),
    "- Boring local primitives beat frameworks.\n- Mail me at someone@example.com\n- Unreleased plan <!-- not-grok -->\n"
  );
  return brain;
}

describe("BrainDeliveryService: the core reaches each engine once", () => {
  it("Claude: system prompt file, core left out of the bundle", async () => {
    const brain = await brainWithCore();
    const svc = new BrainDeliveryService({ brainDir: brain, claudeConfigDir: await tmp("claude-") });
    const d = await svc.forAgent("claude");
    expect(d.omitCore).toBe(true);
    expect(d.systemPromptFile).toBe(path.join(brain, "generated", "claude", "system-append.md"));
    expect(await fs.readFile(d.systemPromptFile!, "utf8")).toContain("Boring local primitives");
  });

  it("Claude with the core installed in its CLAUDE.md: nothing extra", async () => {
    const brain = await brainWithCore();
    const claudeDir = await tmp("claude-");
    await fs.writeFile(path.join(claudeDir, "CLAUDE.md"), "<!-- luka-brain:begin -->\nx\n<!-- luka-brain:end -->\n");
    const d = await new BrainDeliveryService({ brainDir: brain, claudeConfigDir: claudeDir }).forAgent("claude");
    expect(d).toEqual({ omitCore: true });
  });

  it("Codex: in the bundle unless installed in CODEX_HOME/AGENTS.md", async () => {
    const brain = await brainWithCore();
    const codexHome = await tmp("codex-");
    const svc = new BrainDeliveryService({ brainDir: brain, codexHome });
    expect(await svc.forAgent("codex")).toEqual({ omitCore: false });
    await fs.writeFile(path.join(codexHome, "AGENTS.md"), "<!-- luka-brain:begin -->\nx\n<!-- luka-brain:end -->\n");
    expect(await svc.forAgent("codex")).toEqual({ omitCore: true });
  });

  it("Grok: only the redacted copy", async () => {
    const brain = await brainWithCore();
    const d = await new BrainDeliveryService({ brainDir: brain }).forAgent("grok");
    expect(d.omitCore).toBe(true);
    expect(d.replacementCore).toContain("Boring local primitives");
    expect(d.replacementCore).not.toContain("someone@example.com");
    expect(d.replacementCore).not.toContain("Unreleased plan");
  });

  it("Antigravity: in the bundle, where its own home folder can't hide it", async () => {
    const brain = await brainWithCore();
    expect(await new BrainDeliveryService({ brainDir: brain }).forAgent("antigravity")).toEqual({ omitCore: false });
    const bundle = await new LayeredContextStore({ brainDir: brain }).buildContextBundleWithMeta();
    expect(bundle.bundle).toContain("Boring local primitives");
  });

  it("refreshes an installed copy when core.md changes, and leaves uninstalled files alone", async () => {
    const brain = await brainWithCore();
    const claudeDir = await tmp("claude-");
    const codexHome = await tmp("codex-");
    const home = await tmp("home-");
    await fs.writeFile(path.join(claudeDir, "CLAUDE.md"), "mine\n\n<!-- luka-brain:begin -->\nold\n<!-- luka-brain:end -->\n");
    await fs.writeFile(path.join(codexHome, "AGENTS.md"), "codex only\n");
    const svc = new BrainDeliveryService({ brainDir: brain, claudeConfigDir: claudeDir, codexHome, agentsSkillsHome: home, refreshInstalled: true });
    await svc.forAgent("claude");
    const claudeMd = await fs.readFile(path.join(claudeDir, "CLAUDE.md"), "utf8");
    expect(claudeMd).toContain("mine");
    expect(claudeMd).toContain("Boring local primitives");
    expect(claudeMd).not.toContain("\nold\n");
    expect(await fs.readFile(path.join(codexHome, "AGENTS.md"), "utf8")).toBe("codex only\n");
  });

  it("an over-cap core is an issue for Needs you", async () => {
    const brain = await tmp("brain-");
    await fs.writeFile(path.join(brain, "core.md"), "x\n".repeat(120));
    const svc = new BrainDeliveryService({ brainDir: brain });
    await svc.forAgent("claude");
    expect(svc.issues().map((i) => i.id)).toEqual(["brain-core-over-cap"]);
  });
});

describe("Copy Grok-Safe Pack (ADR 0042 decision 11)", () => {
  it("is the redacted core alone, with the Private Chat reminder on top", async () => {
    const brain = await brainWithCore();
    const pack = await new BrainDeliveryService({ brainDir: brain }).grokSafePack();
    expect(pack).toBeDefined();
    expect(pack!.text.split("\n")[0]).toContain("Grok Private Chat");
    expect(pack!.text).toContain("Boring local primitives");
    expect(pack!.text).not.toContain("someone@example.com");
    expect(pack!.text).not.toContain("Unreleased plan");
    expect(pack!.text).not.toMatch(/\/Users\/[^/\s]+\//);
    expect(pack!.maxTokens).toBe(2500);
    expect(pack!.overCap).toBe(false);
    expect(pack!.tokens).toBeLessThanOrEqual(2500);
  });

  it("is refused over 2,500 tokens instead of clipped", async () => {
    const { buildGrokSafePack } = await import("@luka-ai-hub/core");
    const pack = buildGrokSafePack(`${"- a long line about how Luka works.\n".repeat(400)}`);
    expect(pack.overCap).toBe(true);
    expect(pack.tokens).toBeGreaterThan(2500);
  });

  it("never falls back to the unredacted core when nothing is compiled", async () => {
    const empty = await tmp("brain-empty-");
    expect(await new BrainDeliveryService({ brainDir: empty }).grokSafePack()).toBeUndefined();
  });
});

describe("the core survives a Claude compaction once (ADR 0042 decision 11, amended in Slice 4)", () => {
  // A real `/compact` on Claude Code 2.1.340 (2026-12-12) kept the core once on both paths: the
  // appended system prompt (resent on every turn) and the installed CLAUDE.md (reloaded after a
  // compaction). A SessionStart `compact` hook re-adding it gave two copies, so there is none.
  it("Claude gets the core on exactly one path, never as a hook", async () => {
    const brain = await brainWithCore();
    const claudeDir = await tmp("claude-");
    const svc = new BrainDeliveryService({ brainDir: brain, claudeConfigDir: claudeDir });
    const viaFile = await svc.forAgent("claude");
    expect(viaFile.omitCore).toBe(true);
    expect(viaFile.systemPromptFile).toBeDefined();
    await fs.writeFile(path.join(claudeDir, "CLAUDE.md"), "<!-- luka-brain:begin -->\nx\n<!-- luka-brain:end -->\n");
    const viaClaudeMd = await svc.forAgent("claude");
    // Installed: no system prompt file on top, so the two paths never stack.
    expect(viaClaudeMd).toEqual({ omitCore: true });
    const generated = await fs.readdir(path.join(brain, "generated", "claude"));
    expect(generated.some((f) => /hook|settings/i.test(f))).toBe(false);
  });
});
