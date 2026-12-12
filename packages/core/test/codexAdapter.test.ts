import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CodexAdapter, CodexTurnState, parseCodexRateLimits, toHubItem } from "../src/adapters/codexAdapter.js";
import { codexAccountKey } from "../src/adapters/codexAhead.js";
import type { ChildProcessLike, SpawnLike } from "../src/adapters/spawnUtils.js";
import type { AgentEvent } from "../src/types.js";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "codex");

interface Recorded {
  dir: "in" | "out";
  m: { id?: number; method?: string; params?: unknown; result?: unknown; error?: unknown };
}

function loadRecording(name: string): Recorded[] {
  return readFileSync(path.join(FIXTURES, name), "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Recorded);
}

/**
 * A fake `codex app-server` that replays a recording (made with `fixtures/codex/record.mjs`):
 * each request the adapter sends is answered with the recorded result for that method, then
 * the notifications recorded after that answer stream out, up to the next recorded request.
 * Methods the recording lacks come from `extra` (for example `account/read`).
 */
function replaySpawn(recording: Recorded[], extra: Record<string, unknown> = {}) {
  /** Each request with the child (spawn index) that got it. */
  const sent: Array<{ method: string; params: unknown; child: number }> = [];
  const spawns: Array<{ command: string; args: string[]; env?: NodeJS.ProcessEnv; cwd?: string; killed?: boolean }> = [];
  const answers = new Map<string, { result?: unknown; error?: unknown; after: Recorded["m"][] }>();
  for (let i = 0; i < recording.length; i++) {
    const r = recording[i];
    if (r.dir !== "out" || !r.m.method || r.m.id === undefined) continue;
    const answerAt = recording.findIndex((x, j) => j > i && x.dir === "in" && x.m.id === r.m.id && !x.m.method);
    if (answerAt < 0) continue;
    const after: Recorded["m"][] = [];
    for (let j = answerAt + 1; j < recording.length; j++) {
      const x = recording[j];
      if (x.dir === "out" && x.m.method && x.m.id !== undefined) break;
      if (x.dir === "in" && x.m.method && x.m.id === undefined) after.push(x.m);
    }
    // Notifications between the request and its answer (thread/started etc.) go out first.
    const before = recording
      .slice(i + 1, answerAt)
      .filter((x) => x.dir === "in" && x.m.method && x.m.id === undefined)
      .map((x) => x.m);
    answers.set(r.m.method, { result: recording[answerAt].m.result, error: recording[answerAt].m.error, after: [...before, ...after] });
  }

  const spawnFn: SpawnLike = (command, args, options) => {
    const entry: (typeof spawns)[number] = { command, args, env: options.env, cwd: options.cwd ? String(options.cwd) : undefined };
    spawns.push(entry);
    const child = spawns.length - 1;
    const emitter = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let closed = false;
    const write = (m: unknown) => {
      if (!closed) stdout.write(JSON.stringify(m) + "\n");
    };
    let buf = "";
    stdin.on("data", (d: Buffer) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as { id?: number; method?: string; params?: unknown };
        if (!msg.method || msg.id === undefined) continue;
        sent.push({ method: msg.method, params: msg.params, child });
        const id = msg.id;
        const method = msg.method;
        setImmediate(() => {
          // A function answers each call afresh (a sign-in that changes between two reads).
          if (method in extra) return write({ id, result: typeof extra[method] === "function" ? (extra[method] as () => unknown)() : extra[method] });
          const a = answers.get(method);
          if (!a) return write({ id, error: { code: -32601, message: `not recorded: ${method}` } });
          write(a.error ? { id, error: a.error } : { id, result: a.result });
          for (const n of a.after) write(n);
        });
      }
    });
    const proc = Object.assign(emitter, {
      pid: undefined,
      stdin,
      stdout,
      stderr,
      kill: () => {
        if (!closed) {
          closed = true;
          entry.killed = true;
          stdout.end();
          stderr.end();
          setImmediate(() => emitter.emit("close", 0, null));
        }
        return true;
      }
    }) as unknown as ChildProcessLike;
    return proc;
  };
  return { spawnFn, sent, spawns };
}

const CHATGPT = { "account/read": { account: { type: "chatgpt", planType: "plus" }, requiresOpenaiAuth: true } };

async function collect(stream: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

function adapter(spawnFn: SpawnLike, extra: Partial<ConstructorParameters<typeof CodexAdapter>[0]> = {}) {
  return new CodexAdapter({ spawnFn, checkBinary: async () => true, baseEnv: { PATH: "/usr/bin", HOME: "/tmp" }, ...extra });
}

const ASK_THREAD = "01a2691e-e924-7910-bd54-5a8a34b01dce";

describe("CodexAdapter replay", () => {
  it("runs an Ask turn read-only and returns the final answer", async () => {
    const { spawnFn, sent, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const events = await collect(
      adapter(spawnFn).stream({ prompt: "Read notes.txt and reply with its single word only.", cwd: "/tmp/codex-probe" })
    );

    expect(spawns[0]).toMatchObject({ command: "codex", args: ["app-server"] });
    const methods = sent.map((s) => s.method);
    expect(methods).toEqual(["initialize", "account/read", "thread/start", "turn/start"]);
    const start = sent.find((s) => s.method === "thread/start")!.params as Record<string, unknown>;
    expect(start).toMatchObject({ sandbox: "read-only", approvalPolicy: "never", model: "gpt-6.2-sol" });
    const turn = sent.find((s) => s.method === "turn/start")!.params as Record<string, unknown>;
    expect(turn).toMatchObject({ effort: "medium", sandboxPolicy: { type: "readOnly", networkAccess: false } });

    expect(events[0]).toMatchObject({ type: "start", conversationId: ASK_THREAD });
    const tools = events.filter((e) => e.type === "tool");
    expect(tools.length).toBeGreaterThan(0);
    expect(JSON.stringify(tools)).toContain("cat notes.txt");
    const done = events.at(-1)!;
    expect(done).toMatchObject({ type: "done", text: "hello", conversationId: ASK_THREAD });
    expect(done.contextUsage?.contextWindow).toBeGreaterThan(0);
  });

  it("runs an Edit turn with full access and no approvals", async () => {
    const { spawnFn, sent } = replaySpawn(loadRecording("edit-turn.jsonl"), CHATGPT);
    const events = await collect(
      adapter(spawnFn).stream({
        prompt: "Create a file named done.txt containing the word ok.",
        cwd: "/tmp/codex-probe",
        executionMode: "edit",
        gitIdentity: { name: "Test", email: "test@example.invalid" }
      })
    );
    const start = sent.find((s) => s.method === "thread/start")!.params as Record<string, unknown>;
    expect(start).toMatchObject({ sandbox: "danger-full-access", approvalPolicy: "never" });
    const turn = sent.find((s) => s.method === "turn/start")!.params as Record<string, unknown>;
    expect(turn).toMatchObject({ sandboxPolicy: { type: "dangerFullAccess" } });
    expect(events.at(-1)).toMatchObject({ type: "done", text: "Created [done.txt](/tmp/codex-probe/done.txt) containing `ok`." });
    // The streamed text keeps the commentary step and the answer apart.
    const streamed = events.filter((e) => e.type === "delta").map((e) => e.text ?? "").join("");
    expect(streamed).toContain("I’ll create the file and verify its contents.\n\nCreated");
  });

  it("resumes the saved Codex thread on the next turn", async () => {
    const { spawnFn, sent } = replaySpawn(loadRecording("ask-turn.jsonl"), {
      ...CHATGPT,
      "thread/resume": { thread: { id: ASK_THREAD, model: "gpt-6.2-sol" } }
    });
    await collect(adapter(spawnFn).stream({ prompt: "again", conversationId: ASK_THREAD }));
    expect(sent.map((s) => s.method)).toEqual(["initialize", "account/read", "thread/resume", "turn/start"]);
    expect((sent[2].params as Record<string, unknown>).threadId).toBe(ASK_THREAD);
  });

  it("refuses to run on an API key sign-in", async () => {
    const { spawnFn, sent } = replaySpawn(loadRecording("ask-turn.jsonl"), { "account/read": { account: { type: "apiKey" } } });
    const events = await collect(adapter(spawnFn).stream({ prompt: "hi" }));
    expect(sent.map((s) => s.method)).not.toContain("thread/start");
    expect(events.at(-1)).toMatchObject({ type: "error", usage: { code: "auth_error" } });
    expect(events.at(-1)!.error).toContain("API key");
  });

  it("refuses when Codex is signed out", async () => {
    const { spawnFn } = replaySpawn(loadRecording("ask-turn.jsonl"), { "account/read": { account: null } });
    const events = await collect(adapter(spawnFn).stream({ prompt: "hi" }));
    expect(events.at(-1)).toMatchObject({ type: "error", usage: { code: "auth_error" } });
    expect(events.at(-1)!.error).toContain("codex login");
  });

  it("refuses an Edit turn without a git identity", async () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("edit-turn.jsonl"), CHATGPT);
    const events = await collect(adapter(spawnFn).stream({ prompt: "edit", executionMode: "edit" }));
    expect(spawns).toHaveLength(0);
    expect(events.at(-1)?.type).toBe("error");
  });

  it("reports a usage limit as quota_exceeded with the reset time", async () => {
    // The failed turn's own update carries no window, so the adapter reads the limits once (shape from 0.175.0).
    const { spawnFn, sent } = replaySpawn(loadRecording("usage-limit-turn.jsonl"), {
      ...CHATGPT,
      "account/rateLimits/read": {
        rateLimits: {
          limitId: "codex",
          primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1797039600 },
          secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1797664758 },
          planType: "plus"
        }
      }
    });
    const limits: unknown[] = [];
    const events = await collect(adapter(spawnFn, { onRateLimit: (s) => limits.push(s) }).stream({ prompt: "hi", cwd: "/tmp/codex-probe" }));
    const last = events.at(-1)!;
    expect(last).toMatchObject({ type: "error", usage: { status: "rate_limited", code: "quota_exceeded" } });
    expect(sent.at(-1)?.method).toBe("account/rateLimits/read");
    expect(last.usage?.cooldownUntil).toBe(new Date(1797039600 * 1000).toISOString());
    expect(limits.length).toBeGreaterThan(0);
  });

  it("never passes an OpenAI key to the child", async () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    await collect(
      new CodexAdapter({
        spawnFn,
        checkBinary: async () => true,
        baseEnv: { PATH: "/usr/bin", OPENAI_API_KEY: "sk-test", CODEX_API_KEY: "sk-test" }
      }).stream({ prompt: "hi" })
    );
    expect(spawns[0].env?.OPENAI_API_KEY).toBeUndefined();
    expect(spawns[0].env?.CODEX_API_KEY).toBeUndefined();
  });
});

describe("Codex mapping", () => {
  it("maps the recorded rate limits onto 5 h and week windows", () => {
    const snap = parseCodexRateLimits(
      { primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1797077958 }, secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1797664758 }, planType: "plus" },
      "2026-12-12T00:00:00.000Z"
    );
    expect(snap?.windows).toEqual([
      { window: "5h", usedFraction: 0.25, resetsAt: new Date(1797077958 * 1000).toISOString() },
      { window: "week", usedFraction: 1, resetsAt: new Date(1797664758 * 1000).toISOString(), status: "rejected" }
    ]);
  });

  it("maps a file change item", () => {
    expect(
      toHubItem({ type: "fileChange", id: "f1", status: "completed", changes: [{ path: "a.ts", kind: { type: "add" }, diff: "+x" }] })
    ).toMatchObject({ kind: "fileChange", path: "a.ts", files: [{ path: "a.ts", kind: "add", diff: "+x" }] });
  });

  it("turns a plan update into todos", () => {
    const state = new CodexTurnState("codex");
    const events = state.handle("turn/plan/updated", { plan: [{ step: "Read", status: "completed" }, { step: "Edit", status: "inProgress" }] });
    expect(events[0]).toMatchObject({ type: "todos" });
  });
});

describe("Codex starts ahead (ADR 0057, slice b2)", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 25));
  const ID = { name: "Luka", email: "luka@example.invalid" };
  const EDIT = { threadId: "t1", cwd: "/tmp/wt-1", executionMode: "edit" as const, gitIdentity: ID };
  const turn = (extra: Record<string, unknown> = {}) => ({ prompt: "Read notes.txt and reply with its single word only.", ...EDIT, ...extra });
  const ahead = (spawnFn: SpawnLike, extra: Partial<ConstructorParameters<typeof CodexAdapter>[0]> = {}) => {
    const drops: string[] = [];
    const a = adapter(spawnFn, { startAhead: true, onAheadDrop: (_t, reason) => drops.push(reason), ...extra });
    return { a, drops };
  };
  const methodsOf = (sent: Array<{ method: string; child: number }>, child: number) => sent.filter((s) => s.child === child).map((s) => s.method);

  it("is off unless the hub turns it on", () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    expect(adapter(spawnFn).startAhead(EDIT)).toBe(false);
    expect(spawns).toHaveLength(0);
  });

  it("a waiting child runs the sign-in check and sends no prompt", async () => {
    const { spawnFn, sent, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const { a } = ahead(spawnFn);
    expect(a.startAhead(EDIT)).toBe(true);
    await settle();
    expect(spawns).toHaveLength(1);
    expect(spawns[0]).toMatchObject({ command: "codex", args: ["app-server"], cwd: "/tmp/wt-1" });
    expect(sent.map((s) => s.method)).toEqual(["initialize", "account/read"]);
    expect(a.hasAhead("t1")).toBe(true);
  });

  it("the turn takes the waiting child over and still runs its own sign-in check", async () => {
    const { spawnFn, sent, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const { a } = ahead(spawnFn);
    a.startAhead(EDIT);
    await settle();
    const events = await collect(a.stream(turn()));
    expect(spawns).toHaveLength(1);
    expect(methodsOf(sent, 0)).toEqual(["initialize", "account/read", "account/read", "thread/start", "turn/start"]);
    expect(events[0]).toMatchObject({ type: "start", raw: { startedAhead: true } });
    expect(events.at(-1)).toMatchObject({ type: "done", text: "hello" });
    // A child serves one turn: it is closed after it, and the next turn has none waiting.
    expect(spawns[0].killed).toBe(true);
    expect(a.hasAhead("t1")).toBe(false);
  });

  it("the turn's own sign-in check refuses when the account changed while the child waited", async () => {
    const reads = [{ account: { type: "chatgpt", planType: "plus" } }, { account: { type: "apiKey" } }];
    const { spawnFn, sent } = replaySpawn(loadRecording("ask-turn.jsonl"), { "account/read": () => reads.shift() ?? reads[0] });
    const { a } = ahead(spawnFn);
    a.startAhead(EDIT);
    await settle();
    const events = await collect(a.stream(turn()));
    expect(sent.map((s) => s.method)).not.toContain("thread/start");
    expect(events.at(-1)).toMatchObject({ type: "error", usage: { code: "auth_error" } });
  });

  it("a turn waits for a child still in its sign-in check instead of starting another", async () => {
    const { spawnFn, spawns, sent } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const { a } = ahead(spawnFn);
    a.startAhead(EDIT);
    await collect(a.stream(turn()));
    expect(spawns).toHaveLength(1);
    expect(methodsOf(sent, 0)).toEqual(["initialize", "account/read", "account/read", "thread/start", "turn/start"]);
  });

  it("without a waiting child the turn starts as it does today", async () => {
    const { spawnFn, sent, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const { a } = ahead(spawnFn);
    a.startAhead({ ...EDIT, threadId: "other" });
    await settle();
    const events = await collect(a.stream(turn()));
    expect(spawns).toHaveLength(2);
    expect(methodsOf(sent, 1)).toEqual(["initialize", "account/read", "thread/start", "turn/start"]);
    expect(events[0].raw).not.toHaveProperty("startedAhead");
    // The other thread's child is untouched: a child is never shared across threads.
    expect(spawns[0].killed).toBeFalsy();
    expect(a.hasAhead("other")).toBe(true);
    a.stopAhead();
    expect(spawns[0].killed).toBe(true);
  });

  it("a changed folder, git identity or mode kills the waiting child and starts a new one", async () => {
    for (const change of [{ cwd: "/tmp/wt-2" }, { gitIdentity: { name: "Luka", email: "other@example.invalid" } }, { executionMode: "ask", gitIdentity: undefined }]) {
      const { spawnFn, sent, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
      const { a, drops } = ahead(spawnFn);
      a.startAhead(EDIT);
      await settle();
      await collect(a.stream(turn(change)));
      expect(spawns).toHaveLength(2);
      expect(spawns[0].killed).toBe(true);
      expect(drops).toEqual(["inputs_changed"]);
      expect(methodsOf(sent, 1)).toEqual(["initialize", "account/read", "thread/start", "turn/start"]);
    }
  });

  it("a change in the hub's own environment counts as a changed input", async () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const baseEnv: NodeJS.ProcessEnv = { PATH: "/usr/bin", HOME: "/tmp" };
    const { a, drops } = ahead(spawnFn, { baseEnv });
    a.startAhead(EDIT);
    await settle();
    baseEnv.PATH = "/opt/bin:/usr/bin";
    await collect(a.stream(turn()));
    expect(spawns).toHaveLength(2);
    expect(drops).toEqual(["inputs_changed"]);
  });

  it("one waiting child per thread and two in all", async () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const { a, drops } = ahead(spawnFn);
    a.startAhead(EDIT);
    a.startAhead(EDIT);
    expect(spawns).toHaveLength(1);
    a.startAhead({ ...EDIT, cwd: "/tmp/wt-2" });
    expect(spawns).toHaveLength(2);
    expect(spawns[0].killed).toBe(true);
    a.startAhead({ ...EDIT, threadId: "t2" });
    a.startAhead({ ...EDIT, threadId: "t3" });
    expect(spawns).toHaveLength(4);
    expect(drops).toEqual(["inputs_changed", "evicted"]);
    expect([a.hasAhead("t1"), a.hasAhead("t2"), a.hasAhead("t3")]).toEqual([false, true, true]);
    a.stopAhead();
    expect(spawns.every((s) => s.killed)).toBe(true);
  });

  it("a waiting child is killed after the time limit", async () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const { a, drops } = ahead(spawnFn, { startAhead: { maxWaitMs: 40 } });
    a.startAhead(EDIT);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(spawns[0].killed).toBe(true);
    expect(drops).toEqual(["expired"]);
    await collect(a.stream(turn()));
    expect(spawns).toHaveLength(2);
  });

  it("a child whose sign-in check fails does not wait", async () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), { "account/read": { account: { type: "apiKey" } } });
    const { a, drops } = ahead(spawnFn);
    a.startAhead(EDIT);
    await settle();
    expect(spawns[0].killed).toBe(true);
    expect(drops).toEqual(["not_signed_in"]);
    expect(a.hasAhead("t1")).toBe(false);
  });

  it("a waiting child goes when the hub sees another sign-in", async () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const { a, drops } = ahead(spawnFn);
    a.startAhead(EDIT);
    await settle();
    a.noteAccountKey(codexAccountKey(CHATGPT["account/read"].account));
    await settle();
    expect(a.hasAhead("t1")).toBe(true);
    a.noteAccountKey(codexAccountKey({ type: "chatgpt", planType: "pro" }));
    await settle();
    expect(spawns[0].killed).toBe(true);
    expect(drops).toEqual(["account_changed"]);
  });

  it("side questions and personas never take the waiting child", async () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const { a } = ahead(spawnFn);
    a.startAhead({ ...EDIT, executionMode: "ask", gitIdentity: undefined });
    await settle();
    await collect(a.stream({ prompt: "quick", threadId: "t1", cwd: "/tmp/wt-1", sideQuestion: true }));
    expect(spawns).toHaveLength(2);
    expect(a.hasAhead("t1")).toBe(true);
    a.stopAhead();
  });

  it("an Edit turn without a git identity starts nothing ahead", () => {
    const { spawnFn, spawns } = replaySpawn(loadRecording("ask-turn.jsonl"), CHATGPT);
    const { a } = ahead(spawnFn);
    expect(a.startAhead({ ...EDIT, gitIdentity: undefined })).toBe(false);
    expect(spawns).toHaveLength(0);
  });
});
