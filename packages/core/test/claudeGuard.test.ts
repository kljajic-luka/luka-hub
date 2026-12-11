import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildClaudeChildEnv, ClaudeCodeAdapter } from "../src/adapters/claudeCodeAdapter.js";
import {
  claudeGuardSettingsArg,
  claudeHelpOptionBlock,
  claudeRepoGuardFlags,
  isClaudeMissingSignIn,
  parseClaudeHelp,
  readClaudeRepoGuardItems
} from "../src/adapters/claudeGuard.js";
import type { ChildProcessLike, SpawnLike } from "../src/adapters/spawnUtils.js";
import type { AgentEvent } from "../src/types.js";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "claude-help");
const help = (name: string) => fs.readFile(path.join(fixtures, name), "utf8");

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

function fakeSpawn(lines: unknown[]): { spawnFn: SpawnLike; calls: Array<{ args: string[]; env?: NodeJS.ProcessEnv }> } {
  const calls: Array<{ args: string[]; env?: NodeJS.ProcessEnv }> = [];
  const spawnFn: SpawnLike = (_command, args, options) => {
    calls.push({ args, env: options.env });
    const emitter = new EventEmitter();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const child = Object.assign(emitter, { stdout, stderr, kill: () => true }) as unknown as ChildProcessLike;
    queueMicrotask(() => {
      for (const line of lines) stdout.write(`${JSON.stringify(line)}\n`);
      stdout.end();
      stderr.end();
      emitter.emit("close", 0, null);
    });
    return child;
  };
  return { spawnFn, calls };
}

const DONE = { type: "result", subtype: "success", is_error: false, result: "OK", session_id: "s1" };

async function collect(iter: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const ev of iter) out.push(ev);
  return out;
}

describe("the --bare probe on recorded claude --help outputs", () => {
  it("2.1.340: bare is opt-in, no alarm, the dynamic-section flag is used", async () => {
    const probe = parseClaudeHelp(await help("2.1.340.txt"));
    expect(probe).toMatchObject({ ok: true, bareDefault: false, excludeDynamicSections: true, safeMode: true });
    expect(probe.keepSignInFlag).toBeUndefined();
    // The --bare entry is found, and its neighbour's "default, except under --bare" does not count.
    expect(claudeHelpOptionBlock(await help("2.1.340.txt"), "--bare")).toMatch(/Minimal mode/);
  });

  it("bare by default with --no-bare: alarm, and the flag keeps the sign-in", async () => {
    const probe = parseClaudeHelp(await help("constructed-bare-default-with-no-bare.txt"));
    expect(probe).toMatchObject({ bareDefault: true, keepSignInFlag: "--no-bare" });
  });

  it("bare by default with no way back: alarm and no flag", async () => {
    const probe = parseClaudeHelp(await help("constructed-bare-default-no-flag.txt"));
    expect(probe.bareDefault).toBe(true);
    expect(probe.keepSignInFlag).toBeUndefined();
  });

  it("an unreadable --help is no alarm", () => {
    expect(parseClaudeHelp(undefined)).toMatchObject({ ok: false, bareDefault: false });
  });
});

describe("ClaudeCodeAdapter guard", () => {
  const base = { requireIsolatedConfig: false } as const;

  it("today's CLI: no --no-bare, no alerts, and less traffic in the env", async () => {
    const recorded = await help("2.1.340.txt");
    const { spawnFn, calls } = fakeSpawn([DONE]);
    const adapter = new ClaudeCodeAdapter({ ...base, spawnFn, readHelp: async () => recorded });
    const events = await collect(adapter.stream({ prompt: "hi", cwd: os.tmpdir() }));
    expect(events.at(-1)?.type).toBe("done");
    expect(calls[0]!.args).not.toContain("--no-bare");
    expect(calls[0]!.args).toContain("--exclude-dynamic-system-prompt-sections");
    expect(calls[0]!.env?.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
    expect(adapter.guardAlerts()).toEqual([]);
  });

  it("bare by default with --no-bare: passes it, runs, and raises a warning", async () => {
    const recorded = await help("constructed-bare-default-with-no-bare.txt");
    const { spawnFn, calls } = fakeSpawn([DONE]);
    const seen: string[][] = [];
    const adapter = new ClaudeCodeAdapter({
      ...base,
      spawnFn,
      readHelp: async () => recorded,
      onGuardAlerts: (alerts) => seen.push(alerts.map((a) => a.id))
    });
    const events = await collect(adapter.stream({ prompt: "hi" }));
    expect(events.at(-1)?.type).toBe("done");
    expect(calls[0]!.args).toContain("--no-bare");
    expect(adapter.guardAlerts()).toMatchObject([{ id: "bare-default", level: "warn" }]);
    expect(seen).toEqual([["bare-default"]]);
  });

  it("bare by default with no flag and no API key: refuses the turn, never spawns", async () => {
    const recorded = await help("constructed-bare-default-no-flag.txt");
    const { spawnFn, calls } = fakeSpawn([DONE]);
    const adapter = new ClaudeCodeAdapter({ ...base, spawnFn, readHelp: async () => recorded, personalAnthropicApiKey: "" });
    const events = await collect(adapter.stream({ prompt: "hi" }));
    expect(calls).toHaveLength(0);
    expect(events.at(-1)).toMatchObject({ type: "error" });
    expect(String((events.at(-1) as { error?: string }).error)).toMatch(/instead of switching to an API key/);
    expect(adapter.guardAlerts()).toMatchObject([{ id: "bare-default", level: "error" }]);
  });

  it("a turn that finds no sign-in raises an alarm, and the next good turn clears it", async () => {
    const recorded = await help("2.1.340.txt");
    let lines: unknown[] = [{ type: "result", is_error: true, result: "Not logged in · Please run /login", session_id: "s" }];
    const spawnFn: SpawnLike = (...args) => fakeSpawn(lines).spawnFn(...args);
    const adapter = new ClaudeCodeAdapter({ ...base, spawnFn, readHelp: async () => recorded });
    await collect(adapter.stream({ prompt: "hi" }));
    expect(adapter.guardAlerts()).toMatchObject([{ id: "signin-missing" }]);
    lines = [DONE];
    await collect(adapter.stream({ prompt: "hi" }));
    expect(adapter.guardAlerts()).toEqual([]);
  });

  it("recognises the CLI's sign-in failures and nothing else", () => {
    expect(isClaudeMissingSignIn("Invalid API key · Please run /login")).toBe(true);
    expect(isClaudeMissingSignIn("OAuth token has expired. Please obtain a new token")).toBe(true);
    expect(isClaudeMissingSignIn("Claude AI usage limit reached")).toBe(false);
    expect(isClaudeMissingSignIn(undefined)).toBe(false);
  });

  it("the less-traffic switch survives the env scrub", () => {
    const env = buildClaudeChildEnv({ PATH: "/usr/bin", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "0" }, {});
    expect(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
  });
});

describe("repo preflight on a fixture repo with one hook and one MCP server", () => {
  async function fixtureRepo(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hub-claude-guard-"));
    tempDirs.push(dir);
    await fs.mkdir(path.join(dir, ".claude"));
    await fs.writeFile(
      path.join(dir, ".claude", "settings.json"),
      JSON.stringify({
        permissions: { allow: ["Bash(npm test)"] },
        hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "python3 scripts/guard.py" }] }] }
      })
    );
    await fs.writeFile(
      path.join(dir, ".mcp.json"),
      JSON.stringify({ mcpServers: { tracker: { command: "npx", args: ["tracker-mcp"], env: { TOKEN: "secret-value" } } } })
    );
    return dir;
  }

  it("lists the hook and the server, without env values", async () => {
    const items = readClaudeRepoGuardItems(await fixtureRepo());
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ kind: "hooks", name: "Hooks", files: [".claude/settings.json"], lines: ["PreToolUse (Bash): python3 scripts/guard.py"] });
    expect(items[1]).toMatchObject({ kind: "mcp", name: "tracker", lines: ["npx tracker-mcp"] });
    expect(JSON.stringify(items)).not.toContain("secret-value");
  });

  it("a changed hook gets a new id, so it is asked again", async () => {
    const dir = await fixtureRepo();
    const before = readClaudeRepoGuardItems(dir)[0]!.id;
    await fs.writeFile(
      path.join(dir, ".claude", "settings.local.json"),
      JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo done" }] }] } })
    );
    const after = readClaudeRepoGuardItems(dir)[0]!;
    expect(after.id).not.toBe(before);
    expect(after.files).toEqual([".claude/settings.json", ".claude/settings.local.json"]);
  });

  it("anything not allowed is switched off through --settings", async () => {
    const dir = await fixtureRepo();
    const items = readClaudeRepoGuardItems(dir);
    expect(claudeGuardSettingsArg(claudeRepoGuardFlags(items, () => true))).toBeUndefined();
    const off = claudeRepoGuardFlags(items, () => false);
    expect(JSON.parse(claudeGuardSettingsArg(off)!)).toEqual({ disableAllHooks: true, disabledMcpjsonServers: ["tracker"] });

    const { spawnFn, calls } = fakeSpawn([DONE]);
    const adapter = new ClaudeCodeAdapter({
      requireIsolatedConfig: false,
      spawnFn,
      readHelp: async () => undefined,
      resolveRepoGuard: (_req, cwd) => claudeRepoGuardFlags(readClaudeRepoGuardItems(cwd), (i) => i.kind === "hooks")
    });
    await collect(adapter.stream({ prompt: "hi", cwd: dir }));
    const args = calls[0]!.args;
    expect(JSON.parse(args[args.indexOf("--settings") + 1]!)).toEqual({ disabledMcpjsonServers: ["tracker"] });
  });

  it("a resolver that fails switches everything off", async () => {
    const dir = await fixtureRepo();
    const { spawnFn, calls } = fakeSpawn([DONE]);
    const adapter = new ClaudeCodeAdapter({
      requireIsolatedConfig: false,
      spawnFn,
      readHelp: async () => undefined,
      resolveRepoGuard: () => {
        throw new Error("store unreadable");
      }
    });
    await collect(adapter.stream({ prompt: "hi", cwd: dir }));
    const args = calls[0]!.args;
    expect(JSON.parse(args[args.indexOf("--settings") + 1]!)).toEqual({ disableAllHooks: true, disabledMcpjsonServers: ["tracker"] });
  });
});
