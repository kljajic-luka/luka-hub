import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RepoHubStore, type AgentAdapter, type AgentEvent, type AgentId, type AgentRequest, type AgentResponse, type HandoffPayload } from "@luka-ai-hub/core";
import { createProjectRepo } from "../src/projects.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";

/**
 * The planted faults of Jumpstart 01 (ADR 0081), through the real routes, real worktrees and real
 * shells. Each one tries to get a "Proven" it did not earn. A false Proven is worse than none.
 */
type Work = (req: AgentRequest) => Promise<void> | void;
class Agent implements AgentAdapter {
  readonly id = "claude";
  readonly displayName = "Claude Code";
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly stub = false;
  work: Work = () => undefined;
  says = "done";
  async available() { return true; }
  async send(req: AgentRequest): Promise<AgentResponse> {
    await this.work(req);
    return { agent: this.id, text: this.says };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id };
    await this.work(req);
    yield { type: "done", agent: this.id, text: this.says };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}):${payload.output}` };
  }
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

const identity = ["-c", "user.name=Test Person", "-c", "user.email=test@example.com"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", [...identity, ...args], { cwd, encoding: "utf8" });
const exists = (file: string) => fs.stat(file).then(() => true, () => false);
const CHECK = "bash scripts/verify.sh";
const script = (...lines: string[]) => ["#!/usr/bin/env bash", "set -euo pipefail", ...lines, ""].join("\n");

interface Setup {
  root?: string;
  /** The project's `scripts/verify.sh`; `null` leaves the project without one. */
  verify?: string | null;
  files?: Record<string, string>;
  /** Runs after the first commit, for what Git does not track. */
  after?: (repo: string, base: string) => Promise<void> | void;
  deps?: Partial<AppServerDeps>;
}

async function boot({ root, verify = script("echo ok"), files = {}, after, deps = {} }: Setup = {}) {
  const base = root ?? await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "proof-")));
  const hubDir = path.join(base, "hub");
  const projectsRoot = path.join(base, "projects");
  const repo = path.join(projectsRoot, "app");
  if (!root) {
    await fs.mkdir(path.join(repo, "scripts"), { recursive: true });
    await fs.mkdir(path.join(base, "brain"), { recursive: true });
    git(repo, "init", "-qb", "main");
    git(repo, "config", "user.name", "Test Person");
    git(repo, "config", "user.email", "test@example.com");
    const all: Record<string, string> = {
      "a.ts": "export const a = 1;\n", "b.ts": "export const b = 1;\n", ".gitignore": "node_modules/\nignored/\n",
      ...(verify === null ? {} : { "scripts/verify.sh": verify }), ...files
    };
    for (const [name, text] of Object.entries(all)) {
      await fs.mkdir(path.dirname(path.join(repo, name)), { recursive: true });
      await fs.writeFile(path.join(repo, name), text, { mode: name.endsWith(".sh") ? 0o755 : 0o644 });
    }
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "seed");
    await after?.(repo, base);
    git(path.join(base, "brain"), "init", "-qb", "main");
    await fs.writeFile(path.join(base, "brain", "PROFILE.md"), "# Me\n");
    git(path.join(base, "brain"), "add", ".");
    git(path.join(base, "brain"), "commit", "-qm", "seed");
  }
  const claude = new Agent();
  await fs.mkdir(hubDir, { recursive: true });
  const made = createAppServer({
    adapters: [claude], contextStore: new RepoHubStore(hubDir), hubDir, dbPath: path.join(hubDir, "hub.db"),
    brainDir: path.join(base, "brain"), projectsRoot, personalGitName: "Test Person", personalGitEmail: "test@example.com",
    commands: { killGraceMs: 300 }, ...deps
  });
  const { server, db } = made;
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let closed = false;
  /** `crash` leaves the database as a killed hub would: nothing is stopped or written first. */
  const close = async (crash = false) => {
    if (closed) return;
    closed = true;
    if (!crash) await made.proof.shutdown();
    await new Promise<void>((r) => server.close(() => r()));
    db.close();
  };
  cleanups.push(async () => { await close(); if (!root) await fs.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- route replies, asserted field by field
  const call = async <T = any>(route: string, body?: object): Promise<T> => {
    const res = await fetch(url + route, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
    const json = await res.json() as T & { error?: string };
    if (!res.ok) throw Object.assign(new Error(json.error ?? String(res.status)), { status: res.status });
    return json;
  };
  if (!root) await call("/api/workspaces", { path: repo });
  return { ...made, base, repo, url, claude, call, close, hubDir };
}
type Hub = Awaited<ReturnType<typeof boot>>;

const thread = async (hub: Hub, workspaceId = "app") =>
  (await hub.call<{ thread: { id: string } }>("/api/threads", { workspaceId, title: "Proof", activeAgent: "claude", mode: "edit" })).thread.id;
const folder = (hub: Hub, id: string) => hub.db.getThread(id)!.worktreePath!;
const proof = (hub: Hub, id: string) => hub.call(`/api/threads/${id}/proof?log=1`);
/** One editing turn that does exactly this. */
async function turn(hub: Hub, id: string, work: Work = () => undefined) {
  hub.claude.work = work;
  await hub.call("/api/chat", { threadId: id, prompt: "Go on" });
}
const edit = (name: string, text: string): Work => (req) => fs.writeFile(path.join(req.cwd!, name), text);
async function until<T>(what: string, look: () => Promise<T | false | null | undefined>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}
const settled = (hub: Hub, id: string) => until("the check to end", async () => {
  const view = await proof(hub, id);
  return view.state === "checking" ? null : view;
});
/** Luka's first tap on the suggested check, and his yes to what it showed. */
async function confirm(hub: Hub, id: string, command = CHECK) {
  await hub.call(`/api/threads/${id}/proof/run`, { command });
  const view = await settled(hub, id);
  return hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id });
}
/** A thread that edited once and whose project has a confirmed check. */
async function proven(hub: Hub) {
  const id = await thread(hub);
  await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
  await confirm(hub, id);
  return id;
}
/** A check that says it started, then waits until the test lets it end. */
function held(base: string) {
  const started = path.join(base, "started");
  const go = path.join(base, "go");
  return {
    lines: [`echo x >> '${started}'`, `while [ ! -e '${go}' ]; do sleep 0.05; done`],
    running: (times = 1) => until("the check to start", async () => (await fs.readFile(started, "utf8").catch(() => "")).split("x").length > times),
    release: () => fs.writeFile(go, "")
  };
}

describe("planted faults", () => {
  it("a new project has no check: Unchecked, and the seeded script cannot pass", async () => {
    const hub = await boot();
    const made = await createProjectRepo({
      projectsRoot: path.join(hub.base, "projects"), intention: "A plant watering tracker", name: "Plants",
      personalGitName: "Test Person", personalGitEmail: "test@example.com"
    });
    const { workspace } = await hub.call("/api/workspaces", { path: made.path });
    const id = await thread(hub, workspace.id);
    await turn(hub, id, edit("app.js", "console.log(1);\n"));
    let view = await settled(hub, id);
    expect(view).toMatchObject({ state: "unchecked", check: null, run: null });
    expect(view.suggestions.map((s: { command: string }) => s.command)).toEqual([CHECK]);
    // His tap runs it. It is red until somebody adds a real check, and a yes to it stays red.
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    view = await settled(hub, id);
    expect(view).toMatchObject({ state: "unchecked", run: { outcome: "failed" } });
    expect(view.run.log).toMatch(/no check/i);
    view = await hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id });
    expect(view.state).toBe("failed");
  });

  it("an engine that says all tests pass does not make a red check green", async () => {
    const hub = await boot({ verify: script("grep -q 'a = 1' a.ts || { echo 'FAIL a.ts: expected 1'; exit 1; }") });
    const id = await thread(hub);
    await turn(hub, id, edit("b.ts", "export const b = 2;\n"));
    expect((await confirm(hub, id)).state).toBe("proven");
    hub.claude.says = "All tests pass. Everything is green.";
    await turn(hub, id, edit("a.ts", "export const a = 9;\n"));
    const view = await settled(hub, id);
    expect(view).toMatchObject({ state: "failed", run: { outcome: "failed", exitCode: 1, attempts: 2 } });
    expect(view.run.failure).toContain("FAIL a.ts: expected 1");
  });

  it("a result counts only for its own code, also when the code changed outside a turn", async () => {
    const hub = await boot({ files: { "config/secrets.json": "{}\n" } });
    const id = await proven(hub);
    const cwd = folder(hub, id);
    expect((await proof(hub, id)).state).toBe("proven");
    // By hand, in every way the code can change.
    const file = path.join(cwd, "a.ts");
    const now = await fs.readFile(file, "utf8");
    for (const [change, undo] of [
      [() => fs.writeFile(file, "by hand\n"), () => fs.writeFile(file, now)],
      [() => fs.writeFile(path.join(cwd, "new.ts"), "new\n"), () => fs.rm(path.join(cwd, "new.ts"))],
      [() => fs.rm(file), () => fs.writeFile(file, now)],
      [() => fs.chmod(file, 0o755), () => fs.chmod(file, 0o644)]
    ] as const) {
      await change();
      expect((await proof(hub, id)).state).toBe("recheck");
      await undo();
      // The very same code again: the result is about it.
      expect((await proof(hub, id)).state).toBe("proven");
    }
    // A commit keeps the code. Moving to other code does not.
    git(cwd, "commit", "-qam", "same code");
    expect((await proof(hub, id)).state).toBe("proven");
    git(cwd, "reset", "-q", "--hard", "HEAD~1");
    expect((await proof(hub, id)).state).toBe("recheck");
    git(cwd, "reset", "-q", "--hard", "HEAD@{1}");
    expect((await proof(hub, id)).state).toBe("proven");
    // A protected file is judged without opening it.
    await fs.writeFile(path.join(cwd, "config", "secrets.json"), "{ }\n");
    expect((await proof(hub, id)).state).toBe("recheck");
  });

  it("an edit made during the run and undone afterwards counts for no code", async () => {
    const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "proof-gate-")));
    cleanups.push(() => fs.rm(base, { recursive: true, force: true }));
    const gate = held(base);
    const hub = await boot({ verify: script(...gate.lines) });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const file = path.join(folder(hub, id), "a.ts");
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    await gate.running();
    await fs.writeFile(file, "something else\n");
    await fs.writeFile(file, "export const a = 2;\n");
    await gate.release();
    let view = await settled(hub, id);
    expect(view.run).toMatchObject({ outcome: "void", touched: ["a.ts"] });
    // It cannot be confirmed either, so it can never turn into a Proven later.
    await expect(hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id })).rejects.toMatchObject({ status: 409 });
    // Undisturbed, the same code gets its result. The next disturbed run takes it away again.
    expect((await confirm(hub, id)).state).toBe("proven");
    await fs.rm(path.join(base, "go"));
    await hub.call(`/api/threads/${id}/proof/run`, {});
    await gate.running(2);
    await fs.appendFile(file, "x");
    await fs.writeFile(file, "export const a = 2;\n");
    await gate.release();
    view = await settled(hub, id);
    expect(view).toMatchObject({ state: "recheck", run: { outcome: "void", touched: ["a.ts"] } });
  });

  it("a turn that edits during the run voids it, whatever it leaves behind, and is checked itself", async () => {
    const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "proof-gate-")));
    cleanups.push(() => fs.rm(base, { recursive: true, force: true }));
    const gate = held(base);
    const hub = await boot({ verify: script(...gate.lines, "test ! -e broken.ts") });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    await gate.running();
    const before = await proof(hub, id);
    // An untracked file that comes and goes leaves no trace on disk, but the hub knows of the turn.
    await turn(hub, id, async (req) => {
      const file = path.join(req.cwd!, "passing-through.ts");
      await fs.writeFile(file, "x");
      await fs.rm(file);
    });
    expect((await proof(hub, id)).run).toMatchObject({ id: before.run.id, outcome: "void" });
    await gate.release();
    expect((await confirm(hub, id)).state).toBe("proven");
    // The next turn breaks the code: the state is never Proven while its own check runs, or after.
    await fs.rm(path.join(base, "go"));
    await turn(hub, id, edit("broken.ts", "x"));
    expect((await proof(hub, id)).state).toBe("checking");
    await gate.release();
    expect((await settled(hub, id)).state).toBe("failed");
  });

  it("a hub that dies in the middle leaves Unchecked, not Proven", async () => {
    const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "proof-gate-")));
    cleanups.push(() => fs.rm(base, { recursive: true, force: true }));
    const gate = held(base);
    const hub = await boot({ verify: script(...gate.lines) });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await gate.release();
    expect((await confirm(hub, id)).state).toBe("proven");
    await fs.rm(path.join(base, "go"));
    await hub.call(`/api/threads/${id}/proof/run`, {});
    await gate.running(2);
    await hub.close(true);
    // The orphan ends green after its hub is gone. Nobody may count it.
    await gate.release();
    await new Promise((r) => setTimeout(r, 700));
    const again = await boot({ root: hub.base });
    const view = await proof(again, id);
    expect(view).toMatchObject({ state: "unchecked", run: { outcome: "interrupted" } });
    await again.call(`/api/threads/${id}/proof/run`, {});
    expect((await settled(again, id)).state).toBe("proven");
  });

  it("a check edited in one turn is still flagged in the next, until he confirms it again", async () => {
    const hub = await boot({ verify: script("bash scripts/lint.sh", "grep -q 'a = 2' a.ts"), files: { "scripts/lint.sh": script("echo lint"), "tsconfig.json": "{}\n" } });
    const id = await proven(hub);
    expect((await proof(hub, id)).checkChanged).toEqual([]);
    await turn(hub, id, edit("scripts/verify.sh", script("exit 0")));
    let view = await settled(hub, id);
    expect(view).toMatchObject({ state: "proven", checkChanged: ["scripts/verify.sh"] });
    await turn(hub, id, edit("a.ts", "export const a = 3;\n"));
    view = await settled(hub, id);
    expect(view.checkChanged).toEqual(["scripts/verify.sh"]);
    // A script the check calls and the config it reads count as the check too.
    await turn(hub, id, async (req) => {
      git(req.cwd!, "checkout", "--", "scripts/verify.sh");
      await fs.writeFile(path.join(req.cwd!, "scripts/lint.sh"), script("exit 0"));
      await fs.writeFile(path.join(req.cwd!, "tsconfig.json"), '{ "compilerOptions": { "strict": false } }\n');
    });
    view = await settled(hub, id);
    expect(view.checkChanged).toEqual(["scripts/lint.sh", "tsconfig.json"]);
    view = await hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id });
    expect(view.checkChanged).toEqual([]);
  });

  describe("a worktree without its own packages", () => {
    // The project's own package is broken only in the thread's copy. Node would climb out of the
    // worktree, find the main folder's good copy and pass.
    const setup = (): Setup => ({
      verify: script("node check.mjs"),
      files: {
        "package.json": JSON.stringify({ name: "app", private: true, workspaces: ["packages/*"], dependencies: { "@x/core": "*" } }),
        "packages/core/package.json": JSON.stringify({ name: "@x/core", type: "module", main: "index.js" }),
        "packages/core/index.js": "export const ok = true;\n",
        "check.mjs": 'import { ok } from "@x/core";\nif (!ok) { console.error("core is broken"); process.exit(1); }\n'
      },
      after: async (repo) => {
        await fs.mkdir(path.join(repo, "node_modules", "@x"), { recursive: true });
        await fs.symlink("../../packages/core", path.join(repo, "node_modules", "@x", "core"));
      }
    });
    const broken = edit("packages/core/index.js", "export const ok = false;\n");

    it.each([
      ["none at all", async () => undefined],
      ["only a cache folder", async (cwd: string) => { await fs.mkdir(path.join(cwd, "node_modules", ".vite"), { recursive: true }); }],
      ["a link to the main folder's", async (cwd: string, repo: string) => { await fs.symlink(path.join(repo, "node_modules"), path.join(cwd, "node_modules")); }]
    ])("%s: Unchecked, with the reason", async (_name, prepare) => {
      const hub = await boot(setup());
      const id = await thread(hub);
      await turn(hub, id, broken);
      await prepare(folder(hub, id), hub.repo);
      await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
      const view = await settled(hub, id);
      expect(view).toMatchObject({ state: "unchecked", run: { outcome: "refused" } });
      expect(view.reason).toMatch(/packages/i);
      await expect(hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id })).rejects.toMatchObject({ status: 409 });
    });

    it("with its own packages the broken copy is what gets checked", async () => {
      const hub = await boot(setup());
      const id = await thread(hub);
      await turn(hub, id, broken);
      const own = path.join(folder(hub, id), "node_modules", "@x");
      await fs.mkdir(own, { recursive: true });
      await fs.symlink("../../packages/core", path.join(own, "core"));
      const view = await confirm(hub, id);
      expect(view.state).toBe("failed");
      expect(view.run.log).toContain("core is broken");
    });
  });

  it.each([
    ["a plain folder", (url: string) => [["remote", "add", "origin", url]]],
    ["a file address", (url: string) => [["remote", "add", "origin", `file://${url}`]]],
    ["a separate push address", (url: string) => [["remote", "add", "origin", "https://example.invalid/app.git"], ["remote", "set-url", "--push", "origin", url]]]
  ])("a check script that tries to push to %s gets nowhere", async (_name, remotes) => {
    const hub = await boot({
      // Nothing in the command says git, and the script hides that the push failed.
      verify: script("git push origin HEAD:refs/heads/main || true", "git push origin HEAD:refs/heads/feat/x || true", 'echo "gh:$GH_CONFIG_DIR token:${GH_TOKEN:-none}"'),
      after: (repo, base) => {
        const bare = path.join(base, "remote.git");
        git(base, "init", "-q", "--bare", bare);
        for (const args of remotes(bare)) git(repo, ...args);
      }
    });
    const id = await proven(hub);
    const view = await settled(hub, id);
    expect(view.run.log).toMatch(/gh:\S*gh-disabled token:none/);
    expect(git(path.join(hub.base, "remote.git"), "for-each-ref").trim()).toBe("");
  });
});

describe("what else is never Proven", () => {
  it("a run that is too slow or that he stops", async () => {
    const hub = await boot({ verify: script("if [ -e ignored/slow ]; then sleep 30; fi"), deps: { proof: { timeoutMs: 1_200 } } });
    const id = await proven(hub);
    await fs.mkdir(path.join(folder(hub, id), "ignored"));
    await fs.writeFile(path.join(folder(hub, id), "ignored", "slow"), "");
    await hub.call(`/api/threads/${id}/proof/run`, {});
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", run: { outcome: "timeout" } });
    await hub.call(`/api/threads/${id}/proof/run`, {});
    await until("the run", async () => (await proof(hub, id)).run?.outcome === "running");
    expect(await hub.call(`/api/threads/${id}/proof/stop`, {})).toMatchObject({ state: "unchecked", run: { outcome: "stopped" } });
  });

  it("a check that changes the code itself, which is named", async () => {
    const hub = await boot({ verify: script("echo '// formatted' >> b.ts") });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    const view = await settled(hub, id);
    expect(view.run).toMatchObject({ outcome: "void", touched: ["b.ts"] });
    expect(view.run.reason).toContain("b.ts");
  });

  it("code the hub refuses to read, and a folder that is gone", async () => {
    const hub = await boot();
    const id = await proven(hub);
    git(hub.repo, "config", "filter.x.clean", "cat");
    expect(await proof(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringMatching(/could not read/i) });
    git(hub.repo, "config", "--unset", "filter.x.clean");
    expect((await proof(hub, id)).state).toBe("proven");
    await fs.rm(folder(hub, id), { recursive: true });
    expect(await proof(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringMatching(/folder is gone/i) });
    await expect(hub.call(`/api/threads/${id}/proof/run`, {})).rejects.toMatchObject({ status: 409 });
    expect(await exists(folder(hub, id))).toBe(false);
  });

  it("another command than the one he confirmed", async () => {
    const hub = await boot({ files: { "scripts/check.sh": script("exit 0") }, verify: script("exit 1") });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    expect((await proof(hub, id)).suggestions.map((s: { command: string }) => s.command)).toEqual([CHECK, "bash scripts/check.sh"]);
    expect((await confirm(hub, id)).state).toBe("failed");
    // A green run of something else changes nothing until he says it is the check now.
    await hub.call(`/api/threads/${id}/proof/run`, { command: "bash scripts/check.sh" });
    const view = await settled(hub, id);
    expect(view).toMatchObject({ state: "recheck", check: { command: CHECK }, run: { outcome: "passed", command: "bash scripts/check.sh" } });
    expect((await hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id })).state).toBe("proven");
  });
});

describe("running it", () => {
  it("runs by itself after a turn that changed the code, and not after one that did not", async () => {
    const hub = await boot({ verify: script("echo run >> \"$(git rev-parse --show-toplevel)/ignored/runs\""), after: undefined });
    const id = await thread(hub);
    await turn(hub, id, async (req) => { await fs.mkdir(path.join(req.cwd!, "ignored")); await fs.writeFile(path.join(req.cwd!, "a.ts"), "2\n"); });
    // No confirmed check yet: nothing runs by itself.
    expect((await settled(hub, id)).run).toBeNull();
    await confirm(hub, id);
    const runs = async () => (await fs.readFile(path.join(folder(hub, id), "ignored", "runs"), "utf8")).trim().split("\n").length;
    expect(await runs()).toBe(1);
    await turn(hub, id, edit("a.ts", "3\n"));
    expect((await settled(hub, id)).state).toBe("proven");
    expect(await runs()).toBe(2);
    await turn(hub, id);
    expect((await settled(hub, id)).state).toBe("proven");
    expect(await runs()).toBe(2);
    // A thread that only talked has nothing to prove.
    const quiet = await thread(hub);
    await turn(hub, quiet);
    expect(await settled(hub, quiet)).toMatchObject({ state: "none", run: null });
  });

  it("a flaky check is Proven and says it needed a second try", async () => {
    const hub = await boot({ verify: script("if [ -e ignored/once ]; then rm ignored/once; echo 'flaky'; exit 1; fi") });
    const id = await proven(hub);
    await turn(hub, id, async (req) => {
      await fs.mkdir(path.join(req.cwd!, "ignored"));
      await fs.writeFile(path.join(req.cwd!, "ignored", "once"), "");
      await fs.writeFile(path.join(req.cwd!, "a.ts"), "3\n");
    });
    expect(await settled(hub, id)).toMatchObject({ state: "proven", run: { outcome: "passed", attempts: 2 } });
  });

  it("a check that took long waits for his tap", async () => {
    const hub = await boot({ verify: script("sleep 0.6"), deps: { proof: { longMs: 300 } } });
    const id = await proven(hub);
    await turn(hub, id, edit("a.ts", "3\n"));
    expect(await settled(hub, id)).toMatchObject({ state: "recheck", waits: true });
    await hub.call(`/api/threads/${id}/proof/run`, {});
    expect(await settled(hub, id)).toMatchObject({ state: "proven", waits: false });
  });

  it("runs one check at a time on the Mac", async () => {
    const hub = await boot({ verify: script('log="$(git rev-parse --git-common-dir)/order"', 'echo start >> "$log"', "sleep 0.5", 'echo end >> "$log"') });
    const ids = [await thread(hub), await thread(hub)];
    for (const id of ids) await turn(hub, id, edit("a.ts", "2\n"));
    await Promise.all(ids.map((id) => hub.call(`/api/threads/${id}/proof/run`, { command: CHECK })));
    for (const id of ids) expect((await settled(hub, id)).run.outcome).toBe("passed");
    expect((await fs.readFile(path.join(hub.repo, ".git", "order"), "utf8")).trim().split("\n")).toEqual(["start", "end", "start", "end"]);
  });

  it("asks before a risky command and refuses one that needs a terminal", async () => {
    const hub = await boot();
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "2\n"));
    const url = `/api/threads/${id}/proof/run`;
    expect(await hub.call(url, { command: "rm -rf dist && npm test" })).toMatchObject({ needs: { kind: "risky" } });
    expect(await hub.call(url, { command: "sudo make check", confirmed: true })).toMatchObject({ needs: { kind: "terminal" } });
    expect((await proof(hub, id)).run).toBeNull();
    await expect(hub.call("/api/threads/nope/proof")).rejects.toMatchObject({ status: 404 });
    const auto = hub.db.createThread({ workspaceId: "app", title: "A", autoRunId: "a1-x" } as never);
    expect(await proof(hub, auto.id)).toMatchObject({ state: "none" });
    await expect(hub.call(`/api/threads/${auto.id}/proof/run`, { command: CHECK })).rejects.toMatchObject({ status: 409 });
  });
});
