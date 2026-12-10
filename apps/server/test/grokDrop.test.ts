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
  nextStreamText?: (req: AgentRequest) => string;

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
    const reply = this.nextStreamText ? this.nextStreamText(req) : `${this.id}:${req.prompt}`;
    yield { type: "start", agent: this.id };
    yield { type: "message", agent: this.id, text: reply };
    yield { type: "done", agent: this.id, text: reply };
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}->${this.id}):${payload.output}` };
  }
}

function createFakeGitHubDropFetch(initialFiles: Record<string, string> = {}) {
  let dirEtag = 'W/"dir-1"';
  const files = new Map<string, { content: string; sha: string; etag: string }>();
  const writtenRequests = new Map<string, { content: string; sha: string }>();
  let seq = 1;

  for (const [name, content] of Object.entries(initialFiles)) {
    files.set(name, { content, sha: `sha-${seq}`, etag: `"file-${seq}"` });
    seq += 1;
  }

  const calls: Array<{ url: string; method: string; ifNoneMatch: string | null }> = [];

  const fetchImpl: GrokDropFetchLike = async (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const ifNoneMatch = init?.headers?.["If-None-Match"] ?? null;
    calls.push({ url, method, ifNoneMatch });

    const u = new URL(url);
    const reqMatch = u.pathname.match(/^\/repos\/kljajic-luka\/hub-drop\/contents\/requests\/(.+)$/);
    if (reqMatch) {
      const name = decodeURIComponent(reqMatch[1]);
      if (method === "GET") {
        const existing = writtenRequests.get(name);
        if (!existing) {
          return {
            status: 404,
            headers: { get: () => null },
            json: async () => ({ message: "Not Found" }),
            text: async () => '{"message":"Not Found"}'
          };
        }
        return {
          status: 200,
          headers: { get: (k) => (k.toLowerCase() === "x-ratelimit-remaining" ? "4998" : null) },
          json: async () => ({ type: "file", sha: existing.sha }),
          text: async () => JSON.stringify({ type: "file", sha: existing.sha })
        };
      }
      if (method === "PUT") {
        const body = JSON.parse(init?.body ?? "{}") as { content?: string; sha?: string };
        const existing = writtenRequests.get(name);
        if (existing && body.sha !== existing.sha) {
          return {
            status: 422,
            headers: { get: () => null },
            json: async () => ({ message: "Invalid request. sha wasn't supplied." }),
            text: async () => '{"message":"Invalid request. sha wasn\'t supplied."}'
          };
        }
        seq += 1;
        const decoded = Buffer.from(body.content ?? "", "base64").toString("utf8");
        const nextSha = `req-sha-${seq}`;
        writtenRequests.set(name, { content: decoded, sha: nextSha });
        return {
          status: existing ? 200 : 201,
          headers: { get: (k) => (k.toLowerCase() === "x-ratelimit-remaining" ? "4997" : null) },
          json: async () => ({ content: { path: `requests/${name}`, sha: nextSha } }),
          text: async () => JSON.stringify({ content: { path: `requests/${name}`, sha: nextSha } })
        };
      }
    }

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
    writtenRequests,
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
  claudeAdapter?: MockAdapter;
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
      opts.claudeAdapter ?? new MockAdapter("claude", "Claude Code"),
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
      transcript_mode: string;
      request_path: string;
      resultPath: string;
      packedPrompt?: unknown;
      context?: unknown;
    };
    expect(sentPayload.id).toBe("req-drop-1");
    expect(sentPayload.threadId).toBe(thread.id);
    expect(sentPayload.transcript_mode).toBe("drop_pointer");
    expect(sentPayload.request_path).toBe("requests/req-drop-1.md");
    expect(sentPayload.resultPath).toBe("replies/req-drop-1.md");
    expect(sentPayload.packedPrompt).toBeUndefined();
    expect(sentPayload.context).toBeUndefined();
    expect(fake.writtenRequests.get("req-drop-1.md")?.content).toContain("Prioritize our drop poller");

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

  it("enforces the loop cap: blocks persona->persona handoffs, defaults to 8 turns, and respects per-thread budgets", async () => {
    const { baseUrl, db } = await startDropServer({});

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Loop Cap Thread" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    // Default autonomous turn budget is 8.
    const defaultBatonRes = await fetch(`${baseUrl}/api/threads/${thread.id}/baton`);
    expect(defaultBatonRes.status).toBe(200);
    const defaultBatonJson = (await defaultBatonRes.json()) as { baton: { turnBudget: number } };
    expect(defaultBatonJson.baton.turnBudget).toBe(8);

    // 1. Persona -> persona manual handoff is always blocked.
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

    // 2. Lower thread budget to 2 -> 2 bot turns succeed, 3rd returns 409.
    const patchRes = await fetch(`${baseUrl}/api/threads/${thread.id}/baton`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ turnBudget: 2 })
    });
    expect(patchRes.status).toBe(200);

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

  it("runs autonomous baton loop (@grok-pm -> claude -> @grok-critic -> luka), enforces turn cap, respects hub-questions, and supports /baton/stop", async () => {
    const fake = createFakeGitHubDropFetch({ "README.md": "# Drop repo" });
    const webhookCalls: Array<{ url: string; body: string }> = [];
    const claudeAdapter = new MockAdapter("claude", "Claude Code");
    claudeAdapter.nextStreamText = () =>
      [
        "Implemented the drop pointer schema.",
        "",
        "```hub-baton",
        '{"next":"grok-critic","turns_left":5,"note":"Check for race conditions"}',
        "```"
      ].join("\n");

    const { baseUrl, db, grokDropPoller } = await startDropServer({
      dropFetch: fake.fetchImpl,
      webhookCalls,
      claudeAdapter
    });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Autonomous Baton Loop" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    // Turn 1: Luka asks @grok-pm.
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "auto",
        prompt: "@grok-pm Kick off drop pointer design",
        conversationId: "baton-1"
      })
    });
    expect(db.getThreadBaton(thread.id)).toMatchObject({
      turnsUsed: 1,
      turnBudget: 8,
      status: "waiting_grok",
      currentHolder: "grok-pm"
    });
    expect(fake.writtenRequests.has("baton-1.md")).toBe(true);

    // Turn 2: @grok-pm hands baton to `session` (Claude).
    fake.setFile(
      "baton-1.md",
      [
        "---",
        "request_id: baton-1",
        "persona: grok-pm",
        `thread_id: ${thread.id}`,
        "next: session",
        "turns_left: 6",
        "handoff_note: Implement schema first",
        "---",
        "Build the drop pointer schema."
      ].join("\n")
    );
    await grokDropPoller!.pollOnce();

    // Wait briefly for the async Claude stream turn -> Turn 3 (@grok-critic) webhook to fire.
    let criticReqId: string | undefined;
    for (let i = 0; i < 40; i += 1) {
      if (webhookCalls.length >= 2) {
        const sentId = (JSON.parse(webhookCalls[1].body) as { id: string }).id;
        // The webhook fires before the request is saved; polling needs the saved one.
        if (db.getGrokRequest(sentId)) {
          criticReqId = sentId;
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(criticReqId).toBeTruthy();
    expect(db.getThreadBaton(thread.id)).toMatchObject({
      turnsUsed: 3,
      status: "waiting_grok",
      currentHolder: "grok-critic"
    });
    const criticRequestDoc = fake.writtenRequests.get(`${criticReqId}.md`)?.content ?? "";
    expect(criticRequestDoc).toContain("Implemented the drop pointer schema.");
    expect(criticRequestDoc).toContain("Check for race conditions");

    // Turn 3 reply from @grok-critic hands back to Luka.
    fake.setFile(
      `${criticReqId}.md`,
      [
        "---",
        `request_id: ${criticReqId}`,
        "persona: grok-critic",
        `thread_id: ${thread.id}`,
        "next: luka",
        "turns_left: 4",
        "---",
        "Looks solid, ready for Luka."
      ].join("\n")
    );
    await grokDropPoller!.pollOnce();
    expect(webhookCalls).toHaveLength(2);
    expect(db.getThreadBaton(thread.id)).toMatchObject({
      turnsUsed: 3,
      status: "paused_luka",
      currentHolder: null,
      lastStopReason: "handed_to_luka"
    });

    // Test authoritative turn cap at 3/3 -> `budget_exhausted` + system notice + reset on Luka message.
    await fetch(`${baseUrl}/api/threads/${thread.id}/baton`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ turnBudget: 3 })
    });
    // Start a fresh user message with budget=3 -> turnsUsed=1, then simulate manual reply chaining when budget is already 3/3.
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "auto",
        prompt: "@grok-pm Run until budget 3",
        conversationId: "cap-1"
      })
    });
    db.upsertThreadBaton(thread.id, { turnsUsed: 3 });
    await fetch(`${baseUrl}/api/agents/grok/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "cap-1",
        reply: 'Done.\n\n```hub-baton\n{"next":"session","turns_left":2}\n```'
      })
    });
    expect(db.getThreadBaton(thread.id)).toMatchObject({
      status: "budget_exhausted",
      turnsUsed: 3,
      turnBudget: 3,
      lastStopReason: "turn_budget_reached"
    });
    const msgsAfterCap = db.listMessages(thread.id);
    expect(msgsAfterCap.some((m) => m.metadata?.batonNotice === true)).toBe(true);

    // Test hub-questions overrides baton + /baton/stop halts loop.
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "auto",
        prompt: "@grok-pm Ask Luka if unsure",
        conversationId: "q-override"
      })
    });
    expect(db.getThreadBaton(thread.id).turnsUsed).toBe(1);
    await fetch(`${baseUrl}/api/agents/grok/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "q-override",
        reply: [
          "Should we ship now?",
          "```hub-questions",
          '[{"id":"q1","question":"Ship?","options":[{"label":"Yes","recommended":true},{"label":"No"}]}]',
          "```",
          "```hub-baton",
          '{"next":"session","turns_left":2}',
          "```"
        ].join("\n")
      })
    });
    expect(db.getThreadBaton(thread.id)).toMatchObject({
      status: "paused_luka",
      lastStopReason: "questions_for_luka"
    });

    const stopRes = await fetch(`${baseUrl}/api/threads/${thread.id}/baton/stop`, {
      method: "POST"
    });
    expect(stopRes.status).toBe(200);
    expect(db.getThreadBaton(thread.id)).toMatchObject({
      enabled: false,
      status: "stopped",
      lastStopReason: "stopped_by_user"
    });
  });

  it("asks a persona to repair an unreadable turn card once, then hands back to Luka (ADR 0041)", async () => {
    const fake = createFakeGitHubDropFetch({ "README.md": "# Drop repo" });
    const webhookCalls: Array<{ url: string; body: string }> = [];
    const { baseUrl, db, grokDropPoller } = await startDropServer({ dropFetch: fake.fetchImpl, webhookCalls });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Card repair" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "auto", prompt: "@grok-pm Plan it", conversationId: "card-1" })
    });

    const brokenReply = (id: string) =>
      [
        "---",
        `request_id: ${id}`,
        "persona: grok-pm",
        `thread_id: ${thread.id}`,
        "next: session",
        "act: approve",
        "confidence: 1.5",
        "---",
        "Ship the parser first."
      ].join("\n");

    fake.setFile("card-1.md", brokenReply("card-1"));
    await grokDropPoller!.pollOnce();

    expect(webhookCalls).toHaveLength(2);
    const repairId = (JSON.parse(webhookCalls[1].body) as { id: string }).id;
    const repairDoc = fake.writtenRequests.get(`${repairId}.md`)?.content ?? "";
    expect(repairDoc).toContain("could not read");
    expect(repairDoc).toContain("confidence must be a number from 0 to 1");
    expect(db.getThreadBaton(thread.id)).toMatchObject({ status: "waiting_grok", currentHolder: "grok-pm", turnsUsed: 2 });
    const afterFirst = db.listMessages(thread.id);
    const stored = afterFirst.find((m) => m.metadata?.grokRequestId === "card-1" && m.metadata?.pending !== true);
    expect(stored?.metadata?.turnCardInvalid).toMatchObject({ errors: ["confidence must be a number from 0 to 1"] });
    expect(afterFirst.filter((m) => m.metadata?.turnCardRepair === true)).toHaveLength(1);

    // The repair is still unreadable: no second repair, the thread goes back to Luka.
    fake.setFile(`${repairId}.md`, brokenReply(repairId));
    await grokDropPoller!.pollOnce();
    expect(webhookCalls).toHaveLength(2);
    expect(db.getThreadBaton(thread.id)).toMatchObject({
      status: "paused_luka",
      currentHolder: null,
      lastStopReason: "invalid_turn_card"
    });
    const notices = db.listMessages(thread.id).filter((m) => m.metadata?.batonNotice === true);
    expect(notices.at(-1)?.content).toContain("still unreadable after one repair");
  });

  it("repairs a coding agent's card and forwards its original reply to the next speaker (ADR 0041)", async () => {
    const fake = createFakeGitHubDropFetch({ "README.md": "# Drop repo" });
    const webhookCalls: Array<{ url: string; body: string }> = [];
    const claudeAdapter = new MockAdapter("claude", "Claude Code");
    const claudePrompts: string[] = [];
    claudeAdapter.nextStreamText = (req) => {
      claudePrompts.push(req.prompt);
      if (claudePrompts.length === 1) {
        return ["Built the turn card parser.", "", "```hub-baton", '{"act":"propose","confidence":2,"next":"grok-critic"}', "```"].join("\n");
      }
      return ["```hub-baton", '{"act":"propose","confidence":0.7,"next":"grok-critic","turns_left":4}', "```"].join("\n");
    };
    const { baseUrl, db, grokDropPoller } = await startDropServer({ dropFetch: fake.fetchImpl, webhookCalls, claudeAdapter });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Claude card repair" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "auto", prompt: "@grok-pm Kick off", conversationId: "cr-1" })
    });
    fake.setFile(
      "cr-1.md",
      ["---", "request_id: cr-1", "persona: grok-pm", `thread_id: ${thread.id}`, "next: session", "turns_left: 6", "---", "Build it."].join("\n")
    );
    await grokDropPoller!.pollOnce();

    for (let i = 0; i < 80 && webhookCalls.length < 2; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(claudePrompts).toHaveLength(2);
    expect(claudePrompts[1]).toContain("confidence must be a number from 0 to 1");
    expect(webhookCalls).toHaveLength(2);
    const criticId = (JSON.parse(webhookCalls[1].body) as { id: string }).id;
    const criticDoc = fake.writtenRequests.get(`${criticId}.md`)?.content ?? "";
    expect(criticDoc).toContain("Built the turn card parser.");
    expect(db.getThreadBaton(thread.id)).toMatchObject({ status: "waiting_grok", currentHolder: "grok-critic", turnsUsed: 4 });
    const repaired = db
      .listMessages(thread.id)
      .filter((m) => m.role === "assistant" && m.agent === "claude")
      .at(-1);
    expect(repaired?.metadata?.baton).toMatchObject({ version: 2, act: "propose", confidence: 0.7 });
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
      packedPrompt?: string;
    };
    expect(firstPayload.persona?.id).toBe("grok-pm");
    expect(firstPayload.context).toBeUndefined();
    expect(firstPayload.packedPrompt).toContain("=== PRIOR THREAD CONTEXT ===");
    expect(firstPayload.packedPrompt).toContain("[Luka]: We are designing the mobile inbox.");
    expect(firstPayload.packedPrompt).toContain("[claude]: Let us keep the triage header compact.");
    expect(firstPayload.packedPrompt).not.toContain("Waiting for reply...");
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

  it("writes brief.md beside the request, keeps the long transcript out of it, and gives coding agents the state first", async () => {
    const fake = createFakeGitHubDropFetch();
    const claudeAdapter = new MockAdapter("claude", "Claude Code");
    const contexts: string[] = [];
    claudeAdapter.nextStreamText = (req) => {
      contexts.push(req.context ?? "");
      return "Noted.";
    };
    const { baseUrl, db } = await startDropServer({ dropFetch: fake.fetchImpl, claudeAdapter });
    const post = (url: string, body: unknown) =>
      fetch(`${baseUrl}${url}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
    const created = await post("/api/threads", { workspaceId: "global", title: "Thread state" });
    const { thread } = (await created.json()) as { thread: { id: string } };

    db.addMessage({ threadId: thread.id, role: "user", content: `OLDEST ${"x".repeat(20_000)}` });
    for (let i = 0; i < 6; i += 1) {
      db.addMessage({ threadId: thread.id, role: "user", content: `recent ${i}` });
    }
    db.addMessage({
      threadId: thread.id,
      role: "assistant",
      agent: "claude",
      content: "Decided.",
      metadata: { baton: { next: "luka", stateOps: [{ op: "add_decision", text: "Ship the brief" }] } }
    });

    await post("/api/chat", {
      threadId: thread.id,
      agent: "auto",
      prompt: "@grok-pm Review the plan",
      conversationId: "state-1"
    });

    const request = fake.writtenRequests.get("state-1.md")?.content ?? "";
    const brief = fake.writtenRequests.get("state-1.brief.md")?.content ?? "";
    const transcript = fake.writtenRequests.get("state-1.transcript.md")?.content ?? "";
    expect(brief).toContain("# Thread brief (state-1)");
    expect(brief).toContain("- [d1] Ship the brief (claude)");
    expect(brief).toContain("Turn holder: @grok-pm.");
    expect(request).toContain("## Thread State");
    expect(request).toContain("requests/state-1.brief.md");
    expect(request).toContain("requests/state-1.transcript.md");
    expect(request).toContain("recent 5");
    expect(request).not.toContain("OLDEST");
    expect(request.indexOf("## Thread State")).toBeLessThan(request.indexOf("## Recent Messages"));
    expect(transcript).toContain("OLDEST");

    const detail = await fetch(`${baseUrl}/api/threads/${thread.id}/state`);
    expect(await detail.json()).toMatchObject({
      state: { version: 1, holder: "grok-pm", decisions: [{ id: "d1", text: "Ship the brief" }] }
    });

    const claudeRes = await post("/api/chat/stream", {
      threadId: thread.id,
      agent: "claude",
      prompt: "Carry on"
    });
    await claudeRes.text();
    const context = contexts.at(-1) ?? "";
    expect(context).toContain("=== THREAD STATE ===");
    expect(context).toContain("Ship the brief");
    expect(context.indexOf("=== THREAD STATE ===")).toBeLessThan(context.indexOf("recent 5"));
  });
});
