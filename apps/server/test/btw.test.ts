import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildInstantBtwSummary,
  extractRunActivitySnapshot
} from "../src/btw.js";
import { RunManager } from "../src/runs.js";
import { createAppServer } from "../src/server.js";

class CapturingAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly capturedRequests: AgentRequest[] = [];

  constructor(
    readonly id: string,
    readonly displayName: string,
    private readonly replyText = "The agent is inspecting git status and running unit tests cleanly."
  ) {}

  get stub(): boolean {
    return false;
  }

  async available(): Promise<boolean> {
    return true;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    this.capturedRequests.push(req);
    return { agent: this.id, text: this.replyText };
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    this.capturedRequests.push(req);
    yield { type: "start", agent: this.id };
    yield { type: "done", agent: this.id, text: this.replyText };
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}): ${payload.output}` };
  }
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

async function createTestHub(opts?: { adapter?: CapturingAdapter; webPublicDir?: string; runs?: RunManager }) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-btw-"));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "luka-brain");
  const projectsRoot = path.join(rootDir, "projects");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });

  const adapter = opts?.adapter ?? new CapturingAdapter("claude", "Claude Code");
  const runs = opts?.runs ?? new RunManager();
  const { app, db } = createAppServer({
    adapters: [adapter],
    hubDir,
    brainDir,
    projectsRoot,
    extraAllowedRoots: [hubDir],
    webPublicDir: opts?.webPublicDir,
    runs,
    getRemoteAddress: () => "127.0.0.1"
  });

  cleanups.push(async () => {
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  const req = async (pathname: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (!headers.has("host")) headers.set("host", "127.0.0.1:3001");
    return app.fetch(new Request(`http://127.0.0.1:3001${pathname}`, { ...init, headers }));
  };

  return { rootDir, adapter, db, runs, req };
}

describe("btw snapshot and instant summaries", () => {
  it("reconstructs tool trail, partial text, and repeated-tool loop count from run events", () => {
    const now = Date.now();
    const run = {
      id: "run-1",
      threadId: "t-1",
      workspaceId: "global",
      agent: "claude",
      status: "running" as const,
      startedAt: new Date(now - 20_000).toISOString(),
      lastSeq: 5
    };
    const events = [
      { seq: 1, event: "thinking", data: JSON.stringify({ text: "Checking routes" }), ts: now - 15_000 },
      { seq: 2, event: "tool", data: JSON.stringify({ text: "Read", toolDetail: "server.ts" }), ts: now - 12_000 },
      { seq: 3, event: "tool", data: JSON.stringify({ text: "Bash", toolDetail: "npm test" }), ts: now - 9_000 },
      { seq: 4, event: "tool", data: JSON.stringify({ text: "Bash", toolDetail: "npm test" }), ts: now - 6_000 },
      { seq: 5, event: "tool", data: JSON.stringify({ text: "Bash", toolDetail: "npm test" }), ts: now - 3_000 },
      { seq: 6, event: "delta", data: JSON.stringify({ text: "Working on tests..." }), ts: now - 1_000 }
    ];

    const snap = extractRunActivitySnapshot({ run, events, nowMs: now });
    expect(snap.status).toBe("running");
    expect(snap.toolCount).toBe(4);
    expect(snap.repeatedToolCount).toBe(3);
    expect(snap.latestTool).toEqual({ title: "Bash", detail: "npm test" });
    expect(snap.partialText).toContain("Working on tests...");
    expect(snap.elapsedSeconds).toBe(20);
    expect(snap.lastEventAgeSeconds).toBe(1);

    const doing = buildInstantBtwSummary("doing", snap);
    expect(doing.verdict).toBe("active");
    expect(doing.answer).toContain("Bash");
    expect(doing.answer).toContain("npm test");

    const stuck = buildInstantBtwSummary("stuck", snap);
    expect(stuck.verdict).toBe("slow");
    expect(stuck.answer).toContain("3 times in a row");

    const summary = buildInstantBtwSummary("summary", snap);
    expect(summary.answer).toContain("4 tool steps");
    expect(summary.answer).toContain("Working on tests");
  });

  it("flags silent slow test runs as slow rather than crashing", () => {
    const now = Date.now();
    const snap = extractRunActivitySnapshot({
      run: {
        id: "run-2",
        threadId: "t-2",
        workspaceId: "global",
        agent: "claude",
        status: "running",
        startedAt: new Date(now - 90_000).toISOString(),
        lastSeq: 1
      },
      events: [
        { seq: 1, event: "tool", data: JSON.stringify({ text: "Bash", toolDetail: "vitest run" }), ts: now - 60_000 }
      ],
      nowMs: now
    });
    const stuck = buildInstantBtwSummary("stuck", snap);
    expect(stuck.verdict).toBe("slow");
    expect(stuck.answer).toContain("slow build/test command");
  });
});

describe("btw, active runs, and mascot endpoints", () => {
  it("answers instant /btw presets with zero adapter calls", async () => {
    const adapter = new CapturingAdapter("claude", "Claude Code");
    const { db, req } = await createTestHub({ adapter });
    const thread = db.createThread({ workspaceId: "global", title: "Test thread", activeAgent: "claude" });

    const res = await req("/api/btw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        preset: "doing",
        activity: [{ kind: "tool", title: "Edit", detail: "src/App.tsx" }]
      })
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { mode: string; answer: string };
    expect(body.mode).toBe("instant");
    expect(body.answer).toContain("Edit");
    expect(adapter.capturedRequests).toHaveLength(0);
  });

  it("runs free-text /btw via fast read-only side-channel without touching thread messages or conversationId", async () => {
    const adapter = new CapturingAdapter("claude", "Claude Code", "It just checked server.ts.");
    const { db, req } = await createTestHub({ adapter });
    const thread = db.createThread({ workspaceId: "global", title: "Main chat", activeAgent: "claude" });
    db.updateThread(thread.id, { agentSessions: { claude: "sess-main-123" } });
    db.addMessage({ threadId: thread.id, role: "user", content: "Refactor the routes" });

    const beforeMessages = db.listMessages(thread.id);
    const res = await req("/api/btw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        question: "Did it touch git yet?",
        activity: [{ kind: "tool", title: "Read", detail: "server.ts" }]
      })
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { mode: string; answer: string; agent: string };
    expect(body.mode).toBe("model");
    expect(body.agent).toBe("claude");
    expect(body.answer).toBe("It just checked server.ts.");

    // Must not pass main session conversationId or switch to edit mode
    expect(adapter.capturedRequests).toHaveLength(1);
    const sent = adapter.capturedRequests[0]!;
    expect(sent.conversationId).toBeUndefined();
    expect(sent.executionMode).toBe("ask");
    expect(sent.model).toBe("haiku");
    expect(sent.effort).toBe("low");

    // Must not pollute thread messages
    expect(db.listMessages(thread.id)).toHaveLength(beforeMessages.length);
  });

  it("lists currently active runs via GET /api/runs/active", async () => {
    const runs = new RunManager();
    const { req } = await createTestHub({ runs });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const snap = runs.start({ threadId: "t-active", workspaceId: "global", agent: "claude" }, async () => {
      await gate;
    });

    const res = await req("/api/runs/active");
    expect(res.status).toBe(200);
    const data = (await res.json()) as { runs: Array<{ id: string; threadId: string }> };
    expect(data.runs.some((r) => r.id === snap.id && r.threadId === "t-active")).toBe(true);

    release();
    await new Promise((r) => setTimeout(r, 15));
    const after = await req("/api/runs/active");
    const afterData = (await after.json()) as { runs: Array<{ id: string }> };
    expect(afterData.runs.some((r) => r.id === snap.id)).toBe(false);
  });

  it("serves mascot manifest, detects custom PNG drop-ins, and blocks path traversal", async () => {
    const publicDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-mascot-pub-"));
    cleanups.push(async () => {
      await fs.rm(publicDir, { recursive: true, force: true });
    });
    const mascotDir = path.join(publicDir, "mascot");
    await fs.mkdir(mascotDir, { recursive: true });
    await fs.writeFile(
      path.join(mascotDir, "manifest.json"),
      JSON.stringify({ version: 1, name: "Custom Test", fps: 10 }),
      "utf8"
    );
    const fakePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    await fs.writeFile(path.join(mascotDir, "idle.png"), fakePng);

    const { req } = await createTestHub({ webPublicDir: publicDir });

    const manifestRes = await req("/api/mascot/manifest");
    expect(manifestRes.status).toBe(200);
    const manifestBody = (await manifestRes.json()) as {
      manifest: { fps: number };
      states: Record<string, { custom: boolean; url: string }>;
    };
    expect(manifestBody.manifest.fps).toBe(10);
    expect(manifestBody.states.idle.custom).toBe(true);
    expect(manifestBody.states.idle.url).toMatch(/^\/mascot\/idle\.png\?v=\d+$/);
    expect(manifestBody.states.terminal.custom).toBe(false);

    const imgRes = await req("/mascot/idle.png");
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("content-type")).toBe("image/png");
    expect(imgRes.headers.get("cache-control")).toBe("no-cache");

    const traversalRes = await req("/mascot/..%2Fsecret.png");
    expect(traversalRes.status).toBe(404);
  });
});
