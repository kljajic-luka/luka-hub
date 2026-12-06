import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  GrokBotAdapter,
  RepoHubStore,
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { createAppServer } from "../src/server.js";

class MockAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";

  constructor(
    readonly id: string,
    readonly displayName: string,
    readonly stub: boolean,
    private readonly isAvail = true
  ) {}

  async available(): Promise<boolean> {
    return this.isAvail;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    return { agent: this.id, text: `${this.id}:${req.prompt}` };
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id };
    yield { type: "delta", agent: this.id, text: `${this.id}:` };
    yield { type: "delta", agent: this.id, text: req.prompt };
    yield { type: "done", agent: this.id };
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}->${this.id}):${payload.output}` };
  }
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

async function startTestServer(hubToken?: string) {
  const hubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-srv-"));
  const store = new RepoHubStore(hubDir);
  await store.writeState({
    done: ["Setup"],
    inFlight: [],
    next: ["Verify"],
    openQuestions: []
  });
  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { server } = createAppServer({
    adapters: [
      new MockAdapter("claude", "Claude Code", false, true),
      new MockAdapter("antigravity", "Antigravity", false, true),
      grok
    ],
    contextStore: store,
    grokBotAdapter: grok,
    hubToken
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Unexpected address");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(hubDir, { recursive: true, force: true });
  });

  return { baseUrl, store, hubDir };
}

describe("HTTP/SSE server", () => {
  it("lists agents with stub/available flags and routes prompts", async () => {
    const { baseUrl } = await startTestServer();
    const res = await fetch(`${baseUrl}/api/agents`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      agents: Array<{ id: string; stub: boolean; available: boolean }>;
    };
    expect(body.agents.map((a) => a.id)).toEqual(["claude", "antigravity", "grok"]);
    expect(body.agents.find((a) => a.id === "claude")?.stub).toBe(false);
    expect(body.agents.find((a) => a.id === "grok")?.stub).toBe(true);

    const routeRes = await fetch(`${baseUrl}/api/route`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "Refactor this unit test" })
    });
    const routeBody = (await routeRes.json()) as { agentId: string };
    expect(routeBody.agentId).toBe("claude");
  });

  it("streams SSE events from /api/chat/stream and supports grok reply + context endpoints", async () => {
    const { baseUrl } = await startTestServer();

    const streamRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "auto", prompt: "Fix bug in parser" })
    });
    expect(streamRes.status).toBe(200);
    const sseText = await streamRes.text();
    expect(sseText).toContain("event: route");
    expect(sseText).toContain("event: delta");
    expect(sseText).toContain('"text":"claude:"');
    expect(sseText).toContain('"text":"Fix bug in parser"');
    expect(sseText).toContain("event: done");

    const grokChat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "grok", prompt: "Ideas please", conversationId: "g1" })
    });
    const grokBody = (await grokChat.json()) as { response: { pending: boolean } };
    expect(grokBody.response.pending).toBe(true);

    const replyRes = await fetch(`${baseUrl}/api/agents/grok/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "g1", reply: "1. Idea one" })
    });
    expect(replyRes.status).toBe(200);

    const ideaRes = await fetch(`${baseUrl}/api/context/ideas`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "grok", title: "Idea One", body: "Details" })
    });
    expect(ideaRes.status).toBe(201);

    const ctxRes = await fetch(`${baseUrl}/api/context`);
    const ctx = (await ctxRes.json()) as { ideas: Array<{ title: string }> };
    expect(ctx.ideas.some((i) => i.title === "Idea One")).toBe(true);
  });

  it("enforces HUB_TOKEN when configured", async () => {
    const { baseUrl } = await startTestServer("secret-token");
    const unauth = await fetch(`${baseUrl}/api/agents`);
    expect(unauth.status).toBe(401);

    const auth = await fetch(`${baseUrl}/api/agents`, {
      headers: { authorization: "Bearer secret-token" }
    });
    expect(auth.status).toBe(200);
  });
});
