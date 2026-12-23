import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { GrokBotAdapter, type AgentAdapter, type AgentEvent, type AgentRequest, type AgentResponse } from "@luka-ai-hub/core";
import { readImageHeader } from "../../src/attachments/imageHeader.js";
import type { ImageTools } from "../../src/attachments/images.js";
import type { RunOutputRecord } from "../../src/db.js";
import type { StillTools } from "../../src/runFiles/stillTools.js";
import { createAppServer } from "../../src/server.js";

export type LiveOutput = RunOutputRecord & { state?: "making" | "ready"; started?: number };

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), data.length + 8);
  return out;
};

/** A whole PNG whose pixels depend on `seed`, so two of them never have the same bytes. */
export function png(seed: number, width = 200, height = 150): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 2;
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height);
  for (let i = 0; i < raw.length; i += 1) raw[i] = i % row === 0 ? 0 : (i * 7919 * (seed + 1)) >> 7;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))
  ]);
}

/**
 * As forgiving as ImageIO, which fills whatever is missing with gray and says the picture is
 * fine (measured 2026-12-22). A check that only asks the system's reader fails with this one.
 */
export const forgivingTools: ImageTools = {
  names: { ocr: "none", decode: "fake" },
  async prepare(file) {
    const header = readImageHeader(await fs.readFile(file));
    if (!header) return { ok: false, reason: "malformed" };
    return { ok: true, width: header.width, height: header.height, animated: false, copy: { mime: "image/png", data: "" }, thumb: "" };
  },
  readText: () => Promise.resolve({ ok: false, reason: "not_here" }),
  wake: () => Promise.resolve()
};

/** `say` sets the reply, and `context` is what the agent was told. */
type Work = (dir: string, step: { tool: (detail?: string) => void; say: (text: string) => void; context: string; request: AgentRequest }) => Promise<void>;

/** Claude, whose turn is what a test writes into the run's folder. */
class WritingAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly id = "claude";
  readonly displayName = "Claude";
  readonly stub = false;
  work: Work = () => Promise.resolve();

  available = () => Promise.resolve(true);
  send = (): Promise<AgentResponse> => Promise.resolve({ agent: this.id, text: "" });
  handoff = (): Promise<AgentResponse> => Promise.resolve({ agent: this.id, text: "" });

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    const dir = /save them inside:\s*(.+)/.exec(req.context ?? "")![1]!.trim();
    const stopped = new Promise<void>((resolve) => req.signal?.addEventListener("abort", () => resolve()));
    const tools: AgentEvent[] = [];
    let text = "Saved";
    const work = this.work(dir, { context: req.context!, request: req, say: (words) => (text = words), tool: (toolDetail) => tools.push({ type: "tool", agent: this.id, text: "Write", toolStatus: toolDetail ? "running" : "done", ...(toolDetail ? { toolDetail } : {}) }) });
    let ended = false;
    const end = Promise.race([work, stopped]).finally(() => (ended = true));
    end.catch(() => undefined);
    while (!ended) {
      while (tools.length) yield tools.shift()!;
      await Promise.race([end.catch(() => undefined), new Promise((r) => setTimeout(r, 20))]);
    }
    await end;
    yield { type: "done", agent: this.id, text };
  }
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function filesHub(opts: { filesInReply?: boolean; imageTools?: ImageTools | null; stillTools?: StillTools | null; claude?: { cliVersion: string; model: string } } = {}) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-files-run-"));
  const hubDir = path.join(rootDir, "hub");
  const outside = path.join(rootDir, "outside");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  const adapter = new WritingAdapter();
  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { app, db } = createAppServer({
    adapters: [adapter, grok], grokBotAdapter: grok, hubDir, brainDir: path.join(rootDir, "brain"),
    projectsRoot: path.join(rootDir, "projects"), extraAllowedRoots: [hubDir], getRemoteAddress: () => "127.0.0.1",
    filesInReply: opts.filesInReply ?? true,
    stillTools: opts.stillTools ?? null,
    ...(opts.claude ? { resolveAttachmentIdentities: () => ({ claude: opts.claude! }) } : {}),
    attachmentsStorage: { imageTools: opts.imageTools === undefined ? forgivingTools : opts.imageTools }
  });
  const req = (pathname: string, init?: RequestInit) =>
    app.fetch(new Request(`http://127.0.0.1:3001${pathname}`, {
      ...init, headers: { host: "127.0.0.1:3001", ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers }
    }));
  const json = async <T>(pathname: string) => (await (await req(pathname)).json()) as T;
  const thread = db.createThread({ workspaceId: "global", title: "Files", activeAgent: "claude", mode: "ask" });
  type ThreadView = {
    activeRun?: { id: string; state: { outputs?: LiveOutput[]; outputTotals?: { saved: number; found: number } } };
    messages: Array<{ id: string; metadata: { outputs?: LiveOutput[]; outputTotals?: { saved: number; found: number } } | null }>;
  };
  const view = () => json<ThreadView>(`/api/threads/${thread.id}`);

  const content = (output: Pick<RunOutputRecord, "id" | "version">, version = output.version, init?: RequestInit) =>
    req(`/api/outputs/${output.id}/content${version ? `?v=${version}` : ""}`, init);
  const bytes = async (...args: Parameters<typeof content>) => Buffer.from(await (await content(...args)).arrayBuffer());

  /** Starts a turn whose files are what `work` writes. */
  const start = async (work: Work, message: Record<string, unknown> = {}) => {
    adapter.work = work;
    const stream = await req("/api/chat/stream", {
      method: "POST", body: JSON.stringify({ workspaceId: "global", threadId: thread.id, agent: "claude", prompt: "Make files", ...message })
    });
    const frames = stream.text();
    const live = async () => (await view()).activeRun?.state.outputs ?? [];
    return {
      live,
      find: async (relPath: string) => (await live()).find((o) => o.relPath === relPath),
      cancel: async () => void (await req(`/api/runs/${(await view()).activeRun!.id}/cancel`, { method: "POST" })),
      /** Every `outputs` and `done` event of the finished run, and what its message kept. */
      end: async () => {
        const events = (await frames).split("\n\n").flatMap((frame) => {
          const event = /^event: (outputs|done)$/m.exec(frame)?.[1];
          return event ? [{ event, data: JSON.parse(/^data: (.*)$/m.exec(frame)![1]!) as { outputs?: LiveOutput[] } }] : [];
        });
        return { events, message: (await view()).messages.at(-1)! };
      }
    };
  };
  const close = async () => {
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  };
  return { db, hubDir, outside, req, json, view, content, bytes, start, close, thread };
}
