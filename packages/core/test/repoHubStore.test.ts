import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { endSession } from "../src/store/contextStore.js";
import { NotImplementedError, NotionStore } from "../src/store/notionStore.js";
import { PathTraversalError, RepoHubStore } from "../src/store/repoHubStore.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function makeTempHub(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-hub-store-"));
  tempDirs.push(dir);
  return dir;
}

describe("RepoHubStore", () => {
  it("rewrites STATE.md with the 4 required sections", async () => {
    const hubDir = await makeTempHub();
    const store = new RepoHubStore(hubDir);

    const written = await endSession(store, {
      done: ["Scaffolded core"],
      inFlight: ["Web PWA"],
      next: ["Run tests"],
      openQuestions: ["Enable XAI_API_KEY?"]
    });

    expect(written.state).toContain("## Done\n- Scaffolded core");
    expect(written.state).toContain("## In flight\n- Web PWA");
    expect(written.state).toContain("## Next\n- Run tests");
    expect(written.state).toContain("## Open questions\n- Enable XAI_API_KEY?");
    expect(await store.readState()).toBe(written.state);
  });

  it("appends ideas and lists them", async () => {
    const hubDir = await makeTempHub();
    const store = new RepoHubStore(hubDir);

    const created = await store.appendIdea({
      agent: "grok",
      title: "Voice Shortcut for iPad",
      body: "Use Safari shortcut to POST to /api/chat.",
      date: new Date("2026-12-06T12:00:00Z")
    });

    expect(created.path).toBe("docs/ideas/2026-12-06-voice-shortcut-for-ipad.md");
    const list = await store.listIdeas();
    expect(list).toHaveLength(1);
    expect(list[0].agent).toBe("grok");
    expect(list[0].title).toBe("Voice Shortcut for iPad");
  });

  it("auto-numbers ADRs sequentially", async () => {
    const hubDir = await makeTempHub();
    const store = new RepoHubStore(hubDir);

    const first = await store.addAdr({
      title: "Architecture",
      context: "Need personal AI hub",
      decision: "Monorepo",
      consequences: "Simple"
    });
    const second = await store.addAdr({
      title: "Notion Store",
      context: "Future sync",
      decision: "Stub for now",
      consequences: "Low effort"
    });

    expect(first.filename).toBe("0001-architecture.md");
    expect(second.filename).toBe("0002-notion-store.md");
    expect(second.number).toBe(2);
  });

  it("blocks path traversal and absolute paths", async () => {
    const hubDir = await makeTempHub();
    const store = new RepoHubStore(hubDir);

    expect(() => store.resolve("../outside.txt")).toThrow(PathTraversalError);
    expect(() => store.resolve("/etc/passwd")).toThrow(PathTraversalError);
    expect(() => store.resolve("docs/../../escape.md")).toThrow(PathTraversalError);
  });

  it("caps buildContextBundle size and includes rules, state, and ideas", async () => {
    const hubDir = await makeTempHub();
    const store = new RepoHubStore(hubDir);
    await fs.writeFile(path.join(hubDir, "AGENTS.md"), "Rule 1: Be honest.", "utf8");
    await store.writeState({
      done: ["A"],
      inFlight: [],
      next: [],
      openQuestions: []
    });
    await store.appendIdea({ agent: "grok", title: "Idea A", body: "Body" });

    const bundle = await store.buildContextBundle();
    expect(bundle).toContain("Rule 1: Be honest.");
    expect(bundle).toContain("Idea A");

    const capped = await store.buildContextBundle(60);
    expect(capped.length).toBeLessThanOrEqual(60);
    expect(capped).toContain("...[truncated]");
  });

  it("verifies repo CLAUDE.md starts with @AGENTS.md", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "../../..");
    const claudeMd = await fs.readFile(path.join(repoRoot, "CLAUDE.md"), "utf8");
    const firstLine = claudeMd.split(/\r?\n/)[0];
    expect(firstLine).toBe("@AGENTS.md");
  });
});

describe("NotionStore", () => {
  it("throws NotImplementedError pointing to official Notion MCP", async () => {
    const notion = new NotionStore();
    await expect(notion.readState()).rejects.toThrow(NotImplementedError);
    await expect(notion.readRules()).rejects.toThrow("https://mcp.notion.com/mcp");
  });
});
