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
import { createAppServer } from "../src/server.js";
import { GrokBotAdapter } from "@luka-ai-hub/core";
import { extractHubQuestions } from "../src/distill.js";

class ScriptedAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";

  constructor(
    readonly id: string,
    readonly displayName: string,
    private readonly onSend: (req: AgentRequest) => Promise<AgentResponse>,
    private readonly onStream?: (req: AgentRequest) => AsyncIterable<AgentEvent>
  ) {}

  get stub(): boolean {
    return false;
  }

  async available(): Promise<boolean> {
    return true;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    return this.onSend(req);
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    if (this.onStream) {
      yield* this.onStream(req);
      return;
    }
    const res = await this.onSend(req);
    yield { type: "start", agent: this.id };
    yield { type: "delta", agent: this.id, text: res.text };
    yield { type: "done", agent: this.id, text: res.text };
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

async function createTestApp(adapter: AgentAdapter) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-distill-"));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "luka-brain");
  const projectsRoot = path.join(rootDir, "projects");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });

  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { app, db } = createAppServer({
    adapters: [adapter, grok],
    grokBotAdapter: grok,
    hubDir,
    brainDir,
    projectsRoot,
    extraAllowedRoots: [hubDir],
    getRemoteAddress: () => "127.0.0.1"
  });

  cleanups.push(async () => {
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  const req = async (pathname: string, init?: RequestInit) =>
    app.fetch(
      new Request(`http://127.0.0.1:3001${pathname}`, {
        ...init,
        headers: {
          host: "127.0.0.1:3001",
          ...(init?.body ? { "content-type": "application/json" } : {}),
          ...(init?.headers ?? {})
        }
      })
    );

  return { req, hubDir, brainDir, projectsRoot, db };
}

function extractOutputDirFromContext(context?: string): string | null {
  if (!context) return null;
  const match = context.match(/save them inside:\s*(.+)/);
  return match?.[1]?.trim() ?? null;
}

describe("Decisions, Distill/Approve, After-Turn Lessons & Outputs", () => {
  it("creates, supersedes, and queries decision history and lessons via API", async () => {
    const adapter = new ScriptedAdapter("claude", "Claude", async () => ({
      agent: "claude",
      text: "ok"
    }));
    const { req } = await createTestApp(adapter);

    const d1Res = await req("/api/decisions", {
      method: "POST",
      body: JSON.stringify({
        workspaceId: "global",
        topic: "Desktop App",
        decision: "Use launchd on MacBook",
        why: "Auto-start on login"
      })
    });
    expect(d1Res.status).toBe(201);
    const d1 = (await d1Res.json()) as { record: { id: string; topicSlug: string } };

    const d2Res = await req("/api/decisions", {
      method: "POST",
      body: JSON.stringify({
        workspaceId: "global",
        topic: "Desktop App",
        decision: "Safari Add to Dock, started by hand",
        why: "No launchd needed on laptop",
        changeSummary: "Switched to manual Dock app"
      })
    });
    expect(d2Res.status).toBe(201);
    const d2 = (await d2Res.json()) as {
      record: { id: string; supersedes: string | null };
      superseded?: { id: string; status: string; supersededBy: string | null };
    };
    expect(d2.record.supersedes).toBe(d1.record.id);
    expect(d2.superseded?.status).toBe("superseded");
    expect(d2.superseded?.supersededBy).toBe(d2.record.id);

    const listRes = await req("/api/decisions?workspaceId=global&status=current");
    const listData = (await listRes.json()) as {
      decisions: Array<{ id: string; historyCount: number; supersededCount: number }>;
    };
    expect(listData.decisions).toHaveLength(1);
    expect(listData.decisions[0].id).toBe(d2.record.id);
    expect(listData.decisions[0].historyCount).toBe(2);
    expect(listData.decisions[0].supersededCount).toBe(1);

    const histRes = await req("/api/decisions/history?workspaceId=global&topic=desktop-app");
    const histData = (await histRes.json()) as { records: Array<{ id: string; status: string }> };
    expect(histData.records.map((r) => r.status)).toEqual(["current", "superseded"]);

    const lessonRes = await req("/api/lessons", {
      method: "POST",
      body: JSON.stringify({
        workspaceId: "global",
        title: "Verify build before done",
        lesson: "Always run typecheck, lint, test, and build."
      })
    });
    expect(lessonRes.status).toBe(201);
    const lessonsData = (await (await req("/api/lessons?workspaceId=global")).json()) as {
      lessons: Array<{ title: string }>;
    };
    expect(lessonsData.lessons).toHaveLength(1);
    expect(lessonsData.lessons[0].title).toBe("Verify build before done");
  });

  it("distills thread into review items, supports approve with edits & supersede, and drop", async () => {
    const adapter = new ScriptedAdapter("claude", "Claude", async (r) => {
      if (r.prompt.includes("Distill the thread")) {
        const idMatch = r.prompt.match(/id=([^\s|]+)/);
        const existingId = idMatch?.[1] ?? null;
        return {
          agent: "claude",
          text: JSON.stringify({
            decisions: [
              {
                topic: "Simulator Flow",
                decision: "Use xcrun simctl screenshot into outputs dir",
                why: "Visible in hub cards",
                supersedes: existingId,
                changeSummary: "Replaced manual screenshots"
              }
            ],
            ideas: [{ title: "Compare screenshots", body: "Show before/after side by side" }],
            lessons: [
              "- 2026-12-06: Took a simctl screenshot before booting the simulator → Check for a booted device before simctl screenshot"
            ]
          })
        };
      }
      return { agent: "claude", text: "Let's use simctl for Rhythm screenshots." };
    });

    const { req } = await createTestApp(adapter);

    // Seed an existing decision to supersede during distill
    await req("/api/decisions", {
      method: "POST",
      body: JSON.stringify({
        workspaceId: "global",
        topic: "Simulator Flow",
        decision: "Take screenshots manually",
        why: "Initial setup"
      })
    });

    const threadRes = await req("/api/threads", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", title: "Simulator chat" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    await req("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        workspaceId: "global",
        threadId: thread.id,
        agent: "claude",
        prompt: "How should we capture Rhythm screenshots?"
      })
    });

    const distillRes = await req(`/api/threads/${thread.id}/distill`, {
      method: "POST",
      body: JSON.stringify({})
    });
    expect(distillRes.status).toBe(200);
    const distillData = (await distillRes.json()) as {
      items: Array<{ id: string; kind: string; title: string }>;
    };
    expect(distillData.items).toHaveLength(3);

    const decisionItem = distillData.items.find((i) => i.kind === "decision")!;
    const ideaItem = distillData.items.find((i) => i.kind === "idea")!;
    const lessonItem = distillData.items.find((i) => i.kind === "lesson")!;

    // Approve decision with an edited decision text
    const approveRes = await req(`/api/review-items/${decisionItem.id}/approve`, {
      method: "POST",
      body: JSON.stringify({
        payload: { decision: "Use xcrun simctl io booted screenshot into .hub/runs/<id>/outputs" }
      })
    });
    expect(approveRes.status).toBe(200);

    // Approve lesson
    const approveLessonRes = await req(`/api/review-items/${lessonItem.id}/approve`, {
      method: "POST",
      body: JSON.stringify({})
    });
    expect(approveLessonRes.status).toBe(200);

    // Drop idea
    const dropRes = await req(`/api/review-items/${ideaItem.id}/drop`, {
      method: "POST",
      body: JSON.stringify({})
    });
    expect(dropRes.status).toBe(200);

    // Verify pending queue is now empty, decision superseded prior, lesson saved, idea dropped
    const remaining = (await (await req("/api/review-items?workspaceId=global&status=pending")).json()) as {
      items: unknown[];
    };
    expect(remaining.items).toHaveLength(0);

    const hist = (await (await req("/api/decisions/history?workspaceId=global&topic=simulator-flow")).json()) as {
      records: Array<{ status: string; decision: string }>;
    };
    expect(hist.records).toHaveLength(2);
    expect(hist.records[0].status).toBe("current");
    expect(hist.records[0].decision).toContain(".hub/runs/<id>/outputs");
    expect(hist.records[1].status).toBe("superseded");

    const ctx = (await (await req("/api/context?workspaceId=global")).json()) as {
      ideas: unknown[];
      lessons: Array<{ title: string }>;
    };
    expect(ctx.ideas).toHaveLength(0);
    expect(ctx.lessons.map((l) => l.title)).toContain(
      "Took a simctl screenshot before booting the simulator"
    );
  });

  it("no longer asks for or extracts per-turn hub-lessons, and old after-turn lesson items still drop", async () => {
    const seenContexts: Array<string | undefined> = [];
    const replyWithBlocks = [
      "Here is the answer.",
      "```hub-lessons",
      '[{"title":"Old lesson","lesson":"Should not be queued any more"}]',
      "```",
      "```hub-questions",
      '[{"id":"q1","question":"Pick one?","options":[{"label":"A","recommended":true},{"label":"B"}]}]',
      "```"
    ].join("\n");
    const adapter = new ScriptedAdapter(
      "claude",
      "Claude",
      async (r) => {
        seenContexts.push(r.context);
        return { agent: "claude", text: replyWithBlocks };
      },
      async function* (r) {
        seenContexts.push(r.context);
        yield { type: "start", agent: "claude" };
        yield { type: "delta", agent: "claude", text: replyWithBlocks };
        yield { type: "done", agent: "claude" };
      }
    );

    const { req, db } = await createTestApp(adapter);
    const threadRes = await req("/api/threads", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", title: "Lessons test" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    const chatRes = await req("/api/chat", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "hi" })
    });
    const chatData = (await chatRes.json()) as {
      response: { text: string; proposedLessons?: unknown; questions?: Array<{ id: string }> };
    };
    // hub-questions is still parsed and stripped; a hub-lessons block is just text now.
    expect(chatData.response.questions?.map((q) => q.id)).toEqual(["q1"]);
    expect(chatData.response.text).not.toContain("hub-questions");
    expect(chatData.response.text).toContain("```hub-lessons");
    expect(chatData.response.proposedLessons).toBeUndefined();

    const streamRes = await req("/api/chat/stream", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "hi2", observedQuestionId: db.listMessages(thread.id).at(-1)?.id })
    });
    const doneFrame = (await streamRes.text()).split("\n\n").find((f) => f.startsWith("event: done"));
    expect(doneFrame).toBeTruthy();
    expect(doneFrame).toContain('"questions"');
    expect(doneFrame).not.toContain("proposedLessons");

    // The turn prompt no longer asks for lessons.
    expect(seenContexts.length).toBeGreaterThanOrEqual(2);
    for (const context of seenContexts) {
      expect(context).toContain("HUB INTERACTIVE QUESTIONS");
      expect(context).not.toContain("HUB LESSON PROPOSALS");
    }

    const pending = (await (await req("/api/review-items?workspaceId=global&status=pending")).json()) as {
      items: unknown[];
    };
    expect(pending.items).toHaveLength(0);

    // A pending hub-lesson item left over from before still lists and drops cleanly.
    const legacy = db.addReviewItem({
      workspaceId: "global",
      threadId: thread.id,
      kind: "lesson",
      origin: "after_turn",
      title: "Legacy lesson",
      payload: { title: "Legacy lesson", lesson: "Old per-turn shape", context: null },
      proposedBy: "claude"
    });
    const listed = (await (await req("/api/review-items?workspaceId=global&status=pending")).json()) as {
      items: Array<{ id: string; origin: string; payload: Record<string, unknown> }>;
    };
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0].origin).toBe("after_turn");
    const dropRes = await req(`/api/review-items/${legacy.id}/drop`, { method: "POST", body: "{}" });
    expect(dropRes.status).toBe(200);
  });

  it.each(["cancelled", "failed", "done"])("streams safe files, reconnects and settles a %s run", async outcome => {
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    let dir = "";
    const adapter = new ScriptedAdapter("claude", "Claude", async () => ({ agent: "claude", text: "" }), async function* (r) {
      dir = extractOutputDirFromContext(r.context)!;
      await fs.writeFile(path.join(dir, "notes.md"), "Notes");
      await fs.writeFile(path.join(dir, ".hidden"), "");
      await fs.symlink(path.join(dir, "notes.md"), path.join(dir, "link.md"));
      yield { type: "tool", agent: "claude", text: "Write", toolStatus: "done" };
      yield { type: "tool", agent: "claude", text: "Write", toolStatus: "running", toolDetail: path.join(dir, "later.png") };
      await ready;
      if (outcome === "failed") throw new Error("Broken turn");
      if (outcome === "done") yield { type: "done", agent: "claude", text: "Saved" };
    });
    const { req, db } = await createTestApp(adapter);
    const thread = db.createThread({ workspaceId: "global", title: "Files", activeAgent: "claude", mode: "ask" });
    const stream = await req("/api/chat/stream", {
      method: "POST", body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "Write notes" })
    });
    const read = async () => (await req(`/api/threads/${thread.id}`)).json();
    try {
      await expect.poll(async () => (await read()).activeRun?.state.outputs?.length).toBe(2);
      const { activeRun } = await read();
      expect(activeRun.state.outputs).toMatchObject([
        { relPath: "later.png", kind: "image", generating: true },
        { relPath: "notes.md", kind: "report", generating: true }
      ]);
      expect(db.listRunOutputs()).toEqual([]);
      if (outcome === "cancelled") await req(`/api/runs/${activeRun.id}/cancel`, { method: "POST" });
    } finally {
      release();
    }
    const frames = await stream.text();
    expect(frames).toContain("event: outputs");
    if (outcome === "cancelled") expect(frames).toContain('"status":"cancelled"');
    const [output] = db.listRunOutputs();
    expect(output?.filename).toBe("notes.md");
    expect((await read()).messages.at(-1).metadata.outputs).toEqual([output]);
    await fs.unlink(path.join(dir, "notes.md"));
    expect((await read()).messages.at(-1).metadata.outputs[0].missing).toBe(true);
    expect((await (await req("/api/outputs?workspaceId=global")).json()).outputs[0].missing).toBe(true);
    expect((await req(`/api/outputs/${output!.id}/content`)).status).toBe(404);
    await fs.writeFile(path.join(dir, "notes.md"), "Restored");
    expect((await read()).messages.at(-1).metadata.outputs[0].missing).toBeUndefined();
  });

  it("names the first 50 files of a large run while it works, keeps what the reply draws, and counts all 106", async () => {
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    const adapter = new ScriptedAdapter("claude", "Claude", async () => ({ agent: "claude", text: "" }), async function* (r) {
      const dir = extractOutputDirFromContext(r.context)!;
      await fs.mkdir(path.join(dir, "shots"));
      await Promise.all(Array.from({ length: 105 }, (_, i) => fs.writeFile(path.join(dir, "shots", `home ${i + 1}.png`), "png")));
      await fs.writeFile(path.join(dir, "Start-Here.html"), "<h1>Start</h1>");
      yield { type: "tool", agent: "claude", text: "Bash", toolStatus: "done" };
      await ready;
      yield { type: "done", agent: "claude", text: "Saved" };
    });
    const { req, db } = await createTestApp(adapter);
    const thread = db.createThread({ workspaceId: "global", title: "Files", activeAgent: "claude", mode: "ask" });
    const stream = await req("/api/chat/stream", {
      method: "POST", body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "Write files" })
    });
    const read = async () => (await req(`/api/threads/${thread.id}`)).json();
    try {
      await expect.poll(async () => (await read()).activeRun?.state.outputTotals?.found).toBe(106);
      const { state } = (await read()).activeRun;
      expect(state.outputs).toHaveLength(50);
      expect(state.outputs[0]).toMatchObject({ relPath: "Start-Here.html", generating: true });
    } finally {
      release();
    }
    const done = (await stream.text()).split("\n\n").find(f => f.startsWith("event: done"))!;
    const { metadata } = (await read()).messages.at(-1);
    expect(metadata.outputs.map((o: { relPath: string }) => o.relPath)).toEqual(["Start-Here.html", "shots/home 1.png", "shots/home 2.png", "shots/home 3.png"]);
    const [start] = metadata.outputs;
    expect(metadata.outputTotals).toEqual({ runId: start.runId, saved: 106, found: 106, direct: [start.id], view: "images" });
    expect(JSON.parse(/^data: (.*)$/m.exec(done)![1]!)).toMatchObject({ outputs: metadata.outputs, outputTotals: metadata.outputTotals });
    // 50 records were about 30 KB in the message; the rest now loads by run.
    expect(JSON.stringify([metadata.outputs, metadata.outputTotals]).length).toBeLessThan(3_000);
    const all = (await (await req(`/api/outputs?runId=${start.runId}`)).json()).outputs as Array<{ id: string; relPath: string }>;
    expect(all).toHaveLength(106);

    // Deleting one the reply does not draw still counts.
    await req(`/api/outputs/${all.find(o => o.relPath === "shots/home 90.png")!.id}`, { method: "DELETE" });
    expect((await read()).messages.at(-1).metadata.outputTotals).toMatchObject({ saved: 105, found: 105 });
  });

  it("creates per-run output dir, skips symlinks, indexes image/mockup/report, serves with safe CSP, and deletes", async () => {
    const secretFile = path.join(os.tmpdir(), `luka-secret-${Date.now()}.txt`);
    await fs.writeFile(secretFile, "DO_NOT_LEAK", "utf8");
    cleanups.push(() => fs.rm(secretFile, { force: true }));

    const adapter = new ScriptedAdapter("claude", "Claude", async (r) => {
      const outputDir = extractOutputDirFromContext(r.context);
      expect(outputDir).toBeTruthy();
      await fs.writeFile(
        path.join(outputDir!, "simulator-home.png"),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      );
      await fs.writeFile(
        path.join(outputDir!, "feed-mockup.html"),
        "<!doctype html><html><body><h1>Mockup</h1></body></html>",
        "utf8"
      );
      await fs.writeFile(
        path.join(outputDir!, "verify-report.md"),
        "# Verification\n\nAll checks passed.",
        "utf8"
      );
      // Symlink must be ignored by output indexer
      await fs.symlink(secretFile, path.join(outputDir!, "leak.txt"));
      return { agent: "claude", text: "Saved simulator screenshot, mockup, and report." };
    });

    const { req } = await createTestApp(adapter);
    const threadRes = await req("/api/threads", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", title: "Outputs test" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    const chatRes = await req("/api/chat", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "Render outputs" })
    });
    expect(chatRes.status).toBe(200);
    const chatData = (await chatRes.json()) as {
      response: { outputs?: Array<{ id: string; kind: string; filename: string }> };
    };
    expect(chatData.response.outputs).toHaveLength(3);
    expect(chatData.response.outputs?.map((o) => o.filename).sort()).toEqual([
      "feed-mockup.html",
      "simulator-home.png",
      "verify-report.md"
    ]);

    const listRes = await req("/api/outputs?workspaceId=global");
    const listData = (await listRes.json()) as {
      outputs: Array<{ id: string; kind: string; filename: string; previewText: string | null }>;
    };
    expect(listData.outputs).toHaveLength(3);
    const htmlOutput = listData.outputs.find((o) => o.kind === "mockup")!;
    const reportOutput = listData.outputs.find((o) => o.kind === "report")!;
    expect(reportOutput.previewText).toContain("# Verification");

    const htmlRes = await req(`/api/outputs/${htmlOutput.id}/content`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(htmlRes.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(htmlRes.headers.get("content-security-policy")).not.toContain("allow-same-origin");

    const delRes = await req(`/api/outputs/${htmlOutput.id}`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const afterDel = (await (await req("/api/outputs?workspaceId=global")).json()) as {
      outputs: unknown[];
    };
    expect(afterDel.outputs).toHaveLength(2);

    // The reply keeps its own copy of the cards: a deleted one must not come back with it.
    const threadAfter = (await (await req(`/api/threads/${thread.id}`)).json()) as {
      messages: Array<{ metadata: { outputs?: Array<{ filename: string }> } | null }>;
    };
    const cards = threadAfter.messages.flatMap((m) => m.metadata?.outputs ?? []);
    expect(cards.map((o) => o.filename).sort()).toEqual(["simulator-home.png", "verify-report.md"]);
  });

  it("gives each question an independent answer even when the agent repeats or omits ids", () => {
    const batch = ["q2", "q2", undefined, "constructor"].map(id => ({ id, question: "Choose?", options: ["A", "B"] }));
    const { questions } = extractHubQuestions(["```hub-questions", JSON.stringify(batch), "```"].join("\n"));
    expect(questions.map(q => q.id)).toEqual(["q2", "q3", "q4", "q5"]);
  });

  it("extracts hub-questions across chat, stream, and Grok replies, sorts recommended first, and saves answers", async () => {
    const rawWithQuestions = [
      "Let's narrow down the storage model.",
      "```hub-questions",
      JSON.stringify([
        {
          id: "storage",
          question: "Which file format should we use?",
          options: [
            { label: "JSON blob", reason: "Simple for code" },
            { label: "Markdown + YAML", reason: "Readable in git diffs", recommended: true }
          ]
        }
      ]),
      "```"
    ].join("\n");

    const parsedUnit = extractHubQuestions(
      '```hub-questions\n{"questions":[{"question":"Pick one?","options":["Option B","(Recommended) Option A"]}]}\n```'
    );
    expect(parsedUnit.cleanedText).toBe("");
    expect(parsedUnit.questions[0].options[0]).toEqual({ label: "Option A", recommended: true });

    const adapter = new ScriptedAdapter(
      "claude",
      "Claude",
      async () => ({ agent: "claude", text: rawWithQuestions }),
      async function* () {
        yield { type: "start", agent: "claude" };
        yield { type: "delta", agent: "claude", text: rawWithQuestions };
        yield { type: "done", agent: "claude" };
      }
    );
    const { req, db } = await createTestApp(adapter);

    const threadRes = await req("/api/threads", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", title: "Brainstorm" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    // 1. POST /api/chat extracts questions and strips block
    const chatRes = await req("/api/chat", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "brainstorm" })
    });
    const chatData = (await chatRes.json()) as {
      response: { text: string; questions?: Array<{ id: string; options: Array<{ label: string; recommended?: boolean }> }> };
    };
    expect(chatData.response.text).toBe("Let's narrow down the storage model.");
    expect(chatData.response.questions).toHaveLength(1);
    expect(chatData.response.questions?.[0].options[0].label).toBe("Markdown + YAML");
    expect(chatData.response.questions?.[0].options[0].recommended).toBe(true);

    // 2. POST /api/chat/stream emits questions in SSE done
    const streamRes = await req("/api/chat/stream", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "stream", observedQuestionId: db.listMessages(thread.id).at(-1)?.id })
    });
    const sseText = await streamRes.text();
    const doneFrame = sseText.split("\n\n").find((f) => f.startsWith("event: done"));
    expect(doneFrame).toContain('"questions":');
    expect(doneFrame).not.toContain("hub-questions");

    // 3. Grok reply also extracts hub-questions
    const packRes = await req("/api/agents/grok/pack", {
      method: "POST",
      body: JSON.stringify({
        workspaceId: "global",
        threadId: thread.id,
        persona: "grok-pm",
        prompt: "Critique options",
        createRequest: true
      })
    });
    const packData = (await packRes.json()) as {
      packedPrompt: string;
      request: { id: string };
    };
    expect(packData.packedPrompt).toContain("HUB INTERACTIVE QUESTIONS");

    const replyRes = await req("/api/agents/grok/reply", {
      method: "POST",
      body: JSON.stringify({
        id: packData.request.id,
        workspaceId: "global",
        threadId: thread.id,
        reply: rawWithQuestions
      })
    });
    const replyData = (await replyRes.json()) as {
      message: { id: string; content: string; metadata: { questions?: unknown[] } };
    };
    expect(replyData.message.content).toBe("Let's narrow down the storage model.");
    expect(replyData.message.metadata.questions).toHaveLength(1);

    // 4. POST /api/messages/:id/answers persists questionAnswers
    const ansRes = await req(`/api/messages/${replyData.message.id}/answers`, {
      method: "POST",
      body: JSON.stringify({ answers: { storage: "Markdown + YAML" } })
    });
    expect(ansRes.status).toBe(200);
    const ansData = (await ansRes.json()) as {
      message: { metadata: { questionAnswers?: Record<string, string> } };
    };
    expect(ansData.message.metadata.questionAnswers?.storage).toBe("Markdown + YAML");
  });

  it("persists CLI session IDs across turns, streams thinking/tool/contextUsage, and resets session", async () => {
    const seenRequests: Array<{ conversationId?: string; context?: string }> = [];
    const adapter = new ScriptedAdapter(
      "claude",
      "Claude",
      async (r) => {
        seenRequests.push({ conversationId: r.conversationId, context: r.context });
        return {
          agent: "claude",
          text: "Turn 1 done",
          conversationId: "cli-sess-99",
          contextUsage: { usedTokens: 12000, contextWindow: 1000000, outputTokens: 50, source: "claude" }
        };
      },
      async function* (r) {
        seenRequests.push({ conversationId: r.conversationId, context: r.context });
        yield { type: "start", agent: "claude", conversationId: "cli-sess-99" };
        yield { type: "thinking", agent: "claude", text: "Checking context first", conversationId: "cli-sess-99" };
        yield {
          type: "tool",
          agent: "claude",
          text: "Read",
          toolDetail: "src/App.tsx",
          conversationId: "cli-sess-99"
        };
        yield { type: "delta", agent: "claude", text: "Turn 2 done", conversationId: "cli-sess-99" };
        yield {
          type: "done",
          agent: "claude",
          text: "Turn 2 done",
          conversationId: "cli-sess-99",
          contextUsage: { usedTokens: 34000, contextWindow: 1000000, outputTokens: 120, source: "claude" }
        };
      }
    );
    const { req } = await createTestApp(adapter);

    const threadRes = await req("/api/threads", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", title: "Session continuity" })
    });
    const { thread } = (await threadRes.json()) as { thread: { id: string } };

    // Turn 1: starts fresh, saves cli-sess-99 and contextUsage onto thread
    const t1Res = await req("/api/chat", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "First" })
    });
    expect(t1Res.status).toBe(200);
    expect(seenRequests[0].conversationId).toBeUndefined();
    expect(seenRequests[0].context).toContain("GLOBAL RULES");

    // Turn 2 (stream): automatically passes saved conversationId and skips heavy brain bundle
    const t2Res = await req("/api/chat/stream", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "Second" })
    });
    const sseText = await t2Res.text();
    expect(seenRequests[1].conversationId).toBe("cli-sess-99");
    expect(seenRequests[1].context).not.toContain("GLOBAL RULES");
    expect(sseText).toContain("event: thinking");
    expect(sseText).toContain("event: tool");
    expect(sseText).toContain('"contextUsage":{"usedTokens":34000');

    const threadData = (await (await req(`/api/threads/${thread.id}`)).json()) as {
      thread: { agentSessions: Record<string, string>; contextUsage: { usedTokens: number } | null };
      messages: Array<{ metadata?: { activity?: Array<{ kind: string; title: string }> } | null }>;
    };
    expect(threadData.thread.agentSessions.claude).toBe("cli-sess-99");
    expect(threadData.thread.contextUsage?.usedTokens).toBe(34000);
    const lastMsg = threadData.messages[threadData.messages.length - 1];
    expect(lastMsg.metadata?.activity?.map((a) => a.kind)).toEqual(["thinking", "tool"]);

    // Reset session clears agentSessions.claude and contextUsage
    const resetRes = await req(`/api/threads/${thread.id}/reset-session`, {
      method: "POST",
      body: JSON.stringify({ agent: "claude" })
    });
    expect(resetRes.status).toBe(200);
    const resetData = (await resetRes.json()) as {
      thread: { agentSessions: Record<string, string>; contextUsage: unknown };
    };
    expect(resetData.thread.agentSessions.claude).toBeUndefined();
    expect(resetData.thread.contextUsage).toBeNull();
  });
});
