import fs from "node:fs/promises";
import http from "node:http";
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
import { runGit } from "../src/git.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";
import { PersonalToolsMonitor } from "../src/tools.js";

class MockAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";

  constructor(
    readonly id: string,
    readonly displayName: string,
    readonly stub: boolean,
    private readonly isAvail = true,
    private readonly sendOverride?: (req: AgentRequest) => Promise<AgentResponse>
  ) {}

  async available(): Promise<boolean> {
    return this.isAvail;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    if (this.sendOverride) {
      return this.sendOverride(req);
    }
    return {
      agent: this.id,
      text: `${this.id}:${req.prompt}`
    };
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

async function startTestServer(opts: Partial<AppServerDeps> = {}) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-srv-"));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "luka-brain");
  const projectsRoot = path.join(rootDir, "projects");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });

  const store = new RepoHubStore(hubDir);
  await store.writeState({
    done: ["Setup"],
    inFlight: [],
    next: ["Verify"],
    openQuestions: []
  });
  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { server, db } = createAppServer({
    adapters: [
      new MockAdapter("claude", "Claude Code", false, true),
      new MockAdapter("antigravity", "Antigravity", false, true),
      grok
    ],
    contextStore: store,
    grokBotAdapter: grok,
    brainDir,
    projectsRoot,
    ...opts
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Unexpected address");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  return { baseUrl, store, db, hubDir, brainDir, projectsRoot, rootDir };
}

describe("HTTP/SSE Hono server", () => {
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
    const { baseUrl } = await startTestServer({ hubToken: "secret-token" });
    const unauth = await fetch(`${baseUrl}/api/agents`);
    expect(unauth.status).toBe(401);

    const auth = await fetch(`${baseUrl}/api/agents`, {
      headers: { authorization: "Bearer secret-token" }
    });
    expect(auth.status).toBe(200);
  });

  it("enforces Tailscale-User-Login on loopback and honors trustTailscaleHeader=false", async () => {
    const { baseUrl } = await startTestServer({ tailscaleAllowedUser: "kljajic-luka@github" });

    // Health stays public
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);

    // Missing header -> 401
    const missing = await fetch(`${baseUrl}/api/me`);
    expect(missing.status).toBe(401);

    // Wrong user -> 401
    const wrong = await fetch(`${baseUrl}/api/me`, {
      headers: { "tailscale-user-login": "work-user@company" }
    });
    expect(wrong.status).toBe(401);

    // Matching user on loopback -> 200
    const ok = await fetch(`${baseUrl}/api/me`, {
      headers: { "tailscale-user-login": "kljajic-luka@github" }
    });
    expect(ok.status).toBe(200);
    const me = (await ok.json()) as { identity: { authMethod: string; user: string } };
    expect(me.identity.authMethod).toBe("tailscale");
    expect(me.identity.user).toBe("kljajic-luka@github");

    // Disabled header trust -> 401
    const untrusted = await startTestServer({
      tailscaleAllowedUser: "kljajic-luka@github",
      trustTailscaleHeader: false
    });
    const rejected = await fetch(`${untrusted.baseUrl}/api/me`, {
      headers: { "tailscale-user-login": "kljajic-luka@github" }
    });
    expect(rejected.status).toBe(401);
  });

  it("manages workspaces, persists thread messages on chat/stream, and tracks usage", async () => {
    const { baseUrl, projectsRoot, rootDir } = await startTestServer();
    const repoPath = path.join(projectsRoot, "hub-client");
    const workPath = path.join(rootDir, "outside-work");
    await fs.mkdir(path.join(repoPath, ".git"), { recursive: true });
    await fs.mkdir(path.join(workPath, ".git"), { recursive: true });

    // Discover + register
    const listRes = await fetch(`${baseUrl}/api/workspaces?discover=1`);
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      workspaces: Array<{ id: string }>;
      discovered: Array<{ name: string; path: string; registered: boolean }>;
    };
    expect(listBody.workspaces.map((w) => w.id)).toEqual(["global"]);
    expect(listBody.discovered.map((d) => d.name)).toEqual(["hub-client"]);

    // Reject outside allowlist
    const blockedRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: workPath })
    });
    expect(blockedRes.status).toBe(403);

    // Register valid repo
    const regRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: repoPath })
    });
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as { workspace: { id: string; defaultAgent: string } };
    expect(regBody.workspace.id).toBe("hub-client");
    expect(regBody.workspace.defaultAgent).toBe("antigravity");

    // Cannot delete global
    const delGlobal = await fetch(`${baseUrl}/api/workspaces/global`, { method: "DELETE" });
    expect(delGlobal.status).toBe(400);

    // Create, update, chat & stream on thread
    const createThread = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "hub-client", title: "Phase 1" })
    });
    expect(createThread.status).toBe(201);
    const { thread } = (await createThread.json()) as { thread: { id: string; activeAgent: string } };
    expect(thread.activeAgent).toBe("antigravity");

    const patchThread = await fetch(`${baseUrl}/api/threads/${thread.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "edit", activeAgent: "claude" })
    });
    expect(patchThread.status).toBe(200);

    // Edit mode never runs outside a worktree: a repo without commits is refused.
    const refused = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, prompt: "Edit please" })
    });
    expect(refused.status).toBe(409);

    const askThread = await fetch(`${baseUrl}/api/threads/${thread.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "ask" })
    });
    expect(askThread.status).toBe(200);

    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, prompt: "Hello sync" })
    });
    expect(chatRes.status).toBe(200);

    const streamRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "antigravity", prompt: "Hello stream" })
    });
    expect(streamRes.status).toBe(200);
    await streamRes.text();

    const getThread = await fetch(`${baseUrl}/api/threads/${thread.id}`);
    expect(getThread.status).toBe(200);
    const threadData = (await getThread.json()) as {
      thread: { mode: string; activeAgent: string };
      messages: Array<{ role: string; agent: string | null; content: string }>;
    };
    expect(threadData.thread.mode).toBe("ask");
    expect(threadData.messages).toHaveLength(4);
    expect(threadData.messages[0]).toMatchObject({ role: "user", content: "Hello sync" });
    expect(threadData.messages[1]).toMatchObject({
      role: "assistant",
      agent: "claude",
      content: "claude:Hello sync"
    });
    expect(threadData.messages[3]).toMatchObject({
      role: "assistant",
      agent: "antigravity",
      content: "antigravity:Hello stream"
    });

    // Usage summary reflects both turns
    const usageRes = await fetch(`${baseUrl}/api/usage?workspaceId=hub-client`);
    expect(usageRes.status).toBe(200);
    const usageBody = (await usageRes.json()) as {
      summary: Array<{ agent: string; turns: number }>;
    };
    expect(usageBody.summary.find((s) => s.agent === "claude")?.turns).toBe(1);
    expect(usageBody.summary.find((s) => s.agent === "antigravity")?.turns).toBe(1);

    // Delete thread + workspace
    const delThread = await fetch(`${baseUrl}/api/threads/${thread.id}`, { method: "DELETE" });
    expect(delThread.status).toBe(200);
    const delWs = await fetch(`${baseUrl}/api/workspaces/hub-client`, { method: "DELETE" });
    expect(delWs.status).toBe(200);
  });

  it("scopes context endpoints by workspace, exposes bundleMeta/summary, and enforces allowlist", async () => {
    const { baseUrl, db, brainDir, projectsRoot, rootDir } = await startTestServer();
    const repoPath = path.join(projectsRoot, "company-one");
    await fs.mkdir(path.join(repoPath, ".git"), { recursive: true });
    await fs.writeFile(path.join(repoPath, "AGENTS.md"), "Company One rules.", "utf8");

    const regRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: repoPath })
    });
    expect(regRes.status).toBe(201);

    // Write project-scoped idea, ADR, and state
    const projIdea = await fetch(`${baseUrl}/api/context/ideas`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "company-one",
        agent: "claude",
        title: "Repo Feature",
        body: "Details for company one"
      })
    });
    expect(projIdea.status).toBe(201);
    const projIdeaBody = (await projIdea.json()) as { workspaceId: string; path: string };
    expect(projIdeaBody.workspaceId).toBe("company-one");
    expect(projIdeaBody.path).toContain("docs/ideas/");

    const projAdr = await fetch(`${baseUrl}/api/context/adr`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "company-one",
        title: "Use Local SQLite",
        context: "Need portable DB",
        decision: "Use node:sqlite"
      })
    });
    expect(projAdr.status).toBe(201);

    const projState = await fetch(`${baseUrl}/api/context/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "company-one",
        done: ["Init"],
        inFlight: ["Building Company One"],
        next: ["Ship"],
        openQuestions: ["Pricing?"]
      })
    });
    expect(projState.status).toBe(200);

    // Global idea goes into brainDir/ideas
    const globalIdea = await fetch(`${baseUrl}/api/context/ideas`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "global",
        agent: "grok-pm",
        title: "Global Thought",
        body: "Shared across companies"
      })
    });
    expect(globalIdea.status).toBe(201);
    const globalIdeaBody = (await globalIdea.json()) as { path: string };
    expect(globalIdeaBody.path).toMatch(/^ideas\//);
    expect(await fs.readdir(path.join(brainDir, "ideas"))).toHaveLength(1);

    // GET /api/workspaces includes live summaries
    const wsRes = await fetch(`${baseUrl}/api/workspaces`);
    const wsBody = (await wsRes.json()) as {
      workspaces: Array<{
        id: string;
        summary: {
          stateHeadline: string;
          openQuestionsCount: number;
          ideasCount: number;
          adrsCount: number;
        };
      }>;
    };
    const compWs = wsBody.workspaces.find((w) => w.id === "company-one")!;
    expect(compWs.summary.stateHeadline).toBe("Building Company One");
    expect(compWs.summary.openQuestionsCount).toBe(1);
    expect(compWs.summary.ideasCount).toBe(1);
    expect(compWs.summary.adrsCount).toBe(1);

    // GET /api/context?workspaceId=company-one returns merged bundle, personas, summary, bundleMeta
    const ctxRes = await fetch(`${baseUrl}/api/context?workspaceId=company-one`);
    expect(ctxRes.status).toBe(200);
    const ctxBody = (await ctxRes.json()) as {
      workspaceId: string;
      personas: Array<{ handle: string }>;
      bundle: string;
      bundleMeta: {
        usedChars: number;
        maxChars: number;
        truncated: boolean;
        sources: Array<{ layer: string; kind: string }>;
      };
      summary: { stateHeadline: string };
    };
    expect(ctxBody.workspaceId).toBe("company-one");
    expect(ctxBody.personas.map((p) => p.handle)).toContain("@grok-pm");
    expect(ctxBody.bundle).toContain("Company One rules.");
    expect(ctxBody.bundle).toContain("Building Company One");
    expect(ctxBody.bundleMeta.usedChars).toBe(ctxBody.bundle.length);
    expect(ctxBody.bundleMeta.sources.some((s) => s.layer === "global")).toBe(true);
    expect(ctxBody.bundleMeta.sources.some((s) => s.layer === "project")).toBe(true);

    // GET /api/context/bundle?workspaceId=company-one&maxChars=500 respects cap
    const bundleRes = await fetch(`${baseUrl}/api/context/bundle?workspaceId=company-one&maxChars=500`);
    expect(bundleRes.status).toBe(200);
    const bundleBody = (await bundleRes.json()) as {
      bundle: string;
      usedChars: number;
      maxChars: number;
      truncated: boolean;
    };
    expect(bundleBody.maxChars).toBe(500);
    expect(bundleBody.usedChars).toBeLessThanOrEqual(500);
    expect(bundleBody.truncated).toBe(true);

    // Unknown workspaceId -> 404
    const unknownRes = await fetch(`${baseUrl}/api/context?workspaceId=does-not-exist`);
    expect(unknownRes.status).toBe(404);

    // Tampered workspace path outside allowlist -> 403
    const outsideDir = path.join(rootDir, "outside-tampered");
    await fs.mkdir(outsideDir, { recursive: true });
    db.upsertWorkspace({
      id: "tampered",
      name: "Tampered",
      path: outsideDir,
      kind: "repo",
      defaultAgent: "antigravity"
    });
    const forbiddenRes = await fetch(`${baseUrl}/api/context?workspaceId=tampered`);
    expect(forbiddenRes.status).toBe(403);
  });

  it("supports direct and agent-assisted capture via POST /api/context/capture", async () => {
    let returnInvalidJson = false;
    const claudeDistiller = new MockAdapter("claude", "Claude Code", false, true, async (req) => {
      if (returnInvalidJson) {
        return { agent: "claude", text: "not valid json at all" };
      }
      if (req.prompt.includes("clean IDEA")) {
        return {
          agent: "claude",
          text: [
            "```json",
            JSON.stringify({
              title: "Distilled Offline Cache",
              body: "Cache workspace summaries in IndexedDB for instant PWA startup."
            }),
            "```"
          ].join("\n")
        };
      }
      if (req.prompt.includes("clean ADR")) {
        return {
          agent: "claude",
          text: JSON.stringify({
            title: "Use IndexedDB Cache",
            context: "iPad Safari reloads frequently.",
            decision: "Store recent thread metadata in IndexedDB.",
            consequences: "Faster cold launch; clear cache on logout."
          })
        };
      }
      return {
        agent: "claude",
        text: JSON.stringify({
          done: ["Shipped Phase 2"],
          inFlight: ["Starting Phase 3"],
          next: ["Build PWA"],
          openQuestions: ["Any webhooks?"]
        })
      };
    });

    const { baseUrl, db, projectsRoot } = await startTestServer({
      adapters: [claudeDistiller, new MockAdapter("antigravity", "Antigravity", false, true)]
    });

    const repoPath = path.join(projectsRoot, "capture-repo");
    await fs.mkdir(path.join(repoPath, ".git"), { recursive: true });
    await fetch(`${baseUrl}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: repoPath })
    });

    const thread = db.createThread({
      workspaceId: "capture-repo",
      title: "Architecture Discussion",
      activeAgent: "claude"
    });
    db.addMessage({
      threadId: thread.id,
      role: "user",
      content: "How should we make iPad startup instant?"
    });
    const assistantMsg = db.addMessage({
      threadId: thread.id,
      role: "assistant",
      agent: "claude",
      content: "We can cache workspace summaries in IndexedDB and refresh in the background."
    });

    // 1. Direct idea capture from specific message
    const directIdea = await fetch(`${baseUrl}/api/context/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "idea",
        threadId: thread.id,
        messageId: assistantMsg.id,
        title: "Direct Cache Idea"
      })
    });
    expect(directIdea.status).toBe(201);
    const directIdeaBody = (await directIdea.json()) as {
      workspaceId: string;
      assisted: boolean;
      idea: { path: string };
    };
    expect(directIdeaBody.workspaceId).toBe("capture-repo");
    expect(directIdeaBody.assisted).toBe(false);
    expect(directIdeaBody.idea.path).toContain("docs/ideas/");

    // 2. Direct ADR capture
    const directAdr = await fetch(`${baseUrl}/api/context/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "adr",
        workspaceId: "capture-repo",
        title: "Direct ADR",
        context: "Captured from thread",
        decision: "Keep local SQLite",
        consequences: "Simple ops"
      })
    });
    expect(directAdr.status).toBe(201);

    // 3. Direct State capture + mergeState
    await fetch(`${baseUrl}/api/context/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "state",
        workspaceId: "capture-repo",
        done: ["Step A"],
        inFlight: ["Step B"],
        next: [],
        openQuestions: []
      })
    });
    const mergedState = await fetch(`${baseUrl}/api/context/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "state",
        workspaceId: "capture-repo",
        done: ["Step A", "Step A2"],
        inFlight: [],
        next: ["Step C"],
        openQuestions: [],
        mergeState: true
      })
    });
    expect(mergedState.status).toBe(200);
    const mergedStateBody = (await mergedState.json()) as { state: string };
    expect(mergedStateBody.state).toContain("- Step A\n- Step A2");
    expect(mergedStateBody.state).toContain("- Step B");
    expect(mergedStateBody.state).toContain("- Step C");

    // 4. Agent-assisted idea, ADR, and state distillation
    const assistIdea = await fetch(`${baseUrl}/api/context/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "idea",
        threadId: thread.id,
        assist: true
      })
    });
    expect(assistIdea.status).toBe(201);
    const assistIdeaBody = (await assistIdea.json()) as {
      assisted: boolean;
      distilledBy: string;
      idea: { path: string };
    };
    expect(assistIdeaBody.assisted).toBe(true);
    expect(assistIdeaBody.distilledBy).toBe("claude");
    expect(assistIdeaBody.idea.path).toContain("distilled-offline-cache");

    const assistAdr = await fetch(`${baseUrl}/api/context/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "adr",
        threadId: thread.id,
        assist: true
      })
    });
    expect(assistAdr.status).toBe(201);

    const assistState = await fetch(`${baseUrl}/api/context/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "state",
        threadId: thread.id,
        assist: true
      })
    });
    expect(assistState.status).toBe(200);
    const assistStateBody = (await assistState.json()) as {
      state: string;
      summary: { stateHeadline: string };
    };
    expect(assistStateBody.state).toContain("- Shipped Phase 2");
    expect(assistStateBody.summary.stateHeadline).toBe("Starting Phase 3");

    // Usage recorded for assisted captures
    const usageRes = await fetch(`${baseUrl}/api/usage?workspaceId=capture-repo`);
    const usageBody = (await usageRes.json()) as {
      summary: Array<{ agent: string; turns: number }>;
    };
    expect(usageBody.summary.find((u) => u.agent === "claude")?.turns).toBe(3);

    // Invalid JSON from distillation -> 502
    returnInvalidJson = true;
    const badAssist = await fetch(`${baseUrl}/api/context/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "idea",
        threadId: thread.id,
        assist: true
      })
    });
    expect(badAssist.status).toBe(502);
  });

  it("runs Edit-mode threads inside isolated git worktrees and supports diff/commit/merge endpoints", async () => {
    const receivedRequests: AgentRequest[] = [];
    const editorAdapter = new MockAdapter("antigravity", "Antigravity", false, true, async (req) => {
      receivedRequests.push(req);
      if (req.executionMode === "edit" && req.cwd) {
        await fs.writeFile(path.join(req.cwd, "app.ts"), "export const version = 2;\n", "utf8");
      }
      return {
        agent: "antigravity",
        text: "Updated app.ts inside isolated worktree.",
        usage: { status: "ok", code: "ok", label: "Ready", inputTokens: 100, outputTokens: 25 }
      };
    });

    const { baseUrl, projectsRoot } = await startTestServer({
      adapters: [
        new MockAdapter("claude", "Claude Code", false, true),
        editorAdapter
      ]
    });

    const repoPath = path.join(projectsRoot, "worktree-app");
    await fs.mkdir(repoPath, { recursive: true });
    await runGit(["init", "-b", "main"], { cwd: repoPath });
    await runGit(["config", "user.name", "Luka Kljajic"], { cwd: repoPath });
    await runGit(["config", "user.email", "luka.kljajic@outlook.com"], { cwd: repoPath });
    await fs.writeFile(path.join(repoPath, "app.ts"), "export const version = 1;\n", "utf8");
    await runGit(["add", "app.ts"], { cwd: repoPath });
    await runGit(["commit", "-m", "init app"], { cwd: repoPath });

    await fetch(`${baseUrl}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: repoPath })
    });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "worktree-app",
        title: "Bump Version",
        activeAgent: "antigravity",
        mode: "edit"
      })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, prompt: "Bump version to 2" })
    });
    expect(chatRes.status).toBe(200);
    const chatBody = (await chatRes.json()) as {
      response: {
        worktreePath: string;
        worktreeBranch: string;
        changedFiles: Array<{ path: string; status: string }>;
      };
    };

    expect(receivedRequests[0].executionMode).toBe("edit");
    expect(receivedRequests[0].cwd).toBe(chatBody.response.worktreePath);
    expect(chatBody.response.worktreePath).toContain(path.join(".hub", "worktrees", thread.id));
    expect(chatBody.response.worktreeBranch).toContain("hub/bump-version-");
    expect(chatBody.response.changedFiles.map((f) => f.path)).toEqual(["app.ts"]);

    // Main branch remains untouched!
    expect(await fs.readFile(path.join(repoPath, "app.ts"), "utf8")).toContain("version = 1");

    // Inspect diff via /api/git/diff
    const diffRes = await fetch(`${baseUrl}/api/git/diff?threadId=${thread.id}`);
    expect(diffRes.status).toBe(200);
    const diffBody = (await diffRes.json()) as { diff: string };
    expect(diffBody.diff).toContain("+export const version = 2;");

    // Commit inside worktree
    const commitRes = await fetch(`${baseUrl}/api/git/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, message: "feat: bump version to 2" })
    });
    expect(commitRes.status).toBe(200);

    // Merge worktree -> main
    const mergeRes = await fetch(`${baseUrl}/api/git/merge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id })
    });
    expect(mergeRes.status).toBe(200);
    expect(await fs.readFile(path.join(repoPath, "app.ts"), "utf8")).toContain("version = 2");
  });

  it("supports multi-persona Grok bridge, reply injection into thread, tools, telemetry, and brain sync", async () => {
    const toolsMonitor = new PersonalToolsMonitor({
      expectedGithubUser: "kljajic-luka",
      cloudflareMcpUrl: "https://mcp.cloudflare.example",
      wranglerConfigPaths: ["/nonexistent"],
      execFileFn: async (cmd, args) => {
        if (cmd === "gh" && args[0] === "--version") {
          return { stdout: "gh version 2.65.0\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "gh" && args[0] === "auth") {
          return {
            stdout: "Logged in to github.com account kljajic-luka\nActive account: true\n",
            stderr: "",
            exitCode: 0
          };
        }
        if (cmd === "wrangler") {
          return { stdout: "wrangler 4.0.0\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "git" && args[0] === "--version") {
          return { stdout: "git version 2.47.0\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "git" && args[2] === "user.name") {
          return { stdout: "Luka Kljajic\n", stderr: "", exitCode: 0 };
        }
        if (cmd === "git" && args[2] === "user.email") {
          return { stdout: "luka.kljajic@outlook.com\n", stderr: "", exitCode: 0 };
        }
        return { stdout: "", stderr: "", exitCode: 1 };
      }
    });

    const cooldownIso = new Date(Date.now() + 20 * 60 * 1000).toISOString();
    const rateLimitedClaude = new MockAdapter("claude", "Claude Code", false, true, async () => ({
      agent: "claude",
      text: "",
      error: "429 Rate limit reached; retry in 20 minutes",
      usage: {
        status: "rate_limited",
        code: "rate_limited",
        label: "Cooldown until 14:40",
        cooldownUntil: cooldownIso,
        retryAfterSeconds: 1200,
        suggestedHandoffTo: "antigravity",
        hint: "Hand off to Antigravity"
      }
    }));

    const rootDirHolder: { grok?: GrokBotAdapter } = {};
    const { baseUrl, hubDir, brainDir } = await startTestServer({
      toolsMonitor,
      adapters: [
        rateLimitedClaude,
        new MockAdapter("antigravity", "Antigravity", false, true),
        (rootDirHolder.grok = new GrokBotAdapter({ webhookUrl: "" }))
      ]
    });
    // Ensure grok uses server hubDir via default test server or dedicated check:
    void rootDirHolder;
    void hubDir;

    // 1. Personas + Pack endpoint
    const personasRes = await fetch(`${baseUrl}/api/agents/grok/personas`);
    expect(personasRes.status).toBe(200);
    const personasBody = (await personasRes.json()) as {
      personas: Array<{ id: string; handle: string }>;
    };
    expect(personasBody.personas.map((p) => p.handle)).toEqual(
      expect.arrayContaining(["@grok-pm", "@grok-critic", "@grok-ops"])
    );

    const packRes = await fetch(`${baseUrl}/api/agents/grok/pack`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        persona: "grok-critic",
        prompt: "Critique our Phase 4 UI scope"
      })
    });
    expect(packRes.status).toBe(200);
    const packBody = (await packRes.json()) as {
      persona: { handle: string };
      packedPrompt: string;
    };
    expect(packBody.persona.handle).toBe("@grok-critic");
    expect(packBody.packedPrompt).toContain("Persona: @grok-critic");
    expect(packBody.packedPrompt).toContain("Critique our Phase 4 UI scope");

    // 2. Chat with @grok-critic on a thread creates pending grok_request, then reply injects into thread
    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Grok Strategy" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    const grokChat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "auto",
        prompt: "@grok-critic review our launch checklist",
        conversationId: "crit-req-1"
      })
    });
    expect(grokChat.status).toBe(200);

    const pendingRes = await fetch(`${baseUrl}/api/agents/grok/pending?workspaceId=global`);
    const pendingBody = (await pendingRes.json()) as {
      requests: Array<{ id: string; personaHandle: string; status: string }>;
    };
    expect(pendingBody.requests).toHaveLength(1);
    expect(pendingBody.requests[0].personaHandle).toBe("@grok-critic");

    const replyRes = await fetch(`${baseUrl}/api/agents/grok/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "crit-req-1",
        reply: "Cut scope to the 3 core flows first."
      })
    });
    expect(replyRes.status).toBe(200);
    const replyBody = (await replyRes.json()) as {
      request: { status: string };
      message: { content: string; metadata: { personaHandle: string } };
    };
    expect(replyBody.request.status).toBe("replied");
    expect(replyBody.message.content).toBe("Cut scope to the 3 core flows first.");
    expect(replyBody.message.metadata.personaHandle).toBe("@grok-critic");

    // 3. Rate-limit signal surfaces honestly in /api/telemetry along with /api/tools
    const rlChat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt: "Design UI" })
    });
    expect(rlChat.status).toBe(502);

    const telemetryRes = await fetch(`${baseUrl}/api/telemetry?workspaceId=global`);
    expect(telemetryRes.status).toBe(200);
    const telemetryBody = (await telemetryRes.json()) as {
      agents: Array<{
        id: string;
        turns: number;
        statusLabel: string;
        suggestedHandoffTo: string | null;
      }>;
      tools: { gh: { status: string; activeAccount: string } };
      contextBudget: { usedChars: number; maxChars: number };
    };
    const claudeTel = telemetryBody.agents.find((a) => a.id === "claude")!;
    expect(claudeTel.turns).toBe(1);
    expect(claudeTel.statusLabel).toMatch(/^Cooldown until \d{2}:\d{2}$/);
    expect(claudeTel.suggestedHandoffTo).toBe("antigravity");
    expect(telemetryBody.tools.gh.status).toBe("ok");
    expect(telemetryBody.tools.gh.activeAccount).toBe("kljajic-luka");
    expect(telemetryBody.contextBudget.maxChars).toBeGreaterThan(0);

    // 4. Brain sync status + manual Markdown sync
    await runGit(["init", "-b", "main"], { cwd: brainDir });
    await runGit(["config", "user.name", "Luka Kljajic"], { cwd: brainDir });
    await runGit(["config", "user.email", "luka.kljajic@outlook.com"], { cwd: brainDir });
    await fs.writeFile(path.join(brainDir, "AGENTS.md"), "# Brain\n", "utf8");
    await runGit(["add", "AGENTS.md"], { cwd: brainDir });
    await runGit(["commit", "-m", "init brain"], { cwd: brainDir });

    const syncGet = await fetch(`${baseUrl}/api/brain/sync`);
    expect(syncGet.status).toBe(200);
    const syncGetBody = (await syncGet.json()) as { status: { isGitRepo: boolean } };
    expect(syncGetBody.status.isGitRepo).toBe(true);

    await fs.writeFile(path.join(brainDir, "STATE.md"), "# State\n\n- Updated\n", "utf8");
    const syncPost = await fetch(`${baseUrl}/api/brain/sync`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "sync", confirmPush: false })
    });
    expect(syncPost.status).toBe(200);
    const syncPostBody = (await syncPost.json()) as { committed: boolean; pushed: boolean };
    expect(syncPostBody.committed).toBe(true);
    expect(syncPostBody.pushed).toBe(false);
  });

  it("blocks DNS-rebinding hosts, cross-site origins, and proxied requests in open mode", async () => {
    const { baseUrl } = await startTestServer();
    const port = Number(new URL(baseUrl).port);
    const raw = (headers: Record<string, string>, method = "GET", urlPath = "/api/agents") =>
      new Promise<number>((resolve, reject) => {
        const req = http.request(
          { host: "127.0.0.1", port, path: urlPath, method, headers },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          }
        );
        req.on("error", reject);
        req.end(method === "POST" ? "{}" : undefined);
      });

    expect(await raw({ host: `127.0.0.1:${port}` })).toBe(200);
    expect(await raw({ host: `localhost:${port}` })).toBe(200);
    // DNS rebinding: attacker domain resolving to 127.0.0.1
    expect(await raw({ host: `evil.example:${port}` })).toBe(403);
    // Cross-site browser request (CSRF) from a malicious page
    expect(
      await raw(
        { host: `127.0.0.1:${port}`, origin: "https://evil.example", "content-type": "application/json" },
        "POST",
        "/api/route"
      )
    ).toBe(403);
    expect(
      await raw({ host: `127.0.0.1:${port}`, "sec-fetch-site": "cross-site" })
    ).toBe(403);
    // Same-origin PWA request is fine
    expect(
      await raw({ host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` })
    ).toBe(200);
    // Open mode only trusts direct local clients, not a proxy (tailscale serve / funnel)
    expect(await raw({ host: `127.0.0.1:${port}`, "x-forwarded-for": "100.64.0.9" })).toBe(401);
    expect(await raw({ host: `127.0.0.1:${port}`, "tailscale-user-login": "someone@github" })).toBe(401);
    // A *.ts.net host is allowed past the host check but still needs auth in open mode
    expect(await raw({ host: "mac-mini.tail1234.ts.net" })).toBe(401);
    // Health stays public
    expect(await raw({ host: `127.0.0.1:${port}` }, "GET", "/api/health")).toBe(200);
  });

  it("refuses Edit mode without a thread instead of editing the main checkout", async () => {
    const { baseUrl, projectsRoot } = await startTestServer();
    const repoPath = path.join(projectsRoot, "maliritam");
    await fs.mkdir(path.join(repoPath, ".git"), { recursive: true });
    const reg = await fetch(`${baseUrl}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: repoPath })
    });
    expect(reg.status).toBe(201);
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "maliritam", agent: "claude", prompt: "edit", mode: "edit" })
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("Edit mode needs a thread");
  });

  it("keeps agent runs going after the client disconnects and replays them on reattach", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let sawAbort = false;
    class SlowAdapter extends MockAdapter {
      override async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
        yield { type: "start", agent: this.id };
        yield { type: "delta", agent: this.id, text: "working… " };
        await gate;
        if (req.signal?.aborted) sawAbort = true;
        yield { type: "delta", agent: this.id, text: "finished" };
        yield { type: "done", agent: this.id };
      }
    }
    const { baseUrl } = await startTestServer({
      adapters: [new SlowAdapter("claude", "Claude Code", false, true)],
      sseHeartbeatMs: 50
    });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Lock test" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    const client = new AbortController();
    const streamRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt: "long job" }),
      signal: client.signal
    });
    expect(streamRes.status).toBe(200);
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    let seen = "";
    while (!/"runId":"([^"]+)"/.test(seen) || !seen.includes("working")) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += decoder.decode(value, { stream: true });
    }
    const runId = /"runId":"([^"]+)"/.exec(seen)![1];

    // Simulate the iPhone locking: the connection goes away mid-run.
    client.abort();
    await reader.cancel().catch(() => undefined);

    const active = (await (await fetch(`${baseUrl}/api/threads/${thread.id}/run`)).json()) as {
      run: { id: string; status: string } | null;
    };
    expect(active.run?.id).toBe(runId);
    expect(active.run?.status).toBe("running");

    release();
    for (let i = 0; i < 50; i += 1) {
      const snap = (await (await fetch(`${baseUrl}/api/runs/${runId}`)).json()) as {
        run: { status: string };
      };
      if (snap.run.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(sawAbort).toBe(false);

    const replay = await (await fetch(`${baseUrl}/api/runs/${runId}/stream?after=0`)).text();
    expect(replay).toContain("working… ");
    expect(replay).toContain("finished");
    expect(replay).toContain("event: end");

    const threadData = (await (await fetch(`${baseUrl}/api/threads/${thread.id}`)).json()) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(threadData.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: "working… finished"
    });

    const unknown = await fetch(`${baseUrl}/api/runs/does-not-exist/stream`);
    expect(unknown.status).toBe(404);
  });

  it("cancels a run on explicit request", async () => {
    class HangingAdapter extends MockAdapter {
      override async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
        yield { type: "start", agent: this.id };
        await new Promise<void>((resolve) => {
          if (req.signal?.aborted) resolve();
          req.signal?.addEventListener("abort", () => resolve());
        });
        yield { type: "error", agent: this.id, error: "aborted" };
      }
    }
    const { baseUrl } = await startTestServer({
      adapters: [new HangingAdapter("claude", "Claude Code", false, true)]
    });
    const streamRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "claude", prompt: "hang" })
    });
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    let seen = "";
    while (!/"runId":"([^"]+)"/.test(seen)) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += decoder.decode(value, { stream: true });
    }
    const runId = /"runId":"([^"]+)"/.exec(seen)![1];
    const cancel = await fetch(`${baseUrl}/api/runs/${runId}/cancel`, { method: "POST" });
    expect(cancel.status).toBe(200);
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
    }
    expect(rest).toContain("event: end");
    expect(rest).toContain('"status":"cancelled"');
  });

  it("alwaysEdit runs every turn in Edit with full access (worktree for repos, brain in place)", async () => {
    const received: AgentRequest[] = [];
    const capture = (req: AgentRequest): Promise<AgentResponse> => {
      received.push(req);
      return Promise.resolve({ agent: "claude", text: "ok" });
    };
    const { baseUrl, projectsRoot, brainDir } = await startTestServer({
      alwaysEdit: true,
      personalGitName: "Luka Kljajic",
      personalGitEmail: "luka.kljajic@outlook.com",
      adapters: [new MockAdapter("claude", "Claude Code", false, true, capture)]
    });

    const me = (await (await fetch(`${baseUrl}/api/me`)).json()) as {
      policy: { alwaysEdit: boolean };
    };
    expect(me.policy.alwaysEdit).toBe(true);

    const repoPath = path.join(projectsRoot, "maliritam");
    await fs.mkdir(repoPath, { recursive: true });
    await runGit(["init", "-b", "main"], { cwd: repoPath });
    await runGit(["config", "user.name", "Luka Kljajic"], { cwd: repoPath });
    await runGit(["config", "user.email", "luka.kljajic@outlook.com"], { cwd: repoPath });
    await fs.writeFile(path.join(repoPath, "README.md"), "# Maliritam\n", "utf8");
    await runGit(["add", "README.md"], { cwd: repoPath });
    await runGit(["commit", "-m", "init"], { cwd: repoPath });
    const reg = await fetch(`${baseUrl}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: repoPath })
    });
    expect(reg.status).toBe(201);

    // New threads default to edit even when asked for ask.
    const created = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "maliritam", title: "T", mode: "ask" })
    });
    const { thread } = (await created.json()) as { thread: { id: string; mode: string } };
    expect(thread.mode).toBe("edit");

    // An explicit ask request is upgraded to edit inside the thread worktree.
    const chat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt: "hi", mode: "ask" })
    });
    expect(chat.status).toBe(200);
    expect(received[0].executionMode).toBe("edit");
    expect(received[0].cwd).toContain(path.join(".hub", "worktrees", thread.id));
    expect(received[0].gitIdentity?.email).toBe("luka.kljajic@outlook.com");

    // No thread: one is created so the edit still gets its own worktree.
    const quick = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "maliritam", agent: "claude", prompt: "quick" })
    });
    expect(quick.status).toBe(200);
    expect(received[1].executionMode).toBe("edit");
    expect(received[1].cwd).toContain(path.join(".hub", "worktrees"));
    expect(received[1].cwd).not.toBe(repoPath);

    // Global Brain is edited in place.
    const brain = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "claude", prompt: "note this" })
    });
    expect(brain.status).toBe(200);
    expect(received[2].executionMode).toBe("edit");
    expect(await fs.realpath(String(received[2].cwd))).toBe(await fs.realpath(brainDir));
  });
});
