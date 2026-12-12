import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentAdapter, AgentEvent, AgentRequest, AgentResponse } from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { BrainCaptureService, shouldStartAsBrainstorm } from "../src/brainCapture.js";
import { HubDatabase } from "../src/db.js";
import { LlamaServerModel, LocalComputeLock, type LocalChatModel, type LocalChatRequest } from "../src/localModel.js";
import { createAppServer } from "../src/server.js";
import type { SayBackCard } from "../src/walkCaptureStore.js";

class EchoAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  constructor(
    readonly id: string,
    readonly displayName: string
  ) {}
  get stub(): boolean {
    return false;
  }
  async available(): Promise<boolean> {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    return { agent: this.id, text: `ok: ${req.prompt.slice(0, 20)}` };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id };
    yield { type: "done", agent: this.id, text: `ok: ${req.prompt.slice(0, 20)}` };
  }
}

/** Answers like Qwen does, with quotes taken from the walk it was shown. */
class FakeModel implements LocalChatModel {
  readonly requests: LocalChatRequest[] = [];
  constructor(private readonly answer: (user: string) => string) {}
  status() {
    return { available: true, running: false, model: "fake.gguf" };
  }
  async chat(req: LocalChatRequest): Promise<string> {
    this.requests.push(req);
    return this.answer(req.user);
  }
  close(): void {}
}

const SPOKEN =
  "Here's the rule. I never pay for an API when my own subscription can do the job. " +
  "We decided to drop the A2 account this week. I wonder whether the Grok Bot could run research on its own computer.";

function walkAnswer(): string {
  return JSON.stringify({
    candidates: [
      { type: "principle", stance: "confirmed", title: "Subscriptions over paid APIs", statement: "I use my subscriptions, not paid APIs.", quote: "I never pay for an API when my own subscription can do the job", turn: "T1", confidence: 0.92, sensitive: false },
      { type: "decision", stance: "confirmed", title: "Drop the A2 account", statement: "We drop A2.", quote: "We decided to drop the A2 account this week", turn: "T1", confidence: 0.9, sensitive: false },
      { type: "goal", stance: "exploring", title: "Grok Bot runs research", statement: "Maybe the Grok Bot runs research.", quote: "whether the Grok Bot could run research on its own computer", turn: "T1", confidence: 0.8, sensitive: false },
      { type: "principle", stance: "confirmed", title: "Invented", statement: "Never said.", quote: "dashboards with twelve widgets are premium", turn: "T1", confidence: 0.9, sensitive: false }
    ]
  });
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: os.tmpdir() } }).trim();
}

async function tempBrainRepo(root: string): Promise<string> {
  const brainDir = path.join(root, "luka-brain");
  await fs.mkdir(brainDir, { recursive: true });
  git(brainDir, "init", "-q", "-b", "main");
  git(brainDir, "config", "user.name", "Test Owner");
  git(brainDir, "config", "user.email", "owner@example.com");
  await fs.writeFile(path.join(brainDir, "core.md"), "# Core\n\nCalm speed.\n");
  await fs.writeFile(path.join(brainDir, ".gitignore"), "generated/\nprivate/*\n");
  git(brainDir, "add", "-A");
  git(brainDir, "commit", "-q", "-m", "seed");
  return brainDir;
}

async function hub(opts: { fileProvisional?: boolean; model?: LocalChatModel } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "luka-saybk-"));
  const hubDir = path.join(root, "hub");
  const projectsRoot = path.join(root, "projects");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });
  const brainDir = await tempBrainRepo(root);
  const model = opts.model ?? new FakeModel(walkAnswer);
  const { app, db } = createAppServer({
    adapters: [new EchoAdapter("claude", "Claude Code"), new EchoAdapter("antigravity", "Antigravity")],
    hubDir,
    brainDir,
    projectsRoot,
    extraAllowedRoots: [hubDir],
    brainCapture: { model, modelName: "fake", fileProvisional: opts.fileProvisional },
    getRemoteAddress: () => "127.0.0.1"
  });
  cleanups.push(async () => {
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const req = (pathname: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("host", "127.0.0.1:3001");
    if (init?.body) headers.set("content-type", "application/json");
    return app.fetch(new Request(`http://127.0.0.1:3001${pathname}`, { ...init, headers }));
  };
  const post = (pathname: string, body: unknown) => req(pathname, { method: "POST", body: JSON.stringify(body) });
  const newThread = async () =>
    ((await (await post("/api/threads", { workspaceId: "global", title: "Walk", mode: "ask" })).json()) as { thread: { id: string } }).thread.id;
  const send = async (threadId: string, prompt: string, provenance?: string) => {
    const res = await post("/api/chat/stream", { threadId, prompt, agent: "claude", explicitTarget: true, ...(provenance ? { provenance } : {}) });
    expect(res.status).toBe(200);
    await res.text();
  };
  const thread = async (id: string) =>
    (await (await req(`/api/threads/${id}`)).json()) as {
      thread: { threadKind: string };
      messages: Array<{ role: string; provenance: string | null }>;
    };
  const sayBack = async (id: string): Promise<SayBackCard> => {
    const started = await post(`/api/threads/${id}/say-back`, {});
    expect(started.status).toBe(202);
    for (let i = 0; i < 100; i++) {
      const { card } = (await (await req(`/api/threads/${id}/say-back`)).json()) as { card: SayBackCard };
      if (card.status !== "running") return card;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("Say-Back never finished");
  };
  return { db, brainDir, req, post, newThread, send, thread, sayBack, model };
}

describe("brainstorm threads and turn provenance", () => {
  it("stores provenance on user turns and turns a dictated first turn into a brainstorm", async () => {
    const h = await hub();
    const walk = await h.newThread();
    await h.send(walk, SPOKEN, "owner_voice");
    await h.send(walk, "And one typed follow-up.", "owner_text");
    const got = await h.thread(walk);
    expect(got.thread.threadKind).toBe("brainstorm");
    expect(got.messages.map((m) => [m.role, m.provenance])).toEqual([
      ["user", "owner_voice"],
      ["assistant", null],
      ["user", "owner_text"],
      ["assistant", null]
    ]);

    const typed = await h.newThread();
    await h.send(typed, "Typed first turn.", "owner_text");
    await h.send(typed, "Then dictated.", "owner_voice");
    expect((await h.thread(typed)).thread.threadKind).toBe("execution");

    const unknown = await h.newThread();
    await h.send(unknown, "An API client with no provenance.", "made_up");
    const u = await h.thread(unknown);
    expect(u.messages[0]?.provenance).toBeNull();

    // The chip flips it either way.
    const flipped = await h.req(`/api/threads/${typed}`, { method: "PATCH", body: JSON.stringify({ kind: "brainstorm" }) });
    expect(((await flipped.json()) as { thread: { threadKind: string } }).thread.threadKind).toBe("brainstorm");
    expect((await h.req(`/api/threads/${typed}`, { method: "PATCH", body: JSON.stringify({ kind: "council" }) })).status).toBe(400);
  });

  it("starts a brainstorm only from a first, dictated turn outside auto-runs, in Ask or Edit", () => {
    const base = { threadKind: "execution" as const, autoRunId: undefined };
    expect(shouldStartAsBrainstorm(base, [], "owner_voice")).toBe(true);
    expect(shouldStartAsBrainstorm({ ...base, threadKind: "council" }, [], "owner_voice")).toBe(false);
    expect(shouldStartAsBrainstorm(base, [{ role: "user" }], "owner_voice")).toBe(false);
    expect(shouldStartAsBrainstorm({ ...base, autoRunId: "r1" }, [], "owner_voice")).toBe(false);
    expect(shouldStartAsBrainstorm(base, [], "owner_text")).toBe(false);
  });
});

describe("End-of-Walk Say-Back", () => {
  it("files up to 3 spoken records, one commit each, and reverts one with one tap", async () => {
    const h = await hub({ fileProvisional: true });
    const walk = await h.newThread();
    await h.send(walk, SPOKEN, "owner_voice");
    // Text pasted from elsewhere never reaches the model.
    await h.send(walk, "Pasted: everyone should use vector databases.", "third_party");
    const card = await h.sayBack(walk);

    expect(card.status).toBe("ready");
    expect((h.model as FakeModel).requests[0]?.user).not.toContain("vector databases");
    expect((h.model as FakeModel).requests[0]?.user).not.toContain("ok:");
    expect(card.items.map((i) => [i.title, i.type, Boolean(i.filed)])).toEqual([
      ["Subscriptions over paid APIs", "principle", true],
      ["Drop the A2 account", "decision", false],
      // An exploring stance only ever becomes an open question.
      ["Grok Bot runs research", "open_question", true]
    ]);
    expect(card.stats.rejected).toEqual({ quote_not_found: 1 });

    const filed = card.items.filter((i) => i.filed).map((i) => i.filed!);
    for (const f of filed) {
      expect(f.relPath.startsWith("topics/provisional/")).toBe(true);
      expect(f.commit).toMatch(/^[0-9a-f]{40}$/);
      const text = await fs.readFile(path.join(h.brainDir, f.relPath), "utf8");
      expect(text).toContain("status: provisional");
      expect(text).toMatch(/expires: \d{4}-\d{2}-\d{2}/);
    }
    expect(git(h.brainDir, "log", "--format=%s").split("\n").filter((s) => s.startsWith("brain: file provisional"))).toHaveLength(2);
    expect(git(h.brainDir, "log", "-1", "--format=%ae")).toBe("owner@example.com");

    const principle = card.items[0]!;
    const reverted = (await (await h.post(`/api/threads/${walk}/say-back/revert`, { key: principle.key })).json()) as { card: SayBackCard };
    expect(reverted.card.items[0]?.filed?.revertedAt).toBeTruthy();
    await expect(fs.stat(path.join(h.brainDir, principle.filed!.relPath))).rejects.toThrow();
    expect(git(h.brainDir, "log", "-1", "--format=%s")).toBe(`brain: revert provisional ${principle.filed!.id}`);
    expect(git(h.brainDir, "status", "--porcelain", "--", "topics")).toBe("");
    // Files the commits didn't create (here the hub's own seed) never ride along in them.
    expect(git(h.brainDir, "status", "--porcelain")).toContain("?? AGENTS.md");

    // A decision is never auto-filed, but one tap files it.
    const decision = card.items[1]!;
    const filedNow = (await (await h.post(`/api/threads/${walk}/say-back/file`, { key: decision.key })).json()) as { card: SayBackCard };
    expect(filedNow.card.items[1]?.filed?.relPath).toMatch(/^topics\/provisional\/pv-\d{8}-drop-the-a2-account\.md$/);
  });

  it("refuses non-brainstorm threads and writes nothing into the brain unless filing is on", async () => {
    const h = await hub();
    const typed = await h.newThread();
    await h.send(typed, "Typed.", "owner_text");
    expect((await h.post(`/api/threads/${typed}/say-back`, {})).status).toBe(409);

    const walk = await h.newThread();
    await h.send(walk, SPOKEN, "owner_voice");
    const card = await h.sayBack(walk);
    expect(card.items.length).toBe(3);
    expect(card.items.every((i) => !i.filed)).toBe(true);
    await expect(fs.stat(path.join(h.brainDir, "topics"))).rejects.toThrow();
    expect(git(h.brainDir, "log", "--format=%s")).toBe("seed");
    expect((await h.post(`/api/threads/${walk}/say-back/file`, { key: card.items[0]!.key })).status).toBe(409);
  });

  it("reports a walk with no owner turns as empty and a model failure as failed", async () => {
    const failing = await hub({ model: new FakeModel(() => { throw new Error("llama-server exited"); }) });
    const walk = await failing.newThread();
    await failing.send(walk, SPOKEN, "owner_voice");
    const card = await failing.sayBack(walk);
    expect(card.status).toBe("failed");
    expect(card.error).toContain("llama-server exited");
    expect(card.escalationEligible).toBe(false);
  });
});

describe("expiry", () => {
  it("moves records past 21 days to archive/expired in one commit, local_only ones under private/", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "luka-expire-"));
    cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
    const brainDir = await tempBrainRepo(root);
    const db = new HubDatabase(":memory:");
    cleanups.push(async () => db.close());
    db.upsertWorkspace({ id: "global", name: "Global", path: brainDir, kind: "brain" });
    const thread = db.createThread({ workspaceId: "global", title: "Walk", threadKind: "brainstorm" });
    db.addMessage({ threadId: thread.id, role: "user", content: `${SPOKEN} Keep this private, my salary matters.`, provenance: "owner_voice" });
    let now = new Date("2026-12-12T09:00:00Z");
    const service = new BrainCaptureService({
      db,
      model: new FakeModel(() =>
        JSON.stringify({
          candidates: [
            { type: "principle", stance: "confirmed", title: "Subscriptions over paid APIs", statement: "x", quote: "I never pay for an API", turn: "T1", confidence: 0.9, sensitive: false }
          ]
        })
      ),
      brainDir,
      fileProvisional: true,
      now: () => now
    });
    const { done } = service.start(thread.id);
    const card = await done;
    // The whole walk mentions a salary, so its only chunk is local_only: filed under private/.
    expect(card.items[0]?.sensitivity).toBe("local_only");
    expect(card.items[0]?.filed?.relPath).toBe("private/provisional/pv-20261212-subscriptions-over-paid-apis.md");
    expect(card.items[0]?.filed?.commit).toBeUndefined();

    // A cloud-safe one written by hand, to see the git side of expiry.
    await fs.mkdir(path.join(brainDir, "topics", "provisional"), { recursive: true });
    await fs.writeFile(
      path.join(brainDir, "topics", "provisional", "pv-20261212-old.md"),
      "---\nid: pv-20261212-old\ntype: principle\nstatus: provisional\ntitle: Old\nexpires: 2027-01-02\nsensitivity: cloud_safe\n---\n\n# Principle: Old\n\nOld.\n"
    );
    git(brainDir, "add", "-A");
    git(brainDir, "commit", "-q", "-m", "old");

    now = new Date("2027-01-02T12:00:00Z");
    expect(await service.expire()).toEqual([]);
    now = new Date("2027-01-03T00:30:00Z");
    expect((await service.expire()).sort()).toEqual(["pv-20261212-old", "pv-20261212-subscriptions-over-paid-apis"]);
    await fs.stat(path.join(brainDir, "archive", "expired", "pv-20261212-old.md"));
    await fs.stat(path.join(brainDir, "private", "archive", "expired", "pv-20261212-subscriptions-over-paid-apis.md"));
    expect(git(brainDir, "log", "-1", "--format=%s")).toBe("brain: expire 2 provisional records (21 days)");
    expect(git(brainDir, "status", "--porcelain")).toBe("");
  });
});

describe("the local model", () => {
  it("runs llama-server on a unix socket with no web UI, no vision projector and thinking off", () => {
    const model = new LlamaServerModel({ bin: "llama-server", modelPath: "/models/q.gguf", socketPath: "/tmp/x/llama.sock", ctxSize: 64_000 });
    const args = model.args();
    expect(args).toEqual(expect.arrayContaining(["--host", "/tmp/x/llama.sock", "--no-mmproj", "--no-webui", "--reasoning", "off"]));
    // The context is capped at 32K (ADR 0042 decision 9).
    expect(args[args.indexOf("-c") + 1]).toBe("32768");
    expect(model.status()).toMatchObject({ available: false, reason: expect.stringContaining("LOCAL_MODEL_PATH") });
  });

  it("takes turns with whisper through one shared lock", async () => {
    const lock = new LocalComputeLock();
    const order: string[] = [];
    const slow = (name: string, ms: number) =>
      lock.run(async () => {
        order.push(`${name}:start`);
        await new Promise((r) => setTimeout(r, ms));
        order.push(`${name}:end`);
      });
    await Promise.all([slow("whisper", 20), slow("qwen", 1), lock.run(async () => { throw new Error("boom"); }).catch(() => undefined), slow("whisper2", 1)]);
    expect(order).toEqual(["whisper:start", "whisper:end", "qwen:start", "qwen:end", "whisper2:start", "whisper2:end"]);
  });
});
