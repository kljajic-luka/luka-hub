import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { agyPromptPrefix, AntigravityAdapter } from "../src/adapters/antigravityAdapter.js";
import { ClaudeCodeAdapter, claudePromptPrefix } from "../src/adapters/claudeCodeAdapter.js";
import { CodexTurnState } from "../src/adapters/codexAdapter.js";
import {
  agyRunTotals,
  createAgyRequestReader,
  createClaudeRequestReader,
  TurnRequestMeter,
  type ModelRequestUsage
} from "../src/adapters/requestUsage.js";
import type { ChildProcessLike, SpawnLike } from "../src/adapters/spawnUtils.js";
import type { AgentEvent } from "../src/types.js";

/** One real turn per engine (2026-12-12): read a one-word file, then answer. Ids and paths are replaced. */
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "requests");
const lines = (engine: string) => readFileSync(path.join(FIXTURES, `${engine}.jsonl`), "utf8").split("\n").filter(Boolean);

function fakeSpawn(stdoutLines: string[]): SpawnLike {
  return () => {
    const emitter = new EventEmitter();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const child = Object.assign(emitter, { stdout, stderr, kill: () => true }) as unknown as ChildProcessLike;
    queueMicrotask(() => {
      for (const line of stdoutLines) stdout.write(`${line}\n`);
      stdout.end();
      stderr.end();
      emitter.emit("close", 0, null);
    });
    return child;
  };
}

const AGY_HELP = `  -p, --print
  --model <model>
  --mode <plan|accept-edits>
  --output-format <json|stream-json>
  --conversation <id>
`;

describe("first request per turn", () => {
  it("Claude: reads each request of a real turn, the first one apart", async () => {
    const adapter = new ClaudeCodeAdapter({
      claudeConfigDir: "/home/luka/.claude-personal",
      hostDefaultConfigDir: "/home/luka/.claude",
      spawnFn: fakeSpawn(lines("claude")),
      checkBinary: async () => true,
      baseEnv: { PATH: "/usr/bin" }
    });
    const res = await adapter.send({ prompt: "Read it" });
    expect(res.text).toBe("pelican");
    expect(res.requests).toMatchObject({
      count: 2,
      first: { promptTokens: 25267, cacheReadTokens: 11990, cacheWriteTokens: 13275, outputTokens: 82, model: "claude-sonnet-5-5" },
      model: "claude-sonnet-5-5",
      cacheReadTokens: 37255,
      cacheWriteTokens: 13558,
      outputTokens: 87
    });
  });

  it("Claude: leaves out subagent requests and requests with no cache figures", () => {
    const read = createClaudeRequestReader();
    const start = JSON.parse(lines("claude").find((l) => l.includes("message_start")) ?? "{}") as Record<string, unknown>;
    expect(read(JSON.stringify({ ...start, parent_tool_use_id: "toolu_1" }))).toBeUndefined();
    const event = start.event as { message: { usage: Record<string, unknown> } };
    const bare = { ...start, event: { ...event, message: { ...event.message, usage: { input_tokens: 9, output_tokens: 1 } } } };
    expect(read(JSON.stringify(bare))).toBeUndefined();
    expect(read("not json message_start")).toBeUndefined();
  });

  it("Claude: the first token's wait is taken off the start time", () => {
    const read = createClaudeRequestReader({}, () => 10_000);
    const first = lines("claude").filter((l) => l.includes("message_start"))[0];
    expect(read(first)?.request?.startedAt).toBe(10_000 - 838);
  });

  it("Antigravity: adds the cached part, which agy leaves out of input_tokens", async () => {
    const meter = new TurnRequestMeter();
    const adapter = new AntigravityAdapter({
      spawnFn: fakeSpawn(lines("antigravity")),
      checkBinary: async () => true,
      probeHelp: async () => AGY_HELP,
      baseEnv: { PATH: "/usr/bin" }
    });
    for await (const ev of adapter.stream({ prompt: "Read it" })) meter.add(ev);
    expect(meter.summary()).toMatchObject({
      count: 2,
      first: { promptTokens: 10832, cacheReadTokens: 0, cacheWriteTokens: null, model: "gemini-4-hydrogen" },
      promptTokens: 10832 + 2252 + 8783,
      cacheReadTokens: 8783,
      cacheWriteTokens: null
    });
    expect(meter.summary()?.prefix?.tools).toMatch(/^[0-9a-f]{12}$/);
  });

  it("Antigravity: another conversation's step and a step with no cache figure are not counted", () => {
    const read = createAgyRequestReader();
    const [init, , step] = lines("antigravity");
    read(init);
    const data = JSON.parse(step) as { step_update: Record<string, unknown> };
    expect(read(JSON.stringify({ ...data, step_update: { ...data.step_update, conversation_id: "other" } }))).toBeUndefined();
    expect(read(JSON.stringify({ ...data, step_update: { ...data.step_update, usage: { input_tokens: 5 } } }))).toBeUndefined();
    expect(read(step)?.request?.promptTokens).toBe(10832);
  });

  it("Antigravity: a json run has totals but no first request", () => {
    const result = (JSON.parse(lines("antigravity").at(-1) ?? "{}") as { result: Record<string, unknown> }).result;
    expect(agyRunTotals(result, "gemini-4-hydrogen")).toEqual({
      count: null,
      promptTokens: 13084 + 8783,
      cacheReadTokens: 8783,
      cacheWriteTokens: null,
      outputTokens: 219,
      model: "gemini-4-hydrogen"
    });
    expect(agyRunTotals({ usage: { input_tokens: 5 } })).toBeUndefined();
  });

  it("Codex: counts this turn's requests, and not the previous turn's count a resume replays", () => {
    const requests = (state: CodexTurnState, all: string[]): ModelRequestUsage[] =>
      all.flatMap((line) => {
        const m = JSON.parse(line) as { method: string; params: Record<string, unknown> };
        return state.handle(m.method, m.params, "t").flatMap((ev: AgentEvent) => (ev.request ? [ev.request] : []));
      });
    const all = lines("codex");
    const turn = requests(new CodexTurnState("codex"), all.slice(0, -1));
    expect(turn).toHaveLength(2);
    expect(turn[0]).toMatchObject({ promptTokens: 20294, cacheReadTokens: 15232, cacheWriteTokens: null });
    expect(turn[1]).toMatchObject({ promptTokens: 20413, cacheReadTokens: 20224 });

    const replay = all.at(-1) as string;
    const resumed = new CodexTurnState("codex");
    expect(requests(resumed, [replay])).toEqual([]);
    const started = JSON.stringify({ method: "turn/started", params: { turn: { id: "next-turn" } } });
    expect(requests(resumed, [started, replay])).toEqual([]);
  });
});

describe("TurnRequestMeter", () => {
  const request = (id: string, over: Partial<ModelRequestUsage> = {}): AgentEvent => ({
    type: "delta",
    agent: "claude",
    request: { id, promptTokens: 100, cacheReadTokens: 10, cacheWriteTokens: 5, outputTokens: 1, startedAt: 1, ...over }
  });

  it("knows whether a compaction came before the first request or after the last", () => {
    const before = new TurnRequestMeter();
    before.add({ type: "start", agent: "claude", sessionCompacted: true });
    before.add(request("a"));
    expect(before.summary()).toMatchObject({ compactedBeforeFirst: true });
    expect(before.summary()?.compactedAfterLast).toBeUndefined();

    const after = new TurnRequestMeter();
    after.add(request("a"));
    after.add({ type: "start", agent: "claude", sessionCompacted: true });
    after.add(request("a", { outputTokens: 9 }));
    expect(after.summary()).toMatchObject({ compactedAfterLast: true, outputTokens: 9 });
    expect(after.summary()?.compactedBeforeFirst).toBeUndefined();
  });

  it("is empty for a turn that showed no request", () => {
    expect(new TurnRequestMeter().summary()).toBeUndefined();
  });
});

describe("prompt prefix", () => {
  it("Claude: the prompt, the session, the model and the effort are not part of it; every other change names its part", () => {
    const base = ["-p", "--hello", "--output-format", "stream-json", "--verbose", "--permission-mode", "plan", "--disallowedTools", "A", "B"];
    const one = claudePromptPrefix([...base, "--model", "opus", "--effort", "high"], "/w");
    const two = claudePromptPrefix(["-p", "other", ...base.slice(2), "--model", "sonnet", "--effort", "low", "--resume", "s1"], "/w");
    expect(two).toEqual(one);
    const three = claudePromptPrefix([...base, "C", "--settings", "{}"], "/w");
    expect(three.denied).not.toBe(one.denied);
    expect(three.settings).toBeDefined();
    expect(three.flags).toBe(one.flags);
  });

  it("Claude: an edited brain file is a change, and its text never leaves the hash", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "hub-prefix-"));
    try {
      const file = path.join(dir, "core.md");
      writeFileSync(file, "one");
      const args = ["-p", "x", "--append-system-prompt-file", file];
      const before = claudePromptPrefix(args).brain;
      writeFileSync(file, "two");
      expect(claudePromptPrefix(args).brain).not.toBe(before);
      expect(before).toMatch(/^[0-9a-f]{12}$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("Antigravity: another account is another prefix", () => {
    const args = ["--model", "m", "--mode", "plan", "--conversation", "c", "-p", "x"];
    expect(agyPromptPrefix(args, "/w", "/a/1").account).not.toBe(agyPromptPrefix(args, "/w", "/a/3").account);
    expect(agyPromptPrefix(args, "/w").mode).toBe("plan");
  });
});
