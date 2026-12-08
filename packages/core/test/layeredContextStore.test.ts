import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LayeredContextStore,
  RepoHubStore,
  parseStateMarkdown,
  seedGlobalBrain
} from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("seedGlobalBrain & LayeredContextStore", () => {
  it("seeds Global Brain safely without overwriting existing user files", async () => {
    const brainDir = await makeTempDir("luka-brain-");
    await fs.writeFile(path.join(brainDir, "AGENTS.md"), "Custom Luka Rules", "utf8");
    await fs.mkdir(path.join(brainDir, "personas"), { recursive: true });
    await fs.writeFile(
      path.join(brainDir, "personas", "grok-pm.md"),
      "# @grok-pm — Custom PM\n- Handle: @grok-pm\n- Role: Custom PM\n",
      "utf8"
    );

    const first = await seedGlobalBrain(brainDir);
    expect(first.created).toContain("PROFILE.md");
    // The global brain is cross-project only (ADR 0014 d11): no global STATE.md seed.
    expect(first.created).not.toContain("STATE.md");
    expect(first.created).toContain("personas/grok-critic.md");
    expect(first.created).toContain("personas/grok-ops.md");
    expect(first.skipped).toContain("AGENTS.md");
    expect(first.skipped).toContain("personas/grok-pm.md");

    // Existing files preserved verbatim
    expect(await fs.readFile(path.join(brainDir, "AGENTS.md"), "utf8")).toBe("Custom Luka Rules");
    expect(await fs.readFile(path.join(brainDir, "personas", "grok-pm.md"), "utf8")).toContain(
      "Custom PM"
    );

    // Re-seeding skips everything
    const second = await seedGlobalBrain(brainDir);
    expect(second.created).toHaveLength(0);
    expect(second.skipped.length).toBeGreaterThanOrEqual(5);
  });

  it("lists starter personas plus custom personas", async () => {
    const brainDir = await makeTempDir("luka-brain-");
    const store = new LayeredContextStore({ brainDir });
    await store.ensureSeeded();

    await fs.writeFile(
      path.join(brainDir, "personas", "grok-growth.md"),
      "# @grok-growth — Growth Lead\n\n- Handle: @grok-growth\n- Role: Growth Lead\n",
      "utf8"
    );

    const personas = await store.listPersonas();
    expect(personas.map((p) => p.handle)).toEqual([
      "@grok-critic",
      "@grok-growth",
      "@grok-ops",
      "@grok-pm"
    ]);
    expect(personas.find((p) => p.id === "grok-pm")?.role).toBe("Product Manager");
    expect(personas.find((p) => p.id === "grok-growth")?.role).toBe("Growth Lead");
  });

  it("writes global ideas, adrs, and state under BRAIN_DIR when no projectDir is set", async () => {
    const brainDir = await makeTempDir("luka-brain-");
    const store = new LayeredContextStore({ brainDir });

    const idea = await store.appendIdea({
      agent: "grok-pm",
      title: "Cross-project memory",
      body: "Share personas across repos.",
      date: new Date("2026-12-06T00:00:00Z")
    });
    expect(idea.path).toBe("ideas/2026-12-06-cross-project-memory.md");

    const adr = await store.addAdr({
      title: "Global Brain Repo",
      context: "Need shared notes",
      decision: "Use BRAIN_DIR",
      consequences: "Clean separation"
    });
    expect(adr.path).toBe("adr/0001-global-brain-repo.md");

    await store.writeState({
      done: ["Seeded brain"],
      inFlight: ["Testing global writes"],
      next: ["Add project repo"],
      openQuestions: ["Add custom persona?"]
    });

    const summary = await store.getSummary();
    expect(summary.stateHeadline).toBe("Testing global writes");
    expect(summary.openQuestionsCount).toBe(1);
    expect(summary.ideasCount).toBe(1);
    expect(summary.adrsCount).toBe(1);
    expect(summary.lastUpdated).toBeTruthy();
  });

  it("writes project context into projectDir without polluting BRAIN_DIR", async () => {
    const brainDir = await makeTempDir("luka-brain-");
    const projectDir = await makeTempDir("luka-proj-");
    const store = new LayeredContextStore({ brainDir, projectDir });

    const idea = await store.appendIdea({
      agent: "claude",
      title: "Repo Idea",
      body: "Project scoped idea.",
      date: new Date("2026-12-06T00:00:00Z")
    });
    expect(idea.path).toBe("docs/ideas/2026-12-06-repo-idea.md");

    const adr = await store.addAdr({
      title: "Project ADR",
      context: "Repo decision",
      decision: "Use SQLite",
      consequences: "Fast local reads"
    });
    expect(adr.path).toBe("docs/adr/0001-project-adr.md");

    await store.writeState({
      done: ["Bootstrapped"],
      inFlight: ["Implement Phase 2"],
      next: [],
      openQuestions: []
    });

    // Global brain ideas/adr/state remain untouched
    expect(await store.globalStore.listIdeas()).toHaveLength(0);
    expect(await store.globalStore.listAdrs()).toHaveLength(0);
    await expect(fs.access(path.join(brainDir, "STATE.md"))).rejects.toThrow();
    expect(await fs.readFile(path.join(projectDir, "STATE.md"), "utf8")).toContain(
      "Implement Phase 2"
    );
  });

  it("merges Global Brain + Active Project within maxChars and preserves project STATE when Global PROFILE is huge", async () => {
    const brainDir = await makeTempDir("luka-brain-");
    const projectDir = await makeTempDir("luka-proj-");

    // Pre-seed with huge PROFILE.md
    await seedGlobalBrain(brainDir);
    await fs.writeFile(
      path.join(brainDir, "PROFILE.md"),
      `# Huge Profile\n${"P".repeat(5000)}`,
      "utf8"
    );
    await fs.writeFile(path.join(projectDir, "AGENTS.md"), "Project Rule: Stay fast.", "utf8");

    const store = new LayeredContextStore({ brainDir, projectDir });
    await store.writeState({
      done: ["P1"],
      inFlight: ["Critical Project State Item"],
      next: ["P3"],
      openQuestions: []
    });

    // Uncapped bundle contains both layers
    const full = await store.buildContextBundleWithMeta(16000);
    expect(full.truncated).toBe(false);
    expect(full.usedChars).toBe(full.bundle.length);
    expect(full.maxChars).toBe(16000);
    expect(full.bundle).toContain("GLOBAL RULES");
    expect(full.bundle).toContain("AVAILABLE PERSONAS");
    expect(full.bundle).toContain("@grok-pm");
    expect(full.bundle).toContain("PROJECT RULES");
    expect(full.bundle).toContain("Critical Project State Item");
    expect(full.sources.some((s) => s.layer === "global" && s.kind === "personas")).toBe(true);
    expect(full.sources.some((s) => s.layer === "project" && s.kind === "state")).toBe(true);

    // Capped bundle (1000 chars) enforces cap and preserves project STATE
    const capped = await store.buildContextBundleWithMeta(1000);
    expect(capped.truncated).toBe(true);
    expect(capped.usedChars).toBe(capped.bundle.length);
    expect(capped.usedChars).toBeLessThanOrEqual(1000);
    expect(capped.bundle).toContain("Critical Project State Item");
    expect(capped.sources.some((s) => s.layer === "project" && s.kind === "state")).toBe(true);
  });

  it("keeps project decision and lesson records in the folders the workspace map names", async () => {
    const brainDir = await makeTempDir("luka-brain-");
    const projectDir = await makeTempDir("luka-proj-");
    const store = new LayeredContextStore({
      brainDir,
      projectDir,
      projectLayout: { decisionsDir: "notes/decisions", lessonsDir: "notes/lessons" }
    });

    await store.addLesson({ title: "Pushed to main", lesson: "Open a PR" });
    await store.addDecision({ topic: "Branching", decision: "Feature branches", why: "Reviews" });

    expect(await fs.readdir(path.join(projectDir, "notes", "lessons"))).toHaveLength(1);
    expect(await fs.readdir(path.join(projectDir, "notes", "decisions"))).toHaveLength(1);
    await expect(fs.stat(path.join(projectDir, "docs", "lessons"))).rejects.toThrow();

    const bundle = await store.buildContextBundleWithMeta();
    expect(bundle.sources.map((s) => s.path)).toEqual(
      expect.arrayContaining(["notes/decisions", "notes/lessons"])
    );
  });

  it("keeps Global Brain Layer 1 in global-only mode and prevents huge STATE.md from starving ADRs/decisions", async () => {
    const brainDir = await makeTempDir("luka-brain-");
    const projectDir = await makeTempDir("luka-proj-");
    await seedGlobalBrain(brainDir);
    await fs.writeFile(path.join(projectDir, "AGENTS.md"), "# Repo rules\nREPO_ONLY", "utf8");
    await fs.writeFile(
      path.join(projectDir, "STATE.md"),
      `# State\n\n## In flight\n- Active slice\n\n## Done\n${Array.from({ length: 400 }, (_, i) => `- Done item ${i} ${"x".repeat(120)}`).join("\n")}`,
      "utf8"
    );

    const store = new LayeredContextStore({ brainDir, projectDir });
    await store.addDecision({ topic: "Storage", decision: "Use SQLite", why: "Local" });
    await store.addAdr({ title: "Bridge Auth", context: "Need origin check", decision: "Strict", consequences: "Safe" });

    // global-only mode includes Layer 1 Global Brain without duplicating Layer 2 repo rules/state.
    const globalOnly = await store.buildContextBundleWithMeta(16000, { mode: "global-only" });
    expect(globalOnly.bundle).toContain("GLOBAL RULES");
    expect(globalOnly.bundle).toContain("GLOBAL PROFILE");
    expect(globalOnly.bundle).not.toContain("REPO_ONLY");

    // full mode places static decisions & ADRs before compacted STATE.md so huge STATE never starves them.
    const full = await store.buildContextBundleWithMeta(16000, { mode: "full" });
    expect(full.bundle).toContain("PROJECT CURRENT DECISIONS");
    expect(full.bundle).toContain("PROJECT RECENT ADRS");
    expect(full.bundle).toContain("Active slice");
    expect(full.bundle.indexOf("PROJECT CURRENT DECISIONS")).toBeLessThan(full.bundle.indexOf("PROJECT STATE"));
  });

  it("computes accurate summary metadata for empty repos and placeholder STATE sections", async () => {
    const emptyDir = await makeTempDir("luka-empty-");
    const emptyStore = new RepoHubStore(emptyDir);
    const emptySummary = await emptyStore.getSummary();
    expect(emptySummary).toEqual({
      stateHeadline: "No active state yet",
      openQuestionsCount: 0,
      ideasCount: 0,
      adrsCount: 0,
      decisionsCount: 0,
      lessonsCount: 0,
      lastUpdated: null
    });

    await emptyStore.writeState({
      done: ["Done 1"],
      inFlight: [],
      next: ["Next 1"],
      openQuestions: []
    });
    const nextSummary = await emptyStore.getSummary();
    expect(nextSummary.stateHeadline).toBe("Next 1");
    expect(nextSummary.openQuestionsCount).toBe(0);
    expect(nextSummary.lastUpdated).toBeTruthy();

    const parsed = parseStateMarkdown(
      [
        "# State",
        "",
        "Updated: 2026-12-06T10:00:00.000Z",
        "",
        "## Done",
        "- None",
        "",
        "## In flight",
        "- (none)",
        "",
        "## Next",
        "* Ship Phase 2",
        "",
        "## Open questions",
        "- Q1?",
        "- Q2?"
      ].join("\n")
    );
    expect(parsed.done).toEqual([]);
    expect(parsed.inFlight).toEqual([]);
    expect(parsed.next).toEqual(["Ship Phase 2"]);
    expect(parsed.openQuestions).toEqual(["Q1?", "Q2?"]);
  });
});
