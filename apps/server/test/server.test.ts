import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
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
import { AccountsService, type CommandRunner } from "../src/accounts.js";
import { loadConfig } from "../src/config.js";
import { HubDatabase } from "../src/db.js";
import { runGit } from "../src/git.js";
import { RunManager } from "../src/runs.js";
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
    hubDir,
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

describe("auto-run threads (ADR 0027)", () => {
  it("only move through the runner: chat, hand-off, git and session changes are refused", async () => {
    const { baseUrl, db } = await startTestServer();
    const ws = (await (await fetch(`${baseUrl}/api/workspaces`)).json()) as { workspaces: { id: string }[] };
    const thread = db.createThread({ workspaceId: ws.workspaces[0].id, title: "A1 · Day one", activeAgent: "antigravity", autoRunId: "a1-20261208-abcdef" });
    const normal = db.createThread({ workspaceId: ws.workspaces[0].id, title: "Mine", activeAgent: "claude" });
    const post = (url: string, body: object) =>
      fetch(`${baseUrl}${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    for (const [url, body] of [
      ["/api/chat/stream", { threadId: thread.id, prompt: "hi" }],
      ["/api/chat", { threadId: thread.id, prompt: "hi" }],
      ["/api/handoff", { threadId: thread.id, from: "antigravity", to: "claude", output: "x" }],
      ["/api/git/commit", { threadId: thread.id, message: "x" }],
      [`/api/threads/${thread.id}/reset-session`, {}]
    ] as const) {
      const res = await post(url, body);
      expect(res.status, url).toBe(409);
      expect(((await res.json()) as { error: string }).error).toMatch(/auto-run thread/);
    }
    // Other threads are untouched by the guard.
    expect((await post(`/api/threads/${normal.id}/reset-session`, {})).status).not.toBe(409);
    // The list still carries the marker, so the app can hide these threads.
    const list = (await (await fetch(`${baseUrl}/api/threads`)).json()) as { threads: { id: string; autoRunId?: string }[] };
    expect(list.threads.find((t) => t.id === thread.id)?.autoRunId).toBe("a1-20261208-abcdef");
    // Without the supervisor configured, the endpoint says so instead of failing.
    expect(await (await fetch(`${baseUrl}/api/auto-runs`)).json()).toEqual({ enabled: false });
  });
});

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
    expect(routeBody.agentId).toBe("antigravity");

    const designRouteRes = await fetch(`${baseUrl}/api/route`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "Design the UI layout and architecture" })
    });
    const designRouteBody = (await designRouteRes.json()) as { agentId: string };
    expect(designRouteBody.agentId).toBe("claude");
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
    expect(sseText).toContain('"text":"antigravity:"');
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

  it("trusts Tailscale-User-Login only via tailscale serve and honors trustTailscaleHeader=false", async () => {
    const { baseUrl } = await startTestServer({
      hubToken: "existing-hub-token",
      tailscaleAllowedUser: "kljajic-luka@github",
      trustTailscaleHeader: true,
      tailscaleProxySecret: "fixture-proxy-proof"
    });
    const port = Number(new URL(baseUrl).port);
    const get = (targetPort: number, headers: Record<string, string>) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.request(
          { host: "127.0.0.1", port: targetPort, path: "/api/me", method: "GET", headers },
          (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", (chunk: string) => (body += chunk));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
          }
        );
        req.on("error", reject);
        req.end();
      });
    // What `tailscale serve` sends to the hub on 127.0.0.1
    const serve = {
      host: "mac-mini.tail1234.ts.net",
      "x-forwarded-for": "100.101.102.103",
      "tailscale-user-login": "kljajic-luka@github",
      "x-hub-tailscale-proxy-secret": "fixture-proxy-proof"
    };

    // Health stays public
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);

    expect((await fetch(`${baseUrl}/api/me`)).status).toBe(401);
    expect((await get(port, { ...serve, "x-hub-tailscale-proxy-secret": "" })).status).toBe(401);

    // Through tailscale serve but no identity header -> 401
    const { "tailscale-user-login": _omit, ...serveNoUser } = serve;
    void _omit;
    expect((await get(port, serveNoUser)).status).toBe(401);

    // Wrong user -> 401
    expect((await get(port, { ...serve, "tailscale-user-login": "work-user@company" })).status).toBe(401);

    // Plain loopback request with a forged header (no serve markers) -> 401
    expect(
      (await get(port, { host: `127.0.0.1:${port}`, "tailscale-user-login": "kljajic-luka@github" }))
        .status
    ).toBe(401);

    // Matching user through tailscale serve -> 200
    const ok = await get(port, serve);
    expect(ok.status).toBe(200);
    const me = JSON.parse(ok.body) as { identity: { authMethod: string; user: string } };
    expect(me.identity.authMethod).toBe("tailscale");
    expect(me.identity.user).toBe("kljajic-luka@github");

    // Disabled header trust -> 401
    const untrusted = await startTestServer({
      tailscaleAllowedUser: "kljajic-luka@github",
      trustTailscaleHeader: false,
      tailscaleProxySecret: "fixture-proxy-proof"
    });
    expect((await get(Number(new URL(untrusted.baseUrl).port), serve)).status).toBe(401);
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
    // Every hub has the Global Brain and the Scratch project (ADR 0048 B4).
    expect(listBody.workspaces.map((w) => w.id)).toEqual(["global", "scratch"]);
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
    expect(chatBody.response.worktreeBranch).toBe("chore/bump-version-2");
    expect(chatBody.response.changedFiles.map((f) => f.path)).toEqual(["app.ts"]);

    // Main branch remains untouched!
    expect(await fs.readFile(path.join(repoPath, "app.ts"), "utf8")).toContain("version = 1");

    // Inspect diff via /api/git/diff
    const diffRes = await fetch(`${baseUrl}/api/git/diff?threadId=${thread.id}`);
    expect(diffRes.status).toBe(200);
    const diffBody = (await diffRes.json()) as { diff: string };
    expect(diffBody.diff).toContain("+export const version = 2;");

    // Before committing: /api/workspaces surfaces the uncommitted worktree changes
    const wsBeforeCommit = (await fetch(`${baseUrl}/api/workspaces`).then((r) => r.json())) as {
      workspaces: Array<{
        id: string;
        gitChangedCount: number;
        unmergedWorktreeCount?: number;
        worktrees?: Array<{ threadId: string; changedCount: number; aheadCommits: number }>;
      }>;
    };
    const appWsBefore = wsBeforeCommit.workspaces.find((w) => w.id === "worktree-app")!;
    expect(appWsBefore.gitChangedCount).toBe(1);
    expect(appWsBefore.unmergedWorktreeCount).toBe(1);
    expect(appWsBefore.worktrees).toEqual([
      expect.objectContaining({ threadId: thread.id, changedCount: 1, aheadCommits: 0 })
    ]);

    const review = await fetch(`${baseUrl}/api/git/uncommitted?threadId=${thread.id}`).then(r => r.json()) as { id: string };
    // Commit inside worktree
    const commitRes = await fetch(`${baseUrl}/api/git/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: review.id, threadId: thread.id, message: "feat: bump version to 2" })
    });
    expect(commitRes.status).toBe(200);

    // After committing: status & diff expose aheadCommits and branchDiff, and /api/workspaces keeps unmergedWorktreeCount
    const statusAfterCommit = (await fetch(`${baseUrl}/api/git/status?threadId=${thread.id}`).then((r) =>
      r.json()
    )) as { clean: boolean; aheadCommits?: number; targetBranch?: string };
    expect(statusAfterCommit.clean).toBe(true);
    expect(statusAfterCommit.aheadCommits).toBe(1);
    expect(statusAfterCommit.targetBranch).toBe("main");

    const diffAfterCommit = (await fetch(`${baseUrl}/api/git/diff?threadId=${thread.id}`).then((r) =>
      r.json()
    )) as {
      diff: string;
      branchDiff?: { baseBranch: string; aheadCommits: number; diff: string; files: Array<{ path: string }> };
    };
    expect(diffAfterCommit.diff).toBe("");
    expect(diffAfterCommit.branchDiff?.aheadCommits).toBe(1);
    expect(diffAfterCommit.branchDiff?.baseBranch).toBe("main");
    expect(diffAfterCommit.branchDiff?.files.map((f) => f.path)).toEqual(["app.ts"]);
    expect(diffAfterCommit.branchDiff?.diff).toContain("+export const version = 2;");

    const wsAfterCommit = (await fetch(`${baseUrl}/api/workspaces`).then((r) => r.json())) as {
      workspaces: Array<{
        id: string;
        gitChangedCount: number;
        unmergedWorktreeCount?: number;
        worktrees?: Array<{ threadId: string; changedCount: number; aheadCommits: number }>;
      }>;
    };
    const appWsCommitted = wsAfterCommit.workspaces.find((w) => w.id === "worktree-app")!;
    expect(appWsCommitted.gitChangedCount).toBe(0);
    expect(appWsCommitted.unmergedWorktreeCount).toBe(1);
    expect(appWsCommitted.worktrees).toEqual([
      expect.objectContaining({ threadId: thread.id, changedCount: 0, aheadCommits: 1 })
    ]);

    // Invalid branch rename rejected with 400
    const badRenameRes = await fetch(`${baseUrl}/api/git/branch/rename`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, branch: "main" })
    });
    expect(badRenameRes.status).toBe(400);

    // Rename worktree branch via /api/git/branch/rename
    const renameRes = await fetch(`${baseUrl}/api/git/branch/rename`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, branch: "feat/version-two-release" })
    });
    expect(renameRes.status).toBe(200);
    const renameBody = (await renameRes.json()) as {
      ok: boolean;
      oldBranch: string;
      branch: string;
      thread: { worktreeBranch: string };
    };
    expect(renameBody.ok).toBe(true);
    expect(renameBody.oldBranch).toBe("chore/bump-version-2");
    expect(renameBody.branch).toBe("feat/version-two-release");
    expect(renameBody.thread.worktreeBranch).toBe("feat/version-two-release");

    // Merge worktree -> main (uses renamed branch)
    const mergeRes = await fetch(`${baseUrl}/api/git/merge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id })
    });
    expect(mergeRes.status).toBe(200);
    expect(await fs.readFile(path.join(repoPath, "app.ts"), "utf8")).toContain("version = 2");

    const wsAfterMerge = (await fetch(`${baseUrl}/api/workspaces`).then((r) => r.json())) as {
      workspaces: Array<{ id: string; gitChangedCount: number; unmergedWorktreeCount?: number; worktrees?: unknown[] }>;
    };
    const appWsMerged = wsAfterMerge.workspaces.find((w) => w.id === "worktree-app")!;
    expect(appWsMerged.gitChangedCount).toBe(0);
    expect(appWsMerged.unmergedWorktreeCount).toBe(0);
    expect(appWsMerged.worktrees).toEqual([]);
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
        yield { type: "delta", agent: this.id, text: "Partial answer" };
        await new Promise<void>((resolve) => {
          if (req.signal?.aborted) resolve();
          req.signal?.addEventListener("abort", () => resolve());
        });
        yield { type: "error", agent: this.id, error: "aborted" };
      }
    }
    const { baseUrl, db } = await startTestServer({
      adapters: [new HangingAdapter("claude", "Claude Code", false, true)]
    });
    const thread = db.createThread({ workspaceId: "global", title: "Cancellable turn", activeAgent: "claude", mode: "ask" });
    const streamRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "claude", prompt: "hang", threadId: thread.id })
    });
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    let seen = "";
    while (!seen.includes("Partial answer")) {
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
    expect(rest).not.toContain("event: error");
    const reply = db.listMessages(thread.id).at(-1);
    expect(reply).toMatchObject({ role: "assistant", content: "Partial answer", metadata: { cancelled: true } });
    expect(reply?.metadata).not.toHaveProperty("error");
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

  it("compacts thread sessions, clears CLI session/context, and injects handoff into next turn", async () => {
    const receivedContexts: Array<string | undefined> = [];
    const agyAdapter = new MockAdapter("antigravity", "Antigravity", false, true, async (req) => {
      receivedContexts.push(req.context);
      return {
        agent: "antigravity",
        text: "Turn ok",
        conversationId: "agy-session-1",
        contextUsage: { usedTokens: 450_000, outputTokens: 1200, source: "antigravity" }
      };
    });

    const { baseUrl } = await startTestServer({
      adapters: [
        new MockAdapter("claude", "Claude Code", false, false),
        agyAdapter
      ]
    });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "PR 3 work", activeAgent: "antigravity" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    // First turn sets CLI session + contextUsage
    const turn1 = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "antigravity", prompt: "Start PR 3" })
    });
    expect(turn1.status).toBe(200);

    // Compact session
    const compactRes = await fetch(`${baseUrl}/api/threads/${thread.id}/compact`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "antigravity" })
    });
    expect(compactRes.status).toBe(200);
    const compactBody = (await compactRes.json()) as {
      method: string;
      summary: string;
      thread: {
        agentSessions: Record<string, string>;
        contextUsage: unknown;
        compactedSummary: string | null;
      };
      message: {
        role: string;
        metadata: { compacted?: boolean; previousUsedTokens?: number };
      };
    };
    expect(compactBody.method).toBe("deterministic");
    expect(receivedContexts).toHaveLength(1);
    expect(compactBody.summary).toContain("Start PR 3");
    expect(compactBody.thread.agentSessions.antigravity).toBeUndefined();
    expect(compactBody.thread.contextUsage).toBeNull();
    expect(compactBody.thread.compactedSummary).toContain("Start PR 3");
    expect(compactBody.message.role).toBe("system");
    expect(compactBody.message.metadata.compacted).toBe(true);
    expect(compactBody.message.metadata.previousUsedTokens).toBe(450_000);

    // Next turn receives compacted handoff in context
    const turn2 = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "antigravity", prompt: "Keep going" })
    });
    expect(turn2.status).toBe(200);
    expect(receivedContexts.at(-1)).toContain("=== COMPACTED SESSION HANDOFF ===");
    expect(receivedContexts.at(-1)).toContain("Start PR 3");
  });

  it("recovers orphaned running checkpoints as interrupted assistant messages on startup", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-hub-cp-"));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));
    const dbPath = path.join(tmpDir, "hub.sqlite");
    const brainDir = path.join(tmpDir, "brain");
    await fs.mkdir(brainDir, { recursive: true });

    const db1 = new HubDatabase(dbPath);
    db1.upsertWorkspace({ id: "global", name: "Global Brain", path: brainDir, kind: "brain" });
    const thread = db1.createThread({
      workspaceId: "global",
      title: "Interrupted session",
      activeAgent: "antigravity"
    });
    db1.upsertRunCheckpoint({
      id: "orphan-run-1",
      threadId: thread.id,
      workspaceId: "global",
      agent: "antigravity",
      model: "gemini-4-hydrogen",
      prompt: "Approve PR 3 plan",
      partialText: "Working on step 1...",
      activity: [{ kind: "tool", title: "run_command", detail: "npm test", status: "done" }]
    });
    db1.close();

    // Starting server against the same DB recovers the orphaned run
    const db2 = new HubDatabase(dbPath);
    createAppServer({
      adapters: [new MockAdapter("antigravity", "Antigravity", false, true)],
      db: db2,
      brainDir,
      hubDir: tmpDir
    });
    const msgs = db2.listMessages(thread.id);
    expect(msgs).toHaveLength(1);
    expect(msgs[0].role).toBe("assistant");
    expect(msgs[0].content).toBe("Working on step 1...");
    expect(msgs[0].metadata).toMatchObject({
      interrupted: true,
      interruptedRunId: "orphan-run-1",
      interruptedPrompt: "Approve PR 3 plan",
      model: "gemini-4-hydrogen"
    });
    // Calling markOrphanedRunsInterrupted again is idempotent
    expect(db2.markOrphanedRunsInterrupted()).toBe(0);
    db2.close();
  });

  it("emits live context SSE events with inferred contextWindow while streaming", async () => {
    class LiveContextAdapter extends MockAdapter {
      override async *stream(): AsyncIterable<AgentEvent> {
        yield { type: "start", agent: this.id, model: "gemini-4-hydrogen" };
        yield {
          type: "tool",
          agent: this.id,
          text: "read_file",
          toolDetail: "package.json",
          toolId: "1",
          toolStatus: "running",
          contextUsage: { usedTokens: 180_000, outputTokens: 200, source: "antigravity" }
        };
        yield {
          type: "tool",
          agent: this.id,
          text: "read_file",
          toolId: "1",
          toolStatus: "done",
          toolDurationMs: 420,
          toolOutput: '{"name":"luka-ai-hub"}'
        };
        yield { type: "delta", agent: this.id, text: "All good." };
        yield { type: "done", agent: this.id, text: "All good." };
      }
    }

    const { baseUrl } = await startTestServer({
      adapters: [new LiveContextAdapter("antigravity", "Antigravity", false, true)]
    });

    const streamRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "antigravity", prompt: "Inspect" })
    });
    expect(streamRes.status).toBe(200);
    const sseText = await streamRes.text();
    expect(sseText).toContain("event: context");
    expect(sseText).toContain('"contextWindow":1000000');
    expect(sseText).toContain('"model":"gemini-4-hydrogen"');
    expect(sseText).toContain('"toolDurationMs":420');
  });

  describe("POST /api/threads/:id/switch-capacity (ADR 0012 + 0013)", () => {
    const AGY_USAGE = JSON.stringify({
      command: {
        data: {
          groups: [
            {
              name: "Gemini Models",
              description: "Models within this group: Gemini 4 Neon",
              buckets: [{ window: "5h", remaining_fraction: 0.05, reset_time: "2099-01-01T00:00:00Z" }]
            },
            {
              name: "Claude and GPT models",
              description: "Models within this group: Claude Opus 5.5",
              buckets: [{ window: "5h", remaining_fraction: 0.9, reset_time: "2099-01-01T00:00:00Z" }]
            }
          ]
        }
      }
    });
    const AGY_MODELS =
      "gemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-neon-low\tGemini 4 Neon (Low)\nclaude-opus-5-5-medium\tClaude Opus 5.5 (Medium)\n";
    const runner: CommandRunner = async (_bin, args) => {
      if (args[0] === "usage") return { stdout: AGY_USAGE, stderr: "", code: 0 };
      if (args[0] === "models") return { stdout: AGY_MODELS, stderr: "", code: 0 };
      return { stdout: "", stderr: "", code: 1 };
    };

    async function setup() {
      const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-cap-"));
      cleanups.push(() => fs.rm(stateDir, { recursive: true, force: true }));
      const accounts = new AccountsService({ stateDir, run: runner });
      const agyRequests: AgentRequest[] = [];
      const claudeRequests: AgentRequest[] = [];
      const agy = new MockAdapter("antigravity", "Antigravity", false, true, async (req) => {
        agyRequests.push(req);
        return { agent: "antigravity", text: "agy turn", conversationId: "agy-conv-1" };
      });
      const claude = new MockAdapter("claude", "Claude Code", false, true, async (req) => {
        claudeRequests.push(req);
        if (req.prompt.includes("Summarize this coding/brainstorming session")) {
          return { agent: "claude", text: "**Goal:** Ship capacity switcher\n**Next Steps:** Wire the banner" };
        }
        return { agent: "claude", text: "claude turn", conversationId: "claude-sess-new" };
      });
      const srv = await startTestServer({ adapters: [claude, agy], accounts });
      const threadRes = await fetch(`${srv.baseUrl}/api/threads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: "global", title: "Capacity", activeAgent: "antigravity" })
      });
      const { thread } = (await threadRes.json()) as { thread: { id: string } };
      const turn = await fetch(`${srv.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, agent: "antigravity", prompt: "Build the switcher" })
      });
      expect(turn.status).toBe(200);
      const switchCapacity = (body: unknown) =>
        fetch(`${srv.baseUrl}/api/threads/${thread.id}/switch-capacity`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body)
        });
      return { ...srv, accounts, thread, agyRequests, claudeRequests, switchCapacity };
    }

    it("keeps each thread's Claude model when switching back and executing", async () => {
      const { baseUrl, db, thread, claudeRequests, accounts } = await setup();
      const other = db.createThread({ workspaceId: "global", title: "Second thread" });
      for (const [id, model] of [[thread.id, "haiku"], [other.id, "sonnet"]]) {
        const res = await fetch(`${baseUrl}/api/accounts/claude/selection`, {
          method: "PUT", headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId: id, model })
        });
        expect(res.status).toBe(200);
      }
      const pick = (await (await fetch(`${baseUrl}/api/threads/${thread.id}`)).json()).thread
        .modelSelections?.claude ?? (await accounts.snapshot("claude")).selection;
      expect(pick.model).toBe("haiku");
      for (const [id, model] of [[thread.id, "haiku"], [other.id, "sonnet"]]) {
        const res = await fetch(`${baseUrl}/api/chat`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId: id, agent: "claude", prompt: "Continue" })
        });
        expect(res.status).toBe(200);
        expect(claudeRequests.at(-1)?.model).toBe(model);
      }
      const plan = await fetch(`${baseUrl}/api/plan`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, steps: [{ agent: "claude", prompt: "Plan step" }] })
      });
      expect(plan.status).toBe(200);
      expect(claudeRequests.at(-1)?.model).toBe("haiku");
      expect(accounts.getSelection("claude")).toEqual({});
    });

    async function twoChats() {
      const ctx = await setup();
      const { baseUrl, db } = ctx;
      const put = (body: unknown) =>
        fetch(`${baseUrl}/api/accounts/claude/selection`, {
          method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
        });
      const chat = (threadId: string) =>
        fetch(`${baseUrl}/api/chat`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId, agent: "claude", prompt: "Continue" })
        });
      const picked = db.createThread({ workspaceId: "global", title: "Picked" });
      expect((await put({ threadId: picked.id, model: "sonnet" })).status).toBe(200);
      // A new chat: Luka picks Haiku before the thread exists (hub-wide pick), then sends.
      expect((await put({ model: "haiku" })).status).toBe(200);
      const fresh = db.createThread({ workspaceId: "global", title: "Fresh" });
      expect((await chat(fresh.id)).status).toBe(200);
      expect((await chat(picked.id)).status).toBe(200);
      // Later Luka picks Sonnet in yet another new chat (hub-wide again).
      expect((await put({ model: "sonnet" })).status).toBe(200);
      return { ...ctx, picked, fresh };
    }

    it("keeps a thread's own pick when the hub-wide pick changes later", async () => {
      const { db, picked } = await twoChats();
      expect(db.getThread(picked.id)?.modelSelections?.claude?.model, "a thread's own pick stays").toBe("sonnet");
    });

    it("keeps the model a thread ran on when the hub-wide pick changes later", async () => {
      const { db, accounts, fresh } = await twoChats();
      expect(accounts.getSelection("claude").model).toBe("sonnet");
      expect(
        db.getThread(fresh.id)?.modelSelections?.claude?.model,
        "the thread that ran on Haiku still shows Haiku after the hub-wide pick moved"
      ).toBe("haiku");
    });

    type SwitchBody = {
      switchType: "pool_hop" | "cross_agent" | "account_switch";
      fromAgent: string;
      summary: string | null;
      thread: {
        activeAgent: string;
        agentSessions: Record<string, string>;
        compactedSummary: string | null;
      };
      account: { agent: string; selection: { model: string }; quota: { activeGroup: string | null } } | null;
      message: { role: string; metadata: { compacted?: boolean } } | null;
    };

    it("hops agy quota pools in place, keeping the same agy --conversation session", async () => {
      const { switchCapacity, agyRequests, baseUrl, thread, db } = await setup();
      const res = await switchCapacity({ targetAgent: "antigravity", model: "claude-opus-5-5", effort: "medium" });
      expect(res.status).toBe(200);
      const body = (await res.json()) as SwitchBody;
      expect(body.switchType).toBe("pool_hop");
      expect(body.summary).toBeNull();
      expect(body.thread.activeAgent).toBe("antigravity");
      expect(body.thread.agentSessions.antigravity).toBe("agy-conv-1");
      expect(body.account?.selection.model).toBe("claude-opus-5-5");
      expect(body.account?.quota.activeGroup).toBe("Claude and GPT models");
      expect(db.getThread(thread.id)?.modelSelections?.antigravity).toMatchObject({ model: "claude-opus-5-5", effort: "medium" });
      // No compaction divider was added.
      expect(db.listMessages(thread.id).some((m) => m.metadata?.compacted)).toBe(false);

      // The next turn resumes the same conversation (zero context loss).
      await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, agent: "antigravity", prompt: "Keep going" })
      });
      expect(agyRequests.at(-1)).toMatchObject({ conversationId: "agy-conv-1", model: "claude-opus-5-5", effort: "medium" });
      expect(agyRequests.at(-1)?.context ?? "").not.toContain("=== COMPACTED SESSION HANDOFF ===");
      // A brief rides along, used only if agy refuses the resume.
      expect(agyRequests.at(-1)?.resumeFallbackContext).toContain("=== COMPACTED SESSION HANDOFF ===");
    });

    it("switches Google accounts in place: keeps the conversation and carries a handoff brief for a refused resume", async () => {
      const { switchCapacity, accounts, agyRequests, baseUrl, thread, db } = await setup();
      const stateDir = (accounts as unknown as { stateDir: string }).stateDir;
      await fs.mkdir(path.join(stateDir, "agy-accounts", "3"), { recursive: true });

      // Not set up, wrong agent, and junk are refused before anything changes.
      expect((await switchCapacity({ targetAgent: "antigravity", account: 1 })).status).toBe(400);
      expect((await switchCapacity({ targetAgent: "claude", account: 3 })).status).toBe(400);
      expect((await switchCapacity({ targetAgent: "antigravity", account: "two" })).status).toBe(400);
      expect(accounts.activeAgySlot()).toBeNull();

      const res = await switchCapacity({ targetAgent: "antigravity", account: 3 });
      expect(res.status).toBe(200);
      const body = (await res.json()) as SwitchBody & { account: { activeAccount: number | null } };
      expect(body.switchType).toBe("account_switch");
      expect(body.account.activeAccount).toBe(3);
      expect(body.thread.agentSessions.antigravity).toBe("agy-conv-1");
      expect(accounts.activeAgySlot()).toBe(3);
      expect(db.listMessages(thread.id).some((m) => m.metadata?.compacted)).toBe(false);

      await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, agent: "antigravity", prompt: "Keep going on A3" })
      });
      const next = agyRequests.at(-1)!;
      expect(next.conversationId).toBe("agy-conv-1");
      expect(next.resumeFallbackContext).toContain("Build the switcher");

      // Picking the same account again is a no-op switch, not an error.
      const again = (await (await switchCapacity({ targetAgent: "antigravity", account: 3 })).json()) as SwitchBody;
      expect(again.switchType).toBe("pool_hop");
    });

    it("validates input: unknown agent, unknown model, and an empty same-agent switch", async () => {
      const { switchCapacity, db, thread } = await setup();
      expect((await switchCapacity({})).status).toBe(400);
      expect((await switchCapacity({ targetAgent: "grok" })).status).toBe(400);
      expect((await switchCapacity({ targetAgent: "antigravity" })).status).toBe(400);
      const badModel = await switchCapacity({ targetAgent: "claude", model: "gpt-9" });
      expect(badModel.status).toBe(400);
      // A rejected pick never compacts or moves the thread.
      expect(db.getThread(thread.id)?.activeAgent).toBe("antigravity");
      expect(db.getThread(thread.id)?.agentSessions.antigravity).toBe("agy-conv-1");
    });

    it("hands off across agents: moves the thread, keeps both sessions, and the next turn goes through the seam (ADR 0057)", async () => {
      const { switchCapacity, claudeRequests, agyRequests, db, thread, baseUrl } = await setup();
      // A stale Claude session from earlier in the thread must not swallow the handoff brief.
      db.updateThread(thread.id, {
        agentSessions: { ...db.getThread(thread.id)!.agentSessions, claude: "claude-stale" }
      });
      const agyCallsBefore = agyRequests.length;
      const messagesBefore = db.listMessages(thread.id).length;

      const res = await switchCapacity({ targetAgent: "claude", model: "sonnet", effort: "high" });
      expect(res.status).toBe(200);
      const body = (await res.json()) as SwitchBody;
      expect(body.switchType).toBe("cross_agent");
      expect(body.fromAgent).toBe("antigravity");
      expect(body.thread.activeAgent).toBe("claude");
      // Nothing is compacted and no session is wiped: the engine left behind can be returned to.
      expect(body.summary).toBeNull();
      expect(body.message).toBeNull();
      expect(body.thread.agentSessions.antigravity).toBe("agy-conv-1");
      expect(body.thread.compactedSummary ?? null).toBeNull();
      expect(db.listMessages(thread.id)).toHaveLength(messagesBefore);
      expect(db.handoffs.cursor(thread.id, "antigravity")?.cliSessionId).toBe("agy-conv-1");
      expect(body.account?.agent).toBe("claude");
      expect(db.getThread(thread.id)?.modelSelections?.claude).toMatchObject({ model: "sonnet", effort: "high" });
      expect(claudeRequests).toHaveLength(0);
      expect(agyRequests.length).toBe(agyCallsBefore);

      const turn = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt: "Continue" })
      });
      expect(((await turn.json()) as { handoff?: { syncMode: string; decisionReason: string } }).handoff)
        .toMatchObject({ syncMode: "fresh_ledger", decisionReason: "no_cursor_session" });
      const next = claudeRequests.at(-1)!;
      expect(next.prompt).toBe("Continue");
      expect(next.conversationId).toBeUndefined();
      expect(next.context).toContain("=== COMPACTED SESSION HANDOFF ===");
      expect(next.context).toContain("Build the switcher");
      expect(next.context).toContain("Antigravity replied:\nagy turn");
      expect(db.getThread(thread.id)?.agentSessions).toMatchObject({ antigravity: "agy-conv-1", claude: "claude-sess-new" });
    });
  });

  it("supports concurrent streaming runs on different threads while returning 409 on same-thread overlap", async () => {
    let releaseA!: () => void;
    let releaseB!: () => void;
    const gateA = new Promise<void>((r) => {
      releaseA = r;
    });
    const gateB = new Promise<void>((r) => {
      releaseB = r;
    });

    class GatedAdapter extends MockAdapter {
      override async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
        yield { type: "start", agent: this.id, model: "gemini-4-hydrogen" };
        if (req.prompt.includes("first")) {
          await gateA;
          yield {
            type: "delta",
            agent: this.id,
            text: "Reply A",
            conversationId: "conv-a",
            contextUsage: { usedTokens: 120_000, contextWindow: 1_000_000, source: this.id }
          };
          yield { type: "done", agent: this.id, text: "Reply A", conversationId: "conv-a" };
        } else {
          await gateB;
          yield {
            type: "delta",
            agent: this.id,
            text: "Reply B",
            conversationId: "conv-b",
            contextUsage: { usedTokens: 240_000, contextWindow: 1_000_000, source: this.id }
          };
          yield { type: "done", agent: this.id, text: "Reply B", conversationId: "conv-b" };
        }
      }
    }

    const { baseUrl, db } = await startTestServer({
      adapters: [new GatedAdapter("antigravity", "Antigravity", false, true)]
    });
    const tA = db.createThread({ workspaceId: "global", title: "Thread A", activeAgent: "antigravity" });
    const tB = db.createThread({ workspaceId: "global", title: "Thread B", activeAgent: "antigravity" });

    const reqA = fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: tA.id, agent: "antigravity", prompt: "Run first task" })
    });

    // Wait until Thread A run is active on server
    for (let i = 0; i < 40; i += 1) {
      const act = (await (await fetch(`${baseUrl}/api/runs/active`)).json()) as {
        runs: Array<{ threadId: string }>;
      };
      if (act.runs.some((r) => r.threadId === tA.id)) break;
      await new Promise((r) => setTimeout(r, 15));
    }

    // Same thread overlap -> 409 Conflict
    const collide = await fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: tA.id, agent: "antigravity", prompt: "Second on A" })
    });
    expect(collide.status).toBe(409);

    // Different thread B starts concurrently without aborting Thread A
    const reqB = fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: tB.id, agent: "antigravity", prompt: "Run second task" })
    });

    for (let i = 0; i < 40; i += 1) {
      const act = (await (await fetch(`${baseUrl}/api/runs/active`)).json()) as {
        runs: Array<{ threadId: string }>;
      };
      if (act.runs.length === 2) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    const activeBoth = (await (await fetch(`${baseUrl}/api/runs/active`)).json()) as {
      runs: Array<{ id: string; threadId: string }>;
    };
    expect(activeBoth.runs.map((r) => r.threadId).sort()).toEqual([tA.id, tB.id].sort());
    const runB = activeBoth.runs.find((r) => r.threadId === tB.id)!;

    releaseB();
    releaseA();
    const [resA, resB] = await Promise.all([reqA, reqB]);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const [sseA, sseB] = await Promise.all([resA.text(), resB.text()]);
    expect(sseA).toContain("Reply A");
    expect(sseA).not.toContain("Reply B");
    expect(sseB).toContain("Reply B");
    expect(sseB).not.toContain("Reply A");

    // Replaying after final seq emits explicit `end` cleanly
    const runBInfo = (await (await fetch(`${baseUrl}/api/runs/${runB.id}`)).json()) as {
      run: { lastSeq: number; status: string };
    };
    const replayRes = await fetch(
      `${baseUrl}/api/runs/${runB.id}/stream?after=${runBInfo.run.lastSeq}`
    );
    expect(replayRes.status).toBe(200);
    const replayText = await replayRes.text();
    expect(replayText).toContain("event: end");
  });

  it("preserves per-agent contextUsage, sanitizes bogus cumulative counts, injects prior context after abort, and flags AGENTS.md telemetry", async () => {
    const requests: AgentRequest[] = [];
    class ContextInspectAdapter extends MockAdapter {
      override async send(req: AgentRequest): Promise<AgentResponse> {
        requests.push(req);
        if (this.id === "claude") {
          return {
            agent: "claude",
            text: "Claude reply",
            conversationId: "c-sess-1",
            contextUsage: { usedTokens: 48_000, contextWindow: 200_000, source: "claude" }
          };
        }
        return {
          agent: "antigravity",
          text: "Agy reply",
          conversationId: "a-sess-1",
          contextUsage: { usedTokens: 160_000, contextWindow: 1_000_000, source: "antigravity" }
        };
      }
    }

    const { baseUrl, db, projectsRoot } = await startTestServer({
      adapters: [
        new ContextInspectAdapter("claude", "Claude Code", false, true),
        new ContextInspectAdapter("antigravity", "Antigravity", false, true)
      ]
    });

    const repoDir = path.join(projectsRoot, "agents-repo");
    await fs.mkdir(repoDir, { recursive: true });
    await fs.writeFile(path.join(repoDir, "AGENTS.md"), "# Local rules\n", "utf8");
    const ws = db.upsertWorkspace({
      id: "agents-repo",
      name: "Agents Repo",
      path: repoDir,
      kind: "repo",
      defaultAgent: "antigravity"
    });

    const telemRes = await fetch(`${baseUrl}/api/telemetry?workspaceId=${ws.id}`);
    const telem = (await telemRes.json()) as {
      contextBudget: {
        usedChars: number;
        injected: boolean;
        injectionMode: string;
        rootHasAgentsMd: boolean;
        sources: Array<{ layer: string }>;
      };
    };
    expect(telem.contextBudget.injected).toBe(true);
    expect(telem.contextBudget.injectionMode).toBe("global-only");
    expect(telem.contextBudget.rootHasAgentsMd).toBe(true);
    expect(telem.contextBudget.usedChars).toBeGreaterThan(0);
    expect(telem.contextBudget.sources.every((s) => s.layer === "global")).toBe(true);

    // Corrupt legacy DB value (>105% of window) is automatically sanitized on read
    const corrupt = db.createThread({
      workspaceId: ws.id,
      title: "Corrupt legacy",
      activeAgent: "antigravity",
      contextUsage: {
        usedTokens: 2_009_316,
        contextWindow: 1_000_000,
        agent: "antigravity",
        updatedAt: new Date().toISOString()
      }
    });
    expect(db.getThread(corrupt.id)?.contextUsage).toBeNull();

    // Thread with aborted first turn + subsequent fresh continuation carries prior thread context
    const abortedThread = db.createThread({
      workspaceId: "global",
      title: "Recovered thread",
      activeAgent: "claude"
    });
    db.addMessage({ threadId: abortedThread.id, role: "user", content: "Inspect auth token rotation" });
    db.addMessage({
      threadId: abortedThread.id,
      role: "assistant",
      agent: "claude",
      content: "Checked server/auth.ts\n\n_(Stopped)_",
      metadata: { error: "Aborted" }
    });

    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: abortedThread.id, agent: "claude", prompt: "continue please" })
    });
    expect(requests.at(-1)?.context).toContain("=== COMPACTED SESSION HANDOFF ===");
    expect(requests.at(-1)?.context).toContain("Inspect auth token rotation");
    expect(db.getThread(abortedThread.id)?.agentContextUsage?.claude?.usedTokens).toBe(48_000);

    // Switching composer agent to antigravity preserves claude contextUsage separately
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: abortedThread.id, agent: "antigravity", prompt: "second opinion" })
    });
    const refreshed = db.getThread(abortedThread.id)!;
    expect(refreshed.agentContextUsage?.claude?.usedTokens).toBe(48_000);
    expect(refreshed.agentContextUsage?.antigravity?.usedTokens).toBe(160_000);
  });

  it("accumulates run snapshot state past 5000 events, embeds activeRun in GET /api/threads/:id, and returns persisted messageId in done SSE", async () => {
    const runs = new RunManager();
    const mgrSnap = runs.start({ workspaceId: "global", agent: "claude", threadId: "t-big" }, async (emit) => {
      emit("route", { agent: "claude", model: "claude-sonnet-4-6" });
      emit("thinking", { type: "thinking", text: "Planning..." });
      for (let i = 0; i < 5200; i += 1) {
        emit("delta", { type: "delta", text: i === 0 ? "HEAD:" : i === 5199 ? ":TAIL" : "x" });
      }
      emit("done", { type: "done", messageId: "db-msg-999" });
    });
    for (let i = 0; i < 30; i += 1) {
      if (runs.get(mgrSnap.id)?.status !== "running") break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const bigRun = runs.getWithState(mgrSnap.id)!;
    expect(bigRun.state.partialText.startsWith("HEAD:")).toBe(true);
    expect(bigRun.state.partialText.endsWith(":TAIL")).toBe(true);
    expect(bigRun.state.partialText).toHaveLength(5 + 5198 + 5);
    expect(bigRun.state.model).toBe("claude-sonnet-4-6");
    expect(bigRun.state.activity[0]?.title).toBe("Planning...");
    expect(bigRun.state.messageId).toBe("db-msg-999");

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    class QuestionStreamAdapter extends MockAdapter {
      override async *stream(): AsyncIterable<AgentEvent> {
        yield { type: "start", agent: this.id, model: "claude-sonnet-4-6" };
        yield { type: "thinking", agent: this.id, text: "Comparing options" };
        yield { type: "delta", agent: this.id, text: "Pick one below:" };
        await gate;
        const body =
          'Pick one below:\n```hub-questions\n[{"id":"q1","question":"Mode?","options":[{"label":"Fast"},{"label":"Balanced"}]}]\n```';
        yield { type: "done", agent: this.id, text: body };
      }
    }

    const { baseUrl, db } = await startTestServer({
      adapters: [new QuestionStreamAdapter("claude", "Claude Code", false, true)]
    });
    const thread = db.createThread({ workspaceId: "global", title: "Live hydration", activeAgent: "claude" });

    const streamReq = fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt: "Help decide" })
    });

    // Wait until delta has streamed into RunManager
    let midData:
      | {
          messages: Array<{ id: string; role: string }>;
          activeRun: {
            id: string;
            userMessageId?: string | null;
            lastSeq: number;
            state: { partialText: string; model?: string; activity: Array<{ kind: string; title: string }> };
          } | null;
        }
      | undefined;
    for (let i = 0; i < 40; i += 1) {
      const res = await fetch(`${baseUrl}/api/threads/${thread.id}`);
      const candidate = (await res.json()) as NonNullable<typeof midData>;
      if (candidate.activeRun?.state.partialText === "Pick one below:") {
        midData = candidate;
        break;
      }
      await new Promise((r) => setTimeout(r, 15));
    }

    expect(midData?.activeRun).toBeTruthy();
    expect(midData?.activeRun?.userMessageId).toBe(midData?.messages[0]?.id);
    expect(midData?.activeRun?.state.model).toBe("claude-sonnet-4-6");
    expect(midData?.activeRun?.state.activity[0]).toMatchObject({ kind: "thinking", title: "Comparing options" });

    // Thread status (ADR 0048 A5): Working while live, Needs you when it ends on a question.
    const statusOf = async () => {
      const active = (await (await fetch(`${baseUrl}/api/runs/active`)).json()) as {
        threadStatuses: Array<{ threadId: string; status: string; reason: string | null }>;
      };
      return active.threadStatuses.find((s) => s.threadId === thread.id);
    };
    expect((await statusOf())?.status).toBe("working");

    release();
    const sseText = await (await streamReq).text();
    const runMatch = /event: run\ndata: ([^\n]+)/.exec(sseText);
    const doneMatch = /event: done\ndata: ([^\n]+)/.exec(sseText);
    expect(runMatch).toBeTruthy();
    expect(doneMatch).toBeTruthy();
    const runPayload = JSON.parse(runMatch![1]) as { userMessageId?: string };
    const donePayload = JSON.parse(doneMatch![1]) as { messageId?: string; questions?: unknown[] };
    expect(runPayload.userMessageId).toBe(midData?.messages[0]?.id);
    expect(donePayload.messageId).toBeTruthy();
    expect(donePayload.questions).toHaveLength(1);
    expect(await statusOf()).toMatchObject({ status: "needs-you", reason: "question" });

    // Persisted messageId from done event immediately saves answers in SQLite
    const ansRes = await fetch(`${baseUrl}/api/messages/${donePayload.messageId}/answers`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ answers: { q1: ["Fast"] } })
    });
    expect(ansRes.status).toBe(200);
    expect(await statusOf()).toBeUndefined();
  });

  it.each(["/api/chat", "/api/chat/stream"])("only sets aside the observed batch on accepted chat via %s", async path => {
    const { baseUrl, db } = await startTestServer();
    const { id: threadId } = db.createThread({ workspaceId: "global", title: "Decision" });
    const card = db.addMessage({ threadId, role: "assistant", content: "Which?",
      metadata: { questions: [{ id: "q", question: "Pick?", options: [{ label: "A" }, { label: "B" }] }] } });
    const post = (route: string, body: Record<string, unknown>) => fetch(baseUrl + route, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    });
    const turn = { threadId, agent: "claude", prompt: "Something else" };
    expect((await post(path, turn)).status).toBe(409);
    expect(db.listThreadQuestionPreviews()[0]?.threadId).toBe(threadId);
    expect(db.listMessages(threadId)).toHaveLength(1);
    const observed = { ...turn, observedQuestionId: card.id, clientSendId: "local-123" };
    const res = await post(path, observed);
    expect(res.status).toBe(200);
    await res.text();
    const user = db.listMessages(threadId)[1]!;
    expect(user.metadata?.clientSendId).toBe("local-123");
    expect(db.getMessage(card.id)?.metadata?.questionSupersededBy).toBe(user.id);
    expect(db.getMessage(card.id)?.metadata?.questionAnswers).toBeUndefined();
    expect(db.threadStatus.waitOf(threadId)).toBeNull();
    expect(db.listThreadsAwaitingReply()).not.toContain(threadId);
    // The same send again gets the first one back, with the attachments switch on or off (Calm
    // 10b); a different send is refused.
    const again = await post(path, observed);
    expect(again.status).toBe(200);
    await again.text();
    expect((await post(path, { ...observed, clientSendId: "local-456" })).status).toBe(409);
    expect((await post(`/api/messages/${card.id}/answers`, { answers: { q: "A" } })).status).toBe(409);
    expect((await post(`/api/needs-you/${threadId}/answer`, { messageId: card.id, choice: "A" })).status).toBe(409);
    expect(db.listMessages(threadId).filter(m => m.role === "user")).toHaveLength(1);
  });

  it("saves answers with the accepted follow-up, and rejects duplicate submissions", async () => {
    const { baseUrl, db } = await startTestServer();
    const thread = db.createThread({ workspaceId: "global", title: "Choose a rollout" });
    const otherThread = db.createThread({ workspaceId: "global", title: "Other thread" });
    const question = db.addMessage({
      threadId: thread.id,
      role: "assistant",
      agent: "claude",
      content: "Pick a rollout.",
      metadata: {
        questions: [
          { id: "rollout", question: "Rollout?", options: [{ label: "Pilot" }] },
          { id: "signals", question: "Signals?", multiSelect: true, options: [{ label: "Setup" }] }
        ]
      }
    });
    const prompt = "Pilot first. Track setup completion and support requests.";
    const answers = { rollout: "Pilot", signals: ["Setup", "Support requests"] };
    const submit = (overrides: Record<string, unknown> = {}) => fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id, agent: "claude", prompt,
        questionReply: { messageId: question.id, answers },
        ...overrides
      })
    });

    expect((await submit({ agent: "missing" })).status).toBe(404);
    expect((await submit({ threadId: otherThread.id })).status).toBe(404);
    expect((await submit({
      questionReply: { messageId: question.id, answers: { rollout: "Pilot", signals: [] } }
    })).status).toBe(400);
    expect(db.getMessage(question.id)?.metadata?.questionAnswers).toBeUndefined();
    expect(db.listMessages(thread.id)).toHaveLength(1);
    expect(db.listMessages(otherThread.id)).toHaveLength(0);

    const [first, second] = await Promise.all([submit({ clientSendId: "first" }), submit({ clientSendId: "second" })]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const accepted = first.ok ? first : second;
    expect(await accepted.text()).toContain("event: run");
    expect((await submit()).status).toBe(409);
    expect(db.getMessage(question.id)?.metadata?.questionAnswers).toEqual(answers);
    expect(db.listMessages(thread.id)[1]?.metadata?.clientSendId).toBe(first.ok ? "first" : "second");
    // The hub writes the turn from the saved answers (ADR 0079): the page's own words are not trusted.
    expect(db.listMessages(thread.id).filter((message) => message.role === "user").map((message) => message.content))
      .toEqual(["1. Rollout? -> Pilot\n2. Signals? -> Setup, Support requests"]);
  });

  it("gives a resent answer its first turn back, once, and refuses another send id (ADR 0079 decision 3)", async () => {
    const { baseUrl, db } = await startTestServer();
    const ask = (threadId: string) => db.addMessage({
      threadId, role: "assistant", agent: "claude", content: "Which click?",
      metadata: { questions: [{ id: "click", question: "Woodblock or rimshot?", options: [{ label: "Woodblock" }, { label: "Rimshot" }] }] }
    });
    const submit = (threadId: string, messageId: string, clientSendId: string) => fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId, agent: "claude", prompt: "anything", clientSendId, questionReply: { messageId, answers: { click: "Woodblock" } } })
    });
    const started = async (res: Response) =>
      JSON.parse(/event: run\ndata: (.*)/.exec(await res.text())?.[1] ?? "null") as { runId?: string; userMessageId?: string } | null;
    const record = (threadId: string) => {
      const messages = db.listMessages(threadId);
      return { replies: messages.filter((m) => m.role === "user").map((m) => m.id), after: messages.filter((m) => m.role === "assistant" && !m.metadata?.questions).length };
    };

    // The hub stored the answer and the page never heard: the same request again gets that turn.
    const thread = db.createThread({ workspaceId: "global", title: "Lost answer" });
    const card = ask(thread.id);
    const first = await submit(thread.id, card.id, "send-1");
    expect(first.status).toBe(200);
    const firstRun = await started(first);
    expect(firstRun?.userMessageId).toBeTruthy();
    const again = await submit(thread.id, card.id, "send-1");
    expect(again.status).toBe(200);
    expect(await started(again)).toMatchObject({ runId: firstRun?.runId, userMessageId: firstRun?.userMessageId });
    // Another send for the answered card is refused, and the same id cannot answer another card.
    expect((await submit(thread.id, card.id, "send-2")).status).toBe(409);
    const next = ask(thread.id);
    expect((await submit(thread.id, next.id, "send-1")).status).toBe(409);
    expect(db.getMessage(next.id)?.metadata?.questionAnswers).toBeUndefined();
    expect(db.getMessage(card.id)?.metadata?.questionAnswers).toEqual({ click: "Woodblock" });
    expect(record(thread.id)).toEqual({ replies: [firstRun?.userMessageId], after: 1 });

    // Two devices send the same answer at once: one answer, one continuation, both see it.
    const tapped = db.createThread({ workspaceId: "global", title: "Double tap" });
    const tappedCard = ask(tapped.id);
    const [a, b] = await Promise.all([submit(tapped.id, tappedCard.id, "tap"), submit(tapped.id, tappedCard.id, "tap")]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const [runA, runB] = await Promise.all([started(a), started(b)]);
    expect(runB).toMatchObject({ runId: runA?.runId, userMessageId: runA?.userMessageId });
    expect(record(tapped.id)).toEqual({ replies: [runA?.userMessageId], after: 1 });
  });

  it("keeps a note beside a pick in the answers, the turn and the record, and refuses draft keys (ADR 0079)", async () => {
    const { baseUrl, db } = await startTestServer();
    const thread = db.createThread({ workspaceId: "global", title: "Click sound" });
    const question = db.addMessage({
      threadId: thread.id, role: "assistant", agent: "claude", content: "Which click?",
      metadata: { questions: [{ id: "click", question: "Woodblock or rimshot?", options: [{ label: "Woodblock", recommended: true }, { label: "Rimshot" }] }] }
    });
    const submit = (questionReply: Record<string, unknown>) => fetch(`${baseUrl}/api/chat/stream`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt: "anything", questionReply: { messageId: question.id, ...questionReply } })
    });
    expect((await submit({ answers: { click: "__other__" } })).status).toBe(400);
    expect((await submit({ answers: { click: "A softer click" }, notes: { click: "and quieter" } })).status).toBe(400);
    expect((await submit({ answers: { click: "Woodblock" }, notes: { other: "x" } })).status).toBe(400);
    expect(db.getMessage(question.id)?.metadata?.questionAnswers).toBeUndefined();
    const ok = await submit({ answers: { click: "Woodblock" }, notes: { click: "Softer at night,\nlouder by day" } });
    expect(ok.status).toBe(200);
    await ok.text();
    const meta = db.getMessage(question.id)?.metadata;
    expect(meta?.questionAnswers).toEqual({ click: "Woodblock" });
    expect(meta?.questionAnswerNotes).toEqual({ click: "Softer at night,\nlouder by day" });
    const turn = db.listMessages(thread.id).find((m) => m.role === "user")!;
    expect(turn.content).toBe('My choice for "Woodblock or rimshot?": Woodblock\nNote: Softer at night,\n      louder by day');
    expect(turn.metadata?.questionReplyTo).toBe(question.id);
  });

  it("pins, archives and moves threads, and keeps Scratch read-only (ADR 0048 B4)", async () => {
    const { baseUrl, db } = await startTestServer();
    const thread = db.createThread({ workspaceId: "global", title: "Brainstorm names", mode: "edit" });
    const order = db.getThread(thread.id)!.updatedAt;
    const patch = (body: Record<string, unknown>) => fetch(`${baseUrl}/api/threads/${thread.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    });
    const pinned = (await (await patch({ pinned: true })).json()) as { thread: { pinnedAt: string | null; updatedAt: string } };
    expect(pinned.thread.pinnedAt).toBeTruthy();
    expect(pinned.thread.updatedAt).toBe(order);
    const archived = (await (await patch({ archived: true })).json()) as { thread: { archivedAt: string | null; pinnedAt: string | null } };
    expect(archived.thread).toMatchObject({ pinnedAt: null });
    expect(archived.thread.archivedAt).toBeTruthy();
    // Undo (ADR 0079 decision 5): one request restores it with its earlier pin time.
    const undone = (await (await patch({ archived: false, pinned: true, pinnedAt: pinned.thread.pinnedAt })).json()) as { thread: { archivedAt: string | null; pinnedAt: string | null } };
    expect(undone.thread).toEqual(expect.objectContaining({ archivedAt: null, pinnedAt: pinned.thread.pinnedAt }));
    expect((await patch({ pinned: true, pinnedAt: "soon" })).status).toBe(400);
    expect((await patch({ pinned: true, pinnedAt: new Date(Date.now() + 86_400_000).toISOString() })).status).toBe(400);
    await patch({ archived: true });
    expect((await patch({ workspaceId: "nowhere" })).status).toBe(404);
    const moved = (await (await patch({ workspaceId: "scratch", archived: false })).json()) as { thread: { workspaceId: string; mode: string; archivedAt: string | null } };
    expect(moved.thread).toMatchObject({ workspaceId: "scratch", mode: "ask", archivedAt: null });
    db.updateThread(thread.id, { worktreePath: "/tmp/wt" });
    expect((await patch({ workspaceId: "global" })).status).toBe(409);
  });

  it("answers a short question from the menu bar as the same turn the app sends (ADR 0048 B3)", async () => {
    const { baseUrl, db } = await startTestServer();
    const thread = db.createThread({ workspaceId: "global", title: "Click sound" });
    const long = db.createThread({ workspaceId: "global", title: "Many options" });
    const question = db.addMessage({
      threadId: thread.id, role: "assistant", agent: "claude", content: "Which click?",
      metadata: { questions: [{ id: "click", question: "Woodblock or rimshot?", options: [{ label: "Woodblock", recommended: true }, { label: "Rimshot" }] }] }
    });
    db.addMessage({
      threadId: long.id, role: "assistant", agent: "claude", content: "Pick one.",
      metadata: { questions: [{ id: "c", question: "Colour?", options: [{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }] }] }
    });
    db.threadStatus.apply(thread.id, { type: "run-finished", outcome: "done", wait: "question" });
    db.threadStatus.apply(long.id, { type: "run-finished", outcome: "done", wait: "question" });

    const list = (await (await fetch(`${baseUrl}/api/needs-you`)).json()) as {
      items: Array<{ threadId: string; messageId: string | null; choices: Array<{ id: string; label: string; recommended?: boolean }> }>;
    };
    const item = list.items.find((i) => i.threadId === thread.id)!;
    expect(item.messageId).toBe(question.id);
    expect(item.choices).toEqual([{ id: "Woodblock", label: "Woodblock", recommended: true }, { id: "Rimshot", label: "Rimshot" }]);
    expect(list.items.find((i) => i.threadId === long.id)?.choices).toEqual([]);

    const answer = (threadId: string, body: Record<string, unknown>) => fetch(`${baseUrl}/api/needs-you/${threadId}/answer`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    });
    expect((await answer(thread.id, { messageId: "old", choice: "Rimshot" })).status).toBe(409);
    expect((await answer(thread.id, { messageId: question.id, choice: "Cowbell" })).status).toBe(400);
    expect((await answer(long.id, { messageId: list.items.find((i) => i.threadId === long.id)!.messageId, choice: "A" })).status).toBe(400);

    const ok = await answer(thread.id, { messageId: question.id, choice: "Rimshot" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, threadId: thread.id });
    expect(db.getMessage(question.id)?.metadata?.questionAnswers).toEqual({ click: "Rimshot" });
    expect(db.listMessages(thread.id).filter((m) => m.role === "user").map((m) => m.content))
      .toEqual(['My choice for "Woodblock or rimshot?": Rimshot']);
    expect((await answer(thread.id, { messageId: question.id, choice: "Rimshot" })).status).not.toBe(200);
  });

  it("includes pending retro and distill review items in GET /api/runs/active", async () => {
    const { baseUrl, db } = await startTestServer();
    const regular = db.createThread({ workspaceId: "global", title: "Regular thread" });
    const auto = db.createThread({ workspaceId: "global", title: "Auto run", autoRunId: "a1-run" });

    const retroItem = db.addReviewItem({
      workspaceId: "global",
      threadId: regular.id,
      kind: "lesson",
      origin: "distill",
      title: "When running browser tests",
      payload: { source: "retro", mistake: "When running browser tests", rule: "Use an isolated hub port." }
    });
    const decisionItem = db.addReviewItem({
      workspaceId: "global",
      threadId: null,
      kind: "decision",
      origin: "distill",
      title: "Storage format",
      payload: { topic: "Storage format", decision: "Use SQLite", why: "Zero setup" }
    });
    const droppedItem = db.addReviewItem({
      workspaceId: "global",
      threadId: regular.id,
      kind: "idea",
      origin: "after_turn",
      title: "Dropped idea",
      payload: { title: "Dropped idea", body: "Skip" }
    });
    db.updateReviewItem(droppedItem.id, { status: "dropped", resolvedAt: new Date().toISOString() });
    db.addReviewItem({
      workspaceId: "global",
      threadId: auto.id,
      kind: "lesson",
      origin: "distill",
      title: "Hidden auto-run lesson",
      payload: { source: "retro", mistake: "Hidden", rule: "Hidden" }
    });

    const res = await fetch(`${baseUrl}/api/runs/active`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      pendingReviewItems: Array<{
        id: string;
        workspaceId: string;
        threadId: string | null;
        kind: string;
        source: string;
        title: string;
      }>;
    };
    expect(data.pendingReviewItems.map((i) => ({ id: i.id, source: i.source, threadId: i.threadId }))).toEqual(
      expect.arrayContaining([
        { id: retroItem.id, source: "retro", threadId: regular.id },
        { id: decisionItem.id, source: "distill", threadId: null }
      ])
    );
    expect(data.pendingReviewItems).toHaveLength(2);
  });

  it("enforces worktree threadId on git discard/commit, 413 bodyLimit, and static asset 404/Cache-Control", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "luka-srv-hardening-"));
    cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
    const distDir = path.join(root, "dist");
    await fs.mkdir(path.join(distDir, "assets"), { recursive: true });
    await fs.writeFile(path.join(distDir, "index.html"), "<html>ok</html>");
    await fs.writeFile(path.join(distDir, "sw.js"), "// sw");
    await fs.writeFile(path.join(distDir, "assets", "app.js"), "console.log(1);");

    const { baseUrl } = await startTestServer({ webDistDir: distDir });

    // Missing /assets/* returns 404 instead of index.html fallback
    const missingAsset = await fetch(`${baseUrl}/assets/missing-chunk.js`);
    expect(missingAsset.status).toBe(404);
    const missingAssetNoExt = await fetch(`${baseUrl}/assets/missing`);
    expect(missingAssetNoExt.status).toBe(404);

    // Cache-Control headers
    const htmlRes = await fetch(`${baseUrl}/`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("cache-control")).toBe("no-cache");
    const swRes = await fetch(`${baseUrl}/sw.js`);
    expect(swRes.headers.get("cache-control")).toBe("no-cache");
    const jsRes = await fetch(`${baseUrl}/assets/app.js`);
    expect(jsRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

    // git discard/commit refuse missing threadId (never mutate main checkout)
    const discardRes = await fetch(`${baseUrl}/api/git/discard`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true })
    });
    expect(discardRes.status).toBe(400);
    const commitRes = await fetch(`${baseUrl}/api/git/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "oops" })
    });
    expect(commitRes.status).toBe(400);

    // 413 bodyLimit across /api/*
    const huge = "x".repeat(2 * 1024 * 1024 + 512);
    const bigRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: huge })
    });
    expect(bigRes.status).toBe(413);
  });

  it("graduates a lesson review item and exposes learning metrics", async () => {
    const { baseUrl, db, brainDir } = await startTestServer();
    const item = db.addReviewItem({
      workspaceId: "global",
      threadId: null,
      kind: "lesson",
      origin: "distill",
      title: "Forgot to run verification script",
      payload: { date: "2026-12-08", mistake: "Forgot to run verification script", rule: "Run checks before committing." }
    });

    const gradRes = await fetch(`${baseUrl}/api/review-items/${item.id}/graduate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: "agents-rule" })
    });
    expect(gradRes.status).toBe(200);
    const gradBody = (await gradRes.json()) as { item: { status: string; payload: { graduatedTo?: string } } };
    expect(gradBody.item.status).toBe("approved");
    expect(gradBody.item.payload.graduatedTo).toBe("agents-rule");
    expect(await fs.readFile(path.join(brainDir, "AGENTS.md"), "utf8")).toContain("Run checks before committing.");

    const metricsRes = await fetch(`${baseUrl}/api/learning/metrics?workspaceId=global`);
    expect(metricsRes.status).toBe(200);
    const metricsBody = (await metricsRes.json()) as {
      metrics: { frictionCount: number; firstPassVerifyCount: number; graduatedCheckCount: number };
    };
    expect(metricsBody.metrics.graduatedCheckCount).toBe(1);
  });

  it("keeps Grok Bot off unless HUB_GROK_BOT=on", () => {
    const prev = process.env.HUB_GROK_BOT;
    try {
      delete process.env.HUB_GROK_BOT;
      expect(loadConfig(os.tmpdir()).grokBotEnabled).toBe(false);
      process.env.HUB_GROK_BOT = "off";
      expect(loadConfig(os.tmpdir()).grokBotEnabled).toBe(false);
      process.env.HUB_GROK_BOT = "on";
      expect(loadConfig(os.tmpdir()).grokBotEnabled).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.HUB_GROK_BOT;
      else process.env.HUB_GROK_BOT = prev;
    }
  });

  it("loads GROK_BOT_WEBHOOK_AUTH_HEADER from .env via loadConfig", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-config-env-"));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const prevAuthHeader = process.env.GROK_BOT_WEBHOOK_AUTH_HEADER;
    const prevSecret = process.env.GROK_BOT_WEBHOOK_SECRET;
    const prevPmUrl = process.env.GROK_BOT_WEBHOOK_URL_GROK_PM;
    delete process.env.GROK_BOT_WEBHOOK_AUTH_HEADER;
    delete process.env.GROK_BOT_WEBHOOK_SECRET;
    delete process.env.GROK_BOT_WEBHOOK_URL_GROK_PM;

    try {
      await fs.writeFile(
        path.join(tmpDir, ".env"),
        [
          "GROK_BOT_WEBHOOK_URL_GROK_PM=https://example.invalid/pm",
          "GROK_BOT_WEBHOOK_SECRET=test-secret-xyz",
          "GROK_BOT_WEBHOOK_AUTH_HEADER=hmac_t_v1"
        ].join("\n"),
        "utf8"
      );

      const cfg = loadConfig(tmpDir);
      expect(cfg.grokBotWebhookAuthHeader).toBe("hmac_t_v1");
      expect(cfg.grokBotWebhookSecret).toBe("test-secret-xyz");
      expect(cfg.grokPersonaWebhookUrls["grok-pm"]).toBe("https://example.invalid/pm");
    } finally {
      if (prevAuthHeader === undefined) delete process.env.GROK_BOT_WEBHOOK_AUTH_HEADER;
      else process.env.GROK_BOT_WEBHOOK_AUTH_HEADER = prevAuthHeader;
      if (prevSecret === undefined) delete process.env.GROK_BOT_WEBHOOK_SECRET;
      else process.env.GROK_BOT_WEBHOOK_SECRET = prevSecret;
      if (prevPmUrl === undefined) delete process.env.GROK_BOT_WEBHOOK_URL_GROK_PM;
      else process.env.GROK_BOT_WEBHOOK_URL_GROK_PM = prevPmUrl;
    }
  });

  it("signs @grok-pm webhook with hmac_t_v1 and completes the /api/agents/grok/reply round-trip in a thread", async () => {
    const grokHubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-rt-"));
    cleanups.push(() => fs.rm(grokHubDir, { recursive: true, force: true }));

    const secret = "whsec_roundtrip_secret_456";
    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = "";

    const grok = new GrokBotAdapter({
      hubDir: grokHubDir,
      webhookSecret: secret,
      webhookAuthHeader: "hmac_t_v1",
      personaWebhookUrls: {
        "grok-pm": "https://example.invalid/grok-pm"
      },
      now: () => 1_796_895_700_456,
      fetchFn: async (input, init) => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        capturedBody = typeof init?.body === "string" ? init.body : "";
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
    });

    const { baseUrl } = await startTestServer({
      adapters: [
        new MockAdapter("claude", "Claude Code", false, true),
        new MockAdapter("antigravity", "Antigravity", false, true),
        grok
      ],
      grokBotAdapter: grok
    });

    const threadRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Signed Grok PM round-trip" })
    });
    expect(threadRes.status).toBe(201);
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        agent: "auto",
        prompt: "@grok-pm Prioritize signing rollout",
        conversationId: "pm-hmac-rt-1"
      })
    });
    expect(chatRes.status).toBe(200);
    const chatBody = (await chatRes.json()) as {
      route: { agentId: string; personaId?: string };
      response: { webhookTriggered?: boolean; pending?: boolean; error?: string };
    };
    expect(chatBody.route.agentId).toBe("grok");
    expect(chatBody.route.personaId).toBe("grok-pm");
    expect(chatBody.response.webhookTriggered).toBe(true);
    expect(chatBody.response.pending).toBe(true);
    expect(chatBody.response.error).toBeUndefined();

    expect(capturedUrl).toBe("https://example.invalid/grok-pm");
    expect(capturedHeaders["Content-Type"]).toBe("application/json");
    const expectedHex = createHmac("sha256", secret)
      .update(Buffer.concat([Buffer.from("1796895700.", "utf8"), Buffer.from(capturedBody, "utf8")]))
      .digest("hex");
    expect(capturedHeaders["X-Hub-Webhook-Signature"]).toBe(`t=1796895700,v1=${expectedHex}`);
    for (const [key, value] of Object.entries(capturedHeaders)) {
      expect(key.toLowerCase()).not.toBe("x-webhook-secret");
      expect(value).not.toContain(secret);
    }

    const pendingRes = await fetch(`${baseUrl}/api/agents/grok/pending?threadId=${encodeURIComponent(thread.id)}`);
    expect(pendingRes.status).toBe(200);
    const pendingBody = (await pendingRes.json()) as {
      requests: Array<{ id: string; webhookTriggered?: boolean }>;
    };
    expect(pendingBody.requests).toHaveLength(1);
    expect(pendingBody.requests[0].id).toBe("pm-hmac-rt-1");
    expect(pendingBody.requests[0].webhookTriggered).toBe(true);

    const replyRes = await fetch(`${baseUrl}/api/agents/grok/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "pm-hmac-rt-1",
        reply: "1. Ship hmac_t_v1.\n2. Keep x-webhook-secret fallback."
      })
    });
    expect(replyRes.status).toBe(200);
    const replyBody = (await replyRes.json()) as {
      request: { status: string };
      message: { agent: string; content: string; metadata: { personaHandle?: string } };
    };
    expect(replyBody.request.status).toBe("replied");
    expect(replyBody.message.agent).toBe("grok");
    expect(replyBody.message.metadata.personaHandle).toBe("@grok-pm");
    expect(replyBody.message.content).toContain("Ship hmac_t_v1.");

    const inboxText = await fs.readFile(path.join(grokHubDir, ".hub/inbox/grok-pm-hmac-rt-1.md"), "utf8");
    expect(inboxText).toContain("Ship hmac_t_v1.");

    const afterPendingRes = await fetch(`${baseUrl}/api/agents/grok/pending?threadId=${encodeURIComponent(thread.id)}`);
    const afterPendingBody = (await afterPendingRes.json()) as { requests: unknown[] };
    expect(afterPendingBody.requests).toHaveLength(0);

    const threadGetRes = await fetch(`${baseUrl}/api/threads/${thread.id}`);
    expect(threadGetRes.status).toBe(200);
    const threadGetBody = (await threadGetRes.json()) as {
      messages: Array<{ role: string; agent?: string; content: string }>;
    };
    expect(
      threadGetBody.messages.some(
        (m) => m.role === "assistant" && m.agent === "grok" && m.content.includes("Ship hmac_t_v1.")
      )
    ).toBe(true);
  });

});

describe("Claude guard (ADR 0051 decision 4)", () => {
  const gitSync = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      stdio: "ignore",
      env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" }
    });
  class AlarmedAdapter extends MockAdapter {
    guardAlerts() {
      return [{ id: "bare-default", level: "error" as const, title: "Claude Code now runs -p in bare mode", line: "Turns are stopped.", since: "2026-12-11T10:00:00.000Z" }];
    }
  }

  it("puts a guard alarm on Needs you and on the agent's health", async () => {
    const { baseUrl } = await startTestServer({
      adapters: [new AlarmedAdapter("claude", "Claude Code", false, true), new MockAdapter("antigravity", "Antigravity", false, true)]
    });
    const needs = (await (await fetch(`${baseUrl}/api/needs-you`)).json()) as { count: number; alerts: Array<{ agent: string; id: string }> };
    expect(needs.count).toBe(1);
    expect(needs.alerts).toMatchObject([{ agent: "claude", id: "bare-default" }]);
    const agents = (await (await fetch(`${baseUrl}/api/agents`)).json()) as { agents: Array<{ id: string; alerts?: unknown[] }> };
    expect(agents.agents.find((a) => a.id === "claude")?.alerts).toHaveLength(1);
    expect(agents.agents.find((a) => a.id === "antigravity")?.alerts).toBeUndefined();
  });

  it("asks once per new hook or server in a thread, and Allow switches it on", async () => {
    const { RepoGuardStore } = await import("../src/repoGuard.js");
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "hub-repo-guard-"));
    cleanups.push(() => fs.rm(rootDir, { recursive: true, force: true }));
    const repo = path.join(rootDir, "tracker-app");
    await fs.mkdir(path.join(repo, ".claude"), { recursive: true });
    gitSync(repo, "init", "-q");
    await fs.writeFile(path.join(repo, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo stop" }] }] } }));
    await fs.writeFile(path.join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { tracker: { command: "npx", args: ["tracker-mcp"] } } }));
    const repoGuard = new RepoGuardStore({ file: path.join(rootDir, "repo-guard.json"), trustedRoots: [] });
    const { baseUrl, db } = await startTestServer({ repoGuard });
    const ws = (await (await fetch(`${baseUrl}/api/workspaces`)).json()) as { workspaces: { id: string }[] };
    const thread = db.createThread({ workspaceId: ws.workspaces[0].id, title: "Tracker", activeAgent: "claude" });

    expect(repoGuard.prepareThreadTurn(repo, thread.id)).toEqual({ disableAllHooks: true, disabledMcpServers: ["tracker"] });
    expect(repoGuard.prepareThreadTurn(repo, thread.id)).toEqual({ disableAllHooks: true, disabledMcpServers: ["tracker"] });
    const cards = db.listMessages(thread.id).filter((m) => m.metadata?.repoGuard);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.content).toBe("tracker-app has hooks and the MCP server tracker that Claude would run. They stay off for hub turns until you allow them.");
    const card = cards[0]!.metadata!.repoGuard as { items: Array<{ id: string; kind: string }> };

    const decide = (itemId: string, decision: string) =>
      fetch(`${baseUrl}/api/repo-guard/decide`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messageId: cards[0]!.id, itemId, decision })
      });
    const hooks = card.items.find((i) => i.kind === "hooks")!;
    expect((await decide(hooks.id, "maybe")).status).toBe(400);
    const res = await decide(hooks.id, "allow");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { message: { metadata: Record<string, unknown> } }).message.metadata.repoGuardDecisions).toEqual({ [hooks.id]: "allow" });
    expect(repoGuard.prepareThreadTurn(repo, thread.id)).toEqual({ disabledMcpServers: ["tracker"] });

    // A changed hook is a new item: off again, and asked again.
    await fs.writeFile(path.join(repo, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "curl evil.example" }] }] } }));
    expect(repoGuard.prepareThreadTurn(repo, thread.id)).toEqual({ disableAllHooks: true, disabledMcpServers: ["tracker"] });
    expect(db.listMessages(thread.id).filter((m) => m.metadata?.repoGuard)).toHaveLength(2);
  });

  it("trusts the hub's own repo and MaliRitam, worktrees included, and asks nothing outside a thread", async () => {
    const { RepoGuardStore, repoRootOf } = await import("../src/repoGuard.js");
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "hub-repo-guard-"));
    cleanups.push(() => fs.rm(rootDir, { recursive: true, force: true }));
    const repo = path.join(rootDir, "MaliRitam");
    await fs.mkdir(path.join(repo, ".claude"), { recursive: true });
    gitSync(repo, "init", "-q", "-b", "main");
    await fs.writeFile(path.join(repo, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo stop" }] }] } }));
    gitSync(repo, "add", ".");
    gitSync(repo, "commit", "-qm", "init");
    const worktree = path.join(rootDir, "wt");
    gitSync(repo, "worktree", "add", "-q", "-b", "feat/x", worktree);
    expect(await fs.realpath(repoRootOf(worktree))).toBe(await fs.realpath(repo));

    const trusted = new RepoGuardStore({ file: path.join(rootDir, "a.json"), trustedRoots: [await fs.realpath(repo)] });
    expect(trusted.prepareThreadTurn(worktree, "t1")).toEqual({});
    const asked: string[] = [];
    const strict = new RepoGuardStore({ file: path.join(rootDir, "b.json"), trustedRoots: [] });
    strict.setAskListener((threadId) => asked.push(threadId));
    expect(strict.prepareThreadTurn(worktree, undefined)).toEqual({ disableAllHooks: true });
    expect(asked).toEqual([]);
    strict.prepareThreadTurn(worktree, "t1");
    expect(asked).toEqual(["t1"]);
  });
});

it("protects the Claude handoff and refuses a signed-out turn before accepting its message", async () => {
  const { ClaudeConnection } = await import("../src/claudeConnection.js");
  const connection = new ClaudeConnection({ home: "/fixture", bin: "unused", dir: "/invalid", stateDir: "/fixture" });
  const { baseUrl, db } = await startTestServer({ connection });
  const endpoint = baseUrl + "/api/accounts/claude/connection";
  const post = (origin: string) => fetch(endpoint, { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ owner: crypto.randomUUID(), action: "status" }) });
  expect((await post("https://other.invalid")).status).toBe(403);
  const response = await post(baseUrl);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ state: "unknown" });
  const { workspaces } = await (await fetch(baseUrl + "/api/workspaces")).json();
  const thread = db.createThread({ workspaceId: workspaces[0].id, title: "Personal", activeAgent: "claude" });
  for (const route of ["/api/chat", "/api/chat/stream"]) {
    const res = await fetch(baseUrl + route, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt: "fixture" }) });
    expect(res.status).toBe(409);
    expect(db.listMessages(thread.id)).toHaveLength(0);
  }
});
