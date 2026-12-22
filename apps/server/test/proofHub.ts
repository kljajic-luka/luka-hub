import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { RepoHubStore, type AgentAdapter, type AgentEvent, type AgentId, type AgentRequest, type AgentResponse, type HandoffPayload } from "@luka-ai-hub/core";
import { createAppServer, type AppServerDeps } from "../src/server.js";

/** A hub with one small project and one fake engine, for the hub-run check (ADR 0081). */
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
export const git = (cwd: string, ...args: string[]) => execFileSync("git", [...identity, ...args], { cwd, encoding: "utf8" });
export const exists = (file: string) => fs.stat(file).then(() => true, () => false);
export const CHECK = "bash scripts/verify.sh";
export const script = (...lines: string[]) => ["#!/usr/bin/env bash", "set -euo pipefail", ...lines, ""].join("\n");

export interface Setup {
  root?: string;
  /** The project's `scripts/verify.sh`; `null` leaves the project without one. */
  verify?: string | null;
  files?: Record<string, string>;
  /** Runs after the first commit, for what Git does not track. */
  after?: (repo: string, base: string) => Promise<void> | void;
  deps?: Partial<AppServerDeps>;
}

export async function boot({ root, verify = script("echo ok"), files = {}, after, deps = {} }: Setup = {}) {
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
    commands: { killGraceMs: 300 }, ...deps, proof: { copies: path.join(base, "copies"), ...deps.proof }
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

export const thread = async (hub: Hub, workspaceId = "app") =>
  (await hub.call<{ thread: { id: string } }>("/api/threads", { workspaceId, title: "Proof", activeAgent: "claude", mode: "edit" })).thread.id;
export const folder = (hub: Hub, id: string) => hub.db.getThread(id)!.worktreePath!;
export const proof = (hub: Hub, id: string) => hub.call(`/api/threads/${id}/proof?log=1`);
/** One editing turn that does exactly this. */
export async function turn(hub: Hub, id: string, work: Work = () => undefined) {
  hub.claude.work = work;
  await hub.call("/api/chat", { threadId: id, prompt: "Go on" });
}
export const edit = (name: string, text: string): Work => (req) => fs.writeFile(path.join(req.cwd!, name), text);
export async function until<T>(what: string, look: () => Promise<T | false | null | undefined>, ms = 60_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}
export const settled = (hub: Hub, id: string) => until("the check to end", async () => {
  const view = await proof(hub, id);
  return view.state === "checking" ? null : view;
});
/** Luka's first tap on the suggested check, and his yes to what it showed. */
export async function confirm(hub: Hub, id: string, command = CHECK) {
  await hub.call(`/api/threads/${id}/proof/run`, { command });
  const view = await settled(hub, id);
  return hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id });
}
/** A thread that edited once and whose project has a confirmed check. */
export async function proven(hub: Hub) {
  const id = await thread(hub);
  await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
  await confirm(hub, id);
  return id;
}
/** A folder of no project, for what a check does that has to outlive its copy. */
export async function outside() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "proof-gate-")));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
/** A check that says it started, then waits until the test lets it end. */
export async function held() {
  const base = await outside();
  const started = path.join(base, "started");
  const go = path.join(base, "go");
  const starts = async () => (await fs.readFile(started, "utf8").catch(() => "")).split("x").length - 1;
  return {
    lines: [`echo x >> '${started}'`, `while [ ! -e '${go}' ]; do sleep 0.05; done`],
    /** Does this, and returns when a check started because of it. */
    startedBy: async (act: () => Promise<unknown>) => {
      const before = await starts();
      await act();
      await until("the check to start", async () => (await starts()) > before);
    },
    release: () => fs.writeFile(go, ""),
    close: () => fs.rm(go)
  };
}
