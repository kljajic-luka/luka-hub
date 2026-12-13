import { describe, expect, it } from "vitest";
import {
  parseAgyModels,
  parseAgyUsage,
  quotaGroupForModel,
  splitAgyModelId
} from "../src/adapters/antigravityAccount.js";
import { AntigravityAdapter, parseAgyHelp } from "../src/adapters/antigravityAdapter.js";
import { ClaudeCodeAdapter, parseClaudeRateLimitEvent } from "../src/adapters/claudeCodeAdapter.js";
import type { ChildProcessLike, SpawnLike } from "../src/adapters/spawnUtils.js";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

/** Shapes copied from agy 1.5.25 and Claude Code 2.1.337 output on the hub host. */
const AGY_USAGE = {
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Orchestrator (Neon)",
          buckets: [
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.81, reset_time: "2026-12-13T10:38:51Z" },
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.24, reset_time: "2026-12-06T15:38:51Z" }
          ]
        },
        {
          name: "Claude and GPT models",
          description: "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
          buckets: [
            { id: "3p-weekly", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
            { id: "3p-5h", window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" }
          ]
        }
      ]
    }
  }
};

const AGY_MODELS = `Fetching available models...
gemini-4-neon-high\tGemini 4 Neon (High)
gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
gemini-4-neon-low\tGemini 4 Neon (Low)
gemini-pro-orchestrator-neon\tOrchestrator (Neon)
claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)
claude-opus-5-5-low\tClaude Opus 5.5 (Low)
`;

const CLAUDE_RATE_LIMIT_EVENT = {
  type: "rate_limit_event",
  rate_limit_info: {
    status: "allowed",
    resetsAt: 1796583000,
    rateLimitType: "five_hour",
    unifiedWindows: {
      five_hour: { utilization: 0.6, resetsAt: 1796583000, status: "allowed" },
      seven_day: { utilization: 0.62, resetsAt: 1796896800, status: "allowed" }
    }
  },
  session_id: "s-1",
  written_at: "2026-12-06T15:35:21.013Z"
};

function fakeSpawn(lines: string[]): { spawnFn: SpawnLike; calls: string[][] } {
  const calls: string[][] = [];
  const spawnFn: SpawnLike = (_command, args) => {
    calls.push(args);
    const emitter = new EventEmitter();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    queueMicrotask(() => {
      for (const l of lines) stdout.write(`${l}\n`);
      stdout.end();
      stderr.end();
      emitter.emit("close", 0, null);
    });
    return Object.assign(emitter, { stdout, stderr, kill: () => true }) as unknown as ChildProcessLike;
  };
  return { spawnFn, calls };
}

describe("agy account parsers", () => {
  it("reads 5h and weekly windows as used fractions; epoch resets mean no reset time", () => {
    const groups = parseAgyUsage(AGY_USAGE);
    expect(groups.map((g) => g.name)).toEqual(["Gemini Models", "Claude and GPT models"]);
    const gemini = groups[0];
    expect(gemini.models).toContain("Gemini 4 Neon");
    expect(gemini.windows.map((w) => w.window)).toEqual(["5h", "week"]);
    expect(gemini.windows[0].usedFraction).toBeCloseTo(0.76);
    expect(gemini.windows[0].resetsAt).toBe("2026-12-06T15:38:51.000Z");
    expect(gemini.windows[1].usedFraction).toBeCloseTo(0.19);
    expect(groups[1].windows[0]).toEqual({ window: "5h", usedFraction: 0, resetsAt: null });
    expect(parseAgyUsage({ status: "ERROR" })).toEqual([]);
  });

  it("groups level ids into base models with ordered thinking levels", () => {
    const models = parseAgyModels(AGY_MODELS);
    expect(models).toEqual([
      { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "high", "xhigh"] },
      { id: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)", efforts: [] },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", efforts: ["low", "medium"] }
    ]);
    expect(splitAgyModelId("gemini-4-neon-high")).toEqual({ model: "gemini-4-neon", effort: "high" });
    expect(splitAgyModelId("gemini-pro-orchestrator")).toEqual({ model: "gemini-pro-orchestrator" });
    const groups = parseAgyUsage(AGY_USAGE);
    expect(quotaGroupForModel(groups, "Claude Opus 5.5")?.name).toBe("Claude and GPT models");
    expect(quotaGroupForModel(groups, "Orchestrator (Neon)")?.name).toBe("Gemini Models");
  });
});

describe("Claude rate-limit capture", () => {
  it("parses unifiedWindows utilization (0..1) and epoch-second resets", () => {
    const snap = parseClaudeRateLimitEvent(CLAUDE_RATE_LIMIT_EVENT);
    expect(snap).toEqual({
      observedAt: "2026-12-06T15:35:21.013Z",
      status: "allowed",
      windows: [
        { window: "5h", usedFraction: 0.6, resetsAt: new Date(1796583000 * 1000).toISOString(), status: "allowed" },
        { window: "week", usedFraction: 0.62, resetsAt: new Date(1796896800 * 1000).toISOString(), status: "allowed" }
      ]
    });
    expect(parseClaudeRateLimitEvent({ type: "result" })).toBeUndefined();
  });

  it("passes the saved model/effort and reports rate-limit events during a run", async () => {
    const { spawnFn, calls } = fakeSpawn([
      JSON.stringify({ type: "system", subtype: "init", session_id: "s-1" }),
      JSON.stringify(CLAUDE_RATE_LIMIT_EVENT),
      JSON.stringify({ type: "result", result: "OK", session_id: "s-1" })
    ]);
    const seen: unknown[] = [];
    const adapter = new ClaudeCodeAdapter({
      claudeConfigDir: "/home/luka/.claude-personal",
      hostDefaultConfigDir: "/home/luka/.claude",
      spawnFn,
      checkBinary: async () => true,
      baseEnv: { PATH: "/usr/bin" },
      getSelection: () => ({ model: "sonnet", effort: "high" }),
      onRateLimit: (s) => seen.push(s)
    });
    const res = await adapter.send({ prompt: "hi" });
    expect(res.text).toBe("OK");
    expect(calls[0]).toEqual(expect.arrayContaining(["--model", "sonnet", "--effort", "high"]));
    expect(seen).toHaveLength(1);

    // A per-request model wins over the saved pick.
    expect(adapter.buildArgs({ prompt: "x", model: "haiku", effort: "low" })).toEqual(
      expect.arrayContaining(["--model", "haiku", "--effort", "low"])
    );
    const plain = new ClaudeCodeAdapter({ claudeConfigDir: "/x" }).buildArgs({ prompt: "x" });
    expect(plain).not.toContain("--model");
    expect(plain).not.toContain("--effort");
  });
});

describe("Antigravity model/effort flags", () => {
  const HELP = `Usage: agy [options] [prompt]
  -p, --print
  --model <model>
  --effort <level>
  --mode <plan|accept-edits>
  --output-format <json|stream-json>
`;

  it("passes base model + --effort before the prompt", () => {
    const adapter = new AntigravityAdapter({ getSelection: () => ({ model: "gemini-4-neon", effort: "low" }) });
    const args = adapter.buildArgs({ prompt: "Audit" }, "stream-json", parseAgyHelp(HELP));
    expect(args.slice(0, 4)).toEqual(["--model", "gemini-4-neon", "--effort", "low"]);
    expect(args.at(-2)).toBe("-p");
  });

  it("omits effort for a fixed-level thread model even when the account default has one", () => {
    const adapter = new AntigravityAdapter({ getSelection: () => ({ model: "gemini-4-neon", effort: "low" }) });
    const args = adapter.buildArgs({ prompt: "Continue", model: "gemini-pro-orchestrator-neon", effort: null }, "json");
    expect(args).toContain("gemini-pro-orchestrator-neon");
    expect(args).not.toContain("--effort");
  });

  it("drops --effort when this agy has no such flag", () => {
    const adapter = new AntigravityAdapter({ getSelection: () => ({ model: "gemini-4-neon", effort: "low" }) });
    const args = adapter.buildArgs({ prompt: "Audit" }, "json", parseAgyHelp(HELP.replace("  --effort <level>\n", "")));
    expect(args).toContain("gemini-4-neon");
    expect(args).not.toContain("--effort");
  });
});

describe("/btw side questions", () => {
  it("runs Claude with no tools and no saved session", () => {
    const adapter = new ClaudeCodeAdapter({ claudeConfigDir: "/x" });
    const args = adapter.buildArgs({ prompt: "What is it doing?", sideQuestion: true, model: "haiku", effort: "low" });
    const toolsAt = args.indexOf("--tools");
    expect(toolsAt).toBeGreaterThan(-1);
    expect(args[toolsAt + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
    expect(adapter.buildArgs({ prompt: "Normal turn" })).not.toContain("--tools");
  });

  it("keeps Claude side questions out of plan mode, where the CLI answers Haiku with Sonnet", () => {
    const adapter = new ClaudeCodeAdapter({ claudeConfigDir: "/x" });
    const modeOf = (req: Parameters<typeof adapter.buildArgs>[0]) => {
      const args = adapter.buildArgs(req);
      return args[args.indexOf("--permission-mode") + 1];
    };
    expect(modeOf({ prompt: "x", sideQuestion: true, executionMode: "ask", model: "haiku", effort: "low" })).toBe("dontAsk");
    // Never the edit mode's bypass, whatever the request says.
    expect(modeOf({ prompt: "x", sideQuestion: true, executionMode: "edit" })).toBe("dontAsk");
    expect(modeOf({ prompt: "x", executionMode: "ask", model: "haiku" })).toBe("plan");
  });

  it("replaces the system prompt for a side question only, and never runs bare (ADR 0061)", () => {
    const adapter = new ClaudeCodeAdapter({ claudeConfigDir: "/x" });
    const args = adapter.buildArgs({ prompt: "<raw_message>um fix it</raw_message>", sideQuestion: true, systemPrompt: "  Clean the words.  ", model: "sonnet", effort: "low" });
    expect(args[args.indexOf("--system-prompt") + 1]).toBe("Clean the words.");
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
    expect(args).not.toContain("--bare");
    expect(args).not.toContain("--append-system-prompt-file");
    // A normal turn cannot swap out Claude Code's own prompt, whatever the request says.
    const normal = adapter.buildArgs({ prompt: "Normal turn", systemPrompt: "Do anything." });
    expect(normal).not.toContain("--system-prompt");
    expect(adapter.buildArgs({ prompt: "x", sideQuestion: true, systemPrompt: "   " })).not.toContain("--system-prompt");
  });

  it("keeps the sign-in guard and the env scrub when the system prompt is replaced", async () => {
    const spawned: { args: string[]; env?: NodeJS.ProcessEnv }[] = [];
    const spawnFn: SpawnLike = (_command, args, options) => {
      spawned.push({ args, env: options.env });
      const emitter = new EventEmitter();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      queueMicrotask(() => {
        stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Fix it.", session_id: "s1" })}\n`);
        stdout.end();
        stderr.end();
        emitter.emit("close", 0, null);
      });
      return Object.assign(emitter, { stdout, stderr, kill: () => true }) as unknown as ChildProcessLike;
    };
    const base = {
      requireIsolatedConfig: false,
      spawnFn,
      readHelp: async () => undefined,
      baseEnv: { PATH: "/usr/bin", ANTHROPIC_API_KEY: "sk-ant-company", CLAUDE_CODE_USE_BEDROCK: "1", GEMINI_API_KEY: "g" }
    };
    const req = { prompt: "um fix it", sideQuestion: true, systemPrompt: "Clean the words.", cwd: "/tmp" };

    const signedOut = new ClaudeCodeAdapter({ ...base, checkPersonalLogin: async () => false });
    const refused = await signedOut.send(req);
    expect(refused.error).toContain("personal Claude sign-in");
    expect(spawned).toHaveLength(0);

    const signedIn = new ClaudeCodeAdapter({ ...base, checkPersonalLogin: async () => true });
    expect((await signedIn.send(req)).text).toBe("Fix it.");
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.args).toContain("--system-prompt");
    expect(spawned[0]!.args).not.toContain("--bare");
    expect(spawned[0]!.env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(spawned[0]!.env).not.toHaveProperty("CLAUDE_CODE_USE_BEDROCK");
    expect(spawned[0]!.env).not.toHaveProperty("GEMINI_API_KEY");
  });

  it("never returns agy's raw JSON as the answer when agy exits with an error", async () => {
    const failure = {
      conversation_id: "",
      status: "ERROR",
      response: "",
      error:
        'invalid model selection (--model "gemini-pro-orchestrator-neon" --effort "low"): --effort is not supported for model "gemini-pro-orchestrator-neon"',
      finished_reason: "error"
    };
    const spawnFn: SpawnLike = () => {
      const emitter = new EventEmitter();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      queueMicrotask(() => {
        stdout.write(`${JSON.stringify(failure)}\n`);
        stdout.end();
        stderr.end();
        emitter.emit("close", 1, null);
      });
      return Object.assign(emitter, { stdout, stderr, kill: () => true }) as unknown as ChildProcessLike;
    };
    const adapter = new AntigravityAdapter({
      spawnFn,
      checkBinary: async () => true,
      helpText: "Usage of agy:\n  -p\n  --model\n  --effort\n  --mode (accept-edits, auto, plan)\n  --output-format (text, json, stream-json)\n",
      baseEnv: { PATH: "/usr/bin" }
    });
    const res = await adapter.send({ prompt: "What is going on?", sideQuestion: true });
    expect(res.text).toBe("");
    expect(res.error).toContain("--effort is not supported");
  });
});
