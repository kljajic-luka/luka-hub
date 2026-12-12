import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CodexAdapter, CodexTurnState, parseCodexRateLimits, toHubItem } from "../src/adapters/codexAdapter.js";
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
  const sent: Array<{ method: string; params: unknown }> = [];
  const spawns: Array<{ command: string; args: string[]; env?: NodeJS.ProcessEnv }> = [];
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
    spawns.push({ command, args, env: options.env });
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
        sent.push({ method: msg.method, params: msg.params });
        const id = msg.id;
        const method = msg.method;
        setImmediate(() => {
          if (method in extra) return write({ id, result: extra[method] });
          const a = answers.get(method);
          if (!a) return write({ id, error: { code: -32601, message: `not recorded: ${method}` } });
          write(a.error ? { id, error: a.error } : { id, result: a.result });
          for (const n of a.after) write(n);
        });
      }
    });
    const child = Object.assign(emitter, {
      pid: undefined,
      stdin,
      stdout,
      stderr,
      kill: () => {
        if (!closed) {
          closed = true;
          stdout.end();
          stderr.end();
          setImmediate(() => emitter.emit("close", 0, null));
        }
        return true;
      }
    }) as unknown as ChildProcessLike;
    return child;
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
