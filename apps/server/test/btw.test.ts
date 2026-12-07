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
  buildBtwModelPrompt,
  buildBtwSteps,
  buildInstantBtwSummary,
  classifyTool,
  extractRunActivitySnapshot,
  friendlyBtwError,
  resolveFastBtwModel,
  summarizeCommand,
  type BtwActivitySnapshot,
  type BtwModelCatalog
} from "../src/btw.js";
import { RunManager } from "../src/runs.js";
import { MAX_TIDY_CHARS, buildVoiceTidyPrompt, cleanTidyOutput } from "../src/voiceTidy.js";
import { createAppServer } from "../src/server.js";

class CapturingAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly capturedRequests: AgentRequest[] = [];

  /** Set to make `send` fail the way agy does when it rejects the model flags. */
  failWith?: string;
  /** Set to make `send` wait until the request is aborted. */
  hang = false;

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
    if (this.hang) {
      await new Promise<void>((resolve) => {
        if (req.signal?.aborted) resolve();
        req.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      return { agent: this.id, text: "", error: "Aborted" };
    }
    if (this.failWith) return { agent: this.id, text: "", error: this.failWith };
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

async function createTestHub(opts?: {
  adapter?: CapturingAdapter;
  adapters?: CapturingAdapter[];
  runs?: RunManager;
}) {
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
    adapters: opts?.adapters ?? [adapter],
    hubDir,
    brainDir,
    projectsRoot,
    extraAllowedRoots: [hubDir],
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
    // The newest event is reply text, so the card says so and still lists the trail.
    expect(doing.card.headline).toBe("Writing its reply");
    expect(doing.answer).toContain("Working on tests");
    expect(doing.answer).toContain("`npm test`");

    const stuck = buildInstantBtwSummary("stuck", snap);
    expect(stuck.verdict).toBe("slow");
    expect(stuck.card.headline).toBe("Possibly going in circles");
    expect(stuck.answer).toContain("3 times in a row");

    const summary = buildInstantBtwSummary("summary", snap);
    expect(summary.card.headline).toBe("4 steps so far");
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
    expect(stuck.card.headline).toContain("long command");
    expect(stuck.answer).toContain("`vitest run`");
  });
});

const NOW = Date.UTC(2026, 11, 6, 21, 0, 0);

function agySnapshot(partial: Partial<Parameters<typeof extractRunActivitySnapshot>[0]> = {}): BtwActivitySnapshot {
  // The run from the first bug report: two shell commands, then a read of ios/CHANGELOG.md.
  return extractRunActivitySnapshot({
    run: {
      id: "run-agy",
      threadId: "t-agy",
      workspaceId: "global",
      agent: "antigravity",
      status: "running",
      startedAt: new Date(NOW - 37_000).toISOString(),
      lastSeq: 6
    },
    events: [
      {
        seq: 1,
        event: "tool",
        data: JSON.stringify({
          text: "run_command",
          toolId: "1",
          toolStatus: "running",
          toolDetail: 'git worktree list && echo "--- REMOTES ---" && …'
        }),
        ts: NOW - 36_000
      },
      { seq: 2, event: "tool", data: JSON.stringify({ text: "run_command", toolId: "1", toolStatus: "done" }), ts: NOW - 30_000 },
      {
        seq: 3,
        event: "tool",
        data: JSON.stringify({
          text: "run_command",
          toolId: "2",
          toolStatus: "running",
          toolDetail: 'git show 1c3f611 && echo "--- PR2 COMMITS ---" …'
        }),
        ts: NOW - 24_000
      },
      { seq: 4, event: "tool", data: JSON.stringify({ text: "run_command", toolId: "2", toolStatus: "done" }), ts: NOW - 20_000 },
      {
        seq: 5,
        event: "tool",
        data: JSON.stringify({ text: "read_file", toolId: "3", toolStatus: "running", toolDetail: "ios/CHANGELOG.md" }),
        ts: NOW - 11_000
      }
    ],
    nowMs: NOW,
    ...partial
  });
}

describe("btw plain-English answers", () => {
  it("describes the reported agy run as steps, not raw tool names", () => {
    const snap = agySnapshot();
    const doing = buildInstantBtwSummary("doing", snap);
    expect(doing.verdict).toBe("active");
    expect(doing.card.headline).toBe("Reading `ios/CHANGELOG.md`");
    expect(doing.card.facts).toEqual(["37s elapsed", "3 steps", "updated 11s ago"]);
    expect(doing.card.steps.map((s) => `${s.verb} ${s.target ?? ""}`.trim())).toEqual([
      "Ran git worktree list",
      "Ran git show 1c3f611",
      "Reading ios/CHANGELOG.md"
    ]);
    // Neither raw tool names nor the `echo` filler leak into the answer.
    expect(doing.answer).not.toContain("run_command");
    expect(doing.answer).not.toContain("read_file");
    expect(doing.answer).not.toContain("--- REMOTES ---");

    const stuck = buildInstantBtwSummary("stuck", snap);
    expect(stuck.verdict).toBe("active");
    expect(stuck.card.headline).toBe("Not stuck: it's making progress");

    const summary = buildInstantBtwSummary("summary", snap);
    expect(summary.card.headline).toBe("3 steps so far");
    expect(summary.card.facts).toContain("2 commands");
    expect(summary.answer).toContain("`ios/CHANGELOG.md`");
  });

  it("treats client-reported running steps as a live run when the hub has no run", () => {
    const snap = extractRunActivitySnapshot({
      fallbackActivity: [
        { kind: "tool", title: "run_command", detail: "npm test", status: "done" },
        { kind: "tool", title: "read_file", detail: "ios/CHANGELOG.md", status: "running" }
      ],
      fallbackStartedAt: new Date(NOW - 37_000).toISOString(),
      nowMs: NOW
    });
    expect(snap.status).toBe("running");
    expect(buildInstantBtwSummary("doing", snap).card.headline).toBe("Reading `ios/CHANGELOG.md`");
  });

  it("classifies both agents' tool names", () => {
    expect(classifyTool("Bash")).toBe("command");
    expect(classifyTool("run_command")).toBe("command");
    expect(classifyTool("Read")).toBe("read");
    expect(classifyTool("read_file")).toBe("read");
    expect(classifyTool("view_file")).toBe("read");
    expect(classifyTool("Edit")).toBe("edit");
    expect(classifyTool("write_to_file")).toBe("edit");
    expect(classifyTool("Grep")).toBe("search");
    expect(classifyTool("grep_search")).toBe("search");
    expect(classifyTool("WebFetch")).toBe("web");
    expect(classifyTool("TodoWrite")).toBe("plan");
    expect(classifyTool("Task")).toBe("agent");
    expect(classifyTool("mystery_tool")).toBe("other");
  });

  it("keeps the first real command and drops cd/echo filler", () => {
    expect(summarizeCommand('git worktree list && echo "--- REMOTES ---" && git remote -v')).toBe("git worktree list (+1 more)");
    expect(summarizeCommand("cd apps/web && npm run build")).toBe("npm run build");
    expect(summarizeCommand("npm test")).toBe("npm test");
  });

  it("folds identical finished steps into one row", () => {
    const snap = extractRunActivitySnapshot({
      run: { id: "r", threadId: "t", workspaceId: "g", agent: "claude", status: "done", startedAt: new Date(NOW - 9_000).toISOString(), lastSeq: 3 },
      events: [1, 2, 3].map((seq) => ({
        seq,
        event: "tool",
        data: JSON.stringify({ text: "Read", toolDetail: "a.ts", toolStatus: "done", toolId: `${seq}` }),
        ts: NOW - 3_000
      })),
      nowMs: NOW
    });
    const steps = buildBtwSteps(snap);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ verb: "Read", target: "a.ts", repeat: 3 });
  });

  it("answers an idle thread with its last request, not a dead end", () => {
    const snap = extractRunActivitySnapshot({ nowMs: NOW });
    const doing = buildInstantBtwSummary("doing", snap, [{ role: "user", content: "Fix the footer padding" }]);
    expect(doing.verdict).toBe("idle");
    expect(doing.card.headline).toBe("Nothing is running right now");
    expect(doing.answer).toContain("Fix the footer padding");
  });

  it("turns an error run into an error card with the reason", () => {
    const snap = extractRunActivitySnapshot({
      run: { id: "r", threadId: "t", workspaceId: "g", agent: "claude", status: "error", startedAt: new Date(NOW - 5_000).toISOString(), lastSeq: 1 },
      events: [{ seq: 1, event: "error", data: JSON.stringify({ error: "Rate limit reached" }), ts: NOW - 1_000 }],
      nowMs: NOW
    });
    for (const preset of ["doing", "stuck", "summary"] as const) {
      const card = buildInstantBtwSummary(preset, snap).card;
      expect(card.verdict).toBe("error");
    }
    expect(buildInstantBtwSummary("doing", snap).answer).toContain("Rate limit reached");
  });

  it("builds a model prompt that asks for a short, grounded answer", () => {
    const prompt = buildBtwModelPrompt({
      question: "Why is it reading the changelog?",
      snapshot: agySnapshot(),
      recentMessages: [
        { role: "user", agent: null, content: "Prepare the PR for iOS release 2.4" },
        { role: "assistant", agent: "antigravity", content: "On it." }
      ],
      workspaceName: "MaliRitam"
    });
    expect(prompt).toContain("Antigravity");
    expect(prompt).toContain("Stay under 110 words");
    expect(prompt).toContain("Prepare the PR for iOS release 2.4");
    expect(prompt).toContain("Reading `ios/CHANGELOG.md`");
    expect(prompt).toContain("Why is it reading the changelog?");
    expect(prompt).not.toContain("cozy");
  });
});

describe("btw fast model choice", () => {
  const agyCatalog: BtwModelCatalog = {
    models: [
      { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] },
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", efforts: ["low", "medium", "high", "xhigh"] },
      { id: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)", efforts: [] },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", efforts: ["low", "medium", "high"] }
    ]
  };

  it("never sends --effort to an Antigravity orchestrator (the reported failure)", () => {
    const pick = resolveFastBtwModel("antigravity", {
      ...agyCatalog,
      selection: { model: "gemini-pro-orchestrator-neon" }
    });
    expect(pick.model).toBe("gemini-4-neon");
    expect(pick.effort).toBe("low");
    expect(pick.label).toBe("Gemini 4 Neon · low");
  });

  it("uses the saved Antigravity model at its lowest level when it has levels", () => {
    const pick = resolveFastBtwModel("antigravity", { ...agyCatalog, selection: { model: "gemini-4-hydrogen", effort: "high" } });
    expect(pick).toMatchObject({ model: "gemini-4-hydrogen", effort: "low" });
  });

  it("sends nothing for Antigravity when the model list is unknown", () => {
    expect(resolveFastBtwModel("antigravity")).toEqual({});
    expect(resolveFastBtwModel("antigravity", { models: [] })).toEqual({});
  });

  it("answers with Claude Haiku at low effort", () => {
    expect(resolveFastBtwModel("claude")).toMatchObject({ model: "haiku", effort: "low" });
  });

  it("turns raw CLI failures into a short human reason", () => {
    expect(friendlyBtwError("antigravity", '{"status":"ERROR","error":"invalid model selection (--model x --effort low): --effort is not supported for model x"}')).toBe(
      "Antigravity rejected the model or thinking level picked for side questions."
    );
    expect(friendlyBtwError("claude", "You've hit your usage limit")).toBe("Claude Code is out of quota right now. Try the other agent.");
    expect(friendlyBtwError("claude", "timed out")).toContain("took too long");
    expect(friendlyBtwError("claude", "Aborted")).toBe("Cancelled.");
    expect(friendlyBtwError("claude", "boom\nsecond line")).toBe("Claude Code couldn't answer: boom");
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

  it("asks Claude with no tools and no saved session, and labels the answer", async () => {
    const adapter = new CapturingAdapter("claude", "Claude Code", "It is reading `server.ts`.");
    const { db, req } = await createTestHub({ adapter });
    const thread = db.createThread({ workspaceId: "global", title: "Main chat", activeAgent: "claude" });
    const res = await req("/api/btw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, question: "What is it reading?" })
    });
    const body = (await res.json()) as { mode: string; agentName: string; modelLabel: string; durationMs: number };
    expect(body).toMatchObject({ mode: "model", agentName: "Claude Code", modelLabel: "Haiku · low" });
    expect(adapter.capturedRequests[0]).toMatchObject({ sideQuestion: true, executionMode: "ask", model: "haiku", effort: "low" });
    expect(adapter.capturedRequests[0]!.prompt).toContain("What is it reading?");
  });

  it("lets the user pick which agent answers, and says so when it had to fall back", async () => {
    const claude = new CapturingAdapter("claude", "Claude Code", "From Claude.");
    const agy = new CapturingAdapter("antigravity", "Antigravity", "From Antigravity.");
    const { db, req } = await createTestHub({ adapters: [claude, agy] });
    const thread = db.createThread({ workspaceId: "global", title: "Main chat", activeAgent: "claude" });
    const ask = async (extra: Record<string, unknown>) =>
      (await (
        await req("/api/btw", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId: thread.id, question: "Status?", ...extra })
        })
      ).json()) as { agent: string; answer: string; requestedAgent?: string };

    const viaAgy = await ask({ answerAgent: "antigravity" });
    expect(viaAgy).toMatchObject({ agent: "antigravity", answer: "From Antigravity." });
    expect(agy.capturedRequests[0]!.sideQuestion).toBe(true);
    expect(claude.capturedRequests).toHaveLength(0);

    const fallback = await ask({ answerAgent: "grok" });
    expect(fallback).toMatchObject({ agent: "claude", requestedAgent: "grok" });
  });

  it("returns a short reason and the live card when the agent fails, never raw CLI JSON", async () => {
    const adapter = new CapturingAdapter("antigravity", "Antigravity");
    adapter.failWith =
      'invalid model selection (--model "gemini-pro-orchestrator-neon" --effort "low"): --effort is not supported for model "gemini-pro-orchestrator-neon"';
    const { db, req } = await createTestHub({ adapter });
    const thread = db.createThread({ workspaceId: "global", title: "Agy chat", activeAgent: "antigravity" });
    const res = await req("/api/btw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId: thread.id,
        question: "what is going on",
        activity: [{ kind: "tool", title: "read_file", detail: "ios/CHANGELOG.md" }]
      })
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      answer: string;
      error: string;
      errorDetail: string;
      card: { headline: string; body?: string };
    };
    expect(body.status).toBe("error");
    expect(body.answer).toBe("");
    expect(body.error).toBe("Antigravity rejected the model or thinking level picked for side questions.");
    expect(body.error).not.toContain("{");
    expect(body.errorDetail).toContain("--effort is not supported");
    expect(body.card.body).toContain("ios/CHANGELOG.md");
  });

  it("stops the agent call when the browser cancels", async () => {
    const adapter = new CapturingAdapter("claude", "Claude Code");
    adapter.hang = true;
    const { req } = await createTestHub({ adapter });
    // The hub's handler must see the client go away and abort the agent call.
    const controller = new AbortController();
    const pending = req("/api/btw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Still there?" }),
      signal: controller.signal
    });
    await new Promise((r) => setTimeout(r, 30));
    controller.abort();
    const outcome = await pending.then(
      () => "resolved",
      () => "rejected"
    );
    expect(["resolved", "rejected"]).toContain(outcome);
    await new Promise((r) => setTimeout(r, 30));
    expect(adapter.capturedRequests[0]!.signal?.aborted).toBe(true);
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

  it("no longer exposes the legacy mascot manifest or PNG drop-in routes", async () => {
    const { req } = await createTestHub();

    const manifestRes = await req("/api/mascot/manifest");
    expect(manifestRes.status).toBe(404);

    const imgRes = await req("/mascot/idle.png");
    expect(imgRes.status).toBe(404);
  });
});

describe("voice tidy-up (ADR 0021)", () => {
  it("builds a prompt that keeps every idea and adds none", () => {
    const prompt = buildVoiceTidyPrompt("  um so like the buddy should wave  ", "Rhythm");
    expect(prompt).toContain('"Rhythm" workspace');
    expect(prompt).toContain("Keep every idea");
    expect(prompt).toContain("Do not answer the questions");
    expect(prompt).toContain("um so like the buddy should wave");
  });

  it("strips fences, preambles and quote wrappers", () => {
    expect(cleanTidyOutput("```markdown\n## Ideas\n- one\n```")).toBe("## Ideas\n- one");
    expect(cleanTidyOutput("Here's the rewritten prompt:\n\n## Ideas")).toBe("## Ideas");
    expect(cleanTidyOutput('"""\n## Ideas\n"""')).toBe("## Ideas");
    expect(cleanTidyOutput("  plain  ")).toBe("plain");
  });

  it("tidies through the fast side channel without touching threads", async () => {
    const adapter = new CapturingAdapter("claude", "Claude Code", "```\n## Buddy\n- It should wave\n```");
    const { db, req } = await createTestHub({ adapter });
    const thread = db.createThread({ workspaceId: "global", title: "Walk", activeAgent: "claude" });
    const res = await req("/api/voice/tidy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "um so the buddy should like wave", agent: "claude", threadId: thread.id })
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { text: string; agent: string };
    expect(body).toMatchObject({ text: "## Buddy\n- It should wave", agent: "claude" });
    expect(adapter.capturedRequests).toHaveLength(1);
    const sent = adapter.capturedRequests[0];
    expect(sent).toMatchObject({ executionMode: "ask", sideQuestion: true, model: "haiku", effort: "low" });
    expect(sent.prompt).toContain("um so the buddy should like wave");
    expect(sent.conversationId).toBeUndefined();
    expect(db.listMessages(thread.id)).toHaveLength(0);
  });

  it("refuses empty or oversized transcripts and reports an empty model reply", async () => {
    const adapter = new CapturingAdapter("claude", "Claude Code", "   ");
    const { req } = await createTestHub({ adapter });
    const post = (text: string) =>
      req("/api/voice/tidy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text })
      });
    expect((await post("   ")).status).toBe(400);
    expect((await post("x".repeat(MAX_TIDY_CHARS + 1))).status).toBe(413);
    expect((await post("a real ramble")).status).toBe(502);
  });
});
