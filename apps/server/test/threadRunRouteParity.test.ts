import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentAdapter, AgentEvent, AgentRequest, AgentResponse } from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { TIDY_SENTINEL } from "../src/tidy/cleanPrompt.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

type Script = { text?: string; error?: string; hang?: boolean };

/** A stub engine: it replies with a scripted text, or holds the turn until it is cancelled. */
function engine(id: string, script: (req: AgentRequest) => Script = (req) => ({ text: `${id}:${req.prompt}` })) {
  const requests: AgentRequest[] = [];
  const adapter: AgentAdapter = {
    id, displayName: id, capabilities: ["code", "chat"], mode: "cli", stub: false,
    available: async () => true,
    async send(req: AgentRequest): Promise<AgentResponse> {
      requests.push(req);
      const s = script(req);
      return { agent: id, text: s.text ?? "", ...(s.error ? { error: s.error } : {}), conversationId: req.conversationId ?? `${id}-${requests.length}` };
    },
    async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
      requests.push(req);
      const s = script(req);
      yield { type: "start", agent: id };
      if (s.hang) {
        yield { type: "delta", agent: id, text: "Partial answer" };
        await new Promise<void>((resolve) => {
          if (req.signal?.aborted) resolve();
          req.signal?.addEventListener("abort", () => resolve());
        });
        yield { type: "error", agent: id, error: "aborted" };
        return;
      }
      if (s.error) {
        yield { type: "error", agent: id, error: s.error };
        return;
      }
      for (const piece of (s.text ?? "").match(/.{1,12}/gs) ?? []) yield { type: "delta", agent: id, text: piece };
      yield { type: "done", agent: id, text: s.text ?? "", conversationId: req.conversationId ?? `${id}-${requests.length}` };
    },
    handoff: async (from, payload) => ({ agent: id, text: `handoff(${from}->${id}):${payload.output}` })
  };
  return { adapter, requests };
}

async function start(options: (root: string) => Partial<AppServerDeps> = () => ({})) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "hub-a7-")));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  const hubDir = path.join(root, "hub");
  const brainDir = path.join(root, "brain");
  const projectsRoot = path.join(root, "projects");
  const repo = path.join(projectsRoot, "sample");
  for (const dir of [hubDir, brainDir, repo, path.join(root, "tidy-cwd")]) await fs.mkdir(dir, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" }
  }).trim();
  git("init", "-qb", "main");
  git("config", "user.name", "Parity Test");
  git("config", "user.email", "parity@example.test");
  await fs.writeFile(path.join(repo, "README.md"), "# Sample\n");
  await fs.writeFile(path.join(repo, ".gitignore"), ".hub/\n");
  git("add", ".");
  git("commit", "-qm", "Seed");
  const hub = createAppServer({
    adapters: [engine("claude").adapter, engine("antigravity").adapter],
    hubDir, brainDir, projectsRoot,
    personalGitName: "Parity Test", personalGitEmail: "parity@example.test",
    tidy: { cwd: path.join(root, "tidy-cwd") },
    ...options(root)
  });
  cleanups.push(async () => {
    await new Promise<void>((resolve) => hub.server.close(() => resolve()));
    await hub.cancelHistoryRecovery();
    hub.db.close();
  });
  await new Promise<void>((resolve) => hub.server.listen(0, "127.0.0.1", resolve));
  const address = hub.server.address();
  if (!address || typeof address === "string") throw new Error("Unexpected server address");

  const request = (route: string, init?: RequestInit) => fetch(`http://127.0.0.1:${address.port}/api/${route}`, init);
  const send = (method: string, route: string, body?: unknown) => request(route, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  });
  const read = async (res: Response) => {
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: keep the text.
    }
    return { status: res.status, type: res.headers.get("content-type")?.split(";")[0] ?? null, body };
  };
  const call = async (method: string, route: string, body?: unknown) => read(await send(method, route, body));
  const get = (route: string) => call("GET", route);
  const post = (route: string, body: unknown = {}) => call("POST", route, body);
  /** SSE frames in order, without heartbeats; `id` is kept so replay cursors stay visible. */
  const frames = (text: string) => text.split("\n\n").flatMap((block) => {
    const event = /^event: (.+)$/m.exec(block)?.[1];
    if (!event || event === "ping") return [];
    const id = /^id: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.*)$/m.exec(block)?.[1] ?? "";
    let parsed: unknown = data;
    try {
      parsed = JSON.parse(data);
    } catch {
      // Keep raw data.
    }
    return [{ event, ...(id ? { id } : {}), data: parsed }];
  });
  const stream = async (route: string, body: unknown) => {
    const res = await send("POST", route, body);
    return { status: res.status, type: res.headers.get("content-type")?.split(";")[0] ?? null, frames: frames(await res.text()) };
  };
  const ids = new Map<string, string>();
  const idOf = (value: string) => {
    if (!ids.has(value)) ids.set(value, `<id${ids.size + 1}>`);
    return ids.get(value)!;
  };
  // Keep field names and values while normalizing machine paths, clocks and opaque IDs.
  const snapshot = (body: unknown): unknown => JSON.parse(JSON.stringify(body, (key, value: unknown) => {
    if (typeof value === "number" && /(?:At|Ms|ms|Time|Since|elapsed|duration|startedAt|resetsAt)$/i.test(key)) return "<n>";
    // Briefs carry the temporary folder's path, whose length differs between machines.
    if (typeof value === "number" && key === "estimatedTokens") return "<tokens>";
    if (typeof value !== "string") return value;
    if (/^(?:sha|mergeSha|baseSha|head)$/.test(key) && /^[0-9a-f]{7,64}$/.test(value)) return "<hash>";
    return value.replaceAll(root, "<tmp>")
      .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z\b/g, "<time>")
      .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, (m) => idOf(m))
      .replace(/\b[0-9a-f]{40,64}\b/g, "<hash>");
  }));
  return { ...hub, root, repo, git, request, send, call, get, post, stream, frames, snapshot };
}

const IN_SCOPE = /^\/api\/(?:threads|chat|runs|messages|btw|plan|route|agents|usage|prompt|handoff)(?:\/|$)/;

describe("thread, run, Tidy and handoff route parity with the inline handlers (ADR 0070 A7)", () => {
  it("keeps each route between the same neighboring registrations", async () => {
    const { app } = await start();
    const routes = app.routes.filter((r) => r.method !== "ALL" || IN_SCOPE.test(r.path));
    expect(routes.flatMap((r, i) =>
      [routes[i - 1], r, routes[i + 1]].some((neighbor) => neighbor && IN_SCOPE.test(neighbor.path))
        ? [`${r.method} ${r.path}`]
        : []
    )).toMatchSnapshot();
  });

  it("creates, reads, edits and deletes a thread with the same bodies and refusals", async () => {
    const s = await start();
    const created = await s.post("threads", { workspaceId: "global", title: "Parity thread", agent: "claude" });
    const id = (created.body as { thread: { id: string } }).thread.id;
    const auto = s.db.createThread({ workspaceId: "global", title: "A1 · Day", activeAgent: "claude", autoRunId: "a1-20260101-abcdef" });
    const results = {
      createdMissing: await s.post("threads", { workspaceId: "nope" }),
      created,
      list: await s.get("threads"),
      one: await s.get(`threads/${id}`),
      unknown: await s.get("threads/nope"),
      state: await s.get(`threads/${id}/state`),
      run: await s.get(`threads/${id}/run`),
      baton: await s.get(`threads/${id}/baton`),
      batonBad: await s.call("PATCH", `threads/${id}/baton`, { turnBudget: "lots" }),
      batonSet: await s.call("PATCH", `threads/${id}/baton`, { turnBudget: 3 }),
      batonStop: await s.post(`threads/${id}/baton/stop`),
      rename: await s.call("PATCH", `threads/${id}`, { title: "Renamed" }),
      renameBad: await s.call("PATCH", `threads/${id}`, { title: 7 }),
      status: await s.post(`threads/${id}/status`, { status: "done" }),
      statusBad: await s.post(`threads/${id}/status`, { status: "whatever" }),
      reviewed: await s.post(`threads/${id}/reviewed`),
      quotaWall: await s.get(`threads/${id}/quota-wall/nope`),
      quotaWait: await s.post(`threads/${id}/quota-wall/nope/wait`),
      quotaWaitDrop: await s.call("DELETE", `threads/${id}/quota-wall/nope/wait`),
      followUps: await s.post(`threads/${id}/follow-ups`, { prompt: "later" }),
      followUpTakeBack: await s.post(`threads/${id}/follow-ups/nope/take-back`),
      followUpDelete: await s.call("DELETE", `threads/${id}/follow-ups/nope`),
      distill: await s.post(`threads/${id}/distill`),
      sayBack: await s.get(`threads/${id}/say-back`),
      sayBackAction: await s.post(`threads/${id}/say-back/nope`),
      retro: await s.get(`threads/${id}/retro`),
      answers: await s.post("messages/nope/answers", { answers: {} }),
      resetSession: await s.post(`threads/${id}/reset-session`),
      resetAuto: await s.post(`threads/${auto.id}/reset-session`),
      compact: await s.post(`threads/${id}/compact`),
      switchBad: await s.post(`threads/${id}/switch-capacity`, {}),
      switchUnknown: await s.post("threads/nope/switch-capacity", { agent: "claude" }),
      deleteAuto: await s.call("DELETE", `threads/${auto.id}`),
      delete: await s.call("DELETE", `threads/${id}`),
      deleteAgain: await s.call("DELETE", `threads/${id}`)
    };
    expect(s.snapshot(results)).toMatchSnapshot();
  });

  it("answers routing, planning, side questions, Grok agents and usage the same way", async () => {
    const s = await start();
    const results = {
      routeMissing: await s.post("route", {}),
      route: await s.post("route", { prompt: "Fix the failing build in the server" }),
      planMissing: await s.post("plan", {}),
      plan: await s.post("plan", { steps: [{ agent: "claude", prompt: "Outline it" }, { agent: "antigravity", prompt: "Check it" }] }),
      btwMissing: await s.post("btw", {}),
      btwBadPreset: await s.post("btw", { question: "why?", preset: "nope" }),
      btw: await s.post("btw", { question: "What is a ratchet?" }),
      personas: await s.get("agents/grok/personas"),
      pending: await s.get("agents/grok/pending"),
      packMissing: await s.post("agents/grok/pack", {}),
      poll: await s.post("agents/grok/poll"),
      replyMissing: await s.post("agents/grok/reply", {}),
      usage: await s.get("usage"),
      usageBackground: await s.get("usage/background")
    };
    expect(s.snapshot(results)).toMatchSnapshot();
  });

  it("runs a chat turn and streams one with the same bodies, frames and refusals", async () => {
    const s = await start();
    const thread = s.db.createThread({ workspaceId: "global", title: "Chat parity", activeAgent: "claude", mode: "ask" });
    const auto = s.db.createThread({ workspaceId: "global", title: "A1 · Day", activeAgent: "claude", autoRunId: "a1-20260101-abcdef" });
    const results = {
      chatMissing: await s.post("chat", {}),
      chatUnknownThread: await s.post("chat", { threadId: "nope", prompt: "hi" }),
      chatAuto: await s.post("chat", { threadId: auto.id, prompt: "hi" }),
      chatUnknownAgent: await s.post("chat", { threadId: thread.id, prompt: "hi", agent: "nobody" }),
      chat: await s.post("chat", { threadId: thread.id, prompt: "Hello there", agent: "claude" }),
      streamMissing: await s.stream("chat/stream", {}),
      streamAuto: await s.stream("chat/stream", { threadId: auto.id, prompt: "hi" }),
      stream: await s.stream("chat/stream", { threadId: thread.id, prompt: "Stream a longer reply please", agent: "claude" }),
      messages: s.db.listMessages(thread.id).map((m) => ({ role: m.role, agent: m.agent, content: m.content }))
    };
    expect(s.snapshot(results)).toMatchSnapshot();
  });

  it("cancels a running turn and replays its events from a cursor", async () => {
    const hang = engine("claude", () => ({ hang: true }));
    const s = await start(() => ({ adapters: [hang.adapter] }));
    const thread = s.db.createThread({ workspaceId: "global", title: "Cancel parity", activeAgent: "claude", mode: "ask" });
    const res = await s.send("POST", "chat/stream", { threadId: thread.id, prompt: "hang", agent: "claude" });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let seen = "";
    while (!seen.includes("Partial answer")) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += decoder.decode(value, { stream: true });
    }
    const runId = /"runId":"([^"]+)"/.exec(seen)![1]!;
    const running = await s.get(`runs/${runId}`);
    const active = await s.get("runs/active");
    const cancel = await s.post(`runs/${runId}/cancel`);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += decoder.decode(value, { stream: true });
    }
    const replay = await s.request(`runs/${runId}/stream?after=2`);
    const results = {
      live: s.frames(seen),
      running,
      active: { status: active.status, runIds: (active.body as { runs: Array<{ id: string }> }).runs.map((r) => r.id) },
      cancel,
      cancelAgain: await s.post(`runs/${runId}/cancel`),
      after: await s.get(`runs/${runId}`),
      replay: { status: replay.status, frames: s.frames(await replay.text()) },
      unknown: await s.get("runs/nope"),
      unknownStream: await s.get("runs/nope/stream"),
      reply: s.db.listMessages(thread.id).at(-1)
    };
    expect(s.snapshot(results)).toMatchSnapshot();
  });

  it("streams Tidy up and records its outcome with the same frames and refusals", async () => {
    const reply = `Make the stream calm.\n${TIDY_SENTINEL}\n{"kind":"plan","ambition":"solid","refs":[],"questions":[]}`;
    const claude = engine("claude", () => ({ text: reply }));
    const s = await start(() => ({ adapters: [claude.adapter] }));
    const tidy = await s.stream("prompt/tidy/stream", { text: "um make the stream calm" });
    const done = tidy.frames.find((f) => f.event === "done")!.data as { runId: string };
    const results = {
      empty: await s.post("prompt/tidy/stream", { text: "  " }),
      tooLong: await s.post("prompt/tidy/stream", { text: "x".repeat(60_001) }),
      badMode: await s.post("prompt/tidy/stream", { text: "x", mode: "rewrite" }),
      tidy,
      outcomeBad: await s.post(`prompt/tidy/runs/${done.runId}/outcome`, { outcome: "shrug" }),
      outcomeUnknown: await s.post("prompt/tidy/runs/nope/outcome", { outcome: "undone" }),
      outcome: await s.post(`prompt/tidy/runs/${done.runId}/outcome`, { outcome: "sent_as_is" }),
      outcomeAgain: await s.post(`prompt/tidy/runs/${done.runId}/outcome`, { outcome: "undone" }),
      week: await s.get("prompt/tidy/week")
    };
    expect(s.snapshot(results)).toMatchSnapshot();
  });

  it("hands off, previews and shows a sent brief with the same bodies and protection", async () => {
    const s = await start();
    const ws = s.db.upsertWorkspace({ id: "sample", kind: "repo", name: "Sample", path: s.repo });
    const thread = s.db.createThread({ workspaceId: ws.id, title: "Handoff parity", activeAgent: "claude" });
    const auto = s.db.createThread({ workspaceId: ws.id, title: "A1 · Day", activeAgent: "claude", autoRunId: "a1-20260101-abcdef" });
    await s.post("chat", { threadId: thread.id, agent: "claude", prompt: "Implement the first step" });
    const switched = await s.post("chat", { threadId: thread.id, agent: "antigravity", prompt: "Continue the work" });
    const results = {
      handoffMissing: await s.post("handoff", {}),
      handoffUnknownThread: await s.post("handoff", { from: "claude", to: "antigravity", output: "x", threadId: "nope" }),
      handoffAuto: await s.post("handoff", { from: "claude", to: "antigravity", output: "x", threadId: auto.id }),
      handoffUnknownAgent: await s.post("handoff", { from: "claude", to: "nobody", output: "x" }),
      handoff: await s.post("handoff", { from: "claude", to: "antigravity", output: "Draft ready", instruction: "Review it" }),
      switchedSeam: (switched.body as { handoff?: unknown }).handoff ?? null,
      previewBad: await s.get(`threads/${thread.id}/handoff-preview?to=nobody`),
      previewUnknown: await s.get("threads/nope/handoff-preview?to=claude"),
      previewAuto: await s.get(`threads/${auto.id}/handoff-preview?to=claude`),
      preview: await s.get(`threads/${thread.id}/handoff-preview?to=claude&intent=critique`),
      brief: await s.get(`threads/${thread.id}/handoffs/2`),
      briefMissing: await s.get(`threads/${thread.id}/handoffs/9`),
      briefBad: await s.get(`threads/${thread.id}/handoffs/x`),
      briefUnknown: await s.get("threads/nope/handoffs/1")
    };
    expect(s.snapshot(results)).toMatchSnapshot();
  });
});
