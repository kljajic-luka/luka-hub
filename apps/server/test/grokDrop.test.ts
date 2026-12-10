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
import type { GrokDropFetchLike } from "../src/grokDrop.js";
import { createAppServer } from "../src/server.js";
import { PersonalToolsMonitor } from "../src/tools.js";

class MockAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";

  constructor(
    readonly id: string,
    readonly displayName: string,
    readonly stub = false
  ) {}

  async available(): Promise<boolean> {
    return true;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    return { agent: this.id, text: `${this.id}:${req.prompt}` };
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id };
    yield { type: "message", agent: this.id, text: `${this.id}:${req.prompt}` };
    yield { type: "done", agent: this.id, text: `${this.id}:${req.prompt}` };
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}->${this.id}):${payload.output}` };
  }
}

function createFakeGitHubDropFetch(initialFiles: Record<string, string> = {}) {
  let dirEtag = 'W/"dir-1"';
  const files = new Map<string, { content: string; sha: string; etag: string }>();
  let seq = 1;

  for (const [name, content] of Object.entries(initialFiles)) {
    files.set(name, { content, sha: `sha-${seq}`, etag: `"file-${seq}"` });
    seq += 1;
  }

  const calls: Array<{ url: string; ifNoneMatch: string | null }> = [];

  const fetchImpl: GrokDropFetchLike = async (url, init) => {
    const ifNoneMatch = init?.headers?.["If-None-Match"] ?? null;
    calls.push({ url, ifNoneMatch });

    const u = new URL(url);
    if (u.pathname === "/repos/kljajic-luka/hub-drop/contents/replies") {
      if (ifNoneMatch === dirEtag) {
        return {
          status: 304,
          headers: { get: (k) => (k.toLowerCase() === "x-ratelimit-remaining" ? "4999" : null) },
          json: async () => null,
          text: async () => ""
        };
      }
      const entries = [...files.entries()].map(([name, info]) => ({
        name,
        path: `replies/${name}`,
        sha: info.sha,
        type: "file"
      }));
      return {
        status: 200,
        headers: {
          get: (k) => {
            const lower = k.toLowerCase();
            if (lower === "etag") return dirEtag;
            if (lower === "x-ratelimit-remaining") return "4999";
            return null;
          }
        },
        json: async () => entries,
        text: async () => JSON.stringify(entries)
      };
    }

    const fileMatch = u.pathname.match(/^\/repos\/kljajic-luka\/hub-drop\/contents\/replies\/(.+)$/);
    if (fileMatch) {
      const name = decodeURIComponent(fileMatch[1]);
      const file = files.get(name);
      if (!file) {
        return {
          status: 404,
          headers: { get: () => null },
          json: async () => ({ message: "Not Found" }),
          text: async () => '{"message":"Not Found"}'
        };
      }
      if (ifNoneMatch === file.etag) {
        return {
          status: 304,
          headers: { get: () => null },
          json: async () => null,
          text: async () => ""
        };
      }
      const body = {
        type: "file",
        encoding: "base64",
        sha: file.sha,
        content: Buffer.from(file.content, "utf8").toString("base64")
      };
      return {
        status: 200,
        headers: {
          get: (k) => {
            const lower = k.toLowerCase();
            if (lower === "etag") return file.etag;
            if (lower === "x-ratelimit-remaining") return "4998";
            return null;
          }
        },
        json: async () => body,
        text: async () => JSON.stringify(body)
      };
    }

    return {
      status: 404,
      headers: { get: () => null },
      json: async () => ({ message: "Not Found" }),
      text: async () => '{"message":"Not Found"}'
    };
  };

  return {
    fetchImpl,
    calls,
    setFile(name: string, content: string) {
      seq += 1;
      dirEtag = `W/"dir-${seq}"`;
      files.set(name, { content, sha: `sha-${seq}`, etag: `"file-${seq}"` });
    }
  };
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

async function startDropServer(opts: {
  dropFetch?: GrokDropFetchLike;
  webhookCalls?: Array<{ url: string; body: string }>;
}) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-drop-"));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "luka-brain");
  const projectsRoot = path.join(rootDir, "projects");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });

  const store = new RepoHubStore(hubDir);
  await store.writeState({
    done: [],
    inFlight: [],
    next: [],
    openQuestions: []
  });

  const grok = new GrokBotAdapter({
    hubDir,
    webhookSecret: "whsec_drop_test",
    webhookAuthHeader: "hmac_t_v1",
    personaWebhookUrls: {
      "grok-pm": "https://example.invalid/grok-pm",
      "grok-critic": "https://example.invalid/grok-critic",
      "grok-ops": "https://example.invalid/grok-ops"
    },
    fetchFn: async (input, init) => {
      opts.webhookCalls?.push({
        url: String(input),
        body: typeof init?.body === "string" ? init.body : ""
      });
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
  });

  const toolsMonitor = new PersonalToolsMonitor(async () => ({
    code: 0,
    stdout: "",
    stderr: ""
  }));

  const { server, db, grokDropPoller } = createAppServer({
    adapters: [
      new MockAdapter("claude", "Claude Code"),
      new MockAdapter("antigravity", "Antigravity"),
      grok
    ],
    contextStore: store,
    grokBotAdapter: grok,
    toolsMonitor,
    hubDir,
    brainDir,
    projectsRoot,
    grokDrop: opts.dropFetch
      ? {
          repo: "kljajic-luka/hub-drop",
          token: "github_pat_fake",
          fetch: opts.dropFetch
        }
      : undefined
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Unexpected address");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  cleanups.push(async () => {
    grokDropPoller?.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  return { baseUrl, db, grokDropPoller, hubDir };
}

describe("GrokDropPoller and loop cap", () => {
  it("uses conditional ETag / If-None-Match polling, ignores README.md, and skips GitHub when idle", async () => {
    const fake = createFakeGitHubDropFetch({
      "README.md": "# Drop repo\n",
      "notes.txt": "ignore me"
    });
    const { baseUrl, grokDropPoller } = await startDropServer({ dropFetch: fake.fetchImpl });

    // No pending requests -> scheduled poll skips GitHub API completely.
    const idleResult = await grokDropPoller!.pollOnce();
    expect(idleResult.polled).toBe(false);
    expect(fake.calls).toHaveLength(0);

    // Forced poll hits /contents/replies and caches ETag.
    const firstPoll = await fetch(`${baseUrl}/api/agents/grok/poll`, { method: "POST" });
    expect(firstPoll.status).toBe(200);
    const firstJson = (await firstPoll.json()) as {
      polled: boolean;
      notModified: boolean;
      ingested: number;
    };
    expect(firstJson.polled).toBe(true);
    expect(firstJson.notModified).toBe(false);
    expect(firstJson.ingested).toBe(0);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].ifNoneMatch).toBeNull();

    // Second forced poll sends If-None-Match and receives 304 Not Modified.
    const secondPoll = await fetch(`${baseUrl}/api/agents/grok/poll`, { method: "POST" });
    const secondJson = (await secondPoll.json()) as {
      polled: boolean;
      notModified: boolean;
      ingested: number;
    };
    expect(secondJson.polled).toBe(true);
    expect(secondJson.notModified).toBe(true);
    expect(secondJson.ingested).toBe(0);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1].ifNoneMatch).toBe('W/"dir-1"');
  });

  it("ingests matching replies/<id>.md once, extracts hub-questions, tracks consumed IDs, and never triggers another persona", async () => {
    const fake = createFakeGitHubDropFetch({ "README.md": "# Drop repo" });
    const webhookCalls: Array<{ url: string; body: string }> = [];
    const { baseUrl, db, grokDropPoller } = await startDropServer({
      dropFetch: fake.fetchImpl,
      webhookCalls
    });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Grok Drop Thread" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "auto",
        prompt: "@grok-pm Prioritize our drop poller",
        conversationId: "req-drop-1"
      })
    });
    expect(chatRes.status).toBe(200);
    expect(webhookCalls).toHaveLength(1);
    const sentPayload = JSON.parse(webhookCalls[0].body) as {
      id: string;
      threadId: string | null;
      resultPath: string;
    };
    expect(sentPayload.id).toBe("req-drop-1");
    expect(sentPayload.threadId).toBe(thread.id);
    expect(sentPayload.resultPath).toBe("replies/req-drop-1.md");

    // Bot writes reply mentioning @grok-critic + @grok-ops (must NOT chain) and a hub-questions block.
    fake.setFile(
      "req-drop-1.md",
      [
        "---",
        "request_id: req-drop-1",
        "persona: \"@grok-pm\"",
        `thread_id: ${thread.id}`,
        "created_at: 2026-12-10T10:00:00Z",
        "---",
        "",
        "Ship ETag polling first. Also @grok-critic and @grok-ops might want to peek later.",
        "",
        "```hub-questions",
        JSON.stringify([
          {
            id: "q1",
            question: "Poll cadence?",
            multiSelect: false,
            options: [
              { label: "10 seconds", reason: "Fast with free 304s", recommended: true },
              { label: "30 seconds", reason: "Lower frequency" }
            ]
          }
        ]),
        "```"
      ].join("\n")
    );

    const pollRes = await grokDropPoller!.pollOnce();
    expect(pollRes.ingested).toBe(1);
    expect(pollRes.skipped).toBe(0);

    // Persona reply never triggers another webhook or creates another grok_request.
    expect(webhookCalls).toHaveLength(1);
    expect(db.listGrokRequests({ threadId: thread.id })).toHaveLength(1);
    expect(db.isGrokDropConsumed("req-drop-1")).toBe(true);

    const pendingAfter = await fetch(`${baseUrl}/api/agents/grok/pending?threadId=${thread.id}`);
    const pendingJson = (await pendingAfter.json()) as { requests: unknown[] };
    expect(pendingJson.requests).toHaveLength(0);

    const threadGet = await fetch(`${baseUrl}/api/threads/${thread.id}`);
    const threadJson = (await threadGet.json()) as {
      messages: Array<{
        role: string;
        agent?: string;
        content: string;
        metadata?: { source?: string; dropFilePath?: string; questions?: unknown[] };
      }>;
    };
    const replyMsg = threadJson.messages.find(
      (m) => m.role === "assistant" && m.agent === "grok" && m.metadata?.source === "hub-drop"
    );
    expect(replyMsg).toBeDefined();
    expect(replyMsg?.content).toContain("Ship ETag polling first.");
    expect(replyMsg?.metadata?.dropFilePath).toBe("replies/req-drop-1.md");
    expect(replyMsg?.metadata?.questions).toHaveLength(1);

    // Repeating poll never re-ingests.
    const repeatPoll = await grokDropPoller!.pollOnce({ force: true });
    expect(repeatPoll.ingested).toBe(0);
  });

  it("rejects mismatched request_id, persona, or thread_id without consuming the request", async () => {
    const fake = createFakeGitHubDropFetch();
    const { baseUrl, db, grokDropPoller } = await startDropServer({ dropFetch: fake.fetchImpl });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Validation Thread" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    for (const id of ["bad-req", "bad-persona", "bad-thread"]) {
      await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          threadId: thread.id,
          agent: "auto",
          prompt: `@grok-pm check ${id}`,
          conversationId: id
        })
      });
    }

    fake.setFile(
      "bad-req.md",
      `---\nrequest_id: other-id\npersona: grok-pm\nthread_id: ${thread.id}\n---\nNope`
    );
    fake.setFile(
      "bad-persona.md",
      `---\nrequest_id: bad-persona\npersona: grok-critic\nthread_id: ${thread.id}\n---\nNope`
    );
    fake.setFile(
      "bad-thread.md",
      `---\nrequest_id: bad-thread\npersona: grok-pm\nthread_id: wrong-thread\n---\nNope`
    );

    const pollRes = await grokDropPoller!.pollOnce();
    expect(pollRes.ingested).toBe(0);
    expect(pollRes.skipped).toBe(3);
    expect(db.listGrokRequests({ threadId: thread.id, status: "pending" })).toHaveLength(3);
    expect(db.isGrokDropConsumed("bad-req")).toBe(false);
    expect(db.isGrokDropConsumed("bad-persona")).toBe(false);
    expect(db.isGrokDropConsumed("bad-thread")).toBe(false);
  });

  it("enforces the loop cap: blocks persona->persona handoffs and limits to 2 bot turns per user message", async () => {
    const { baseUrl, db } = await startDropServer({});

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Loop Cap Thread" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    // 1. Persona -> persona handoff is always blocked.
    const chainRes = await fetch(`${baseUrl}/api/handoff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        from: "grok-pm",
        to: "grok-critic",
        output: "Critique this"
      })
    });
    expect(chainRes.status).toBe(409);
    const chainJson = (await chainRes.json()) as { error: string };
    expect(chainJson.error).toContain("Loop cap");

    // 2. First user message allows up to 2 bot turns; 3rd bot turn is blocked with 409.
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "auto",
        prompt: "@grok-pm First question",
        conversationId: "turn-1"
      })
    });
    expect(db.countBotTurnsSinceLastUserMessage(thread.id).count).toBe(1);

    // Even after turn-1 receives a reply, turn-1 counts as 1 bot turn (not 2).
    await fetch(`${baseUrl}/api/agents/grok/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "turn-1", reply: "First reply" })
    });
    expect(db.countBotTurnsSinceLastUserMessage(thread.id).count).toBe(1);

    const secondPack = await fetch(`${baseUrl}/api/agents/grok/pack`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        persona: "grok-critic",
        prompt: "Second bot turn for same user message",
        createRequest: true
      })
    });
    expect(secondPack.status).toBe(200);
    expect(db.countBotTurnsSinceLastUserMessage(thread.id).count).toBe(2);

    const thirdPack = await fetch(`${baseUrl}/api/agents/grok/pack`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        persona: "grok-ops",
        prompt: "Third bot turn must fail",
        createRequest: true
      })
    });
    expect(thirdPack.status).toBe(409);

    const thirdHandoff = await fetch(`${baseUrl}/api/handoff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        from: "claude",
        to: "antigravity",
        output: "Third bot turn via handoff"
      })
    });
    expect(thirdHandoff.status).toBe(409);

    // 3. A new user message resets the per-message bot turn budget.
    const nextUserChat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "auto",
        prompt: "@grok-pm Next user message resets budget",
        conversationId: "turn-after-reset"
      })
    });
    expect(nextUserChat.status).toBe(200);
    expect(db.countBotTurnsSinceLastUserMessage(thread.id).count).toBe(1);
  });

  it("routes @grok mentions from claude/antigravity threads to Grok with prior thread context without changing activeAgent", async () => {
    const webhookCalls: Array<{ url: string; body: string }> = [];
    const { baseUrl, db } = await startDropServer({ webhookCalls });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "global",
        title: "Mixed Agent Thread",
        activeAgent: "claude"
      })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string; activeAgent: string } };
    expect(thread.activeAgent).toBe("claude");

    // Seed prior messages plus a pending placeholder that should be omitted from prior context.
    db.addMessage({ threadId: thread.id, role: "user", content: "We are designing the mobile inbox." });
    db.addMessage({
      threadId: thread.id,
      role: "assistant",
      agent: "claude",
      content: "Let us keep the triage header compact."
    });
    db.addMessage({
      threadId: thread.id,
      role: "assistant",
      agent: "grok",
      content: "Webhook triggered. Waiting for reply...",
      metadata: { pending: true }
    });

    // 1. POST /api/chat with agent="claude" and @grok-pm
    const claudeMentionRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "claude",
        prompt: "@grok-pm Summarize what we should prioritize next.",
        conversationId: "mention-claude-1"
      })
    });
    expect(claudeMentionRes.status).toBe(200);
    const claudeMentionJson = (await claudeMentionRes.json()) as {
      route: { agentId: string; personaId?: string; personaHandle?: string };
      response: { agent: string; pending?: boolean };
    };
    expect(claudeMentionJson.route.agentId).toBe("grok");
    expect(claudeMentionJson.route.personaId).toBe("grok-pm");
    expect(claudeMentionJson.response.agent).toBe("grok");
    expect(claudeMentionJson.response.pending).toBe(true);
    expect(webhookCalls).toHaveLength(1);
    expect(webhookCalls[0].url).toBe("https://example.invalid/grok-pm");
    const firstPayload = JSON.parse(webhookCalls[0].body) as {
      persona?: { id: string; handle: string };
      context?: string;
    };
    expect(firstPayload.persona?.id).toBe("grok-pm");
    expect(firstPayload.context).toContain("=== PRIOR THREAD CONTEXT ===");
    expect(firstPayload.context).toContain("[Luka]: We are designing the mobile inbox.");
    expect(firstPayload.context).toContain("[claude]: Let us keep the triage header compact.");
    expect(firstPayload.context).not.toContain("Waiting for reply...");
    expect(db.getGrokRequest("mention-claude-1")).not.toBeNull();
    expect(db.getThread(thread.id)?.activeAgent).toBe("claude");

    // 2. POST /api/chat with agent="antigravity" and space-separated "@grok critic"
    const agyMentionRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "antigravity",
        prompt: "Hey @grok critic review this plan",
        conversationId: "mention-agy-1"
      })
    });
    expect(agyMentionRes.status).toBe(200);
    expect(webhookCalls).toHaveLength(2);
    expect(webhookCalls[1].url).toBe("https://example.invalid/grok-critic");
    expect(db.getGrokRequest("mention-agy-1")?.personaId).toBe("grok-critic");
    expect(db.getThread(thread.id)?.activeAgent).toBe("claude");

    // 3. POST /api/chat/stream with agent="antigravity" and @grok-pm emits route event with persona fields
    const streamRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "antigravity",
        prompt: "@grok-pm Quick stream test",
        conversationId: "mention-stream-1"
      })
    });
    expect(streamRes.status).toBe(200);
    const sseText = await streamRes.text();
    expect(sseText).toContain("event: route");
    expect(sseText).toContain('"agentId":"grok"');
    expect(sseText).toContain('"personaId":"grok-pm"');
    expect(sseText).toContain('"personaHandle":"@grok-pm"');
    expect(sseText).toContain('"personaRole":"Product Manager"');
    expect(webhookCalls).toHaveLength(3);
    expect(db.getGrokRequest("mention-stream-1")?.personaId).toBe("grok-pm");
    expect(db.getThread(thread.id)?.activeAgent).toBe("claude");

    // 4. Quoted @grok-pm in inline backticks or fenced code stays with Claude (no webhook triggered)
    const quotedRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "claude",
        prompt: "Fix `@grok-pm` parsing and:\n```\n@grok-pm\n```"
      })
    });
    expect(quotedRes.status).toBe(200);
    const quotedJson = (await quotedRes.json()) as { route: { agentId: string }; response: { agent: string } };
    expect(quotedJson.route.agentId).toBe("claude");
    expect(quotedJson.response.agent).toBe("claude");
    expect(webhookCalls).toHaveLength(3);

    // 5. Explicit @grok-critic mention overrides default persona="grok-pm" when agent="grok"
    const personaOverrideRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "grok",
        persona: "grok-pm",
        prompt: "@grok-critic poke holes in this",
        conversationId: "mention-persona-override-1"
      })
    });
    expect(personaOverrideRes.status).toBe(200);
    expect(webhookCalls).toHaveLength(4);
    expect(webhookCalls[3].url).toBe("https://example.invalid/grok-critic");
    expect(db.getGrokRequest("mention-persona-override-1")?.personaId).toBe("grok-critic");

    // 6. Answering a Claude question card whose prompt text mentions @grok-pm never hijacks to Grok
    const questionMsg = db.addMessage({
      threadId: thread.id,
      role: "assistant",
      agent: "claude",
      content: "Should mentions override?",
      metadata: {
        questions: [
          {
            id: "q1",
            question: "Override?",
            multiSelect: false,
            options: [
              { label: "Yes", reason: "Seamless", recommended: true },
              { label: "No", reason: "Explicit only" }
            ]
          }
        ]
      }
    });
    const replyRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "claude",
        prompt: "My choice for @grok-pm override: Yes",
        questionReply: { messageId: questionMsg.id, answers: { q1: "Yes" } }
      })
    });
    expect(replyRes.status).toBe(200);
    const replySse = await replyRes.text();
    expect(replySse).toContain('"agentId":"claude"');
    expect(webhookCalls).toHaveLength(4);
  });
});
