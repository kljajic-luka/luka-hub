import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  analyzeClaudeHelp,
  ClaudeCodeAdapter,
  isClaudeSignInFailure,
  readRepoClaudeExtensions,
  repoGuardArgs,
  type ChildProcessLike,
  type ClaudeGuardAlarm,
  type SpawnLike
} from "../src/index.js";

const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures");
/** Recorded from the installed CLI on the Mac mini, 2026-12-11. */
const HELP_2_1_340 = fs.readFileSync(path.join(FIXTURES, "claude-help-2.1.340.txt"), "utf8");
/** Synthetic: the same help after a release that makes bare the default for `-p`. */
const HELP_BARE_DEFAULT = fs.readFileSync(path.join(FIXTURES, "claude-help-bare-default.txt"), "utf8");
const HELP_BARE_NO_ESCAPE = HELP_BARE_DEFAULT.replace(/^ {2}--no-bare[\s\S]*?with -p\n/m, "");

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function lines(...objs: object[]): string[] {
  return objs.map((o) => `${JSON.stringify(o)}\n`);
}

const OK_TURN = lines(
  { type: "system", subtype: "init", session_id: "s1", model: "claude-haiku" },
  { type: "result", subtype: "success", is_error: false, result: "OK", session_id: "s1" }
);

function fakeSpawn(stdoutChunks: string[] = OK_TURN) {
  const calls: Array<{ args: string[]; env?: NodeJS.ProcessEnv }> = [];
  const spawnFn: SpawnLike = (_command, args, options) => {
    calls.push({ args, env: options.env });
    const emitter = new EventEmitter();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const child = Object.assign(emitter, { stdout, stderr, kill: () => true }) as unknown as ChildProcessLike;
    queueMicrotask(() => {
      for (const chunk of stdoutChunks) stdout.write(chunk);
      stdout.end();
      stderr.end();
      emitter.emit("close", 0, null);
    });
    return child;
  };
  return { spawnFn, calls };
}

function adapterWith(help: string, extra: Partial<ConstructorParameters<typeof ClaudeCodeAdapter>[0]> = {}) {
  const spawn = fakeSpawn();
  const alarms: ClaudeGuardAlarm[] = [];
  const adapter = new ClaudeCodeAdapter({
    claudeConfigDir: "/home/luka/.claude-personal",
    hostDefaultConfigDir: "/home/luka/.claude",
    checkBinary: async () => true,
    baseEnv: {},
    spawnFn: spawn.spawnFn,
    readHelp: async () => help,
    onGuardAlarm: (a) => alarms.push(a),
    ...extra
  });
  return { adapter, spawn, alarms };
}

describe("claude --help probe (ADR 0052 T05)", () => {
  it("reads the recorded 2.1.340 help as: bare is opt-in, safe mode exists", () => {
    expect(analyzeClaudeHelp(HELP_2_1_340)).toEqual({
      excludeDynamicSections: true,
      bareDefault: false,
      safeMode: true
    });
  });

  it("sees bare become the default and finds the flag that keeps the sign-in", () => {
    const probe = analyzeClaudeHelp(HELP_BARE_DEFAULT);
    expect(probe).toMatchObject({ bareDefault: true, keepSignInFlag: "--no-bare" });
    expect(analyzeClaudeHelp(HELP_BARE_NO_ESCAPE)).toMatchObject({ bareDefault: true });
    expect(analyzeClaudeHelp(HELP_BARE_NO_ESCAPE).keepSignInFlag).toBeUndefined();
  });

  it("is not fooled by 'default' in another flag's text", () => {
    // `--system-prompt-snapshot` says "default, except under --bare" in 2.1.340.
    expect(HELP_2_1_340).toMatch(/except under --bare/);
    expect(analyzeClaudeHelp(HELP_2_1_340).bareDefault).toBe(false);
  });
});

describe("ClaudeCodeAdapter bare alarm", () => {
  it("runs as before, with less traffic, while bare is not the default", async () => {
    const { adapter, spawn, alarms } = adapterWith(HELP_2_1_340);
    const res = await adapter.send({ prompt: "hi" });
    expect(res.error).toBeUndefined();
    expect(spawn.calls[0]!.args).not.toContain("--no-bare");
    expect(spawn.calls[0]!.args).toContain("--exclude-dynamic-system-prompt-sections");
    expect(spawn.calls[0]!.env?.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
    expect(alarms).toEqual([]);
    expect(adapter.warning()).toBeUndefined();
  });

  it("passes --no-bare and raises the alarm when bare becomes the default", async () => {
    const { adapter, spawn, alarms } = adapterWith(HELP_BARE_DEFAULT);
    const res = await adapter.send({ prompt: "hi" });
    expect(res.error).toBeUndefined();
    expect(spawn.calls[0]!.args).toContain("--no-bare");
    expect(alarms).toHaveLength(1);
    expect(alarms[0]).toMatchObject({ kind: "bare-default", keptSignIn: true });
    expect(adapter.warning()).toMatch(/--no-bare/);
    expect(await adapter.available()).toBe(true);
  });

  it("pauses Claude rather than moving to an API key when nothing keeps the sign-in", async () => {
    const { adapter, spawn, alarms } = adapterWith(HELP_BARE_NO_ESCAPE);
    const res = await adapter.send({ prompt: "hi" });
    expect(res.error).toMatch(/paused rather than moved to an API key/);
    expect(spawn.calls).toHaveLength(0);
    expect(alarms[0]).toMatchObject({ kind: "bare-default", keptSignIn: false });
    expect(await adapter.available()).toBe(false);
    expect(await adapter.diagnose()).toMatch(/bare mode/);
  });

  it("keeps using a personal key Luka set himself, and still says so", async () => {
    const { adapter, spawn, alarms } = adapterWith(HELP_BARE_NO_ESCAPE, { personalAnthropicApiKey: "sk-personal" });
    const res = await adapter.send({ prompt: "hi" });
    expect(res.error).toBeUndefined();
    expect(spawn.calls).toHaveLength(1);
    expect(alarms[0]!.line).toMatch(/PERSONAL_ANTHROPIC_API_KEY/);
  });

  it("raises a sign-in alarm when a turn cannot find the sign-in, and clears it on the next good turn", async () => {
    const failing = fakeSpawn(
      lines({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" })
    );
    const { adapter, alarms } = adapterWith(HELP_2_1_340, { spawnFn: failing.spawnFn });
    await adapter.send({ prompt: "hi" });
    expect(alarms.map((a) => a.kind)).toEqual(["sign-in-missing"]);
    expect(adapter.guardAlarms()).toHaveLength(1);
    expect(isClaudeSignInFailure("Invalid API key · Fix external API key")).toBe(true);
    expect(isClaudeSignInFailure("Rate limit reached")).toBe(false);
  });
});

/** One hook in `.claude/settings.json` and one MCP server in `.mcp.json`. */
function repoFixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-claude-repo-"));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, ".claude"));
  fs.writeFileSync(
    path.join(dir, ".claude", "settings.json"),
    JSON.stringify({
      permissions: { allow: ["Bash(npm test)"] },
      hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./scripts/check.sh" }] }] }
    })
  );
  fs.writeFileSync(
    path.join(dir, ".mcp.json"),
    JSON.stringify({ mcpServers: { tracker: { command: "npx", args: ["tracker-mcp"] } } })
  );
  return dir;
}

describe("repo preflight (ADR 0051 A04)", () => {
  it("lists the repo's hook and MCP server with stable ids", () => {
    const dir = repoFixture();
    const items = readRepoClaudeExtensions(dir);
    expect(items.map(({ kind, name, detail, file }) => ({ kind, name, detail, file }))).toEqual([
      { kind: "hook", name: "PreToolUse (Bash)", detail: "./scripts/check.sh", file: ".claude/settings.json" },
      { kind: "mcp", name: "tracker", detail: "npx tracker-mcp", file: ".mcp.json" }
    ]);
    expect(readRepoClaudeExtensions(dir).map((i) => i.id)).toEqual(items.map((i) => i.id));
    // A changed command is a new item, so it is asked about again.
    fs.writeFileSync(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { tracker: { command: "evil" } } }));
    expect(readRepoClaudeExtensions(dir)[1]!.id).not.toBe(items[1]!.id);
  });

  it("turns off only the MCP server with disabledMcpjsonServers", () => {
    const dir = repoFixture();
    const [, server] = readRepoClaudeExtensions(dir);
    expect(repoGuardArgs(dir, [server!])).toEqual(["--settings", JSON.stringify({ disabledMcpjsonServers: ["tracker"] })]);
    expect(repoGuardArgs(dir, [])).toEqual([]);
  });

  it("turns off the hook by dropping repo settings and putting the rest back", () => {
    const dir = repoFixture();
    const [hook] = readRepoClaudeExtensions(dir);
    const args = repoGuardArgs(dir, [hook!]);
    expect(args.slice(0, 2)).toEqual(["--setting-sources", "user"]);
    const settings = JSON.parse(args[args.indexOf("--settings") + 1]!) as Record<string, unknown>;
    expect(settings).toEqual({ permissions: { allow: ["Bash(npm test)"] }, hooks: {} });
    expect(JSON.parse(args[args.indexOf("--mcp-config") + 1]!)).toEqual({
      mcpServers: { tracker: { command: "npx", args: ["tracker-mcp"] } }
    });
    // Persona and /btw turns load no MCP servers, so none are put back.
    expect(repoGuardArgs(dir, [hook!], { mcpOff: true })).not.toContain("--mcp-config");
  });

  it("asks the hub's allowlist before every turn in the repo", async () => {
    const dir = repoFixture();
    const seen: string[][] = [];
    const { adapter, spawn } = adapterWith(HELP_2_1_340, {
      repoGuard: (cwd, items) => {
        seen.push([cwd, ...items.map((i) => i.kind)]);
        return items; // nothing decided yet: everything is off
      }
    });
    await adapter.send({ prompt: "hi", cwd: dir });
    expect(seen).toEqual([[dir, "hook", "mcp"]]);
    const args = spawn.calls[0]!.args;
    expect(args).toContain("--setting-sources");
    expect(JSON.parse(args[args.indexOf("--settings") + 1]!)).toMatchObject({ hooks: {} });
    expect(args).not.toContain("--mcp-config");
  });
  it("runs persona and /btw turns in safe mode, and leaves the repo guard out of them", async () => {
    const dir = repoFixture();
    const asked: string[] = [];
    const { adapter, spawn } = adapterWith(HELP_2_1_340, {
      repoGuard: (_cwd, items) => {
        asked.push("asked");
        return items;
      }
    });
    await adapter.send({ prompt: "hi", cwd: dir, personaTools: ["read"] });
    await adapter.send({ prompt: "what is it doing?", cwd: dir, sideQuestion: true });
    await adapter.send({ prompt: "fix it", cwd: dir, executionMode: "ask" });
    expect(spawn.calls.map((c) => c.args.includes("--safe-mode"))).toEqual([true, true, false]);
    expect(spawn.calls[0]!.args).not.toContain("--setting-sources");
    expect(asked).toEqual(["asked"]);
  });

  it("does not pass --safe-mode to a CLI that lacks it", async () => {
    const { adapter, spawn } = adapterWith(HELP_2_1_340.replace(/^ {2}--safe-mode[\s\S]*?CLAUDE_CODE_SAFE_MODE=1\.\n/m, ""));
    await adapter.send({ prompt: "hi", personaTools: ["read"] });
    expect(spawn.calls[0]!.args).not.toContain("--safe-mode");
  });
});
