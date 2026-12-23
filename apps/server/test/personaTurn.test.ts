import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  GrokBotAdapter,
  RepoHubStore,
  composeTidyFrame,
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import type { MessageRecord } from "../src/db.js";
import { personaRepliesSince, resolvePersonaEngine } from "../src/personaTurn.js";
import { createAppServer } from "../src/server.js";
import { PersonalToolsMonitor } from "../src/tools.js";

class MockAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly stub = false;
  readonly requests: AgentRequest[] = [];
  reply: (req: AgentRequest) => string = (req) => `${this.id}:${req.prompt}`;

  constructor(
    readonly id: string,
    readonly displayName: string
  ) {}

  async available(): Promise<boolean> {
    return true;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    this.requests.push(req);
    return { agent: this.id, text: this.reply(req) };
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    this.requests.push(req);
    const text = this.reply(req);
    yield { type: "start", agent: this.id, conversationId: `${this.id}-session` };
    yield { type: "message", agent: this.id, text };
    yield { type: "done", agent: this.id, text, conversationId: `${this.id}-session` };
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}):${payload.output}` };
  }
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function startServer() {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "persona-turn-"));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "brain");
  const projectsRoot = path.join(rootDir, "projects");
  await Promise.all([hubDir, brainDir, projectsRoot].map((dir) => fs.mkdir(dir, { recursive: true })));
  const store = new RepoHubStore(hubDir);
  await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });

  const webhooks: string[] = [];
  const grok = new GrokBotAdapter({
    hubDir,
    webhookUrl: "https://example.invalid/grok",
    fetchFn: async (_input, init) => {
      webhooks.push(String(init?.body ?? ""));
      return new Response("{}", { status: 200 });
    }
  });
  const claude = new MockAdapter("claude", "Claude Code");
  const antigravity = new MockAdapter("antigravity", "Antigravity");
  const { server, db } = createAppServer({
    adapters: [claude, antigravity, grok],
    contextStore: store,
    grokBotAdapter: grok,
    toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
    hubDir,
    brainDir,
    projectsRoot
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Unexpected address");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  const post = (url: string, body: unknown, method = "POST") =>
    fetch(`${baseUrl}${url}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
  const createThread = async (extra: Record<string, unknown> = {}) => {
    const res = await post("/api/threads", { workspaceId: "global", title: "Personas", ...extra });
    return ((await res.json()) as { thread: { id: string; personaEngine: string | null } }).thread;
  };
  /** Sends a chat turn and returns the whole SSE stream once it ends. */
  const chat = async (threadId: string, body: Record<string, unknown>) => {
    const res = await post("/api/chat/stream", { threadId, workspaceId: "global", ...body });
    expect(res.status).toBe(200);
    return res.text();
  };
  return { baseUrl, db, claude, antigravity, webhooks, post, createThread, chat };
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting");
}

describe("persona turns on local engines", () => {
  it("answers @critic on Claude Sonnet, read-only, with the role card and no saved session", async () => {
    const { db, claude, webhooks, createThread, chat } = await startServer();
    claude.reply = () =>
      'Too much scope.\n```hub-baton\n{ "act": "critique", "next": "luka", "state_ops": [{ "op": "add_decision", "text": "Cut v1" }] }\n```';
    const thread = await createThread({ activeAgent: "antigravity" });

    const sse = await chat(thread.id, { agent: "antigravity", prompt: "@critic is this too big?" });

    expect(sse).toContain('"personaHandle":"@critic"');
    expect(sse).not.toContain("claude-session");
    expect(webhooks).toHaveLength(0);
    const [request] = claude.requests;
    expect(request).toMatchObject({ executionMode: "ask", model: "sonnet", personaTools: ["read"] });
    expect(request.conversationId).toBeUndefined();
    expect(request.context).toContain("YOUR ROLE: @critic");

    const reply = db.listMessages(thread.id).at(-1)!;
    expect(reply).toMatchObject({ agent: "claude", content: "Too much scope." });
    expect(reply.metadata).toMatchObject({ personaId: "critic", personaHandle: "@critic", personaEngine: "claude" });
    expect(db.getThread(thread.id)!.agentSessions).toEqual({});
    expect(db.threadStates.latest(thread.id)!.state.decisions[0]).toMatchObject({ text: "Cut v1", by: "critic" });
  });

  it("hands a persona the frame Tidy up added, and keeps it out of the saved words", async () => {
    const { db, claude, createThread, chat } = await startServer();
    const thread = await createThread({ activeAgent: "antigravity" });
    const frame = composeTidyFrame({ kind: "review", ambition: "solid" });
    await chat(thread.id, { agent: "antigravity", prompt: "@critic is this too big?", tidyFrame: { kind: "review", ambition: "solid" } });
    expect(claude.requests[0].prompt).toContain(`is this too big?\n\n${frame}`);
    const asked = db.listMessages(thread.id).find((m) => m.role === "user")!;
    expect(asked.content).toBe("@critic is this too big?");
    expect(asked.metadata?.tidyFrame).toEqual({ kind: "review", ambition: "solid", text: frame });
  });

  it("hands a persona what he marked in a file, and keeps it out of the saved words", async () => {
    const { db, claude, createThread, chat } = await startServer();
    const thread = await createThread({ activeAgent: "antigravity" });
    const output = db.addRunOutput({
      runId: "run-marks", workspaceId: thread.workspaceId, threadId: thread.id, messageId: null, agent: "claude", kind: "image",
      filename: "lagoon.png", relPath: "lagoon.png", title: "Lagoon", mimeType: "image/png", sizeBytes: 1, previewText: null
    });
    await chat(thread.id, { agent: "antigravity", prompt: "@critic this one?", fileMarks: [{ kind: "pick", id: output.id, version: 1, title: "Lagoon" }] });
    expect(claude.requests[0].prompt).toMatch(/this one\?\n\n<marked_files>\nI picked "Lagoon"/);
    const asked = db.listMessages(thread.id).find((m) => m.role === "user")!;
    expect([asked.content, asked.metadata?.fileMarks]).toMatchObject(["@critic this one?", { marks: [{ kind: "pick", id: output.id }] }]);
  });

  it("keeps @grok- mentions on Grok Bot and honours a thread pinned to Grok Bot", async () => {
    const { claude, webhooks, post, createThread, chat } = await startServer();
    const thread = await createThread();

    await chat(thread.id, { agent: "claude", prompt: "@grok-pm scope this" });
    expect(webhooks).toHaveLength(1);
    expect(JSON.parse(webhooks[0]).persona).toMatchObject({ handle: "@grok-pm" });

    const pinned = await post(`/api/threads/${thread.id}`, { personaEngine: "grok" }, "PATCH");
    expect(((await pinned.json()) as { thread: { personaEngine: string } }).thread.personaEngine).toBe("grok");
    await chat(thread.id, { agent: "persona", persona: "ops", prompt: "check the backups" });
    expect(webhooks).toHaveLength(2);
    expect(JSON.parse(webhooks[1]).persona).toMatchObject({ handle: "@grok-ops" });
    expect(claude.requests).toHaveLength(0);

    expect((await post(`/api/threads/${thread.id}`, { personaEngine: "gpt" }, "PATCH")).status).toBe(400);
  });

  it("runs a pinned Antigravity persona from the composer selection", async () => {
    const { antigravity, createThread, chat } = await startServer();
    const thread = await createThread({ personaEngine: "antigravity" });
    await chat(thread.id, { agent: "persona", persona: "pm", prompt: "first milestone?" });
    expect(antigravity.requests[0].context).toContain("YOUR ROLE: @pm");
  });

  it("passes the baton from a coding agent to a persona and back, and shows it the reply", async () => {
    const { db, claude, antigravity, webhooks, createThread, chat } = await startServer();
    antigravity.reply = (req) =>
      req.prompt.startsWith("Autonomous baton")
        ? "Done, thanks."
        : 'Plan ready.\n```hub-baton\n{ "act": "propose", "next": "critic" }\n```';
    claude.reply = () => 'Ship it smaller.\n```hub-baton\n{ "act": "critique", "next": "session" }\n```';
    const thread = await createThread({ activeAgent: "antigravity" });
    // A persona turn first marks the thread as using the baton.
    await chat(thread.id, { agent: "antigravity", prompt: "plan it, then ask @pm" });
    await until(() => db.getThreadBaton(thread.id).status === "paused_luka");
    claude.requests.length = 0;
    antigravity.requests.length = 0;

    await chat(thread.id, { agent: "antigravity", prompt: "plan it" });
    await until(() => antigravity.requests.length >= 2 && db.getThreadBaton(thread.id).status === "paused_luka");

    expect(webhooks).toHaveLength(0);
    expect(claude.requests[0].personaTools).toEqual(["read"]);
    expect(claude.requests[0].prompt).toContain("Autonomous baton passed to you from antigravity");
    expect(antigravity.requests[1].prompt).toContain("from @critic");
    expect(antigravity.requests[1].context).toContain("PERSONA REPLIES SINCE YOUR LAST TURN");
  });

  it("lists role cards", async () => {
    const { baseUrl } = await startServer();
    const res = await fetch(`${baseUrl}/api/personas?workspaceId=global`);
    const { personas } = (await res.json()) as { personas: Array<Record<string, unknown>> };
    expect(personas.map((p) => p.id)).toEqual(["critic", "ops", "pm"]);
    expect(personas[0]).toMatchObject({ handle: "@critic", tools: ["read"], webhookConfigured: true });
    expect(personas[0].content).toBeUndefined();
  });
});

describe("persona engine rules", () => {
  const all = ["claude", "antigravity", "grok"];

  it("prefers a healthy local engine and never falls back to Grok Bot by itself", () => {
    expect(resolvePersonaEngine({ speaker: "pm", availableAgents: all })).toBe("claude");
    expect(
      resolvePersonaEngine({ speaker: "pm", availableAgents: all, health: { claude: { cooldownActive: true } } })
    ).toBe("antigravity");
    expect(resolvePersonaEngine({ speaker: "pm", availableAgents: ["grok"] })).toBeNull();
    expect(resolvePersonaEngine({ speaker: "pm", threadPin: "claude", availableAgents: ["antigravity"] })).toBeNull();
    expect(resolvePersonaEngine({ speaker: "grok-pm", threadPin: "claude", availableAgents: all })).toBe("grok");
  });

  it("runs Grok-pinned personas on the local engines when Grok Bot is off", () => {
    const local = ["claude", "antigravity"];
    expect(resolvePersonaEngine({ speaker: "grok-pm", availableAgents: local })).toBe("claude");
    expect(resolvePersonaEngine({ speaker: "pm", threadPin: "grok", availableAgents: local })).toBe("claude");
    expect(resolvePersonaEngine({ speaker: "pm", requested: "grok", availableAgents: ["antigravity"] })).toBe(
      "antigravity"
    );
  });

  it("collects only the persona replies an agent has not seen", () => {
    const message = (agent: string, content: string, metadata: Record<string, unknown> | null = null) =>
      ({ role: "assistant", agent, content, metadata }) as unknown as MessageRecord;
    const messages = [
      message("grok", "old", { personaId: "grok-pm", personaHandle: "@grok-pm" }),
      message("claude", "my turn"),
      message("claude", "persona on claude", { personaId: "critic", personaHandle: "@critic" }),
      message("grok", "waiting", { personaId: "grok-ops", pending: true })
    ];
    expect(personaRepliesSince(messages, "claude")).toBe("[@critic]: persona on claude");
    expect(personaRepliesSince(messages.slice(0, 2), "claude")).toBeUndefined();
  });
});
