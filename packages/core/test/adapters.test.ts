import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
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
  isAgyResumeRefusal,
  parseAgyHelp,
  parseAntigravityNdjsonLine
} from "../src/adapters/antigravityAdapter.js";
import { inferContextWindow, sanitizeContextUsage } from "../src/adapters/usageParser.js";
import {
  applyAgentGuards,
  BLOCKED_PUSH_SCHEME,
  CLAUDE_DISALLOWED_TOOLS,
  CLAUDE_PR_DISALLOWED_TOOLS,
  editModeIdentityError,
  ensurePersonalGhWrapper,
  ensureSafeGitPrePushHook
} from "../src/adapters/agentGuards.js";
import {
  buildClaudeChildEnv,
  claudeConfigIsolationError,
  ClaudeCodeAdapter,
  isClaudeResumeRefusal,
  parseClaudeNdjsonLine
} from "../src/adapters/claudeCodeAdapter.js";
import { collectStreamEvents, finalTurnText, streamChildProcessNdjson } from "../src/adapters/spawnUtils.js";
import { GrokBotAdapter, HUB_WEBHOOK_SIGNATURE_HEADER } from "../src/adapters/grokBotAdapter.js";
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

  it("enables --include-partial-messages, unwraps stream_event deltas, and deduplicates trailing assistant summary blocks", async () => {
    const startEv = parseClaudeNdjsonLine(
      JSON.stringify({
        type: "stream_event",
        session_id: "sess-stream",
        event: {
          type: "message_start",
          message: { model: "claude-sonnet-4-6", usage: { input_tokens: 100 } }
        }
      })
    );
    expect(startEv).toHaveLength(1);
    expect(startEv[0]).toMatchObject({ type: "start", model: "claude-sonnet-4-6", conversationId: "sess-stream" });

    expect(
      parseClaudeNdjsonLine(
        JSON.stringify({
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: '{"a":' } }
        })
      )
    ).toEqual([]);

    const { spawnFn, calls } = createFakeSpawn([
      '{"type":"system","session_id":"sess-stream","model":"claude-sonnet-4-6"}\n',
      '{"type":"stream_event","session_id":"sess-stream","event":{"type":"message_start","message":{"model":"claude-sonnet-4-6"}}}\n',
      '{"type":"stream_event","session_id":"sess-stream","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Inspecting..."}}}\n',
      '{"type":"stream_event","session_id":"sess-stream","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Let me check"}}}\n',
      '{"type":"stream_event","session_id":"sess-stream","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":" the file."}}}\n',
      '{"type":"assistant","session_id":"sess-stream","message":{"content":[{"type":"thinking","thinking":"Inspecting..."},{"type":"text","text":"Let me check the file."},{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"src/App.tsx"}}],"usage":{"input_tokens":1200}}}\n',
      '{"type":"user","session_id":"sess-stream","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}\n',
      '{"type":"stream_event","session_id":"sess-stream","event":{"type":"message_start","message":{"model":"claude-sonnet-4-6"}}}\n',
      '{"type":"stream_event","session_id":"sess-stream","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Fixed!"}}}\n',
      '{"type":"assistant","session_id":"sess-stream","message":{"content":[{"type":"text","text":"Fixed!"}],"usage":{"input_tokens":1500,"output_tokens":20}}}\n',
      '{"type":"result","session_id":"sess-stream","result":"Fixed!","usage":{"input_tokens":1500,"output_tokens":20}}\n'
    ]);

    const adapter = new ClaudeCodeAdapter({
      bin: "claude",
      claudeConfigDir: PERSONAL_CLAUDE_DIR,
      hostDefaultConfigDir: HOST_CLAUDE_DIR,
      spawnFn,
      checkBinary: async () => true
    });

    const events = [];
    for await (const ev of adapter.stream({ prompt: "Check and fix" })) {
      events.push(ev);
    }

    expect(calls[0].args).toContain("--include-partial-messages");

    const thinkingTexts = events.filter((e) => e.type === "thinking").map((e) => e.text);
    expect(thinkingTexts).toEqual(["Inspecting..."]);

    const messageBlocks = events.filter((e) => e.type === "message");
    expect(messageBlocks).toEqual([]);

    const streamedText = events
      .filter((e) => e.type === "delta" && e.text)
      .map((e) => e.text)
      .join("");
    expect(streamedText).toBe("Let me check the file.\n\nFixed!");

    const toolEvents = events.filter((e) => e.type === "tool");
    expect(toolEvents).toHaveLength(2);
    expect(toolEvents[0]).toMatchObject({ text: "Read", toolDetail: "src/App.tsx", toolStatus: "running" });
    expect(toolEvents[1]).toMatchObject({ toolId: "t1", toolStatus: "done" });

    // Trailing assistant message without tool_use still preserved contextUsage when its text was deduped
    const usageUpdates = events.filter((e) => e.contextUsage?.usedTokens === 1500);
    expect(usageUpdates.length).toBeGreaterThanOrEqual(1);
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

  it("strips the watch loop's read-only GitHub token and the ntfy token (ADR 0024)", () => {
    const env = applyAgentGuards({
      PATH: "/usr/bin",
      HUB_GITHUB_READ_TOKEN: "github_pat_x",
      HUB_PUSH_NTFY_TOKEN: "tk_x",
      HUB_DROP_GITHUB_TOKEN: "github_pat_drop",
      GROK_BOT_WEBHOOK_SECRET: "whsec_x",
      HUB_PUSH_NTFY_TOPIC: "brief"
    });
    expect(env.HUB_GITHUB_READ_TOKEN).toBeUndefined();
    expect(env.HUB_PUSH_NTFY_TOKEN).toBeUndefined();
    expect(env.HUB_DROP_GITHUB_TOKEN).toBeUndefined();
    expect(env.GROK_BOT_WEBHOOK_SECRET).toBeUndefined();
    expect(env.HUB_PUSH_NTFY_TOPIC).toBe("brief");
  });

  it("only requires an identity in edit mode", () => {
    expect(editModeIdentityError("ask", undefined)).toBeUndefined();
    expect(editModeIdentityError("edit", undefined)).toMatch(/identity/);
    expect(editModeIdentityError("edit", { name: "Luka", email: " " })).toMatch(/identity/);
    expect(editModeIdentityError("edit", PERSONAL_IDENTITY)).toBeUndefined();
  });

  it("allows PR workflow safely when enabled: hooks block main/work remotes and deploy secrets stay stripped", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-pr-hook-"));
    tempDirs.push(dir);
    const hookPath = ensureSafeGitPrePushHook(dir, "kljajic-luka");

    const env = applyAgentGuards(
      {
        PATH: "/usr/bin",
        CLOUDFLARE_API_TOKEN: "cf-secret",
        HUB_PUSH_NTFY_TOKEN: "ntfy-secret",
        HUB_GITHUB_READ_TOKEN: "read-secret",
        GH_TOKEN: "ambient-token"
      },
      {
        gitIdentity: PERSONAL_IDENTITY,
        allowPrWorkflow: true,
        personalGhConfigDir: "/Users/luka/.config/gh",
        gitGuardHooksDir: dir
      }
    );

    expect(env.CLOUDFLARE_API_TOKEN).toBeUndefined();
    expect(env.HUB_PUSH_NTFY_TOKEN).toBeUndefined();
    expect(env.HUB_GITHUB_READ_TOKEN).toBeUndefined();
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.GH_CONFIG_DIR).toBe("/Users/luka/.config/gh");
    expect(env.GIT_CONFIG_KEY_0).toBe("core.hooksPath");
    expect(env.GIT_CONFIG_VALUE_0).toBe(dir);
    expect(CLAUDE_PR_DISALLOWED_TOOLS).toContain("Bash(git push origin main:*)");
    expect(CLAUDE_PR_DISALLOWED_TOOLS).not.toContain("Bash(gh:*)");

    // Feature branch on personal repo passes the pre-push hook.
    execFileSync(hookPath, ["origin", "https://github.com/kljajic-luka/luka-hub.git"], {
      input: "refs/heads/feat/test abc refs/heads/feat/test def\n"
    });

    // Direct push to main fails.
    expect(() =>
      execFileSync(hookPath, ["origin", "https://github.com/kljajic-luka/luka-hub.git"], {
        input: "refs/heads/main abc refs/heads/main def\n"
      })
    ).toThrow();

    // Work/company remote fails even on a feature branch.
    expect(() =>
      execFileSync(hookPath, ["origin", "https://github.com/hireai-org/secret-repo.git"], {
        input: "refs/heads/feat/test abc refs/heads/feat/test def\n"
      })
    ).toThrow();
  });

  it("ensurePersonalGhWrapper writes a gh shim that restores host HOME and GH_CONFIG_DIR and configures git credential helper", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "luka-gh-shim-"));
    tempDirs.push(tmp);

    const fakeBinDir = path.join(tmp, "real-bin");
    const realGh = path.join(fakeBinDir, "gh");
    const shimDir = path.join(tmp, "shim-bin");
    const hostHome = path.join(tmp, "host-home");
    const isolatedHome = path.join(tmp, "agy-1");
    const ghConfigDir = path.join(hostHome, ".config", "gh");
    await fs.mkdir(fakeBinDir, { recursive: true });
    await fs.mkdir(isolatedHome, { recursive: true });
    await fs.writeFile(
      realGh,
      '#!/bin/sh\nprintf "HOME=%s|GH=%s|ARGS=%s\\n" "$HOME" "$GH_CONFIG_DIR" "$*"\n',
      { mode: 0o755 }
    );

    const shimPath = ensurePersonalGhWrapper(shimDir, {
      hostHome,
      personalGhConfigDir: ghConfigDir,
      pathEnv: `${shimDir}${path.delimiter}${fakeBinDir}`
    });
    expect(shimPath).toBe(path.join(shimDir, "gh"));

    const env = applyAgentGuards(
      { PATH: `${fakeBinDir}:/usr/bin`, HOME: isolatedHome, GH_TOKEN: "ambient-leak" },
      {
        gitIdentity: PERSONAL_IDENTITY,
        allowPrWorkflow: true,
        personalGhConfigDir: ghConfigDir,
        gitGuardHooksDir: path.join(tmp, "hooks"),
        ghShimDir: shimDir
      }
    );

    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.PATH?.split(path.delimiter)[0]).toBe(shimDir);

    // Executing `gh` from the isolated HOME uses the shim and restores host HOME + GH_CONFIG_DIR.
    const out = execFileSync("gh", ["auth", "status"], { env, encoding: "utf8" }).trim();
    expect(out).toBe(`HOME=${hostHome}|GH=${ghConfigDir}|ARGS=auth status`);

    // Real `git config` sees the reset ("") + shim credential helper alongside core.hooksPath.
    const helpers = execFileSync("git", ["config", "--get-all", "credential.https://github.com.helper"], {
      env,
      encoding: "utf8"
    })
      .replace(/\r?\n$/, "")
      .split(/\r?\n/);
    expect(helpers).toEqual(["", `!'${shimPath}' auth git-credential`]);
    expect(execFileSync("git", ["config", "core.hooksPath"], { env, encoding: "utf8" }).trim()).toBe(
      path.join(tmp, "hooks")
    );
  });

  it("ignores ghShimDir when allowPrWorkflow is false", () => {
    const env = applyAgentGuards(
      { PATH: "/usr/bin:/bin", HOME: "/hub/.hub/agy-accounts/1" },
      { allowPrWorkflow: false, ghShimDir: "/hub/.hub/bin" }
    );
    expect(env.PATH).toBe("/usr/bin:/bin");
    const keys = Object.entries(env)
      .filter(([k]) => k.startsWith("GIT_CONFIG_KEY_"))
      .map(([, v]) => v);
    expect(keys).not.toContain("credential.https://github.com.helper");
  });
});

describe("AntigravityAdapter", () => {
  it("scrubs company env, AGY_ACCOUNT and every ambient Google key on Antigravity child processes", () => {
    const clean = buildAntigravityChildEnv(
      {
        PATH: "/usr/bin",
        HOME: "/Users/luka",
        HIREAI_TOKEN: "company",
        NEBGUARD_KEY: "company",
        GEMINI_API_KEY: "ambient-key",
        GOOGLE_API_KEY: "ambient-google",
        AGY_ACCOUNT: "alt-account"
      },
      { home: "/hub/.hub/agy-accounts/2" }
    );
    expect(clean.PATH).toBe("/usr/bin");
    expect(clean.HOME).toBe("/hub/.hub/agy-accounts/2");
    expect(clean.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1");
    expect(clean.HIREAI_TOKEN).toBeUndefined();
    expect(clean.NEBGUARD_KEY).toBeUndefined();
    expect(clean.AGY_ACCOUNT).toBeUndefined();
    expect(clean.GEMINI_API_KEY).toBeUndefined();
    expect(clean.GOOGLE_API_KEY).toBeUndefined();
    // No account folder: the host login (HOME untouched, host keychain left enabled).
    const hostEnv = buildAntigravityChildEnv({ HOME: "/Users/luka" });
    expect(hostEnv.HOME).toBe("/Users/luka");
    expect(hostEnv.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined();
    // Even when inherited (a hub or test started from an account-scoped agy shell).
    const inherited = buildAntigravityChildEnv({ HOME: "/Users/luka", AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1" });
    expect(inherited.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined();
  });

  it("runs every turn in the account home resolved for that turn (ADR 0013)", async () => {
    let active: string | undefined = "/hub/agy-accounts/1";
    const seen: Array<string | undefined> = [];
    const { spawnFn, calls } = createFakeSpawn([JSON.stringify({ text: "ok", conversationId: "conv-1" })]);
    const adapter = new AntigravityAdapter({
      bin: "agy",
      helpText: AGY_HELP,
      spawnFn,
      checkBinary: async () => true,
      baseEnv: { PATH: "/usr/bin", HOME: "/Users/luka", GEMINI_API_KEY: "ambient" },
      resolveAccountHome: async (req) => {
        seen.push(req.conversationId);
        return active;
      }
    });

    await adapter.send({ prompt: "one", executionMode: "ask", conversationId: "conv-1" });
    expect(calls[0].env?.HOME).toBe("/hub/agy-accounts/1");
    expect(calls[0].env?.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1");
    expect(calls[0].env?.GEMINI_API_KEY).toBeUndefined();
    active = "/hub/agy-accounts/3";
    await adapter.send({ prompt: "two", executionMode: "ask" });
    expect(calls[1].env?.HOME).toBe("/hub/agy-accounts/3");
    expect(calls[1].env?.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1");
    active = undefined;
    await adapter.send({ prompt: "three", executionMode: "ask" });
    expect(calls[2].env?.HOME).toBe("/Users/luka");
    expect(calls[2].env?.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined();
    // The resolver sees the conversation, so the hub can copy its files first.
    expect(seen).toEqual(["conv-1", undefined, undefined]);
  });

  it("refuses the turn instead of silently using another login when the account can't be prepared", async () => {
    const { spawnFn, calls } = createFakeSpawn([JSON.stringify({ text: "ok" })]);
    const adapter = new AntigravityAdapter({
      helpText: AGY_HELP,
      spawnFn,
      checkBinary: async () => true,
      resolveAccountHome: () => {
        throw new Error("account 2 is not signed in");
      }
    });
    const res = await adapter.send({ prompt: "hi", executionMode: "ask" });
    expect(res.error).toMatch(/account 2 is not signed in/);
    expect(calls).toHaveLength(0);
  });

  it("recognizes agy's resume refusals", () => {
    expect(isAgyResumeRefusal('conversation "0b5e2c1e" not found')).toBe(true);
    expect(isAgyResumeRefusal('Antigravity finished with status ERROR: conversation "x" not found')).toBe(true);
    expect(isAgyResumeRefusal("conversation belongs to another user: permission denied")).toBe(true);
    expect(isAgyResumeRefusal("quota exceeded")).toBe(false);
    expect(isAgyResumeRefusal("file not found")).toBe(false);
    expect(isAgyResumeRefusal(undefined)).toBe(false);
  });

  it("reruns once fresh with the handoff brief when agy refuses to resume (send)", async () => {
    const outputs = [
      {
        stdout: JSON.stringify({ conversation_id: "old", status: "ERROR", response: "", error: 'conversation "old" not found' }),
        code: 1
      },
      { stdout: JSON.stringify({ conversation_id: "new-conv", status: "SUCCESS", response: "Continuing." }), code: 0 }
    ];
    const calls: string[][] = [];
    const spawnFn: SpawnLike = (_command, args) => {
      calls.push(args);
      const out = outputs[calls.length - 1]!;
      const emitter = new EventEmitter();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      queueMicrotask(() => {
        stdout.end(out.stdout);
        stderr.end();
        emitter.emit("close", out.code, null);
      });
      return Object.assign(emitter, { stdout, stderr, kill: () => true }) as unknown as ChildProcessLike;
    };
    const adapter = new AntigravityAdapter({ helpText: AGY_HELP, spawnFn, checkBinary: async () => true });
    const res = await adapter.send({
      prompt: "next step",
      context: "resumed context",
      conversationId: "old",
      resumeFallbackContext: "=== COMPACTED SESSION HANDOFF ===\nGoal: ship it",
      executionMode: "ask"
    });
    expect(res.error).toBeUndefined();
    expect(res.text).toBe("Continuing.");
    expect(res.conversationId).toBe("new-conv");
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("--conversation");
    expect(calls[1]).not.toContain("--conversation");
    expect(calls[1].at(-1)).toContain("Goal: ship it");
  });

  it("reruns fresh when the streamed result refuses the resume, and leaves other errors alone", async () => {
    const refusal = JSON.stringify({
      event: "result",
      result: { conversation_id: "old", status: "ERROR", response: "", error: 'conversation "old" not found' }
    });
    const ok = JSON.stringify({ event: "result", result: { conversation_id: "new-conv", status: "SUCCESS", response: "Fresh answer." } });
    const scripts = [[refusal], [ok]];
    const calls: string[][] = [];
    const spawnFn: SpawnLike = (_command, args) => {
      calls.push(args);
      const lines = scripts[calls.length - 1] ?? [];
      const emitter = new EventEmitter();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      queueMicrotask(() => {
        stdout.end(lines.map((l) => `${l}\n`).join(""));
        stderr.end();
        emitter.emit("close", calls.length === 1 ? 1 : 0, null);
      });
      return Object.assign(emitter, { stdout, stderr, kill: () => true }) as unknown as ChildProcessLike;
    };
    const adapter = new AntigravityAdapter({ helpText: AGY_HELP, spawnFn, checkBinary: async () => true });
    const events: AgentEvent[] = [];
    for await (const ev of adapter.stream({
      prompt: "go",
      conversationId: "old",
      resumeFallbackContext: "brief",
      executionMode: "ask"
    })) {
      events.push(ev);
    }
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toContain("--conversation");
    expect(events.some((e) => e.type === "tool" && e.text === "Fresh conversation")).toBe(true);
    expect(events.some((e) => e.error && /not found/.test(e.error))).toBe(false);
    expect(events.find((e) => e.conversationId === "new-conv")).toBeTruthy();

    // Without a fallback brief the refusal is reported as is (no silent retry).
    scripts.splice(0, scripts.length, [refusal]);
    calls.length = 0;
    const plain: AgentEvent[] = [];
    for await (const ev of adapter.stream({ prompt: "go", conversationId: "old", executionMode: "ask" })) plain.push(ev);
    expect(calls).toHaveLength(1);
    expect(plain.some((e) => e.error && /not found/.test(e.error))).toBe(true);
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

  it("passes ghShimDir to child env only on isolated-HOME turns with allowPrWorkflow", async () => {
    const { spawnFn, calls } = createFakeSpawn(['{"type":"result","result":"ok"}\n']);
    let resolvedHome: string | undefined = "/hub/.hub/agy-accounts/3";
    const adapter = new AntigravityAdapter({
      bin: "agy",
      helpText: AGY_HELP,
      spawnFn,
      checkBinary: async () => true,
      baseEnv: { PATH: "/usr/bin:/bin", HOME: "/Users/luka" },
      allowPrWorkflow: true,
      personalGhConfigDir: "/Users/luka/.config/gh",
      gitGuardHooksDir: "/hub/.hub/git-hooks",
      ghShimDir: "/hub/.hub/bin",
      resolveAccountHome: () => resolvedHome
    });

    await adapter.send({ prompt: "push PR" });
    expect(calls[0].env?.HOME).toBe("/hub/.hub/agy-accounts/3");
    expect(calls[0].env?.PATH?.split(path.delimiter)[0]).toBe("/hub/.hub/bin");

    resolvedHome = undefined;
    await adapter.send({ prompt: "host turn" });
    expect(calls[1].env?.HOME).toBe("/Users/luka");
    expect(calls[1].env?.PATH).toBe("/usr/bin:/bin");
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

  it("signs GROK_BOT_WEBHOOK_URL by default when no auth header is set, and never sends the secret", async () => {
    const hubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-wh-"));
    tempDirs.push(hubDir);

    let capturedHeaders: Record<string, string> = {};
    const grok = new GrokBotAdapter({
      hubDir,
      webhookUrl: "https://example.invalid/grok-routine",
      webhookSecret: "sec-123",
      webhookAuthHeader: "",
      fetchFn: async (_input, init) => {
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      }
    });

    const res = await grok.send({ prompt: "Daily digest", conversationId: "wh0" });
    expect(res.pending).toBe(true);
    expect(capturedHeaders["X-Hub-Webhook-Signature"]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(Object.keys(capturedHeaders).map((k) => k.toLowerCase())).not.toContain("x-webhook-secret");
    expect(Object.values(capturedHeaders)).not.toContain("sec-123");
  });

  it("triggers GROK_BOT_WEBHOOK_URL with injected fetch and an explicitly named secret header", async () => {
    const hubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-wh-"));
    tempDirs.push(hubDir);

    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    const grok = new GrokBotAdapter({
      hubDir,
      webhookUrl: "https://example.invalid/grok-routine",
      webhookSecret: "sec-123",
      webhookAuthHeader: "x-webhook-secret",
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

  it("signs GROK_BOT_WEBHOOK_URL with X-Hub-Webhook-Signature in hmac_t_v1 mode and never sends the secret", async () => {
    const hubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-hmac-"));
    tempDirs.push(hubDir);

    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = "";
    const secret = "whsec_test_secret_123";
    const grok = new GrokBotAdapter({
      hubDir,
      webhookAuthHeader: "hmac_t_v1",
      webhookSecret: secret,
      personaWebhookUrls: {
        "grok-pm": "https://example.invalid/grok-pm"
      },
      now: () => 1_796_895_300_987,
      fetchFn: async (input, init) => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        capturedBody = typeof init?.body === "string" ? init.body : "";
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      }
    });

    const res = await grok.send({
      prompt: "Ship signing čćžšđ → 🚀",
      conversationId: "hmac1",
      threadId: "thread-1",
      workspaceName: "luka-ai-hub",
      context: "STATE: Live signing",
      persona: {
        id: "grok-pm",
        handle: "@grok-pm",
        name: "Product Manager",
        role: "Product Manager",
        content: "Prioritize scope."
      }
    });

    expect(capturedUrl).toBe("https://example.invalid/grok-pm");
    expect(capturedHeaders["Content-Type"]).toBe("application/json");
    expect(typeof capturedBody).toBe("string");
    expect(capturedBody.length).toBeGreaterThan(0);

    const expectedHex = createHmac("sha256", secret)
      .update(Buffer.concat([Buffer.from("1796895300.", "utf8"), Buffer.from(capturedBody, "utf8")]))
      .digest("hex");
    expect(capturedHeaders["X-Hub-Webhook-Signature"]).toBe(`t=1796895300,v1=${expectedHex}`);

    for (const [key, value] of Object.entries(capturedHeaders)) {
      expect(key.toLowerCase()).not.toBe("x-webhook-secret");
      expect(value).not.toContain(secret);
    }

    const parsedBody = JSON.parse(capturedBody) as {
      id: string;
      threadId: string | null;
      transcript_mode: string;
      context?: unknown;
      prompt: string;
      packedPrompt: string;
      persona: { handle: string } | null;
      resultPath: string;
    };
    expect(parsedBody.id).toBe("hmac1");
    expect(parsedBody.threadId).toBe("thread-1");
    expect(parsedBody.transcript_mode).toBe("inline");
    expect(parsedBody.context).toBeUndefined();
    expect(parsedBody.prompt).toBe("Ship signing čćžšđ → 🚀");
    expect(parsedBody.packedPrompt).toContain("Persona: @grok-pm");
    expect(parsedBody.persona?.handle).toBe("@grok-pm");
    expect(parsedBody.resultPath).toBe("replies/hmac1.md");
    expect(res.transcriptMode).toBe("inline");
    expect(res.webhookTriggered).toBe(true);
    expect(res.pending).toBe(true);
    expect(res.error).toBeUndefined();

    const streamed: Array<{ type: string; webhookTriggered?: boolean }> = [];
    for await (const ev of grok.stream({
      prompt: "Stream signing check",
      conversationId: "hmac-stream-1",
      threadId: "thread-1",
      persona: {
        id: "grok-pm",
        handle: "@grok-pm",
        name: "Product Manager",
        role: "Product Manager",
        content: "Prioritize scope."
      }
    })) {
      streamed.push({ type: ev.type, webhookTriggered: ev.webhookTriggered });
    }
    expect(streamed.find((e) => e.type === "done")?.webhookTriggered).toBe(true);
  });

  it("writes requests/<id>.md via writeDropRequest, sends slim drop_pointer webhook with HMAC, and falls back to inline on failure", async () => {
    const hubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-drop-ptr-"));
    tempDirs.push(hubDir);

    const written: Array<{ requestPath: string; markdown: string }> = [];
    let capturedBody = "";
    let capturedSig = "";
    const secret = "whsec_drop_pointer";

    const grok = new GrokBotAdapter({
      hubDir,
      webhookUrl: "https://example.invalid/grok-pm",
      webhookAuthHeader: "hmac_t_v1",
      webhookSecret: secret,
      now: () => 1_796_900_000_000,
      writeDropRequest: async (input) => {
        written.push({ requestPath: input.requestPath, markdown: input.markdown });
        return { repo: "kljajic-luka/hub-drop", requestPath: input.requestPath };
      },
      fetchFn: async (_input, init) => {
        capturedBody = typeof init?.body === "string" ? init.body : "";
        capturedSig =
          (init?.headers as Record<string, string>)?.[HUB_WEBHOOK_SIGNATURE_HEADER] ?? "";
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      }
    });

    const res = await grok.send({
      prompt: "A".repeat(2500),
      conversationId: "dp-1",
      threadId: "thread-42",
      workspaceName: "luka-ai-hub",
      context: "Huge shared hub context ".repeat(400),
      transcript: "### Luka\nEarlier thread turn\n\n### Claude Code\nBuilt initial endpoint.",
      baton: { turnsUsed: 1, turnBudget: 8, turnsLeft: 7, sessionAgent: "claude" },
      persona: {
        id: "grok-pm",
        handle: "@grok-pm",
        name: "Product Manager",
        role: "Product Manager",
        content: "Focus on MVP."
      }
    });

    expect(written).toHaveLength(1);
    expect(written[0].requestPath).toBe("requests/dp-1.md");
    expect(written[0].markdown).toContain("transcript_mode: drop_pointer");
    expect(written[0].markdown).toContain("## Thread Transcript");
    expect(written[0].markdown).toContain("Earlier thread turn");
    expect(written[0].markdown).toContain("## Shared Hub Context");
    expect(written[0].markdown).toContain("## Reply & Baton Protocol");

    expect(capturedBody.length).toBeLessThan(2500);
    const payload = JSON.parse(capturedBody) as Record<string, unknown>;
    expect(payload.id).toBe("dp-1");
    expect(payload.request_id).toBe("dp-1");
    expect(payload.thread_id).toBe("thread-42");
    expect(payload.transcript_mode).toBe("drop_pointer");
    expect(payload.request_path).toBe("requests/dp-1.md");
    expect(payload.drop_path).toBe("requests/dp-1.md");
    expect(payload.resultPath).toBe("replies/dp-1.md");
    expect(payload.drop_repo).toBe("kljajic-luka/hub-drop");
    expect(payload.packedPrompt).toBeUndefined();
    expect(payload.context).toBeUndefined();
    expect(String(payload.prompt)).toContain("requests/dp-1.md");
    expect(res.requestPath).toBe("requests/dp-1.md");
    expect(res.transcriptMode).toBe("drop_pointer");

    const expectedHex = createHmac("sha256", secret)
      .update(`1796900000.${capturedBody}`, "utf8")
      .digest("hex");
    expect(capturedSig).toBe(`t=1796900000,v1=${expectedHex}`);

    // Fallback to inline when writeDropRequest throws
    grok.setDropRequestWriter(async () => {
      throw new Error("403 Resource not accessible by personal access token");
    });
    const fallbackRes = await grok.send({
      prompt: "Fallback test",
      conversationId: "dp-fallback",
      threadId: "thread-42",
      context: "Shared context"
    });
    expect(fallbackRes.transcriptMode).toBe("inline");
    expect(fallbackRes.requestPath).toBeUndefined();
    const fallbackPayload = JSON.parse(capturedBody) as Record<string, unknown>;
    expect(fallbackPayload.transcript_mode).toBe("inline");
    expect(fallbackPayload.packedPrompt).toContain("Shared context");
    expect(fallbackPayload.context).toBeUndefined();
  });

  it("fails closed in hmac_t_v1 mode when webhookSecret is missing", async () => {
    const hubDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grok-hmac-missing-"));
    tempDirs.push(hubDir);

    let fetchCalls = 0;
    const grok = new GrokBotAdapter({
      hubDir,
      webhookUrl: "https://example.invalid/grok",
      webhookAuthHeader: "hmac_t_v1",
      webhookSecret: "",
      fetchFn: async () => {
        fetchCalls += 1;
        return new Response("{}", { status: 202 });
      }
    });

    const res = await grok.send({ prompt: "Should fail closed", conversationId: "hmac-missing" });
    expect(fetchCalls).toBe(0);
    expect(res.webhookTriggered).toBe(false);
    expect(res.pending).toBe(true);
    expect(res.error).toContain("GROK_BOT_WEBHOOK_SECRET");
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

  it("extracts Claude thinking, toolDetail, and contextUsage from stream-json lines", () => {
    const deltaThink = parseClaudeNdjsonLine(
      JSON.stringify({
        type: "content_block_delta",
        session_id: "sess-42",
        delta: { type: "thinking_delta", thinking: "Inspecting package.json" }
      })
    );
    expect(deltaThink[0].type).toBe("thinking");
    expect(deltaThink[0].text).toBe("Inspecting package.json");
    expect(deltaThink[0].conversationId).toBe("sess-42");

    const assistantTool = parseClaudeNdjsonLine(
      JSON.stringify({
        type: "assistant",
        session_id: "sess-42",
        message: {
          content: [
            { type: "thinking", thinking: "Checking config first." },
            { type: "tool_use", name: "Read", input: { file_path: "/Users/luka/app/src/App.tsx" } }
          ],
          usage: {
            input_tokens: 10,
            cache_read_input_tokens: 20000,
            cache_creation_input_tokens: 5000,
            output_tokens: 80
          }
        }
      })
    );
    expect(assistantTool).toHaveLength(2);
    expect(assistantTool[0].type).toBe("thinking");
    expect(assistantTool[1].type).toBe("tool");
    expect(assistantTool[1].toolDetail).toBe("src/App.tsx");
    expect(assistantTool[1].contextUsage?.usedTokens).toBe(25010);

    const resultEvents = parseClaudeNdjsonLine(
      JSON.stringify({
        type: "result",
        session_id: "sess-42",
        result: "Done.",
        usage: {
          input_tokens: 4,
          output_tokens: 100,
          iterations: [
            { input_tokens: 2, cache_read_input_tokens: 24000, cache_creation_input_tokens: 2000 }
          ]
        },
        modelUsage: {
          "claude-sonnet-5-5": { contextWindow: 1000000 }
        }
      })
    );
    expect(resultEvents[0].type).toBe("done");
    expect(resultEvents[0].contextUsage).toEqual({
      usedTokens: 26002,
      contextWindow: 1000000,
      outputTokens: 100,
      cacheReadTokens: 24000,
      cacheCreationTokens: 2000,
      model: "claude-sonnet-5-5",
      source: "claude"
    });
  });

  it("extracts Antigravity toolDetail and contextUsage from stream-json step_update", () => {
    const toolEvs = parseAntigravityNdjsonLine(
      JSON.stringify({
        event: "step_update",
        step_update: {
          conversation_id: "agy-conv-1",
          step_index: 2,
          state: "ACTIVE",
          step_type: "tool",
          tool_name: "read_file",
          tool_info: { parameters: { Path: "/Users/luka/Desktop/luka-ai-hub/package.json" } }
        }
      })
    );
    expect(toolEvs[0].type).toBe("tool");
    expect(toolEvs[0].text).toBe("read_file");
    expect(toolEvs[0].toolDetail).toBe("luka-ai-hub/package.json");
    expect(toolEvs[0].toolId).toBe("2");
    expect(toolEvs[0].toolStatus).toBe("running");
    expect(toolEvs[0].conversationId).toBe("agy-conv-1");

    const usageEvs = parseAntigravityNdjsonLine(
      JSON.stringify({
        event: "step_update",
        step_update: {
          conversation_id: "agy-conv-1",
          step_index: 3,
          state: "DONE",
          step_type: "agent_response",
          usage: { input_tokens: 10000, cache_read_tokens: 2500, output_tokens: 300 }
        }
      })
    );
    expect(usageEvs[0].contextUsage).toEqual({
      usedTokens: 12500,
      outputTokens: 300,
      cacheReadTokens: 2500,
      source: "antigravity"
    });
  });

  it("extracts Antigravity init model, tool completion duration/output, and interim messages", () => {
    const initEvs = parseAntigravityNdjsonLine(
      JSON.stringify({
        event: "init",
        conversation_id: "agy-conv-2",
        init: { model: "gemini-4-hydrogen" }
      })
    );
    expect(initEvs[0].type).toBe("start");
    expect(initEvs[0].model).toBe("gemini-4-hydrogen");

    const doneToolEvs = parseAntigravityNdjsonLine(
      JSON.stringify({
        event: "step_update",
        step_update: {
          conversation_id: "agy-conv-2",
          step_index: 7,
          state: "DONE",
          step_type: "tool",
          tool_name: "run_command",
          duration_seconds: 2.345,
          tool_info: {
            parameters: { CommandLine: "npm test" },
            output: "line1\nAll 42 tests passed"
          }
        }
      })
    );
    expect(doneToolEvs[0]).toMatchObject({
      type: "tool",
      text: "run_command",
      toolDetail: "npm test",
      toolId: "7",
      toolStatus: "done",
      toolDurationMs: 2345,
      toolOutput: "line1\nAll 42 tests passed"
    });

    const interimEvs = parseAntigravityNdjsonLine(
      JSON.stringify({
        event: "step_update",
        step_update: {
          conversation_id: "agy-conv-2",
          step_index: 8,
          state: "DONE",
          step_type: "agent_response",
          text_delta: "Finished step 1, moving to tests."
        }
      })
    );
    expect(interimEvs[0].type).toBe("message");
    expect(interimEvs[0].text).toBe("Finished step 1, moving to tests.");
  });

  it("extracts Claude tool_use id/status and tool_result completion", () => {
    const useEvs = parseClaudeNdjsonLine(
      JSON.stringify({
        type: "assistant",
        session_id: "sess-99",
        message: {
          content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls -la" } }]
        }
      })
    );
    expect(useEvs[0]).toMatchObject({
      type: "tool",
      text: "Bash",
      toolId: "toolu_1",
      toolStatus: "running"
    });

    const resultEvs = parseClaudeNdjsonLine(
      JSON.stringify({
        type: "user",
        session_id: "sess-99",
        message: {
          content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "file1.ts\nfile2.ts" }]
        }
      })
    );
    expect(resultEvs[0]).toMatchObject({
      type: "tool",
      text: "tool_result",
      toolId: "toolu_1",
      toolStatus: "done",
      toolOutput: "file1.ts\nfile2.ts"
    });
  });

  it("infers context windows accurately by agent and model", () => {
    expect(inferContextWindow("antigravity", "gemini-4-hydrogen")).toBe(1_000_000);
    expect(inferContextWindow("antigravity", "claude-sonnet-4-5")).toBe(200_000);
    expect(inferContextWindow("antigravity")).toBe(1_000_000);
    expect(inferContextWindow("claude", "claude-opus-5-5")).toBe(1_000_000);
    expect(inferContextWindow("claude", "claude-opus-4-6[1m]")).toBe(1_000_000);
    expect(inferContextWindow("claude", "claude-sonnet-4-5")).toBe(200_000);
    expect(inferContextWindow("claude")).toBe(200_000);
    expect(inferContextWindow("grok")).toBeUndefined();
  });

  it("never lets cumulative Antigravity or Claude result.usage overwrite per-step context tokens", async () => {
    const agyEvents = [
      ...parseAntigravityNdjsonLine(
        JSON.stringify({
          event: "init",
          conversation_id: "agy-cumul-1",
          init: { model: "gemini-4-hydrogen" }
        })
      ),
      ...parseAntigravityNdjsonLine(
        JSON.stringify({
          event: "step_update",
          step_update: {
            conversation_id: "agy-cumul-1",
            step_index: 1,
            state: "DONE",
            step_type: "agent_response",
            usage: { input_tokens: 18_000, cache_read_tokens: 120_000, cache_creation_tokens: 2_000, output_tokens: 400 }
          }
        })
      ),
      ...parseAntigravityNdjsonLine(
        JSON.stringify({
          event: "result",
          result: {
            conversation_id: "agy-cumul-1",
            status: "SUCCESS",
            response: "All done.",
            usage: {
              input_tokens: 2_100_000,
              cache_read_tokens: 13_800_000,
              output_tokens: 45_000,
              context_window: 1_000_000
            }
          }
        })
      )
    ];

    async function* toIterable<T>(items: T[]): AsyncIterable<T> {
      for (const item of items) yield item;
    }

    const agyRes = await collectStreamEvents("antigravity", toIterable(agyEvents));
    expect(agyRes.contextUsage?.usedTokens).toBe(140_000);
    expect(agyRes.contextUsage?.contextWindow).toBe(1_000_000);
    expect(agyRes.contextUsage?.model).toBe("gemini-4-hydrogen");

    const claudeEvents = [
      ...parseClaudeNdjsonLine(
        JSON.stringify({
          type: "assistant",
          session_id: "claude-cumul-1",
          message: {
            model: "claude-sonnet-4-5",
            usage: { input_tokens: 500, cache_read_input_tokens: 80_000, cache_creation_input_tokens: 1_500 },
            content: [{ type: "text", text: "Checking..." }]
          }
        })
      ),
      ...parseClaudeNdjsonLine(
        JSON.stringify({
          type: "result",
          session_id: "claude-cumul-1",
          num_turns: 4,
          result: "Done.",
          usage: {
            input_tokens: 120_000,
            cache_read_input_tokens: 340_000,
            output_tokens: 2_000
          },
          modelUsage: {
            "claude-sonnet-4-5": { contextWindow: 200_000 }
          }
        })
      )
    ];
    const claudeRes = await collectStreamEvents("claude", toIterable(claudeEvents));
    expect(claudeRes.contextUsage?.usedTokens).toBe(82_000);
    expect(claudeRes.contextUsage?.contextWindow).toBe(200_000);

    expect(sanitizeContextUsage({ usedTokens: 2_009_316, contextWindow: 1_000_000, source: "antigravity" })).toBeNull();
    expect(sanitizeContextUsage({ usedTokens: 141_000, contextWindow: 1_000_000, source: "antigravity" })).not.toBeNull();
  });

  it("retries fresh with resumeFallbackContext when Claude refuses to resume", async () => {
    expect(isClaudeResumeRefusal("No conversation found with session ID: old-sess")).toBe(true);
    expect(isClaudeResumeRefusal("quota exceeded")).toBe(false);

    const ndjsonRuns = [
      [
        JSON.stringify({ type: "system", session_id: "old-sess", model: "claude-sonnet-4-5" }),
        JSON.stringify({
          type: "result",
          is_error: true,
          session_id: "old-sess",
          result: "No conversation found with session ID: old-sess"
        })
      ].join("\n"),
      [
        JSON.stringify({ type: "system", session_id: "new-sess", model: "claude-sonnet-4-5" }),
        JSON.stringify({
          type: "assistant",
          session_id: "new-sess",
          message: { content: [{ type: "text", text: "Resumed cleanly." }] }
        }),
        JSON.stringify({
          type: "result",
          session_id: "new-sess",
          num_turns: 1,
          result: "Resumed cleanly."
        })
      ].join("\n")
    ];

    const calls: string[][] = [];
    const spawnFn: SpawnLike = (_cmd, args) => {
      calls.push(args);
      const body = ndjsonRuns[calls.length - 1] ?? "";
      const emitter = new EventEmitter();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      queueMicrotask(() => {
        stdout.end(`${body}\n`);
        stderr.end();
        emitter.emit("close", calls.length === 1 ? 1 : 0, null);
      });
      return Object.assign(emitter, { stdout, stderr, kill: () => true }) as unknown as ChildProcessLike;
    };

    const adapter = new ClaudeCodeAdapter({
      claudeConfigDir: "/tmp/claude-personal-test",
      requireIsolatedConfig: false,
      spawnFn,
      checkBinary: async () => true
    });

    const events: string[] = [];
    let finalConvId: string | undefined;
    for await (const ev of adapter.stream({
      prompt: "continue",
      conversationId: "old-sess",
      resumeFallbackContext: "=== PRIOR THREAD CONTEXT ===\nuser: hi",
      executionMode: "ask"
    })) {
      events.push(ev.type);
      if (ev.conversationId) finalConvId = ev.conversationId;
    }

    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("--resume");
    expect(calls[1]).not.toContain("--resume");
    expect(finalConvId).toBe("new-sess");
    expect(events).toContain("tool");
    expect(events).toContain("done");
  });

  it("retries agy --help probe after transient failure and scrubs XDG_* when home is overridden", async () => {
    let probeCalls = 0;
    const adapter = new AntigravityAdapter({
      bin: "agy",
      checkBinary: async () => true,
      probeHelp: async () => {
        probeCalls += 1;
        return probeCalls === 1 ? "" : AGY_HELP;
      }
    });

    expect(await adapter.available()).toBe(false);
    expect(await adapter.available()).toBe(true);
    expect(probeCalls).toBe(2);

    const env = buildAntigravityChildEnv(
      {
        HOME: "/Users/luka",
        XDG_CONFIG_HOME: "/Users/luka/.config",
        XDG_DATA_HOME: "/Users/luka/.local/share",
        GOOGLE_CLOUD_PROJECT: "proj"
      },
      { home: "/hub/.hub/agy-accounts/1" }
    );
    expect(env.XDG_CONFIG_HOME).toBeUndefined();
    expect(env.XDG_DATA_HOME).toBeUndefined();
    expect(env.GOOGLE_CLOUD_PROJECT).toBeUndefined();
  });

  it("refuses to spawn on pre-aborted signal and kills child when consumer exits early", async () => {
    const controller = new AbortController();
    controller.abort();
    let spawned = 0;
    const abortSpawn: SpawnLike = () => {
      spawned += 1;
      throw new Error("should not spawn");
    };
    const abortedEvents: AgentEvent[] = [];
    for await (const ev of streamChildProcessNdjson({
      agentId: "claude",
      command: "claude",
      args: [],
      signal: controller.signal,
      spawnFn: abortSpawn,
      parseLine: () => []
    })) {
      abortedEvents.push(ev);
    }
    expect(spawned).toBe(0);
    expect(abortedEvents[0]?.error).toBe("Aborted");

    let killed = false;
    const hangSpawn: SpawnLike = () => {
      const emitter = new EventEmitter();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      queueMicrotask(() => stdout.write('{"type":"delta"}\n'));
      return Object.assign(emitter, {
        stdout,
        stderr,
        kill: () => {
          killed = true;
          return true;
        }
      }) as unknown as ChildProcessLike;
    };
    for await (const _ev of streamChildProcessNdjson({
      agentId: "claude",
      command: "claude",
      args: [],
      spawnFn: hangSpawn,
      parseLine: (l) => [{ type: "delta", agent: "claude", text: l }]
    })) {
      break;
    }
    expect(killed).toBe(true);
  });
});

describe("an engine's own error and its exit code", () => {
  const run = async (stdout: string[], exitCode: number, stderr = "") => {
    const events: AgentEvent[] = [];
    for await (const ev of streamChildProcessNdjson({
      agentId: "claude", command: "claude", args: [], spawnFn: createFakeSpawn(stdout, exitCode, stderr).spawnFn,
      parseLine: (line) => parseClaudeNdjsonLine(line, "claude")
    })) events.push(ev);
    return events.filter((ev) => ev.type === "error");
  };

  it("keeps the limit message when the CLI exits non-zero after it", async () => {
    const limit = JSON.stringify({ type: "result", is_error: true, result: "You've hit your session limit · resets 3:45pm", session_id: "s1" });
    const errors = await run([`${limit}\n`], 1);
    expect(errors.map((ev) => ev.error)).toEqual(["You've hit your session limit · resets 3:45pm"]);
    expect(errors[0].usage?.code).toBe("quota_exceeded");
  });

  it("still reports a bare non-zero exit", async () => {
    expect((await run([], 1)).map((ev) => ev.error)).toEqual(["claude exited with code 1"]);
    expect((await run([], 2, "boom")).map((ev) => ev.error)).toEqual(["boom"]);
  });
});

describe("handoff tool evidence", () => {
  it("adds the dynamic-section flag only when the installed CLI advertises it", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hub-claude-help-"));
    tempDirs.push(dir);
    for (const supported of [true, false]) {
      const bin = path.join(dir, supported ? "new-claude" : "old-claude");
      const help = supported ? "--exclude-dynamic-system-prompt-sections" : "Usage: claude -p";
      await fs.writeFile(bin, [
        "#!/bin/sh",
        `if [ "$1" = "--help" ]; then echo '${help}'; exit 0; fi`,
        "result=absent",
        'for arg in "$@"; do',
        '  if [ "$arg" = "--exclude-dynamic-system-prompt-sections" ]; then result=present; fi',
        "done",
        'echo "$result"'
      ].join("\n"), { mode: 0o700 });
      const adapter = new ClaudeCodeAdapter({ bin, requireIsolatedConfig: false });
      const response = await adapter.send({ prompt: "probe", cwd: dir });
      expect(response.text.trim()).toBe(supported ? "present" : "absent");
    }
  });

  it("preserves Claude command and exit output alongside clipped display fields", () => {
    const output = "Exit code 7\n" + "full result line\n".repeat(600);
    const [start] = parseClaudeNdjsonLine(JSON.stringify({
      type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", id: "tool1", input: { command: "npm test" } }] }
    }));
    const [finish] = parseClaudeNdjsonLine(JSON.stringify({
      type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tool1", is_error: true, content: output }] }
    }));
    expect(start).toMatchObject({ toolCommand: "npm test", toolId: "tool1" });
    expect(finish).toMatchObject({ rawToolOutput: output, toolExitCode: 7, toolId: "tool1" });
    expect(finish?.toolOutput?.length).toBeLessThan(output.length);
  });

  it("preserves Antigravity evidence and only suppresses a historical status with successful active steps", () => {
    const output = "verification output\n".repeat(500);
    const active = new Map();
    const [tool] = parseAntigravityNdjsonLine(JSON.stringify({
      event: "step_update", step_update: { step_index: 7, step_type: "tool", state: "DONE", tool_name: "run_command",
        tool_info: { parameters: { CommandLine: "npm test" }, output, exit_code: 0 } }
    }), "antigravity", active);
    expect(tool).toMatchObject({ toolCommand: "npm test", rawToolOutput: output, toolExitCode: 0 });
    expect(tool?.toolOutput?.length).toBeLessThan(output.length);
    const result = JSON.stringify({ event: "result", result: { response: "Done", status: "ERROR" } });
    expect(parseAntigravityNdjsonLine(result, "antigravity", active)[0]?.type).toBe("done");
    active.set(8, "ERROR");
    expect(parseAntigravityNdjsonLine(result, "antigravity", active)[0]?.type).toBe("error");
    expect(parseAntigravityNdjsonLine(result)[0]?.type).toBe("error");
  });
});
