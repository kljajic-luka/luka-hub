import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  classifyUsageSignal,
  GrokBotAdapter,
  RepoHubStore,
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload,
  type MessageAttachmentReceipt
} from "@luka-ai-hub/core";
import { afterEach, expect } from "vitest";
import { createAppServer, type AppServerDeps } from "../../src/server.js";
import { PersonalToolsMonitor } from "../../src/tools.js";

/** A hub on a real temporary SQLite file, with scripted engines and the attachment routes on. */
export class MockAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly stub = false;
  readonly requests: AgentRequest[] = [];
  /** Set to hold a turn open until the test lets it go. */
  gate: Promise<void> | null = null;
  /** The next turn ends with this error instead of an answer. */
  fails: string | null = null;
  /** Runs when that error comes. */
  onFail: (() => void) | null = null;
  /** The next answers, in order; then the usual one. */
  readonly replies: string[] = [];
  /** Answers with a session to resume, as a CLI does. */
  session: string | null = null;
  constructor(
    readonly id: string,
    readonly displayName: string
  ) {}
  async available(): Promise<boolean> {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    this.requests.push(req);
    await this.gate;
    return { agent: this.id, text: `${this.id} read it` };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    this.requests.push(req);
    yield { type: "start", agent: this.id };
    await this.gate;
    if (req.signal?.aborted) return;
    if (this.fails) {
      const error = this.fails;
      this.fails = null;
      this.onFail?.();
      yield { type: "error", agent: this.id, error, usage: classifyUsageSignal({ agentId: this.id, error }) };
      return;
    }
    const text = this.replies.shift() ?? `${this.id} read it`;
    yield { type: "message", agent: this.id, text };
    yield { type: "done", agent: this.id, text, ...(this.session ? { conversationId: this.session } : {}) };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}):${payload.output}` };
  }
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

export async function startServer(opts: Partial<AppServerDeps> & { rootDir?: string } = {}) {
  const ownsRoot = !opts.rootDir;
  const rootDir = opts.rootDir ?? (await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-send-")));
  const dirs = ["hub", "brain", "projects", "projects/repo-1", "projects/repo-2"].map((d) => path.join(rootDir, d));
  await Promise.all(dirs.map((d) => fs.mkdir(d, { recursive: true })));
  const [hubDir, brainDir, projectsRoot, repo1, repo2] = dirs as [string, string, string, string, string];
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
  const codex = new MockAdapter("codex", "Codex");
  const antigravity = new MockAdapter("antigravity", "Antigravity");
  const { server, db, resumeAfterReset } = createAppServer({
    adapters: [claude, codex, antigravity, grok],
    contextStore: store,
    grokBotAdapter: grok,
    toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
    hubDir,
    brainDir,
    projectsRoot,
    dbPath: path.join(rootDir, "hub.sqlite"),
    attachmentsEnabled: true,
    ...opts,
    // The same on every system: a test that wants pictures read brings a reader.
    attachmentsStorage: { imageTools: null, ...opts.attachmentsStorage }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Unexpected address");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  let closed = false;
  const stop = async () => {
    if (closed) return;
    closed = true;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    raw.close();
    db.close();
  };
  cleanups.push(async () => {
    await stop();
    // The server tidies its attachments folder in the background from the start: a short test can end first.
    if (ownsRoot) await fs.rm(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const ws1 = db.upsertWorkspace({ id: "ws_1", name: "One", path: repo1, kind: "repo", defaultAgent: "claude" });
  const ws2 = db.upsertWorkspace({ id: "ws_2", name: "Two", path: repo2, kind: "repo", defaultAgent: "claude" });
  const thread = (title: string, workspaceId = ws1.id) =>
    db.listThreads(workspaceId).find((t) => t.title === title) ??
    db.createThread({ workspaceId, title, activeAgent: "claude" });

  const request = (url: string, body: unknown, method = "POST") =>
    fetch(`${baseUrl}${url}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
  const upload = async (
    filename: string,
    content: string | Buffer,
    o: { workspaceId?: string; threadId?: string | null; mimeType?: string } = {}
  ) => {
    const bytes = Buffer.from(content as string);
    const scope = {
      workspaceId: o.workspaceId ?? ws1.id,
      ...(o.threadId === null ? {} : { threadId: o.threadId ?? thread("T1").id })
    };
    const init = await request("/api/attachments/uploads", {
      ...scope,
      filename,
      mimeType: o.mimeType ?? "text/plain",
      expectedBytes: bytes.length,
      expectedSha256: createHash("sha256").update(bytes).digest("hex")
    });
    expect(init.status).toBe(201);
    const { upload: up } = (await init.json()) as { upload: { id: string } };
    const put = await fetch(
      `${baseUrl}/api/attachments/uploads/${up.id}/chunks?${new URLSearchParams(scope as Record<string, string>)}`,
      { method: "PUT", headers: { "x-upload-offset": "0" }, body: bytes }
    );
    expect(put.status).toBe(200);
    const done = await request(`/api/attachments/uploads/${up.id}/complete`, scope);
    const { attachment } = (await done.json()) as { attachment: { id: string; status: string } };
    return attachment;
  };
  const raw = new DatabaseSync(path.join(rootDir, "hub.sqlite"));
  const refs = (attachmentId: string) =>
    (
      raw
        .prepare(`SELECT ref_kind, ref_id FROM attachment_refs WHERE attachment_id = ? ORDER BY ref_kind`)
        .all(attachmentId) as Array<{ ref_kind: string; ref_id: string }>
    ).map((r) => r.ref_kind);
  /** A finished streamed turn, as text. */
  const stream = async (body: Record<string, unknown>) => {
    const res = await request("/api/chat/stream", { workspaceId: ws1.id, threadId: thread("T1").id, ...body });
    return { status: res.status, text: await res.text() };
  };
  const userMessages = (threadId = thread("T1").id) => db.listMessages(threadId).filter((m) => m.role === "user");
  /** The hourly cleanup, as it would run `hours` from now. */
  const cleanupAfter = (hours: number) =>
    db.openAttachmentStorage(path.join(hubDir, ".hub", "attachments")).cleanupExpired(Date.now() + hours * 3_600_000);
  const exists = (attachmentId: string) =>
    raw.prepare(`SELECT 1 FROM attachment_blobs WHERE id = ?`).get(attachmentId) !== undefined;
  return {
    hubDir, resumeAfterReset, cleanupAfter, exists,
    rootDir, repo1, baseUrl, db, raw, claude, codex, antigravity, webhooks, ws1, ws2, t1: thread("T1"), t2: thread("T2"),
    foreign: thread("F", ws2.id), request, upload, refs, stream, userMessages, stop
  };
}

export async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting");
}

export function sseEvents(text: string): Array<{ event: string; data: Record<string, unknown> }> {
  return text
    .split("\n\n")
    .map((chunk) => ({
      event: /^event: (.*)$/m.exec(chunk)?.[1] ?? "",
      data: JSON.parse(/^data: (.*)$/m.exec(chunk)?.[1] ?? "null") as Record<string, unknown>
    }))
    .filter((e) => e.event && e.event !== "ping");
}

export const receiptsOf = (message: { metadata?: Record<string, unknown> | null }) =>
  (message.metadata?.attachments ?? []) as MessageAttachmentReceipt[];
