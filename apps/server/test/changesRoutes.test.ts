import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RepoHubStore, type AgentAdapter, type AgentEvent, type AgentId, type AgentRequest, type AgentResponse, type HandoffPayload } from "@luka-ai-hub/core";
import type { PrCommandRunner } from "../src/gitPr.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";

/**
 * Slice 3 through the real routes (ADR 0058): every editing entry point captures its own turn,
 * history survives commits, engine switches and restarts, and one folder has one writer.
 */
type Work = (req: AgentRequest, signal?: AbortSignal) => Promise<void> | void;
class Agent implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly stub = false;
  work: Work = () => undefined;
  calls = 0;
  constructor(readonly id: string, readonly displayName: string) {}
  async available() { return true; }
  async send(req: AgentRequest): Promise<AgentResponse> {
    this.calls++;
    await this.work(req);
    return { agent: this.id, text: "done" };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    this.calls++;
    yield { type: "start", agent: this.id };
    await this.work(req, req.signal);
    yield { type: "done", agent: this.id, text: "done" };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}):${payload.output}` };
  }
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

const identity = ["-c", "user.name=Luka Kljajic", "-c", "user.email=luka.kljajic@outlook.com"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", [...identity, ...args], { cwd, encoding: "utf8" });
const gate = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); return { p, open }; };

async function boot(root?: string, extra: Partial<AppServerDeps> = {}) {
  const base = root ?? await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "changes-routes-")));
  const hubDir = path.join(base, "hub");
  const projectsRoot = path.join(base, "projects");
  const repo = path.join(projectsRoot, "app");
  if (!root) {
    await fs.mkdir(repo, { recursive: true });
    await fs.mkdir(path.join(base, "brain"), { recursive: true });
    git(repo, "init", "-qb", "main");
    git(repo, "config", "user.name", "Luka Kljajic");
    git(repo, "config", "user.email", "luka.kljajic@outlook.com");
    for (const n of ["a", "b", "c", "d", "e"]) await fs.writeFile(path.join(repo, `${n}.ts`), `export const ${n} = 1;\n`);
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "seed");
    git(path.join(base, "brain"), "init", "-qb", "main");
    await fs.writeFile(path.join(base, "brain", "PROFILE.md"), "# Me\n");
    git(path.join(base, "brain"), "add", ".");
    git(path.join(base, "brain"), "commit", "-qm", "seed");
  }
  const claude = new Agent("claude", "Claude Code");
  const agy = new Agent("antigravity", "Antigravity");
  await fs.mkdir(hubDir, { recursive: true });
  const { server, db } = createAppServer({
    adapters: [claude, agy], contextStore: new RepoHubStore(hubDir), hubDir, dbPath: path.join(hubDir, "hub.db"),
    brainDir: path.join(base, "brain"), projectsRoot, personalGitName: "Luka Kljajic", personalGitEmail: "luka.kljajic@outlook.com", ...extra
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}`;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await new Promise<void>((r) => server.close(() => r()));
    db.close();
  };
  cleanups.push(async () => { await close(); if (!root) await fs.rm(base, { recursive: true, force: true }); });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- route replies, asserted field by field
  const call = async <T = any>(route: string, body?: object): Promise<T> => {
    const res = await fetch(url + route, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
    const json = await res.json() as T & { error?: string };
    if (!res.ok) throw Object.assign(new Error(json.error ?? String(res.status)), { status: res.status });
    return json;
  };
  if (!root) await call("/api/workspaces", { path: repo });
  return { base, repo, url, db, claude, agy, call, close, hubDir };
}
type Hub = Awaited<ReturnType<typeof boot>>;
const thread = async (hub: Hub, title = "Five files", workspaceId = "app") =>
  (await hub.call<{ thread: { id: string } }>("/api/threads", { workspaceId, title, activeAgent: "claude", mode: "edit" })).thread.id;
const changes = (hub: Hub, id: string, branch = false) => hub.call(`/api/git/changes?threadId=${id}${branch ? "&branch=1" : ""}`);
const paths = (view?: { files: { path: string }[] } | null) => view?.files.map((f) => f.path) ?? null;
/** Independent Git truth: the files that differ between two commits or a commit and the disk. */
const truth = (cwd: string, commit: string) => {
  const read = (...args: string[]) => git(cwd, "--no-optional-locks", ...args).split("\n").filter(Boolean);
  return [...new Set([...read("diff", "--name-only", commit), ...read("ls-files", "--others", "--exclude-standard")])].sort();
};
async function stream(hub: Hub, body: object) {
  const res = await fetch(hub.url + "/api/chat/stream", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return res.text();
}

describe("thread history through the routes", () => {
  it("passes the five, two, zero acceptance gate across commits, an engine switch and a revert", async () => {
    const hub = await boot();
    const id = await thread(hub);
    let start = "";
    hub.claude.work = async (req) => {
      start = git(req.cwd!, "rev-parse", "HEAD").trim();
      for (const n of ["a", "b", "c", "d", "e"]) await fs.writeFile(path.join(req.cwd!, `${n}.ts`), `export const ${n} = 2;\n`);
      git(req.cwd!, "add", "a.ts", "b.ts", "c.ts");
      git(req.cwd!, "commit", "-qm", "three of five");
    };
    const first = await hub.call("/api/chat", { threadId: id, prompt: "Change all five" });
    const cwd = first.response.worktreePath as string;
    expect(first.response.changedFiles.map((f: { path: string }) => f.path)).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
    const message = hub.db.listMessages(id).findLast((m) => m.role === "assistant")!;
    expect(message.metadata?.review).toMatchObject({ status: "completed" });

    let p = await changes(hub, id, true);
    expect(p.folder).toBe("thread");
    expect(p.thread.state).toBe("ready");
    expect(paths(p.thread.view)).toEqual(truth(cwd, start));
    expect(paths(p.thread.view)).toHaveLength(5);
    expect(p.uncommitted.files.map((f: { path: string }) => f.path)).toEqual(["d.ts", "e.ts"]);
    expect(paths(p.branch.view)).toEqual(["a.ts", "b.ts", "c.ts"]);
    expect(paths(p.last.view)).toHaveLength(5);

    await hub.call("/api/git/commit", { id: p.uncommitted.id, threadId: id, message: "the other two" });
    p = await changes(hub, id);
    expect(paths(p.thread.view)).toHaveLength(5);
    expect(p.uncommitted.files).toEqual([]);

    // The CLI session is reset and the next turn runs on another engine. It reverts everything.
    await hub.call(`/api/threads/${id}/reset-session`, {});
    hub.agy.work = (req) => { git(req.cwd!, "revert", "--no-edit", "HEAD", "HEAD~1"); };
    const second = await hub.call("/api/chat", { threadId: id, agent: "antigravity", prompt: "Revert everything" });
    expect(second.response.changedFiles.map((f: { path: string }) => f.path)).toHaveLength(5);
    p = await changes(hub, id, true);
    expect(p.thread).toMatchObject({ state: "ready", view: { files: [], totalAdditions: 0, totalDeletions: 0 } });
    expect(truth(cwd, start)).toEqual([]);
    expect(paths(p.last.view)).toHaveLength(5);
    expect(p.last.runId).not.toBe(first.response.runId);
    // The saved bodies of the earlier turn are gone with it; the one shown matches its own row.
    const row = p.last.view.files[0];
    const body = await hub.call<{ diff: string }>(`/api/git/body?threadId=${id}&id=${p.last.view.id}&key=${row.bodyKey}`);
    expect(body.diff).toContain("-export const a = 2;");
  }, 20000);

  it("captures dirty starts, shell edits and cancelled streams, and refuses actions on history", async () => {
    const hub = await boot();
    const id = await thread(hub);
    hub.claude.work = async (req) => { await fs.writeFile(path.join(req.cwd!, "a.ts"), "export const a = 2;\n"); };
    await hub.call("/api/chat", { threadId: id, prompt: "First" });
    const cwd = hub.db.getThread(id)!.worktreePath!;
    // Someone edits by hand between turns.
    await fs.writeFile(path.join(cwd, "b.ts"), "by hand\n");
    const held = gate();
    let entered = false;
    hub.claude.work = async (req) => {
      await fs.writeFile(path.join(req.cwd!, "c.ts"), "half done\n");
      entered = true;
      await held.p;
    };
    const run = stream(hub, { threadId: id, prompt: "Second" });
    while (!entered) await new Promise((r) => setTimeout(r, 20));
    const { runs } = await hub.call<{ runs: { id: string; threadId: string }[] }>("/api/runs/active");
    await hub.call(`/api/runs/${runs.find((r) => r.threadId === id)!.id}/cancel`, {});
    held.open();
    await run;
    const p = await changes(hub, id);
    expect(p.last).toMatchObject({ status: "cancelled", view: { files: [{ path: "c.ts" }] } });
    expect(paths(p.thread.view)).toEqual(["a.ts", "b.ts", "c.ts"]);
    const message = hub.db.listMessages(id).findLast((m) => m.role === "assistant")!;
    expect(message.metadata?.changedFiles).toEqual([expect.objectContaining({ path: "c.ts" })]);
    // A historical row is never a Git action input.
    const row = p.last.view.files[0];
    await expect(hub.call("/api/git/hunk", { threadId: id, id: p.last.view.id, key: row.bodyKey, action: "revert", hunkIndex: 0, hunkHeader: "@@ -1 +1 @@", filePath: "c.ts" }))
      .rejects.toThrow();
  });

  it("keeps saved changes across a restart and gives legacy threads Track from now", async () => {
    const hub = await boot();
    const id = await thread(hub);
    hub.claude.work = async (req) => { await fs.writeFile(path.join(req.cwd!, "a.ts"), "export const a = 2;\n"); };
    await hub.call("/api/chat", { threadId: id, prompt: "First" });
    const legacy = await thread(hub, "Older thread");
    hub.db.addMessage({ threadId: legacy, role: "assistant", agent: "claude", content: "old", metadata: { changedFiles: [{ path: "x.ts", status: "M" }] } });
    expect((await changes(hub, legacy)).thread).toMatchObject({ state: "legacy", view: null });
    await hub.close();

    const again = await boot(hub.base);
    let p = await changes(again, id);
    expect(p.thread.state).toBe("ready");
    expect(paths(p.thread.view)).toEqual(["a.ts"]);
    expect(paths(p.last.view)).toEqual(["a.ts"]);
    expect((await changes(again, legacy)).thread.state).toBe("legacy");
    await again.call("/api/git/track", { threadId: legacy });
    p = await changes(again, legacy);
    expect(p.thread.state).toBe("armed");
    again.claude.work = async (req) => { await fs.writeFile(path.join(req.cwd!, "e.ts"), "fresh\n"); };
    await again.call("/api/chat", { threadId: legacy, prompt: "Now" });
    p = await changes(again, legacy);
    expect(p.thread.state).toBe("ready");
    expect(paths(p.thread.view)).toEqual(["e.ts"]);
    const stored = (await fs.readdir(path.join(again.hubDir, ".hub", "changes"))).length;
    expect(stored).toBeGreaterThan(0);
    // Deleting a thread lets its saved captures go.
    await fetch(`${again.url}/api/threads/${legacy}`, { method: "DELETE" });
    await expect(changes(again, legacy)).rejects.toThrow(/Unknown thread/);
  }, 20000);
});

describe("one writer per folder", () => {
  it("serializes two runs in one folder with an explained wait, and runs separate worktrees together", async () => {
    const hub = await boot();
    const brainA = await thread(hub, "Brain one", "global");
    const brainB = await thread(hub, "Brain two", "global");
    const first = gate();
    const order: string[] = [];
    hub.claude.work = async (req) => {
      order.push(`start ${req.prompt}`);
      if (req.prompt === "one") await first.p;
      order.push(`end ${req.prompt}`);
    };
    const a = stream(hub, { threadId: brainA, prompt: "one" });
    while (!order.length) await new Promise((r) => setTimeout(r, 20));
    const b = stream(hub, { threadId: brainB, prompt: "two" });
    await new Promise((r) => setTimeout(r, 200));
    expect(order).toEqual(["start one"]);
    const { runs } = await hub.call<{ runs: { threadId: string; latestNarration?: { text: string } }[] }>("/api/runs/active");
    expect(runs.find((r) => r.threadId === brainB)?.latestNarration?.text).toMatch(/Waiting for Claude Code in "Brain one"/);
    first.open();
    expect(await b).toContain("event: narration");
    await a;
    expect(order).toEqual(["start one", "end one", "start two", "end two"]);

    // Two threads with their own worktrees edit at the same time.
    const one = await thread(hub, "Worktree one");
    const two = await thread(hub, "Worktree two");
    const both = gate();
    let inside = 0;
    hub.claude.work = async () => { inside++; await both.p; };
    const runs2 = [stream(hub, { threadId: one, prompt: "x" }), stream(hub, { threadId: two, prompt: "y" })];
    const until = Date.now() + 5000;
    while (inside < 2 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    expect(inside).toBe(2);
    both.open();
    await Promise.all(runs2);
  });

  it("makes a command wait for an editing run and refuses a Git click with the reason", async () => {
    const hub = await boot();
    const id = await thread(hub);
    hub.claude.work = async (req) => { await fs.writeFile(path.join(req.cwd!, "a.ts"), "export const a = 2;\n"); };
    await hub.call("/api/chat", { threadId: id, prompt: "First" });
    const other = await thread(hub, "Same repo");
    const held = gate();
    let entered = false;
    hub.claude.work = async () => { entered = true; await held.p; };
    const brain = await thread(hub, "Brain", "global");
    const run = stream(hub, { threadId: brain, prompt: "hold" });
    while (!entered) await new Promise((r) => setTimeout(r, 20));
    // A command in that folder waits and says why.
    hub.db.updateThread(other, { worktreePath: null, worktreeBranch: null });
    const brainThread = hub.db.getThread(brain)!;
    expect(brainThread).toBeTruthy();
    const { run: command } = await hub.call<{ run: { id: string } }>(`/api/threads/${brain}/commands`, { command: "echo ran" });
    await new Promise((r) => setTimeout(r, 150));
    let out = await hub.call<{ text: string; run: { status: string } }>(`/api/commands/${command.id}/output?after=0&wait=0`);
    expect(out.text).toMatch(/Waiting for Claude Code in "Brain"/);
    expect(out.text).not.toContain("ran");
    held.open();
    await run;
    const until = Date.now() + 5000;
    while (!out.text.includes("ran") && Date.now() < until) out = await hub.call(`/api/commands/${command.id}/output?after=0&wait=1000`);
    expect(out.text).toContain("ran");
  });

  it("tells an open page about an edit, answers the same state cheaply and keeps its captures", async () => {
    const hub = await boot(undefined, { changesWatch: { quietMs: 20, gapMs: 50, lingerMs: 100 } });
    const id = await thread(hub);
    hub.claude.work = async (req) => { await fs.writeFile(path.join(req.cwd!, "a.ts"), "export const a = 2;\n"); };
    await hub.call("/api/chat", { threadId: id, prompt: "First" });
    const cwd = hub.db.getThread(id)!.worktreePath!;
    const stop = new AbortController();
    const res = await fetch(`${hub.url}/api/git/changes/stream?threadId=${id}`, { signal: stop.signal });
    const reader = res.body!.getReader();
    let text = "";
    const heard = async (event: string, from = 0) => {
      while (!text.slice(from).includes(`event: ${event}`)) text += new TextDecoder().decode((await reader.read()).value);
    };
    await heard("hello");
    const url = `${hub.url}/api/git/changes?threadId=${id}`;
    const first = await fetch(url);
    const before = await first.json();
    expect(first.headers.get("x-changes-mark")).toMatch(/:\d+$/);
    const same = await fetch(url, { headers: { "if-none-match": first.headers.get("etag")! } });
    expect([same.status, await same.text()]).toEqual([304, ""]);

    const at = text.length;
    await fs.writeFile(path.join(cwd, "b.ts"), "export const b = 2;\n");
    await heard("git_dirty", at);
    const after = await changes(hub, id);
    expect(paths(after.uncommitted)).toEqual(truth(cwd, "HEAD"));
    expect(after.revision).toBeGreaterThan(before.revision);

    // The page still shows the older publication, so its captures are still readable.
    const held = [before.uncommitted.id, "never-existed"];
    expect(await hub.call("/api/git/changes/hold", { client: "page", ids: held })).toEqual({ missing: ["never-existed"] });
    const row = before.uncommitted.files[0];
    expect((await hub.call(`/api/git/body?threadId=${id}&id=${before.uncommitted.id}&key=${row.bodyKey}`)).diff).toContain("+export const a = 2;");
    await expect(hub.call("/api/git/changes/hold", { ids: [] })).rejects.toMatchObject({ status: 400 });
    stop.abort();
    await reader.cancel().catch(() => undefined);
  });

  it("tells an open page when it only looks again to be sure", async () => {
    const hub = await boot(undefined, { changesWatch: { quietMs: 20, gapMs: 50, lingerMs: 100, auditMs: 300 } });
    const stop = new AbortController();
    const res = await fetch(`${hub.url}/api/git/changes/stream?threadId=${await thread(hub)}`, { signal: stop.signal });
    const reader = res.body!.getReader();
    let text = "";
    while (!/event: git_dirty\ndata: \{"mark":"[^"]+","reread":true\}/.test(text)) text += new TextDecoder().decode((await reader.read()).value);
    stop.abort();
    await reader.cancel().catch(() => undefined);
  });
});

/**
 * Review through merge (iPhone audit F48): Changes merges only what was reviewed, into the branch it
 * named, once. Disposable repos and a simulated GitHub only.
 */
describe("review through merge", () => {
  const committed = async (hub: Hub) => {
    const id = await thread(hub, "Ship it");
    hub.claude.work = async (req) => {
      await fs.writeFile(path.join(req.cwd!, "a.ts"), "export const a = 2;\n");
      git(req.cwd!, "add", "a.ts");
      git(req.cwd!, "commit", "-qm", "change a");
    };
    await hub.call("/api/chat", { threadId: id, prompt: "Change a" });
    const p = await changes(hub, id);
    expect(p).toMatchObject({ targetBranch: "main", aheadCommits: 1, uncommitted: { clean: true } });
    return { id, cwd: hub.db.getThread(id)!.worktreePath!, expected: { head: p.uncommitted.head as string, targetBranch: "main" } };
  };
  const tip = (hub: Hub, ref = "main") => git(hub.repo, "rev-parse", ref).trim();
  const merge = (hub: Hub, threadId: string, expected?: object) =>
    hub.call("/api/git/merge", { threadId, cleanupWorktree: true, ...(expected ? { expected } : {}) });

  it("merges the reviewed head into the branch it named", async () => {
    const hub = await boot();
    const { id, expected } = await committed(hub);
    expect(expected.head).toMatch(/^[0-9a-f]{40}$/);
    const res = await merge(hub, id, expected);
    expect(res).toMatchObject({ merged: true, sourceBranch: expect.any(String), targetBranch: "main" });
    expect(git(hub.repo, "merge-base", "--is-ancestor", expected.head, "main")).toBe("");
  });

  it("refuses when the main folder moved to another branch since the review", async () => {
    const hub = await boot();
    const { id, expected } = await committed(hub);
    git(hub.repo, "checkout", "-qb", "other");
    const before = [tip(hub), tip(hub, "other")];
    await expect(merge(hub, id, expected)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/other.*main|main.*other/) });
    expect([tip(hub), tip(hub, "other")]).toEqual(before);
    expect(hub.db.getThread(id)!.worktreePath).toBeTruthy();
  });

  it("refuses a branch that gained commits nobody reviewed", async () => {
    const hub = await boot();
    const { id, cwd, expected } = await committed(hub);
    await fs.writeFile(path.join(cwd, "b.ts"), "export const b = 9;\n");
    git(cwd, "commit", "-qam", "unreviewed");
    const before = tip(hub);
    await expect(merge(hub, id, expected)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/changed since/i) });
    expect(tip(hub)).toBe(before);
  });

  it("aborts a conflict cleanly and keeps the thread's folder", async () => {
    const hub = await boot();
    const { id, cwd, expected } = await committed(hub);
    await fs.writeFile(path.join(hub.repo, "a.ts"), "export const a = 3;\n");
    git(hub.repo, "commit", "-qam", "main moved a");
    const before = tip(hub);
    await expect(merge(hub, id, expected)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/conflict/i) });
    expect(tip(hub)).toBe(before);
    expect(git(hub.repo, "status", "--porcelain")).toBe("");
    expect(await fs.readFile(path.join(cwd, "a.ts"), "utf8")).toBe("export const a = 2;\n");
  });

  it("merges once when the button is tapped twice", async () => {
    const hub = await boot();
    const { id, expected } = await committed(hub);
    const start = tip(hub);
    const both = await Promise.allSettled([merge(hub, id, expected), merge(hub, id, expected)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(git(hub.repo, "rev-list", "--count", `${start}..main`, "--merges").trim()).toBe("1");
    // A late third tap finds nothing left to merge.
    await expect(merge(hub, id, expected)).rejects.toMatchObject({ status: expect.any(Number) });
    expect(git(hub.repo, "rev-list", "--count", `${start}..main`, "--merges").trim()).toBe("1");
  });

  it("refuses to merge while the thread's agent is running", async () => {
    const hub = await boot();
    const { id, expected } = await committed(hub);
    const held = gate();
    let entered = false;
    hub.claude.work = async () => { entered = true; await held.p; };
    const run = stream(hub, { threadId: id, prompt: "hold" });
    while (!entered) await new Promise((r) => setTimeout(r, 20));
    const before = tip(hub);
    await expect(merge(hub, id, expected)).rejects.toMatchObject({ status: 409 });
    expect(tip(hub)).toBe(before);
    held.open();
    await run;
  });

  it("never merges a pull request whose checks failed after the review, and merges it once", async () => {
    let checks = "FAILURE";
    let merges = 0;
    let mergedState = false;
    const head = "c".repeat(40);
    const prRunner: PrCommandRunner = async (bin, args) => {
      const ok = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });
      if (bin === "gh" && args[0] === "api") return ok("kljajic-luka\n");
      if (bin === "git" && args[0] === "rev-parse") return ok("feat/ship-it\n");
      if (bin === "git" && args[0] === "remote") return ok("https://github.com/kljajic-luka/demo.git\n");
      if (bin === "git") return ok("");
      if (bin === "gh" && args[1] === "view") return ok(JSON.stringify({
        number: 7, url: "https://github.com/kljajic-luka/demo/pull/7", title: "Ship it", state: mergedState ? "MERGED" : "OPEN", isDraft: false,
        mergeable: "MERGEABLE", headRefName: "feat/ship-it", headRefOid: head, baseRefName: "main",
        statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: checks }]
      }));
      if (bin === "gh" && args[1] === "merge") {
        merges++;
        await new Promise((r) => setTimeout(r, 60));
        mergedState = true;
        return ok("merged\n");
      }
      return { stdout: "", stderr: "unexpected", exitCode: 1 };
    };
    const hub = await boot(undefined, { prRunner, expectedGithubUser: "kljajic-luka" });
    const { id } = await committed(hub);
    const reviewed = { head, base: "main", checks: "passing" };
    const mergePr = () => hub.call("/api/git/pr/merge", { threadId: id, prNumber: 7, reviewed, waitForChecks: true });
    await expect(mergePr()).rejects.toMatchObject({ status: 409 });
    expect(merges).toBe(0);
    checks = "SUCCESS";
    const both = await Promise.allSettled([mergePr(), mergePr()]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(merges).toBe(1);
  });
});
