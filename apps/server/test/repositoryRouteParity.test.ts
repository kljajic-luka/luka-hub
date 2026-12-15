import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PrCommandRunner } from "../src/gitPr.js";
import { RepoGuardStore, type RepoGuardCard } from "../src/repoGuard.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const identity = { personalGitName: "Parity Test", personalGitEmail: "parity@example.test" };
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd, encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
      GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z"
    }
  }).trim();
}

async function start(options: (root: string) => Partial<AppServerDeps> = () => ({})) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "hub-a6-")));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  const projectsRoot = path.join(root, "projects");
  const repo = path.join(projectsRoot, "sample");
  const brainDir = path.join(root, "brain");
  await fs.mkdir(repo, { recursive: true });
  await fs.mkdir(brainDir);
  git(repo, "init", "-qb", "main");
  git(repo, "config", "user.name", identity.personalGitName);
  git(repo, "config", "user.email", identity.personalGitEmail);
  await fs.writeFile(path.join(repo, "README.md"), "# Sample\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-qm", "Seed");
  const hub = createAppServer({
    adapters: [], hubDir: root, brainDir, projectsRoot, ...identity, ...options(root)
  });
  cleanups.push(async () => {
    await new Promise<void>((resolve) => hub.server.close(() => resolve()));
    await hub.cancelHistoryRecovery();
    hub.db.close();
  });
  await new Promise<void>((resolve) => hub.server.listen(0, "127.0.0.1", resolve));
  const address = hub.server.address();
  if (!address || typeof address === "string") throw new Error("Unexpected server address");

  const request = (route: string, init?: RequestInit) => fetch(`http://127.0.0.1:${address.port}/api/${route}`, init);
  const send = (method: string, route: string, body?: unknown) => request(route, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  });
  const read = async <T = unknown>(res: Response) => ({
    status: res.status,
    cache: res.headers.get("cache-control"),
    body: await res.json() as T
  });
  const get = async <T = unknown>(route: string) => read<T>(await request(route));
  const post = async <T = unknown>(route: string, body: unknown) => read<T>(await send("POST", route, body));
  const register = () => hub.workspaces.registerWorkspace({ path: repo });
  const thread = (workspaceId: string, autoRunId?: string) =>
    hub.db.createThread({ id: autoRunId ? "auto" : "test-thread", workspaceId, title: "Sample edit", autoRunId });

  // Keep response field names and values while normalizing machine-specific paths and opaque IDs.
  const snapshot = (body: unknown) => JSON.parse(JSON.stringify(body, (key, value: unknown) => {
    if (typeof value === "number" && ["capturedAt", "expires"].includes(key)) return "<time>";
    if (typeof value === "number" && key === "revision") return "<revision>";
    if (typeof value !== "string") return value;
    if (["sha", "mergeSha"].includes(key) && /^[0-9a-f]{7,64}$/.test(value)) return "<hash>";
    if (key === "summary") return value.replace(/(\[feat\/edited )[0-9a-f]{7,64}(\])/, "$1<hash>$2");
    return value.replaceAll(root, "<tmp>")
      .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z\b/g, "<time>")
      .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, "<id>")
      .replace(/\b[0-9a-f]{40,64}\b/g, "<hash>");
  }));
  return { ...hub, root, repo, request, send, read, get, post, register, thread, snapshot };
}

type Capture = { id: string; files: Array<{ bodyKey: string }> };
type Worktree = { worktreePath: string };

describe("repository route parity with the inline handlers (ADR 0070 A6)", () => {
  it("keeps each route and the Git middleware between the same neighboring registrations", async () => {
    const { app } = await start();
    const inScope = /^\/api\/(?:workspaces|projects|repo-guard|git)(?:\/|$)/;
    const routes = app.routes.filter((r) => r.method !== "ALL" || inScope.test(r.path));
    expect(routes.flatMap((r, i) =>
      [routes[i - 1], r, routes[i + 1]].some((neighbor) => neighbor && inScope.test(neighbor.path))
        ? [`${r.method} ${r.path}`]
        : []
    )).toMatchSnapshot();
  });

  it("registers and configures a workspace, seeds a project, and removes the workspace record", async () => {
    const s = await start();
    const outside = path.join(s.root, "outside");
    await fs.mkdir(outside);
    await fs.symlink(outside, path.join(path.dirname(s.repo), "outside-link"));
    const results = {
      workspaceMissingPath: await s.post("workspaces", {}),
      workspaceOutside: await s.post("workspaces", { path: path.join(path.dirname(s.repo), "outside-link") }),
      workspace: await s.post("workspaces", { path: s.repo }),
      list: await s.get("workspaces?discover=1"),
      wrongColor: await s.read(await s.send("PATCH", "workspaces/sample", { color: "orange" })),
      color: await s.read(await s.send("PATCH", "workspaces/sample", { color: "teal" })),
      roles: await s.read(await s.send("PATCH", "workspaces/sample", { roles: { state: "notes/STATE.md" } })),
      brainRoles: await s.read(await s.send("PATCH", "workspaces/global", { roles: null })),
      projectMissingIntention: await s.post("projects", {}),
      project: await s.post<{ workspace: { path: string } }>("projects", { name: "Bread", intention: "Build a bakery website" }),
      removeGlobal: await s.read(await s.send("DELETE", "workspaces/global")),
      remove: await s.read(await s.send("DELETE", "workspaces/sample")),
      removeAgain: await s.read(await s.send("DELETE", "workspaces/sample"))
    };
    expect(s.snapshot(results)).toMatchSnapshot();
    expect(git(results.project.body.workspace.path, "show", "HEAD:STATE.md")).toContain("Build a bakery website");
    expect(await fs.readFile(path.join(s.repo, "README.md"), "utf8")).toBe("# Sample\n");
    expect(s.db.getWorkspace("sample")).toBeNull();
  });

  it("records a decision on the original repo guard card", async () => {
    let guard!: RepoGuardStore;
    const s = await start((root) => ({
      repoGuard: guard = new RepoGuardStore({ file: path.join(root, "repo-guard.json"), trustedRoots: [] })
    }));
    const { id } = s.thread(s.register().id);
    await fs.mkdir(path.join(s.repo, ".claude"));
    await fs.writeFile(path.join(s.repo, ".claude", "settings.json"), JSON.stringify({
      hooks: { Stop: [{ hooks: [{ type: "command", command: "true" }] }] }
    }));
    expect(guard.prepareThreadTurn(s.repo, id)).toEqual({ disableAllHooks: true });
    const card = s.db.listMessages(id).find((m) => m.metadata?.repoGuard)!;
    const item = (card.metadata!.repoGuard as RepoGuardCard).items[0];
    const decision = { messageId: card.id, itemId: item.id };
    expect(s.snapshot({
      missing: await s.post("repo-guard/decide", {}),
      invalid: await s.post("repo-guard/decide", { ...decision, decision: "maybe" }),
      allowed: await s.post("repo-guard/decide", { ...decision, decision: "allow" })
    })).toMatchSnapshot();
    expect(guard.prepareThreadTurn(s.repo, id)).toEqual({});
  });

  it("keeps checkout validation and auto-run refusals ahead of Git writes", async () => {
    const s = await start();
    const ws = s.register();
    const other = s.workspaces.registerWorkspace({ path: path.dirname(s.repo), name: "Other" });
    const auto = s.thread(ws.id, "job").id;
    const { id } = s.thread(ws.id);
    s.db.updateThread(id, { worktreePath: path.join(s.root, "gone"), worktreeBranch: "feat/gone" });
    const posts = s.app.routes.filter((r) => r.method === "POST" && r.path.startsWith("/api/git/"));
    const guarded = await Promise.all(posts.map(async ({ path }) => [
      path, await s.post(path.slice("/api/".length), { threadId: auto })
    ] as const));
    expect(guarded).toHaveLength(11);
    for (const [, response] of guarded) expect(response.status).toBe(409);
    expect(s.snapshot({
      autoRunPost: Object.fromEntries(guarded),
      autoRunRead: await s.get(`git/status?threadId=${auto}`),
      absentCheckout: await s.get(`git/status?threadId=${id}`),
      absentCheckoutChanges: await s.get(`git/changes?threadId=${id}`),
      mismatchedWorkspace: await s.get(`git/status?threadId=${id}&workspaceId=${other.id}`),
      malformed: await s.read(await s.request("git/commit", { method: "POST", body: "{" })),
      mainCommit: await s.post("git/commit", { workspaceId: ws.id, message: "Do not commit" }),
      mainDiscard: await s.post("git/discard", { workspaceId: ws.id, all: true }),
      protectedPath: await s.get("git/file?workspaceId=sample&filePath=.git%2Fconfig"),
      markdown: await s.get("git/file?workspaceId=sample&filePath=README.md")
    })).toMatchSnapshot();
    expect(git(s.repo, "worktree", "list")).not.toContain("auto");
    expect(git(s.repo, "status", "--porcelain")).toBe("");
  });

  it("changes a temporary worktree through the same write responses and review guards", async () => {
    const s = await start();
    const { id: threadId } = s.thread(s.register().id);
    const q = `threadId=${threadId}`;
    const created = await s.post<Worktree>("git/worktree", { threadId, branch: "feat/initial" });
    const cwd = created.body.worktreePath;
    const renamed = await s.post("git/branch/rename", { threadId, branch: "feat/edited" });
    expect(git(cwd, "branch", "--show-current")).toBe("feat/edited");
    const track = await s.post("git/track", { threadId });
    await fs.writeFile(path.join(cwd, "README.md"), "# Edited\n");
    const status = await s.get(`git/status?${q}`);
    const diff = await s.get(`git/diff?${q}`);
    const before = await s.get<Capture>(`git/uncommitted?${q}`);
    const key = before.body.files[0].bodyKey;
    const body = await s.get<{ diff: string }>(`git/body?${q}&id=${before.body.id}&key=${key}&whole=1`);
    const revert = await s.post<{ token: string }>("git/hunk", {
      threadId, id: before.body.id, key, action: "revert", hunkIndex: 0,
      hunkHeader: body.body.diff.split("\n").find((line) => line.startsWith("@@")),
      filePath: "README.md"
    });
    expect(await fs.readFile(path.join(cwd, "README.md"), "utf8")).toBe("# Sample\n");
    const undo = await s.post("git/hunk/undo", { threadId, token: revert.body.token });
    expect(await fs.readFile(path.join(cwd, "README.md"), "utf8")).toBe("# Edited\n");
    const current = await s.get<Capture>(`git/uncommitted?${q}`);
    const commit = await s.post("git/commit", { threadId, id: current.body.id, message: "Edit readme", all: true });
    const branchDiff = await s.get(`git/diff?${q}&scope=branch`);
    await fs.writeFile(path.join(cwd, "README.md"), "# Discard me\n");
    const stale = await s.post("git/discard", { threadId, id: current.body.id, all: true });
    const dirty = await s.get<Capture>(`git/uncommitted?${q}`);
    const discard = await s.post("git/discard", { threadId, id: dirty.body.id, all: true });
    expect(await fs.readFile(path.join(cwd, "README.md"), "utf8")).toBe("# Edited\n");
    expect(await fs.readFile(path.join(s.repo, "README.md"), "utf8")).toBe("# Sample\n");
    const merge = await s.post("git/merge", { threadId, cleanupWorktree: true });
    expect(await fs.readFile(path.join(s.repo, "README.md"), "utf8")).toBe("# Edited\n");
    expect(s.db.getThread(threadId)?.worktreePath).toBeNull();
    expect(s.snapshot({ created, renamed, track, status, diff, before, body, revert, undo, commit, branchDiff, stale, discard, merge })).toMatchSnapshot();
  }, 15_000);

  it("keeps Changes cache validation and the hello, ping and dirty SSE frames", async () => {
    const s = await start(() => ({ sseHeartbeatMs: 50, changesWatch: { quietMs: 20, gapMs: 50, lingerMs: 200 } }));
    const { id } = s.register();
    const query = `workspaceId=${id}`;
    const route = `git/changes?${query}`;
    const stop = new AbortController();
    const stream = await s.request(`git/changes/stream?${query}`, {
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(6_000)])
    });
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    const frame = async () => {
      while (!pending.includes("\n\n")) {
        const next = await reader.read();
        if (next.done) throw new Error("Changes stream ended before the next frame");
        pending += next.value;
      }
      const end = pending.indexOf("\n\n") + 2;
      const raw = pending.slice(0, end);
      pending = pending.slice(end);
      return raw;
    };
    try {
      const hello = await frame();
      const ping = await frame();
      expect(hello).toMatch(/^event: hello\ndata: {"mark":"[0-9a-f]{8}:\d+"}\n\n$/);
      const initial = await s.request(route);
      const tag = initial.headers.get("etag")!;
      const mark = initial.headers.get("x-changes-mark")!;
      expect(tag).toMatch(/^"[\w-]{27}"$/);
      expect(hello).toContain(mark);
      const same = await s.request(route, { headers: { "if-none-match": tag } });
      expect(same.headers.get("etag")).toBe(tag);
      expect(same.headers.get("x-changes-mark")).toBe(mark);
      const initialBody = await s.read<{ uncommitted: Capture }>(initial);
      await fs.writeFile(path.join(s.repo, "README.md"), "# From the shell\n");
      let dirty = await frame();
      while (dirty.startsWith("event: ping\n")) dirty = await frame();
      expect(dirty).toMatch(/^event: git_dirty\ndata: {"mark":"[0-9a-f]{8}:\d+"}\n\n$/);
      expect(dirty).not.toContain(mark);
      const updated = await s.request(route, { headers: { "if-none-match": tag } });
      expect(updated.headers.get("etag")).not.toBe(tag);
      expect((await s.read<{ uncommitted: Capture }>(updated)).body.uncommitted.files).toHaveLength(1);
      const normalizeMark = (text: string) => text.replace(/[0-9a-f]{8}:\d+/g, "<mark>");
      expect(s.snapshot({
        stream: { status: stream.status, type: stream.headers.get("content-type"), cache: stream.headers.get("cache-control"),
          frames: [hello, ping, dirty].map(normalizeMark) },
        initial: initialBody,
        unchanged: { status: same.status, cache: same.headers.get("cache-control"), text: await same.text() },
        hold: await s.post("git/changes/hold", { client: "page", ids: [initialBody.body.uncommitted.id, "unknown"] }),
        invalidHold: await s.post("git/changes/hold", {})
      })).toMatchSnapshot();
    } finally {
      stop.abort();
      await reader.cancel().catch(() => undefined);
    }
  }, 10_000);

  it("returns PR status, publication and merge responses using the configured runner and checkout", async () => {
    let open = false;
    let draft = false;
    const calls: Array<{ bin: string; args: string[]; cwd: string }> = [];
    const prRunner: PrCommandRunner = async (bin, args, cwd) => {
      calls.push({ bin, args, cwd });
      const ok = (stdout = "") => ({ stdout, stderr: "", exitCode: 0 });
      if (bin === "git" && args[0] === "rev-parse") return ok(git(cwd, ...args));
      if (bin === "git" && args[0] === "remote") return ok("https://github.com/example/sample.git");
      if (bin === "git" && args[0] === "push") return ok();
      if (bin === "gh" && args[0] === "api") return ok("example");
      if (bin === "gh" && args[1] === "create") { open = true; draft = args.includes("--draft"); return ok(); }
      if (bin === "gh" && args[1] === "view") return open
        ? ok(JSON.stringify({ number: 17, url: "https://github.com/example/sample/pull/17", title: "Sample PR",
          state: "OPEN", isDraft: draft, headRefName: "feat/pr", baseRefName: "main",
          statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "SUCCESS" }] }))
        : { stdout: "", stderr: "no pull requests found", exitCode: 1 };
      if (bin === "gh" && args[1] === "merge") return ok();
      throw new Error(`Unexpected fixture command: ${bin} ${args.join(" ")}`);
    };
    const s = await start(() => ({ prRunner, expectedGithubUser: "example" }));
    const { id: threadId } = s.thread(s.register().id);
    const { body: { worktreePath } } = await s.post<Worktree>("git/worktree", { threadId, branch: "feat/pr" });
    expect(s.snapshot({
      before: await s.get(`git/pr?threadId=${threadId}`),
      publish: await s.post("git/pr/publish", { threadId, title: "Sample PR", draft: true }),
      after: await s.get(`git/pr?threadId=${threadId}`),
      merge: await s.post("git/pr/merge", { threadId, prNumber: 17 })
    })).toMatchSnapshot();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.cwd === worktreePath)).toBe(true);
    expect(calls).toContainEqual({ bin: "gh", args: ["pr", "merge", "17", "--squash", "--delete-branch"], cwd: worktreePath });
  });
});
