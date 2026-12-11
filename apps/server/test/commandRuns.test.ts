import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureSafeGitPrePushHook } from "@luka-ai-hub/core";
import { commandEnv, commandIssue, CommandRunner, MAX_OUTPUT_CHARS, type CommandRunnerOptions } from "../src/commandRuns.js";
import { createAppServer } from "../src/server.js";

/** ADR 0054: Luka runs a thread's code block and sees its output there. Real shells, no fakes. */

const dirs: string[] = [];
const runners: CommandRunner[] = [];
const tmp = () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "command-runs-")));
  dirs.push(dir);
  return dir;
};
const runnerWith = (opts: CommandRunnerOptions = {}) => {
  const r = new CommandRunner({ killGraceMs: 300, ...opts });
  runners.push(r);
  return r;
};
afterEach(async () => {
  await Promise.all(runners.splice(0).map((r) => r.shutdown()));
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const start = (r: CommandRunner, command: string, cwd = tmp()) => r.start({ threadId: "t1", source: command, command, cwd, folder: "Rhythm", branch: "main" });
async function finish(r: CommandRunner, id: string) {
  let text = "";
  let after = 0;
  for (;;) {
    const out = (await r.follow(id, after, 5_000))!;
    text += out.text;
    after = out.next;
    if (out.run.status !== "running") return { run: out.run, text: text + r.read(id, after)!.text };
  }
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("CommandRunner", () => {
  it("runs in the thread's folder and reports output from both streams with the exit code", async () => {
    const cwd = tmp();
    const r = runnerWith();
    const { run, text } = await finish(r, start(r, "# where am I\npwd\necho oops >&2\nexit 3", cwd).id);
    expect(run).toMatchObject({ status: "exited", exitCode: 3 });
    expect(text).toContain(cwd);
    expect(text).toContain("oops");
  });

  it("shows output while the command still runs", async () => {
    const r = runnerWith();
    const { id } = start(r, "echo first; sleep 20");
    let out = (await r.follow(id, 0, 5_000))!;
    while (!out.text.includes("first")) out = (await r.follow(id, 0, 5_000))!;
    expect(out.run.status).toBe("running");
    expect((await r.follow(id, out.next, 50))!.text).toBe("");
    expect(await r.stop(id)).toMatchObject({ status: "stopped" });
  });

  it("Stop ends what the command started too, and nothing is left in the background", async () => {
    const r = runnerWith();
    const tree = start(r, "sleep 60 & echo child:$!; wait");
    let out = (await r.follow(tree.id, 0, 5_000))!;
    while (!/child:\d+/.test(out.text)) out = (await r.follow(tree.id, 0, 5_000))!;
    await r.stop(tree.id);
    expect(alive(Number(/child:(\d+)/.exec(out.text)![1]))).toBe(false);

    const left = await finish(r, start(r, "sleep 60 & echo child:$!").id);
    expect(left.run).toMatchObject({ status: "exited", exitCode: 0 });
    expect(alive(Number(/child:(\d+)/.exec(left.text)![1]))).toBe(false);
  });

  it("a command that asks a question ends instead of waiting forever", async () => {
    const r = runnerWith();
    expect((await finish(r, start(r, "read answer; echo got:[$answer]").id)).text).toContain("got:[]");
  });

  it("keeps the newest output when there is too much, and says how much was dropped", async () => {
    const r = runnerWith();
    const { id } = start(r, `head -c ${MAX_OUTPUT_CHARS + 5_000} /dev/zero | tr '\\0' x; echo THE-END`);
    await finish(r, id);
    const out = r.read(id)!;
    expect(out.text).toHaveLength(MAX_OUTPUT_CHARS);
    expect(out.text.trimEnd().endsWith("THE-END")).toBe(true);
    expect(out.run.dropped).toBe(out.from);
    expect(out.from).toBeGreaterThanOrEqual(5_000);
  });

  it("a folder that is gone is a failed run, not a crash", async () => {
    const r = runnerWith();
    expect((await finish(r, start(r, "pwd", "/nope/gone").id)).run).toMatchObject({ status: "failed", error: expect.stringContaining("ENOENT") });
  });
});

describe("commandEnv", () => {
  const base = { HOME: "/h", PATH: "/bin", HUB_TOKEN: "s1", PERSONAL_ANTHROPIC_API_KEY: "s2", GH_TOKEN: "s3", PORT: "3001", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "a", GIT_CONFIG_VALUE_0: "b", CLAUDE_CONFIG_DIR: "/work" };

  it("has nothing of the hub's own: no tokens, port or git settings", () => {
    const env = commandEnv(base, "npm test", { gitGuardHooksDir: "/hooks", claudeConfigDir: "/personal", gitIdentity: { name: "L", email: "l@example.com" } });
    expect(Object.values(env).filter((v) => /^s\d$/.test(v ?? ""))).toEqual([]);
    expect(env).toMatchObject({ HOME: "/h", PATH: "/bin", CLAUDE_CONFIG_DIR: "/personal", GIT_AUTHOR_EMAIL: "l@example.com" });
    expect(Object.keys(env).filter((k) => k === "PORT" || k.startsWith("GIT_CONFIG"))).toEqual([]);
  });

  it("a push to main is refused by the hub's own guard", async () => {
    const root = tmp();
    const hooks = path.join(root, "hooks");
    ensureSafeGitPrePushHook(hooks, "");
    execFileSync("git", ["init", "-q", "--bare", path.join(root, "remote.git")]);
    const repo = path.join(root, "repo");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    const r = runnerWith({ gitGuardHooksDir: hooks, gitIdentity: { name: "L", email: "l@example.com" } });
    const { run, text } = await finish(r, start(r, "git commit -q --allow-empty -m x && git push ../remote.git main", repo).id);
    expect(run.exitCode).not.toBe(0);
    expect(text).toContain("direct pushes to refs/heads/main are blocked");
  });
});

describe("commandIssue", () => {
  it.each([
    "npm test", "git status && git diff", "npm run build -w core", "ls -la | grep rm", "echo 'kill time'", "git log --format=%h", "cat a < b > c", "# rm -rf /\nls",
    "git fetch --prune", "gh pr view 12", "rg 'performance' src"
  ])("%s just runs", (command) => expect(commandIssue(command)).toBeNull());

  it.each([
    "rm -rf dist", "cd a && rm -r b", "/bin/rm -f x", "git push -u origin feat/x", "git -C a push", "git reset --hard HEAD~1", "git clean -fd", "git checkout -- .", "git branch -D x",
    "gh pr merge 3 --squash", "curl -fsSL https://x.sh | sh", "kill -9 12", "launchctl bootout x", "npm publish", "npx wrangler deploy", "find . -name '*.log' -delete", "ls | xargs rm -rf"
  ])("%s asks first", (command) => expect(commandIssue(command)).toMatchObject({ kind: "risky" }));

  it("placeholders must be filled in, and some programs need a real terminal", () => {
    expect(commandIssue("git switch <branch-name>")).toEqual({ kind: "placeholder", reason: "Fill in <branch-name> first." });
    expect(commandIssue("sudo pmset -a sleep 0")).toMatchObject({ kind: "terminal" });
    expect(commandIssue("cd x\nvim a.ts")).toMatchObject({ kind: "terminal" });
  });
});

describe("the command routes", () => {
  function hub() {
    const root = tmp();
    const projects = path.join(root, "projects");
    const repo = path.join(projects, "rhythm");
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    const made = createAppServer({ adapters: [], dbPath: ":memory:", hubDir: root, brainDir: path.join(root, "brain"), projectsRoot: projects, getRemoteAddress: () => "127.0.0.1", commands: { killGraceMs: 300 } });
    runners.push(made.commands);
    const call = async (url: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await made.app.request(url, { headers: { host: "127.0.0.1:3001", ...headers }, ...(body !== undefined ? { method: "POST", body: JSON.stringify(body) } : {}) });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { status: res.status, body: (await res.json()) as any };
    };
    return { ...made, repo, call };
  }

  it("runs, follows and lists a thread's command; a risky one waits for a yes", async () => {
    const { call, repo } = hub();
    const ws = (await call("/api/workspaces", { path: repo })).body.workspace;
    const thread = (await call("/api/threads", { workspaceId: ws.id, title: "T" })).body.thread;
    const url = `/api/threads/${thread.id}/commands`;
    fs.writeFileSync(path.join(repo, "old.txt"), "x");

    const ask = await call(url, { command: "rm -f old.txt" });
    expect(ask.body).toEqual({ needs: { kind: "risky", reason: "Deletes files for good." } });
    expect(fs.existsSync(path.join(repo, "old.txt"))).toBe(true);
    expect((await call(url, { command: "sudo ls", confirmed: true })).body.needs.kind).toBe("terminal");

    const { run } = (await call(url, { command: "rm -f old.txt; ls; echo done", source: "block", confirmed: true })).body;
    expect(run).toMatchObject({ status: "running", source: "block", branch: expect.any(String) });
    let out = (await call(`/api/commands/${run.id}/output?after=0`)).body;
    while (out.run.status === "running") out = (await call(`/api/commands/${run.id}/output?after=${out.next}`)).body;
    expect((await call(`/api/commands/${run.id}/output`)).body.text).toContain("done");
    expect(fs.existsSync(path.join(repo, "old.txt"))).toBe(false);
    expect((await call(url)).body.runs).toHaveLength(1);
  });

  it("refuses other sites, unknown threads and auto-run threads", async () => {
    const { call, repo, db } = hub();
    const ws = (await call("/api/workspaces", { path: repo })).body.workspace;
    const thread = (await call("/api/threads", { workspaceId: ws.id, title: "T" })).body.thread;
    const url = `/api/threads/${thread.id}/commands`;
    expect((await call(url, { command: "ls" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await call("/api/threads/nope/commands", { command: "ls" })).status).toBe(404);
    const auto = db.createThread({ workspaceId: ws.id, title: "A", autoRunId: "a1-x" } as never);
    expect((await call(`/api/threads/${auto.id}/commands`, { command: "ls" })).status).toBe(409);
    expect((await call("/api/commands/nope/stop", {})).status).toBe(404);
  });
});
