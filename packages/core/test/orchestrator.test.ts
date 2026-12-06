import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Orchestrator } from "../src/orchestrator.js";
import { RepoHubStore } from "../src/store/repoHubStore.js";
import type {
  AgentAdapter,
  AgentEvent,
  AgentId,
  AgentRequest,
  AgentResponse,
  HandoffPayload
} from "../src/types.js";

class FakeAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly stub = false;
  readonly mode = "fake";
  readonly calls: AgentRequest[] = [];

  constructor(
    readonly id: string,
    readonly displayName: string,
    private readonly handler: (req: AgentRequest) => Promise<AgentResponse>,
    private readonly isAvailable = true
  ) {}

  async available(): Promise<boolean> {
    return this.isAvailable;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    this.calls.push(req);
    return this.handler(req);
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    const res = await this.send(req);
    yield { type: "message", agent: this.id, text: res.text };
    yield { type: "done", agent: this.id };
  }

  async handoff(_from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return this.send({ prompt: payload.output, context: payload.context });
  }
}

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function makeStore(): Promise<RepoHubStore> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-hub-orch-"));
  tempDirs.push(dir);
  const store = new RepoHubStore(dir);
  await store.writeState({
    done: ["Init"],
    inFlight: ["Testing"],
    next: ["Ship"],
    openQuestions: []
  });
  return store;
}

describe("Orchestrator", () => {
  it("chains sequential steps with {{prev}} and {{context}} and records turns", async () => {
    const store = await makeStore();
    const grok = new FakeAdapter("grok", "Grok", async (req) => ({
      agent: "grok",
      text: `ideas(${req.prompt.includes("STATE.md") ? "has-ctx" : "no-ctx"})`
    }));
    const claude = new FakeAdapter("claude", "Claude", async (req) => ({
      agent: "claude",
      text: `built-from:[${req.prompt}]`
    }));

    const orch = new Orchestrator({ adapters: [grok, claude], contextStore: store });
    const result = await orch.runPlan({
      steps: [
        { agent: "grok", prompt: "Brainstorm using {{context}}" },
        { agent: "claude", prompt: "Implement {{prev}}" }
      ]
    });

    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(2);
    expect(result.finalOutput).toBe("built-from:[Implement ideas(has-ctx)]");

    const updatedBundle = await store.buildContextBundle();
    expect(updatedBundle).toContain("RECENT TURNS");
    expect(updatedBundle).toContain("ideas(has-ctx)");
  });

  it("supports handoff as a one-step plan", async () => {
    const store = await makeStore();
    const claude = new FakeAdapter("claude", "Claude", async (req) => ({
      agent: "claude",
      text: `reviewed:${req.prompt}`
    }));

    const orch = new Orchestrator({ adapters: [claude], contextStore: store });
    const res = await orch.handoff({
      from: "grok",
      to: "claude",
      output: "Draft API spec",
      instruction: "Add TypeScript types"
    });

    expect(res.ok).toBe(true);
    expect(res.results).toHaveLength(1);
    expect(res.finalOutput).toContain("Handoff from agent \"grok\"");
    expect(res.finalOutput).toContain("Draft API spec");
  });

  it("stops on error and returns partial results", async () => {
    const store = await makeStore();
    const grok = new FakeAdapter("grok", "Grok", async () => ({
      agent: "grok",
      text: "step-1-ok"
    }));
    const claude = new FakeAdapter("claude", "Claude", async () => ({
      agent: "claude",
      text: "",
      error: "boom"
    }));
    const antigravity = new FakeAdapter("antigravity", "Antigravity", async () => ({
      agent: "antigravity",
      text: "should-not-run"
    }));

    const orch = new Orchestrator({
      adapters: [grok, claude, antigravity],
      contextStore: store
    });

    const res = await orch.runPlan({
      steps: [
        { agent: "grok", prompt: "step 1" },
        { agent: "claude", prompt: "step 2 {{prev}}" },
        { agent: "antigravity", prompt: "step 3 {{prev}}" }
      ]
    });

    expect(res.ok).toBe(false);
    expect(res.failedStepIndex).toBe(1);
    expect(res.error).toBe("boom");
    expect(res.results).toHaveLength(2);
    expect(res.results[0].response?.text).toBe("step-1-ok");
    expect(antigravity.calls).toHaveLength(0);
  });
});
