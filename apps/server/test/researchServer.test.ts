import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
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
import type { WebhookFetch } from "../src/research/drop.js";
import { createAppServer } from "../src/server.js";
import { PersonalToolsMonitor } from "../src/tools.js";

/** The research hook in a real chat turn (ADR 0044, slice 1): no network, no real webhook. */

class ScriptedAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly stub = false;
  constructor(
    readonly id: string,
    readonly displayName: string,
    private readonly reply: () => string
  ) {}
  async available() {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    return { agent: this.id, text: `${this.id}:${req.prompt}` };
  }
  async *stream(): AsyncIterable<AgentEvent> {
    const text = this.reply();
    yield { type: "start", agent: this.id };
    yield { type: "message", agent: this.id, text };
    yield { type: "done", agent: this.id, text };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}):${payload.output}` };
  }
}

const BLOCK = [
  "Sending it now.",
  "",
  "````hub-research",
  '{ "title": "Premium motion feel: what makes a hybrid app feel native in 2026", "area": "ux", "topic": "premium-motion-feel", "depth": "max", "parent": null }',
  "---",
  "Research what makes scrolling and springs in a hybrid app feel native on iOS in 2026.",
  "````"
].join("\n");

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
});

async function waitFor<T>(fn: () => T | undefined | null | false, ms = 2_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("research from a chat turn", () => {
  it("a reply that ends with a hub-research block wakes the Gemini Grok Bot", async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-research-server-"));
    const hubDir = path.join(rootDir, "hub");
    await fs.mkdir(hubDir, { recursive: true });
    const store = new RepoHubStore(hubDir);
    await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });

    const githubCalls: string[] = [];
    const puts = new Map<string, string>();
    const dropFetch: GrokDropFetchLike = async (url, init) => {
      const method = init?.method ?? "GET";
      const { pathname } = new URL(url);
      githubCalls.push(`${method} ${pathname}`);
      if (method === "PUT") {
        const body = JSON.parse(init?.body ?? "{}") as { content: string };
        puts.set(pathname, Buffer.from(body.content, "base64").toString("utf8"));
        return { status: 201, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" };
      }
      return { status: 404, headers: { get: () => null }, json: async () => ({ message: "Not Found" }), text: async () => "" };
    };
    const hooks: Array<Record<string, unknown>> = [];
    const webhook: WebhookFetch = async (_url, init) => {
      hooks.push(JSON.parse(init.body) as Record<string, unknown>);
      return { ok: true, status: 202, statusText: "Accepted" };
    };

    const { server, db, researchService } = createAppServer({
      adapters: [new ScriptedAdapter("claude", "Claude Code", () => BLOCK), new ScriptedAdapter("antigravity", "Antigravity", () => "ok")],
      contextStore: store,
      toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
      hubDir,
      brainDir: path.join(rootDir, "brain"),
      projectsRoot: path.join(rootDir, "projects"),
      grokDrop: { repo: "kljajic-luka/hub-drop", token: "github_pat_fake", replies: false, fetch: dropFetch },
      research: { webhookUrl: "https://example.invalid/grok-gemini", fetch: webhook, buildBrief: async () => "" }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    cleanups.push(async () => {
      researchService?.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      await fs.rm(rootDir, { recursive: true, force: true });
    });

    const post = (url: string, body: unknown) =>
      fetch(`${baseUrl}${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const created = await post("/api/threads", { workspaceId: "global", title: "Motion research" });
    const { thread } = (await created.json()) as { thread: { id: string } };
    const res = await post("/api/chat/stream", { threadId: thread.id, agent: "claude", prompt: "Looks good, send it (max)" });
    await res.text();

    const run = await waitFor(() => db.researchRuns.listForThread(thread.id)[0]);
    expect(run).toMatchObject({ status: "sent", depth: "max", sentBy: "claude", area: "ux" });
    expect(puts.get(`/repos/kljajic-luka/hub-drop/contents/research/${run.id}/request.md`)).toContain("depth: max");
    expect(hooks).toEqual([expect.objectContaining({ kind: "research-start", request_id: run.id })]);
    expect(githubCalls.some((c) => c.includes("/replies"))).toBe(false);

    const notice = await waitFor(() => db.listMessages(thread.id).find((m) => m.metadata?.researchRun === run.id));
    expect(notice.content).toContain("Deep Research sent to the Gemini Grok Bot");

    const listed = (await (await fetch(`${baseUrl}/api/research/runs?threadId=${thread.id}`)).json()) as { enabled: boolean; runs: unknown[] };
    expect(listed).toMatchObject({ enabled: true, runs: [{ id: run.id }] });
  });
});
