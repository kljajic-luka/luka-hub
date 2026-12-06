import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  agySupportError,
  AntigravityAdapter,
  interpretAgyResult,
  buildAntigravityChildEnv,
  parseAgyHelp,
  parseAntigravityNdjsonLine
} from "../src/adapters/antigravityAdapter.js";
import {
  applyAgentGuards,
  BLOCKED_PUSH_SCHEME,
  CLAUDE_DISALLOWED_TOOLS,
  editModeIdentityError
} from "../src/adapters/agentGuards.js";
import {
  buildClaudeChildEnv,
  claudeConfigIsolationError,
  ClaudeCodeAdapter,
  parseClaudeNdjsonLine
} from "../src/adapters/claudeCodeAdapter.js";
import { finalTurnText } from "../src/adapters/spawnUtils.js";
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

const PERSONAL_CLAUDE_DIR = "/home/luka/.claude-personal";
const HOST_CLAUDE_DIR = "/home/luka/.claude";
const PERSONAL_IDENTITY = { name: "Luka", email: "luka@example.com" };

/** A plausible `agy --help` so tests never depend on the real CLI's flags. */
const AGY_HELP = `Usage: agy [options] [prompt]
  -p, --print                 Print response and exit
  --model <model>             Model to use
  --mode <plan|accept-edits>  Permission mode
  --output-format <json|stream-json>
  --conversation <id>         Continue a conversation
  --dangerously-skip-permissions  Auto-approve all tool permission requests without prompting
`;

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
      claudeConfigDir: PERSONAL_CLAUDE_DIR,
      hostDefaultConfigDir: HOST_CLAUDE_DIR,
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

  it("passes --permission-mode plan in ask mode and bypassPermissions in edit mode while scrubbing work env", async () => {
    const { spawnFn, calls } = createFakeSpawn([
      '{"type":"result","result":"Planned","usage":{"input_tokens":50,"output_tokens":20}}\n'
    ]);
    const adapter = new ClaudeCodeAdapter({
      bin: "claude",
      claudeConfigDir: PERSONAL_CLAUDE_DIR,
      hostDefaultConfigDir: HOST_CLAUDE_DIR,
      spawnFn,
      checkBinary: async () => true,
      baseEnv: {
        PATH: "/usr/bin",
        HIREAI_SECRET: "leaked",
        NEBCORE_API: "leaked"
      }
    });

    const askRes = await adapter.send({ prompt: "Inspect", cwd: "/tmp/repo-a", executionMode: "ask" });
    expect(askRes.usage?.status).toBe("ok");
    expect(askRes.usage?.inputTokens).toBe(50);
    expect(calls[0].cwd).toBe("/tmp/repo-a");
    expect(calls[0].args).toContain("--permission-mode");
    expect(calls[0].args).toContain("plan");
    expect(calls[0].env?.HIREAI_SECRET).toBeUndefined();
    expect(calls[0].env?.NEBCORE_API).toBeUndefined();

    const editSpawn = createFakeSpawn([
      '{"type":"result","is_error":true,"result":"Rate limit exceeded; try again in 10 minutes"}\n'
    ]);
    const editAdapter = new ClaudeCodeAdapter({
      bin: "claude",
      claudeConfigDir: PERSONAL_CLAUDE_DIR,
      hostDefaultConfigDir: HOST_CLAUDE_DIR,
      spawnFn: editSpawn.spawnFn,
      checkBinary: async () => true
    });
    const editRes = await editAdapter.send({
      prompt: "Implement fix",
      cwd: "/tmp/wt-1",
      executionMode: "edit",
      gitIdentity: PERSONAL_IDENTITY
    });
    for (const tool of CLAUDE_DISALLOWED_TOOLS) {
      expect(editSpawn.calls[0].args).toContain(tool);
    }
    expect(editSpawn.calls[0].env?.GIT_AUTHOR_EMAIL).toBe(PERSONAL_IDENTITY.email);
    expect(editSpawn.calls[0].env?.GIT_COMMITTER_EMAIL).toBe(PERSONAL_IDENTITY.email);
    expect(editSpawn.calls[0].args).toContain("bypassPermissions");
    expect(editSpawn.calls[0].cwd).toBe("/tmp/wt-1");
    expect(editRes.error).toContain("Rate limit exceeded");
    expect(editRes.usage?.status).toBe("rate_limited");
    expect(editRes.usage?.suggestedHandoffTo).toBe("antigravity");
    expect(editRes.usage?.label).toMatch(/^Cooldown until \d{2}:\d{2}$/);
  });

  it("refuses to run with the host's default ~/.claude (work login) or no config dir", async () => {
    expect(claudeConfigIsolationError(undefined, HOST_CLAUDE_DIR)).toMatch(/CLAUDE_CONFIG_DIR/);
    expect(claudeConfigIsolationError(HOST_CLAUDE_DIR, HOST_CLAUDE_DIR)).toMatch(/claude-personal/);
    expect(claudeConfigIsolationError(PERSONAL_CLAUDE_DIR, HOST_CLAUDE_DIR)).toBeUndefined();

    const { spawnFn, calls } = createFakeSpawn(['{"type":"result","result":"nope"}\n']);
    const adapter = new ClaudeCodeAdapter({
      bin: "claude",
      claudeConfigDir: HOST_CLAUDE_DIR,
      hostDefaultConfigDir: HOST_CLAUDE_DIR,
      spawnFn,
      checkBinary: async () => true
    });
    expect(await adapter.available()).toBe(false);
    expect(await adapter.diagnose()).toMatch(/CLAUDE_CONFIG_DIR/);
    const res = await adapter.send({ prompt: "hi" });
    expect(res.error).toMatch(/CLAUDE_CONFIG_DIR/);
    expect(calls).toHaveLength(0);
  });

  it("refuses edit mode without a personal git identity and never spawns", async () => {
    const { spawnFn, calls } = createFakeSpawn(['{"type":"result","result":"edited"}\n']);
    const adapter = new ClaudeCodeAdapter({
      bin: "claude",
      claudeConfigDir: PERSONAL_CLAUDE_DIR,
      hostDefaultConfigDir: HOST_CLAUDE_DIR,
      spawnFn,
      checkBinary: async () => true
    });
    const res = await adapter.send({ prompt: "edit", cwd: "/tmp/wt", executionMode: "edit" });
    expect(res.error).toMatch(/personal git identity/);
    expect(calls).toHaveLength(0);
  });

  it("keeps the final result instead of only the first step's narration", async () => {
    const { spawnFn } = createFakeSpawn([
      '{"type":"assistant","message":{"content":[{"type":"text","text":"Let me look at the files."}]}}\n',
      '{"type":"assistant","message":{"content":[{"type":"text","text":"Running tests now."}]}}\n',
      '{"type":"result","result":"All 3 bugs fixed; tests pass."}\n'
    ]);
    const adapter = new ClaudeCodeAdapter({
      bin: "claude",
      claudeConfigDir: PERSONAL_CLAUDE_DIR,
      hostDefaultConfigDir: HOST_CLAUDE_DIR,
      spawnFn,
      checkBinary: async () => true
    });
    const res = await adapter.send({ prompt: "fix" });
    expect(res.text).toBe("All 3 bugs fixed; tests pass.");
    expect(finalTurnText("step one\n\nstep two", "")).toBe("step one\n\nstep two");
    expect(finalTurnText("step one", "final")).toBe("final");
  });
});

describe("agent guards", () => {
  it("blocks every git push scheme, logs gh out and strips deploy tokens", () => {
    const env = applyAgentGuards(
      {
        PATH: "/usr/bin",
        GH_TOKEN: "ghp_x",
        GITHUB_TOKEN: "ghp_y",
        CLOUDFLARE_API_TOKEN: "cf",
        GIT_AUTHOR_EMAIL: "work@company.example",
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "core.autocrlf",
        GIT_CONFIG_VALUE_0: "false"
      },
      { gitIdentity: PERSONAL_IDENTITY }
    );
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.CLOUDFLARE_API_TOKEN).toBeUndefined();
    expect(env.GH_CONFIG_DIR).toBeTruthy();
    expect(env.GIT_AUTHOR_EMAIL).toBe(PERSONAL_IDENTITY.email);
    expect(env.GIT_CONFIG_KEY_0).toBe("core.autocrlf");
    const count = Number(env.GIT_CONFIG_COUNT);
    const pushRewrites: string[] = [];
    for (let i = 0; i < count; i += 1) {
      if (env[`GIT_CONFIG_KEY_${i}`] === `url.${BLOCKED_PUSH_SCHEME}.pushInsteadOf`) {
        pushRewrites.push(String(env[`GIT_CONFIG_VALUE_${i}`]));
      }
    }
    expect(pushRewrites).toEqual(
      expect.arrayContaining(["https://", "ssh://", "git@", "file://"])
    );
  });

  it("only requires an identity in edit mode", () => {
    expect(editModeIdentityError("ask", undefined)).toBeUndefined();
    expect(editModeIdentityError("edit", undefined)).toMatch(/identity/);
    expect(editModeIdentityError("edit", { name: "Luka", email: " " })).toMatch(/identity/);
    expect(editModeIdentityError("edit", PERSONAL_IDENTITY)).toBeUndefined();
  });
});

describe("AntigravityAdapter", () => {
  it("scrubs company env and AGY_ACCOUNT on Antigravity child processes", () => {
    const clean = buildAntigravityChildEnv(
      {
        PATH: "/usr/bin",
        HIREAI_TOKEN: "company",
        NEBGUARD_KEY: "company",
        GEMINI_API_KEY: "ambient-key",
        AGY_ACCOUNT: "alt-account"
      },
      { geminiApiKey: "single-personal-key" }
    );
    expect(clean.PATH).toBe("/usr/bin");
    expect(clean.HIREAI_TOKEN).toBeUndefined();
    expect(clean.NEBGUARD_KEY).toBeUndefined();
    expect(clean.AGY_ACCOUNT).toBeUndefined();
    expect(clean.GEMINI_API_KEY).toBe("single-personal-key");
  });

  it("parses JSON response on send() and passes ask vs edit mode + cwd", async () => {
    const { spawnFn, calls } = createFakeSpawn([
      JSON.stringify({ text: "Scanned 12 files.", conversationId: "conv-99" })
    ]);

    const adapter = new AntigravityAdapter({
      bin: "agy",
      workspace: "/tmp/ws",
      model: "configured-model",
      helpText: AGY_HELP,
      spawnFn,
      checkBinary: async () => true
    });

    const res = await adapter.send({
      prompt: "Audit repo",
      conversationId: "conv-98",
      cwd: "/tmp/wt-2",
      executionMode: "ask"
    });
    expect(res.text).toBe("Scanned 12 files.");
    expect(res.conversationId).toBe("conv-99");
    expect(res.usage?.status).toBe("ok");
    expect(calls[0].args).toContain("configured-model");
    expect(calls[0].args).toContain("--mode");
    expect(calls[0].args).toContain("plan");
    expect(calls[0].args).toContain("--conversation");
    expect(calls[0].args).toContain("conv-98");
    // Prompt is always last so Go-style flag parsing never drops --mode/--output-format.
    expect(calls[0].args.at(-2)).toBe("-p");
    expect(calls[0].args.at(-1)).toContain("Audit repo");
    expect(calls[0].cwd).toBe("/tmp/wt-2");

    const editSpawn = createFakeSpawn([""], 1, "429 RESOURCE_EXHAUSTED: retry after 60 seconds");
    const editAdapter = new AntigravityAdapter({
      bin: "agy",
      model: "",
      helpText: AGY_HELP,
      spawnFn: editSpawn.spawnFn,
      checkBinary: async () => true
    });
    const editRes = await editAdapter.send({
      prompt: "Edit files",
      executionMode: "edit",
      gitIdentity: PERSONAL_IDENTITY
    });
    expect(editSpawn.calls[0].args).not.toContain("--model");
    // Edit = Antigravity "turbo": every tool permission auto-approved.
    expect(editSpawn.calls[0].args).toContain("--dangerously-skip-permissions");
    expect(calls[0].args).not.toContain("--dangerously-skip-permissions");
    expect(editSpawn.calls[0].env?.GIT_COMMITTER_EMAIL).toBe(PERSONAL_IDENTITY.email);
    expect(editSpawn.calls[0].args).toContain("accept-edits");
    expect(editRes.usage?.status).toBe("rate_limited");
    expect(editRes.usage?.suggestedHandoffTo).toBe("claude");
  });

  it("keeps unknown NDJSON shapes as raw events without dumping JSON into the reply", () => {
    const unknown = parseAntigravityNdjsonLine('{"mystery":42}');
    expect(unknown[0].type).toBe("delta");
    expect(unknown[0].text).toBe("");
    expect(JSON.stringify(unknown[0].raw)).toContain('"mystery":42');

    const raw = parseAntigravityNdjsonLine("not json at all");
    expect(raw[0].type).toBe("delta");
    expect(raw[0].text).toContain("not json at all");
  });

  it("parses agy 1.5 stream-json (step_update deltas + result) into the final answer", async () => {
    // Trimmed from a real `agy --mode plan --output-format stream-json -p ...` run.
    const lines = [
      '{"event":"init","conversation_id":"c-1","init":{"cwd":"/tmp/x","tools":["write_file"]}}',
      '{"event":"step_update","step_update":{"conversation_id":"c-1","step_index":0,"state":"DONE","step_type":"user_input"}}',
      '{"event":"step_update","step_update":{"conversation_id":"c-1","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Hello "}}',
      '{"event":"step_update","step_update":{"conversation_id":"c-1","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Luka"}}',
      '{"event":"step_update","step_update":{"conversation_id":"c-1","step_index":2,"state":"ERROR","step_type":"tool","tool_name":"write_file","tool_info":{"name":"write_file","error":{"type":"TOOL_ERROR","message":"permission check failed"}}}}',
      '{"event":"result","result":{"conversation_id":"c-1","status":"SUCCESS","response":"Hello Luka\\n","num_turns":1,"usage":{"input_tokens":10,"output_tokens":5},"denied_actions":[{"action":"write_file","display_name":"Edit"}]}}'
    ];
    const { spawnFn } = createFakeSpawn(lines.map((l) => `${l}\n`));
    const adapter = new AntigravityAdapter({
      bin: "agy",
      helpText: AGY_HELP,
      spawnFn,
      checkBinary: async () => true
    });
    const events: Array<{ type: string; text?: string }> = [];
    for await (const ev of adapter.stream({ prompt: "hi" })) events.push(ev);
    const deltas = events.filter((e) => e.type === "delta").map((e) => e.text).join("");
    expect(deltas).toBe("Hello Luka");
    const done = events.find((e) => e.type === "done");
    expect(done?.text).toContain("Hello Luka");
    expect(done?.text).toContain("not allowed to: Edit");
    expect(events.map((e) => e.text ?? "").join("")).not.toContain("permission check failed");
  });

  it("reads agy --output-format json results and flags non-success status", async () => {
    const { spawnFn } = createFakeSpawn([
      '{"conversation_id":"c-2","status":"SUCCESS","response":"json ok\\n","usage":{"input_tokens":3,"output_tokens":2}}'
    ]);
    const adapter = new AntigravityAdapter({
      bin: "agy",
      helpText: AGY_HELP,
      spawnFn,
      checkBinary: async () => true
    });
    const res = await adapter.send({ prompt: "hi" });
    expect(res.text).toBe("json ok");
    expect(res.conversationId).toBe("c-2");
    expect(res.usage?.inputTokens).toBe(3);

    expect(interpretAgyResult({ status: "FAILED", response: "" }).error).toMatch(/FAILED/);
  });

  it("refuses to run when agy --help lacks the flags the hub relies on", async () => {
    const support = parseAgyHelp("Usage: agy [command]\n  chat   Start a chat\n");
    expect(agySupportError(support, { askMode: "plan", editMode: "accept-edits" })).toMatch(/-p|--mode/);
    expect(
      agySupportError(parseAgyHelp(AGY_HELP), { askMode: "plan", editMode: "accept-edits" })
    ).toBeUndefined();

    const { spawnFn, calls } = createFakeSpawn(['{"text":"should not run"}']);
    const adapter = new AntigravityAdapter({
      bin: "agy",
      helpText: "Usage: agy [command]\n",
      spawnFn,
      checkBinary: async () => true
    });
    expect(await adapter.available()).toBe(false);
    expect(await adapter.diagnose()).toBeTruthy();
    const res = await adapter.send({ prompt: "hi" });
    expect(res.error).toBeTruthy();
    expect(calls).toHaveLength(0);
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

  it("supports multi-persona prompt packing and per-persona webhooks", async () => {
    const hubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-persona-"));
    tempDirs.push(hubDir);

    let hitUrl = "";
    const grok = new GrokBotAdapter({
      hubDir,
      webhookUrl: "https://example.invalid/default",
      personaWebhookUrls: {
        "grok-critic": "https://example.invalid/critic"
      },
      fetchFn: async (url) => {
        hitUrl = String(url);
        return new Response("{}", { status: 202 });
      }
    });

    const res = await grok.send({
      prompt: "Challenge our caching plan",
      conversationId: "crit1",
      workspaceName: "luka-ai-hub",
      context: "STATE: Phase 3",
      persona: {
        id: "grok-critic",
        handle: "@grok-critic",
        name: "Strategist & Critic",
        role: "Strategist & Critic",
        content: "Challenge assumptions."
      }
    });

    expect(hitUrl).toBe("https://example.invalid/critic");
    expect(res.webhookTriggered).toBe(true);
    expect(res.persona?.handle).toBe("@grok-critic");
    expect(res.packedPrompt).toContain("Persona: @grok-critic");
    expect(res.packedPrompt).toContain("Challenge assumptions.");
    expect(res.packedPrompt).toContain("Workspace: luka-ai-hub");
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
