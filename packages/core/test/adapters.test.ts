import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  AntigravityAdapter,
  parseAntigravityNdjsonLine
} from "../src/adapters/antigravityAdapter.js";
import {
  buildClaudeChildEnv,
  ClaudeCodeAdapter,
  parseClaudeNdjsonLine
} from "../src/adapters/claudeCodeAdapter.js";
import { GrokBotAdapter } from "../src/adapters/grokBotAdapter.js";
import { GrokModelAdapter } from "../src/adapters/grokModelAdapter.js";
import type { ChildProcessLike, SpawnLike } from "../src/adapters/spawnUtils.js";

function createFakeSpawn(stdoutChunks: string[], exitCode = 0, stderrText = ""): {
  spawnFn: SpawnLike;
  calls: Array<{ command: string; args: string[]; env?: NodeJS.ProcessEnv; cwd?: string }>;
} {
  const calls: Array<{ command: string; args: string[]; env?: NodeJS.ProcessEnv; cwd?: string }> = [];
  const spawnFn: SpawnLike = (command, args, options) => {
    calls.push({
      command,
      args,
      env: options.env,
      cwd: options.cwd ? String(options.cwd) : undefined
    });
    const emitter = new EventEmitter();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const child = Object.assign(emitter, {
      stdout,
      stderr,
      kill: () => true
    }) as unknown as ChildProcessLike;

    queueMicrotask(() => {
      for (const chunk of stdoutChunks) {
        stdout.write(chunk);
      }
      stdout.end();
      if (stderrText) {
        stderr.write(stderrText);
      }
      stderr.end();
      emitter.emit("close", exitCode, null);
    });

    return child;
  };
  return { spawnFn, calls };
}

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe("ClaudeCodeAdapter", () => {
  it("scrubs company ANTHROPIC/CLAUDE env vars and maps PERSONAL_ANTHROPIC_API_KEY", () => {
    const clean = buildClaudeChildEnv(
      {
        PATH: "/usr/bin",
        ANTHROPIC_API_KEY: "hireai-company-secret",
        CLAUDE_CODE_OAUTH_TOKEN: "company-oauth",
        ANTHROPIC_BASE_URL: "https://company-proxy.internal",
        PERSONAL_ANTHROPIC_API_KEY: "personal-key-123"
      },
      {
        personalAnthropicApiKey: "personal-key-123",
        claudeConfigDir: "/home/luka/.claude-personal"
      }
    );

    expect(clean.PATH).toBe("/usr/bin");
    expect(clean.ANTHROPIC_API_KEY).toBe("personal-key-123");
    expect(clean.CLAUDE_CONFIG_DIR).toBe("/home/luka/.claude-personal");
    expect(clean.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(clean.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(clean.PERSONAL_ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("supports host-login mode without PERSONAL_ANTHROPIC_API_KEY while still scrubbing company vars", () => {
    const clean = buildClaudeChildEnv(
      {
        PATH: "/usr/bin",
        ANTHROPIC_API_KEY: "hireai-company-secret"
      },
      {}
    );
    expect(clean.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("parses NDJSON stream from fake spawn", async () => {
    const { spawnFn, calls } = createFakeSpawn([
      '{"type":"system","session_id":"sess-1"}\n',
      '{"type":"content_block_delta","delta":{"text":"Hello "}}\n',
      '{"type":"content_block_delta","delta":{"text":"Luka"}}\n',
      '{"type":"result","result":"Hello Luka","session_id":"sess-1"}\n'
    ]);

    const adapter = new ClaudeCodeAdapter({
      bin: "claude",
      personalAnthropicApiKey: "sk-personal",
      spawnFn,
      checkBinary: async () => true,
      baseEnv: { PATH: "/usr/bin", ANTHROPIC_API_KEY: "sk-company" }
    });

    expect(await adapter.available()).toBe(true);
    const res = await adapter.send({ prompt: "Say hi" });
    expect(res.text).toBe("Hello Luka");
    expect(res.conversationId).toBe("sess-1");
    expect(calls[0].args).toContain("--output-format");
    expect(calls[0].args).toContain("stream-json");
    expect(calls[0].env?.ANTHROPIC_API_KEY).toBe("sk-personal");
  });

  it("falls back to delta text for unknown NDJSON / non-JSON lines", () => {
    const events = parseClaudeNdjsonLine("plain stdout line");
    expect(events[0].type).toBe("delta");
    expect(events[0].text).toContain("plain stdout line");
  });
});

describe("AntigravityAdapter", () => {
  it("parses JSON response on send() and passes default model + conversation", async () => {
    const { spawnFn, calls } = createFakeSpawn([
      JSON.stringify({ text: "Scanned 12 files.", conversationId: "conv-99" })
    ]);

    const adapter = new AntigravityAdapter({
      bin: "agy",
      workspace: "/tmp/ws",
      spawnFn,
      checkBinary: async () => true
    });

    const res = await adapter.send({ prompt: "Audit repo", conversationId: "conv-98" });
    expect(res.text).toBe("Scanned 12 files.");
    expect(res.conversationId).toBe("conv-99");
    expect(calls[0].args).toContain("gemini-4-hydrogen-high");
    expect(calls[0].args).toContain("--conversation");
    expect(calls[0].args).toContain("conv-98");
    expect(calls[0].cwd).toBe("/tmp/ws");
  });

  it("defensively converts unknown NDJSON shapes into raw text events", () => {
    const unknown = parseAntigravityNdjsonLine('{"mystery":42}');
    expect(unknown[0].type).toBe("delta");
    expect(unknown[0].text).toContain('"mystery":42');

    const raw = parseAntigravityNdjsonLine("not json at all");
    expect(raw[0].type).toBe("delta");
    expect(raw[0].text).toContain("not json at all");
  });
});

describe("GrokBotAdapter & GrokModelAdapter", () => {
  it("writes outbox file when no webhook is set and accepts reply via submitReply", async () => {
    const hubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-"));
    tempDirs.push(hubDir);

    const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
    const res = await grok.send({ prompt: "Summarize AI news", conversationId: "req1" });

    expect(res.pending).toBe(true);
    expect(res.resultPath).toBe(".hub/inbox/grok-req1.md");
    const outboxText = await fs.readFile(path.join(hubDir, ".hub/outbox/grok-req1.md"), "utf8");
    expect(outboxText).toContain("Summarize AI news");

    const replyRes = await grok.submitReply("req1", "Here is the summary.");
    expect(replyRes.pending).toBe(false);
    expect(replyRes.text).toBe("Here is the summary.");
    expect(await grok.readReply("req1")).toBe("Here is the summary.");
  });

  it("triggers GROK_BOT_WEBHOOK_URL with injected fetch and secret header", async () => {
    const hubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-wh-"));
    tempDirs.push(hubDir);

    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    const grok = new GrokBotAdapter({
      hubDir,
      webhookUrl: "https://example.invalid/grok-routine",
      webhookSecret: "sec-123",
      fetchFn: async (input, init) => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      }
    });

    const res = await grok.send({ prompt: "Daily digest", conversationId: "wh1" });
    expect(capturedUrl).toBe("https://example.invalid/grok-routine");
    expect(capturedHeaders["x-webhook-secret"]).toBe("sec-123");
    expect(res.pending).toBe(true);
    expect(res.resultPath).toBe(".hub/inbox/grok-wh1.md");
  });

  it("disables GrokModelAdapter without XAI_API_KEY and uses injected fetch when set", async () => {
    const disabled = new GrokModelAdapter({ apiKey: "" });
    expect(await disabled.available()).toBe(false);
    const errRes = await disabled.send({ prompt: "hi" });
    expect(errRes.error).toContain("disabled");

    let authHeader = "";
    const enabled = new GrokModelAdapter({
      apiKey: "xai-test-key",
      fetchFn: async (_url, init) => {
        authHeader = (init?.headers as Record<string, string>).authorization ?? "";
        return new Response(JSON.stringify({ id: "resp_1", output_text: "Grok API reply" }), {
          status: 200
        });
      }
    });
    expect(await enabled.available()).toBe(true);
    const okRes = await enabled.send({ prompt: "hi" });
    expect(authHeader).toBe("Bearer xai-test-key");
    expect(okRes.text).toBe("Grok API reply");
  });
});
