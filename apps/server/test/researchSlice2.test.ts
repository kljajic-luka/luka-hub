import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  RepoHubStore,
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import type { PrCommandRunner } from "../src/gitPr.js";
import type { GitHubDirEntry, GrokDropFetchLike } from "../src/grokDrop.js";
import type { WebhookFetch } from "../src/research/drop.js";
import { applyResearchDecisionsToLedger } from "../src/research/decisions.js";
import { HubDatabase } from "../src/db.js";
import { createAppServer } from "../src/server.js";
import { PersonalToolsMonitor } from "../src/tools.js";
import type { PushMessage, PushSender } from "../src/watch/push.js";

/**
 * Slice 2 end-to-end tests for ADR 0044: HUB DEEP RESEARCH guidance, planText, weekly count,
 * Collect again, Output card + asset serving, ntfy push, automatic decision cards, docs PRs,
 * and first-report README creation. Uses recorded fixtures in `fixtures/research/` and a
 * local bare git remote + fake `gh` runner — zero network or real webhooks.
 */

const ROOT = path.resolve(import.meta.dirname, "../../..");
const FIXTURES = path.join(import.meta.dirname, "fixtures/research");
const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES, name));
const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "Luka Hub Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Luka Hub Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid"
};

type ResearchScript = { checkLibrary(root?: string): string[] };
const loadResearchScript = async () =>
  (await import(pathToFileURL(path.join(ROOT, "ops/research/research.mjs")).href)) as ResearchScript;

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
});

async function mkTmp(prefix: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));
  return dir;
}

async function waitFor<T>(fn: () => T | undefined | null | false, ms = 4_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const val = fn();
    if (val) return val;
    if (Date.now() > until) throw new Error("timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 15));
  }
}

class RecordingAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly stub = false;
  readonly requests: AgentRequest[] = [];
  constructor(
    readonly id: string,
    readonly displayName: string,
    private readonly respond: (req: AgentRequest, index: number) => string
  ) {}
  async available() {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    this.requests.push(req);
    return { agent: this.id, text: this.respond(req, this.requests.length) };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    this.requests.push(req);
    const text = this.respond(req, this.requests.length);
    yield { type: "start", agent: this.id };
    yield { type: "message", agent: this.id, text };
    yield { type: "done", agent: this.id, text };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}):${payload.output}` };
  }
}

class InMemoryDropServer {
  readonly files = new Map<string, Buffer>();
  readonly fetch: GrokDropFetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    const { pathname } = new URL(url);
    const prefix = "/repos/kljajic-luka/hub-drop/contents/";
    if (!pathname.startsWith(prefix)) {
      return { status: 404, headers: { get: () => null }, json: async () => ({ message: "Not Found" }), text: async () => "" };
    }
    const rel = decodeURIComponent(pathname.slice(prefix.length));
    if (method === "PUT") {
      const body = JSON.parse(init?.body ?? "{}") as { content: string };
      this.files.set(rel, Buffer.from(body.content, "base64"));
      return { status: 201, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" };
    }
    const exact = this.files.get(rel);
    if (exact) {
      return {
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          type: "file",
          name: path.basename(rel),
          path: rel,
          encoding: "base64",
          content: exact.toString("base64")
        }),
        text: async () => ""
      };
    }
    const dirPrefix = rel.endsWith("/") ? rel : `${rel}/`;
    const entries: GitHubDirEntry[] = [...this.files.keys()]
      .filter((k) => k.startsWith(dirPrefix) && !k.slice(dirPrefix.length).includes("/"))
      .map((k) => ({ name: path.basename(k), path: k, type: "file" }));
    if (entries.length > 0) {
      return {
        status: 200,
        headers: { get: () => null },
        json: async () => entries,
        text: async () => ""
      };
    }
    return { status: 404, headers: { get: () => null }, json: async () => ({ message: "Not Found" }), text: async () => "" };
  };

  seedBotFixture(runId: string, name: string, fixtureRelPath = name) {
    const raw = fixture(fixtureRelPath);
    const content = name === "status.json" ? Buffer.from(raw.toString("utf8").replace("{{id}}", runId)) : raw;
    this.files.set(`research/${runId}/${name}`, content);
  }
}

function createRepoWithBareRemote(root: string, opts: { withResearchReadme?: boolean } = {}) {
  const bareDir = path.join(root, "origin.git");
  const repoDir = path.join(root, "repo");
  const git = (cwd: string, args: string[]) =>
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      env: { ...process.env, ...GIT_IDENTITY },
      stdio: "pipe"
    }).toString("utf8");

  fs.mkdirSync(bareDir, { recursive: true });
  git(bareDir, ["init", "--bare", "-b", "main"]);
  git(root, ["clone", bareDir, repoDir]);
  fs.writeFileSync(path.join(repoDir, ".gitignore"), ".hub/\n");
  fs.writeFileSync(path.join(repoDir, "README.md"), "# Test Repo\n");
  if (opts.withResearchReadme) {
    const lib = path.join(repoDir, "docs/research");
    fs.mkdirSync(lib, { recursive: true });
    fs.writeFileSync(
      path.join(lib, "README.md"),
      [
        "# Research Library",
        "",
        "| Report | Date | Area | Depth | About |",
        "|---|---|---|---|---|",
        "",
        "| Area | What goes there |",
        "|---|---|",
        "| `ux` | UX & motion |",
        "| `infra` | Infra |",
        ""
      ].join("\n")
    );
  }
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "chore: initial commit"]);
  git(repoDir, ["push", "-u", "origin", "main"]);
  // Point origin at a personal GitHub URL so `gitPr.ts` personal-remote guard passes offline.
  git(repoDir, ["remote", "set-url", "origin", "https://github.com/kljajic-luka/test-repo.git"]);
  git(repoDir, ["fetch", bareDir, "main:refs/remotes/origin/main"]);
  return { bareDir, repoDir };
}

function createLocalPrRunner(bareDir: string, repoDir: string): {
  runCmd: PrCommandRunner;
  prs: Array<{ number: number; head: string; title: string; body: string; merged: boolean }>;
} {
  const prs: Array<{ number: number; head: string; title: string; body: string; merged: boolean }> = [];
  const runCmd: PrCommandRunner = async (bin, args, cwd) => {
    if (bin === "git") {
      const effectiveArgs =
        args[0] === "push"
          ? ["-c", "core.hooksPath=/dev/null", ...args.map((a) => (a === "origin" ? bareDir : a))]
          : args[0] === "fetch"
            ? args.map((a) => (a === "origin" ? bareDir : a))
            : args;
      try {
        const stdout = execFileSync("git", effectiveArgs, {
          cwd,
          env: { ...process.env, ...GIT_IDENTITY },
          stdio: "pipe"
        }).toString("utf8");
        if (args[0] === "push") {
          const branchSpec = args.find((a) => a.startsWith("refs/heads/"));
          const branch = branchSpec?.split(":")[0].replace("refs/heads/", "");
          if (branch) {
            execFileSync("git", ["fetch", bareDir, `refs/heads/${branch}:refs/remotes/origin/${branch}`], {
              cwd: repoDir,
              stdio: "pipe"
            });
          }
        }
        return { stdout, stderr: "", exitCode: 0 };
      } catch (err) {
        const e = err as { stdout?: Buffer; stderr?: Buffer; status?: number };
        return {
          stdout: e.stdout?.toString("utf8") ?? "",
          stderr: e.stderr?.toString("utf8") ?? String(err),
          exitCode: e.status ?? 1
        };
      }
    }
    if (bin === "gh") {
      if (args[0] === "api" && args[1] === "user") {
        return { stdout: "kljajic-luka\n", stderr: "", exitCode: 0 };
      }
      if (args[0] === "pr" && args[1] === "create") {
        const head = args[args.indexOf("--head") + 1] ?? "";
        const title = args[args.indexOf("--title") + 1] ?? "";
        const body = args[args.indexOf("--body") + 1] ?? "";
        const num = prs.length + 1;
        prs.push({ number: num, head, title, body, merged: false });
        return { stdout: `https://github.com/kljajic-luka/test-repo/pull/${num}\n`, stderr: "", exitCode: 0 };
      }
      if (args[0] === "pr" && args[1] === "view") {
        const target = args[2];
        const found = prs.find((p) => String(p.number) === target || p.head === target);
        if (!found) return { stdout: "", stderr: "no pull requests found", exitCode: 1 };
        return {
          stdout: JSON.stringify({
            number: found.number,
            url: `https://github.com/kljajic-luka/test-repo/pull/${found.number}`,
            title: found.title,
            state: found.merged ? "MERGED" : "OPEN",
            isDraft: false,
            mergeable: "MERGEABLE",
            headRefName: found.head,
            baseRefName: "main",
            statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "SUCCESS" }]
          }),
          stderr: "",
          exitCode: 0
        };
      }
      if (args[0] === "pr" && args[1] === "merge") {
        const num = Number(args[2]);
        const found = prs.find((p) => p.number === num);
        if (!found) return { stdout: "", stderr: "not found", exitCode: 1 };
        // Simulate GitHub squash-merge onto bareDir main so follow-up decision PRs see it on main.
        const mergeTmp = fs.mkdtempSync(path.join(os.tmpdir(), "gh-squash-"));
        try {
          execFileSync("git", ["clone", "--branch", "main", bareDir, mergeTmp], { stdio: "pipe" });
          execFileSync("git", ["fetch", bareDir, `refs/heads/${found.head}:refs/remotes/origin/${found.head}`], {
            cwd: mergeTmp,
            stdio: "pipe"
          });
          execFileSync("git", ["merge", "--squash", `refs/remotes/origin/${found.head}`], {
            cwd: mergeTmp,
            env: { ...process.env, ...GIT_IDENTITY },
            stdio: "pipe"
          });
          execFileSync("git", ["commit", "-m", `${found.title} (#${found.number})`], {
            cwd: mergeTmp,
            env: { ...process.env, ...GIT_IDENTITY },
            stdio: "pipe"
          });
          execFileSync("git", ["-c", "core.hooksPath=/dev/null", "push", "origin", "main"], {
            cwd: mergeTmp,
            stdio: "pipe"
          });
          execFileSync("git", ["fetch", bareDir, "main:refs/remotes/origin/main"], {
            cwd: repoDir,
            stdio: "pipe"
          });
        } finally {
          fs.rmSync(mergeTmp, { recursive: true, force: true });
        }
        found.merged = true;
        return { stdout: "", stderr: "", exitCode: 0 };
      }
    }
    return { stdout: "", stderr: `unhandled command: ${bin} ${args.join(" ")}`, exitCode: 1 };
  };
  return { runCmd, prs };
}

const SEND_BLOCK = [
  "Sending it now.",
  "",
  "````hub-research",
  '{ "title": "Premium motion feel: what makes a hybrid app feel native in 2026", "area": "ux", "topic": "premium-motion-feel", "depth": "standard", "parent": null }',
  "---",
  "Research what makes scrolling and springs in a hybrid app feel native on iOS in 2026.",
  "````"
].join("\n");

const DECISION_REPLY = [
  "Here is the summary of the motion research:",
  "- Native scroll containers beat custom JS scrollers for iOS rubber-band physics.",
  "- Platform-tuned springs preserve gesture velocity.",
  "",
  "```hub-questions",
  JSON.stringify([
    {
      id: "P01",
      question: "[P01] Use the native scroll container for long lists?",
      multiSelect: false,
      options: [
        { label: "Adopt", reason: "Matches iOS rubber-band momentum out of the box", recommended: true },
        { label: "Park (Reopen when: list virtualization needs change)", reason: "Reopen when: list virtualization needs change" },
        { label: "Reject", reason: "Already solved in WebKit" }
      ]
    },
    {
      id: "P02",
      question: "[P02] Replace easing curves with platform-tuned springs?",
      multiSelect: false,
      options: [
        { label: "Park (Reopen when: motion polish sprint starts)", reason: "Reopen when: motion polish sprint starts", recommended: true },
        { label: "Adopt", reason: "Improves gesture continuity" },
        { label: "Reject", reason: "CSS transitions are sufficient" }
      ]
    },
    {
      id: "P04",
      question: "[P04] Keep gesture handlers off the main thread?",
      multiSelect: false,
      options: [
        { label: "Reject", reason: "Too invasive for the current hybrid shell", recommended: true },
        { label: "Adopt", reason: "Prevents dropped frames" },
        { label: "Park (Reopen when: profiler shows frame drops)", reason: "Reopen when: profiler shows frame drops" }
      ]
    }
  ]),
  "```"
].join("\n");

describe("ADR 0044 slice 2", () => {
  it("injects HUB DEEP RESEARCH into coding-agent turns only when research is enabled, while keeping Grok personas off", async () => {
    const rootDir = await mkTmp("luka-guidance-");
    const hubDir = path.join(rootDir, "hub");
    await fsp.mkdir(hubDir, { recursive: true });
    const store = new RepoHubStore(hubDir);
    await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });

    const claudeOn = new RecordingAdapter("claude", "Claude Code", () => "ok");
    const agyOn = new RecordingAdapter("antigravity", "Antigravity", () => "ok");
    const drop = new InMemoryDropServer();

    const enabled = createAppServer({
      adapters: [claudeOn, agyOn],
      contextStore: store,
      toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
      hubDir,
      brainDir: path.join(rootDir, "brain"),
      projectsRoot: path.join(rootDir, "projects"),
      grokDrop: { repo: "kljajic-luka/hub-drop", token: "github_pat_fake", replies: false, fetch: drop.fetch },
      research: { webhookUrl: "https://example.invalid/grok-gemini", autoDecisionTurn: false, autoPr: false }
    });
    await new Promise<void>((r) => enabled.server.listen(0, "127.0.0.1", r));
    const addrOn = enabled.server.address() as { port: number };
    cleanups.push(async () => {
      enabled.researchService?.stop();
      await new Promise<void>((r) => enabled.server.close(() => r()));
      enabled.db.close();
    });

    const tRes = await fetch(`http://127.0.0.1:${addrOn.port}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "global", title: "Guidance test" })
    });
    const { thread } = (await tRes.json()) as { thread: { id: string } };
    await (await fetch(`http://127.0.0.1:${addrOn.port}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt: "Draft research" })
    })).text();
    await (await fetch(`http://127.0.0.1:${addrOn.port}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "antigravity", prompt: "Draft research" })
    })).text();

    expect(claudeOn.requests[0]?.context).toContain("=== HUB DEEP RESEARCH ===");
    expect(agyOn.requests[0]?.context).toContain("=== HUB DEEP RESEARCH ===");
    // Persona polling stays off when only research is enabled.
    const pollRes = await (await fetch(`http://127.0.0.1:${addrOn.port}/api/agents/grok/poll`, { method: "POST" })).json() as {
      polled: boolean;
    };
    expect(pollRes.polled).toBe(false);

    // When HUB_GROK_RESEARCH is off (no research dep), guidance is absent.
    const claudeOff = new RecordingAdapter("claude", "Claude Code", () => "ok");
    const disabled = createAppServer({
      adapters: [claudeOff],
      contextStore: store,
      toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
      hubDir,
      brainDir: path.join(rootDir, "brain2"),
      projectsRoot: path.join(rootDir, "projects2")
    });
    await new Promise<void>((r) => disabled.server.listen(0, "127.0.0.1", r));
    const addrOff = disabled.server.address() as { port: number };
    cleanups.push(async () => {
      await new Promise<void>((r) => disabled.server.close(() => r()));
      disabled.db.close();
    });
    await (await fetch(`http://127.0.0.1:${addrOff.port}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent: "claude", prompt: "Hello" })
    })).text();
    expect(claudeOff.requests[0]?.context).not.toContain("=== HUB DEEP RESEARCH ===");
  });

  it("replays recorded fixtures end-to-end: planText, Collect again, Output card, asset, push, decision cards, docs PR, and ledger update PR", async () => {
    const rootDir = await mkTmp("luka-research-e2e-");
    const hubDir = path.join(rootDir, "hub");
    await fsp.mkdir(hubDir, { recursive: true });
    const { bareDir, repoDir } = createRepoWithBareRemote(rootDir, { withResearchReadme: true });
    const store = new RepoHubStore(hubDir);
    await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });

    const drop = new InMemoryDropServer();
    const webhookCalls: Array<Record<string, unknown>> = [];
    const webhook: WebhookFetch = async (_url, init) => {
      webhookCalls.push(JSON.parse(init.body) as Record<string, unknown>);
      return { ok: true, status: 202, statusText: "Accepted" };
    };
    const pushes: PushMessage[] = [];
    const pushSender: PushSender = {
      name: "fake-ntfy",
      async send(msg) {
        pushes.push(msg);
      }
    };
    const { runCmd, prs } = createLocalPrRunner(bareDir, repoDir);

    let claudeTurn = 0;
    const claude = new RecordingAdapter("claude", "Claude Code", () => {
      claudeTurn += 1;
      if (claudeTurn === 1) return SEND_BLOCK;
      if (claudeTurn === 2) return DECISION_REPLY;
      return "Got it — ledger decisions noted.";
    });

    const { server, db, researchService } = createAppServer({
      adapters: [claude, new RecordingAdapter("antigravity", "Antigravity", () => "ok")],
      contextStore: store,
      toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
      hubDir,
      brainDir: path.join(rootDir, "brain"),
      projectsRoot: rootDir,
      push: pushSender,
      publicUrl: "https://hub.example.invalid",
      grokDrop: { repo: "kljajic-luka/hub-drop", token: "github_pat_fake", replies: false, fetch: drop.fetch },
      research: {
        webhookUrl: "https://example.invalid/grok-gemini",
        fetch: webhook,
        buildBrief: async () => "",
        runPrCmd: runCmd
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    cleanups.push(async () => {
      researchService?.stop();
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
    });

    const ws = db.upsertWorkspace({ id: "ws-r", name: "test-repo", path: repoDir, kind: "repo" });
    const created = await (await fetch(`${base}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id, title: "Motion research" })
    })).json() as { thread: { id: string } };
    const threadId = created.thread.id;

    // 1. Luka says "send it" -> Wake A.
    await (await fetch(`${base}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId, agent: "claude", prompt: "Looks great, send it" })
    })).text();
    const run1 = await waitFor(() => db.researchRuns.listForThread(threadId)[0]);
    expect(run1.status).toBe("sent");

    // 2. Plan started + researching from fixtures.
    drop.seedBotFixture(run1.id, "plan.md");
    drop.seedBotFixture(run1.id, "status.json", "status-researching.json");
    await researchService!.tick();
    const runResearching = researchService!.get(run1.id)!;
    expect(runResearching.status).toBe("researching");
    expect(runResearching.planSeen).toBe(true);
    expect(runResearching.planText).toContain("Premium motion feel in hybrid apps");
    expect(runResearching.note).toContain("Researching 38 websites");

    // 3. Failure + Collect again -> immediate land when status-done arrives.
    drop.seedBotFixture(run1.id, "status.json", "status-failed.json");
    await researchService!.tick();
    expect(researchService!.get(run1.id)?.status).toBe("failed");

    // First test Collect again when still failed -> re-wakes research-collect.
    drop.files.delete(`research/${run1.id}/status.json`);
    const collectRes = await (await fetch(`${base}/api/research/runs/${run1.id}/collect`, { method: "POST" })).json() as {
      run: { status: string };
      weeklyRuns: number;
    };
    expect(collectRes.run.status).toBe("researching");
    expect(collectRes.weeklyRuns).toBe(1);
    expect(webhookCalls.at(-1)?.kind).toBe("research-collect");

    // 4. Bot finishes with fixture files -> land + output + push + decision turn + docs PR!
    drop.seedBotFixture(run1.id, "status.json", "status-done.json");
    drop.seedBotFixture(run1.id, "report.md");
    drop.seedBotFixture(run1.id, "sources.md");
    drop.seedBotFixture(run1.id, "assets/fig-01-frame-drops.png");
    await researchService!.tick();

    const settled = await waitFor(() => {
      const r = researchService!.get(run1.id);
      return r && r.outputId && r.decisionMessageId && r.prStatus === "merged" ? r : null;
    });
    expect(settled.status).toBe("ready");
    expect(settled.claimsCount).toBe(5);
    expect(settled.prNumber).toBe(1);
    expect(settled.prBranch).toBe("docs/research-ux-premium-motion-feel");

    // Output card created once and asset route serves the PNG.
    const outputs = db.listRunOutputs({ threadId });
    expect(outputs).toHaveLength(1);
    expect(outputs[0].id).toBe(settled.outputId);
    const outContent = await (await fetch(`${base}/api/outputs/${outputs[0].id}/content`)).text();
    expect(outContent).toContain(`/api/research/runs/${run1.id}/assets/fig-01-frame-drops.png`);
    const assetRes = await fetch(`${base}/api/research/runs/${run1.id}/assets/fig-01-frame-drops.png`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("content-type")).toBe("image/png");

    // ntfy push sent.
    const readyPushes = pushes.filter((p) => p.title.startsWith("Report ready:"));
    expect(readyPushes).toHaveLength(1);
    expect(readyPushes[0].title).toBe("Report ready: Premium motion feel: what makes a hybrid app feel native in 2026");

    // Decision message has 3 questions; live repo checkout stayed untouched.
    const decisionMsg = db.getMessage(settled.decisionMessageId!)!;
    expect(decisionMsg.metadata?.questions).toHaveLength(3);
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: repoDir }).toString("utf8").trim()).toBe("");

    // Verify merged folder in a clean clone passes `npm run research -- check`.
    const verifyClone1 = path.join(rootDir, "verify-1");
    execFileSync("git", ["clone", "--branch", "main", bareDir, verifyClone1], { stdio: "pipe" });
    const { checkLibrary } = await loadResearchScript();
    expect(checkLibrary(verifyClone1)).toEqual([]);

    // 5. Answer decision cards (Adopt / Park / Reject) -> updates ledger.md & opens follow-up docs PR!
    const ansStream = await fetch(`${base}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        threadId,
        agent: "claude",
        prompt: "Decisions saved",
        questionReply: {
          messageId: decisionMsg.id,
          answers: {
            P01: "Adopt",
            P02: "Park (Reopen when: motion polish sprint starts)",
            P04: "Reject"
          }
        }
      })
    });
    await ansStream.text();

    await waitFor(() =>
      db.listMessages(threadId).find((m) => m.metadata?.researchDecisionPr === 2)
    );
    expect(prs).toHaveLength(2);
    expect(prs[1].merged).toBe(true);
    expect(prs[1].head).toContain("decisions");

    const verifyClone2 = path.join(rootDir, "verify-2");
    execFileSync("git", ["clone", "--branch", "main", bareDir, verifyClone2], { stdio: "pipe" });
    const mergedLedger = fs.readFileSync(path.join(verifyClone2, "docs/research", settled.folder!, "ledger.md"), "utf8");
    expect(mergedLedger).toMatch(/\| P01 \| .* \| open \| Adopted \d{4}-\d{2}-\d{2}, not built\./);
    expect(mergedLedger).toMatch(/\| P02 \| .* \| parked \| Reopen when: motion polish sprint starts\./);
    expect(mergedLedger).toMatch(/\| P04 \| .* \| rejected \| Rejected \d{4}-\d{2}-\d{2}: Too invasive for the current hybrid shell\./);
    expect(checkLibrary(verifyClone2)).toEqual([]);
    // About 5 s on a free machine, most of it real git: the default limit fails it under load.
  }, 30_000);

  it("a report that lands while the thread is busy still gets its decision cards once the turn ends (2026-12-11 live run)", async () => {
    const rootDir = await mkTmp("luka-research-busy-");
    const hubDir = path.join(rootDir, "hub");
    await fsp.mkdir(hubDir, { recursive: true });
    const { bareDir, repoDir } = createRepoWithBareRemote(rootDir, { withResearchReadme: true });
    const store = new RepoHubStore(hubDir);
    await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });
    const drop = new InMemoryDropServer();
    const { runCmd } = createLocalPrRunner(bareDir, repoDir);

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let turn = 0;
    class GatedAdapter extends RecordingAdapter {
      override async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
        turn += 1;
        const mine = turn;
        if (mine === 2) await gate; // A long turn in the thread while the report lands.
        yield* super.stream(req);
      }
    }
    const claude = new GatedAdapter("claude", "Claude Code", (_req, index) =>
      index === 1 ? SEND_BLOCK : index === 2 ? "Still watching the run." : DECISION_REPLY
    );

    const { server, db, researchService } = createAppServer({
      adapters: [claude],
      contextStore: store,
      toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
      hubDir,
      brainDir: path.join(rootDir, "brain"),
      projectsRoot: rootDir,
      grokDrop: { repo: "kljajic-luka/hub-drop", token: "github_pat_fake", replies: false, fetch: drop.fetch },
      research: {
        webhookUrl: "https://example.invalid/grok-gemini",
        fetch: async () => ({ ok: true, status: 202, statusText: "Accepted" }),
        buildBrief: async () => "",
        runPrCmd: runCmd,
        decisionRetryMs: 25
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    cleanups.push(async () => {
      release();
      researchService?.stop();
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
    });

    const ws = db.upsertWorkspace({ id: "ws-busy", name: "test-repo", path: repoDir, kind: "repo" });
    const { thread } = (await (await fetch(`${base}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id, title: "Busy thread" })
    })).json()) as { thread: { id: string } };
    const chat = (prompt: string) =>
      fetch(`${base}/api/chat/stream`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt })
      }).then((r) => r.text());

    await chat("send it");
    const run = await waitFor(() => db.researchRuns.listForThread(thread.id)[0]);

    const busyTurn = chat("watch the run");
    await waitFor(() => (turn >= 2 ? true : null));
    drop.seedBotFixture(run.id, "status.json", "status-done.json");
    drop.seedBotFixture(run.id, "report.md");
    drop.seedBotFixture(run.id, "sources.md");
    await researchService!.tick();
    await waitFor(() => (researchService!.get(run.id)?.status === "ready" ? true : null));
    await new Promise((r) => setTimeout(r, 150));
    // Waiting for the thread: no cards and no PR yet (before the fix: no cards, PR right away).
    expect(researchService!.get(run.id)).toMatchObject({ decisionMessageId: null, prStatus: null });

    release();
    await busyTurn;
    const decided = await waitFor(() => {
      const r = researchService!.get(run.id);
      return r?.decisionMessageId && r.prStatus === "merged" ? r : null;
    });
    expect(db.getMessage(decided.decisionMessageId!)?.content).toContain("Here is the summary");
    expect(claude.requests[2]?.prompt).toContain(run.title);
  });

  it("a hub restart while the cards wait for a busy thread doesn't lose them", async () => {
    const rootDir = await mkTmp("luka-research-restart-");
    const hubDir = path.join(rootDir, "hub");
    await fsp.mkdir(hubDir, { recursive: true });
    const { bareDir, repoDir } = createRepoWithBareRemote(rootDir, { withResearchReadme: true });
    const store = new RepoHubStore(hubDir);
    await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });
    const drop = new InMemoryDropServer();
    const { runCmd } = createLocalPrRunner(bareDir, repoDir);
    const db = new HubDatabase(":memory:");

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let turn = 0;
    class GatedAdapter extends RecordingAdapter {
      override async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
        turn += 1;
        if (turn === 2) await gate;
        yield* super.stream(req);
      }
    }
    const boot = (adapter: AgentAdapter, decisionRetryMs: number) =>
      createAppServer({
        db,
        adapters: [adapter],
        contextStore: store,
        toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
        hubDir,
        brainDir: path.join(rootDir, "brain"),
        projectsRoot: rootDir,
        grokDrop: { repo: "kljajic-luka/hub-drop", token: "github_pat_fake", replies: false, fetch: drop.fetch },
        research: {
          webhookUrl: "https://example.invalid/grok-gemini",
          fetch: async () => ({ ok: true, status: 202, statusText: "Accepted" }),
          buildBrief: async () => "",
          runPrCmd: runCmd,
          decisionRetryMs
        }
      });
    const listen = async (app: ReturnType<typeof createAppServer>) => {
      await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
      return `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    };
    const shut = async (app: ReturnType<typeof createAppServer>) => {
      app.researchService?.stop();
      await new Promise<void>((r) => app.server.close(() => r()));
    };

    // Hub 1: the report lands during a long turn; its wait (10 min) dies with it.
    const first = boot(new GatedAdapter("claude", "Claude Code", (_req, i) => (i === 1 ? SEND_BLOCK : "Watching.")), 600_000);
    const base = await listen(first);
    cleanups.push(() => release());
    const ws = db.upsertWorkspace({ id: "ws-restart", name: "test-repo", path: repoDir, kind: "repo" });
    const { thread } = (await (await fetch(`${base}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id, title: "Restart" })
    })).json()) as { thread: { id: string } };
    const chat = (prompt: string) =>
      fetch(`${base}/api/chat/stream`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt })
      }).then((r) => r.text());
    await chat("send it");
    const run = await waitFor(() => db.researchRuns.listForThread(thread.id)[0]);
    const busyTurn = chat("watch the run");
    await waitFor(() => (turn >= 2 ? true : null));
    drop.seedBotFixture(run.id, "status.json", "status-done.json");
    drop.seedBotFixture(run.id, "report.md");
    drop.seedBotFixture(run.id, "sources.md");
    await first.researchService!.tick();
    await waitFor(() => (db.researchRuns.get(run.id)?.status === "ready" ? true : null));
    release();
    await busyTurn;
    await shut(first);
    expect(db.researchRuns.get(run.id)).toMatchObject({ decisionMessageId: null, prStatus: null });

    // Hub 2 on the same database: it finds the stranded report and runs its cards.
    const second = boot(new RecordingAdapter("claude", "Claude Code", () => DECISION_REPLY), 25);
    cleanups.push(async () => {
      await shut(second);
      db.close();
    });
    const decided = await waitFor(() => {
      const r = db.researchRuns.get(run.id);
      return r?.decisionMessageId && r.prStatus === "merged" ? r : null;
    });
    expect(db.getMessage(decided.decisionMessageId!)?.content).toContain("Here is the summary");
  });

  it("drafts docs/research/README.md for the first report in another repo inside the same PR", async () => {
    const rootDir = await mkTmp("luka-first-repo-");
    const hubDir = path.join(rootDir, "hub");
    await fsp.mkdir(hubDir, { recursive: true });
    // Repo has NO docs/research/README.md!
    const { bareDir, repoDir } = createRepoWithBareRemote(rootDir, { withResearchReadme: false });
    const store = new RepoHubStore(hubDir);
    await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });

    const drop = new InMemoryDropServer();
    const { runCmd } = createLocalPrRunner(bareDir, repoDir);
    const customReadme = [
      "# Research Library — NewApp",
      "",
      "| Report | Date | Area | Depth | About |",
      "|---|---|---|---|---|",
      "",
      "| Area | What goes there |",
      "|---|---|",
      "| `ux` | Mobile UX and animation |",
      "| `audio` | Audio timing |",
      ""
    ].join("\n");

    let turn = 0;
    const claude = new RecordingAdapter("claude", "Claude Code", () => {
      turn += 1;
      if (turn === 1) return SEND_BLOCK;
      return `${DECISION_REPLY}\n\n\`\`\`hub-research-readme\n${customReadme}\n\`\`\``;
    });

    const { server, db, researchService } = createAppServer({
      adapters: [claude],
      contextStore: store,
      toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
      hubDir,
      brainDir: path.join(rootDir, "brain"),
      projectsRoot: rootDir,
      grokDrop: { repo: "kljajic-luka/hub-drop", token: "github_pat_fake", replies: false, fetch: drop.fetch },
      research: {
        webhookUrl: "https://example.invalid/grok-gemini",
        fetch: async () => ({ ok: true, status: 202, statusText: "Accepted" }),
        buildBrief: async () => "",
        runPrCmd: runCmd
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    cleanups.push(async () => {
      researchService?.stop();
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
    });

    const ws = db.upsertWorkspace({ id: "ws-new", name: "new-app", path: repoDir, kind: "repo" });
    const { thread } = (await (await fetch(`${base}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id, title: "First report" })
    })).json()) as { thread: { id: string } };

    await (await fetch(`${base}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: thread.id, agent: "claude", prompt: "send it" })
    })).text();

    const run = await waitFor(() => db.researchRuns.listForThread(thread.id)[0]);
    drop.seedBotFixture(run.id, "status.json", "status-done.json");
    drop.seedBotFixture(run.id, "report.md");
    drop.seedBotFixture(run.id, "plan.md");
    drop.seedBotFixture(run.id, "sources.md");
    await researchService!.tick();

    const landed = await waitFor(() => {
      const r = researchService!.get(run.id);
      return r && r.prStatus === "merged" && r.decisionMessageId ? r : null;
    });

    // The hub-research-readme fence was stripped from the visible decision reply.
    const decisionMsg = db.getMessage(landed.decisionMessageId!)!;
    expect(decisionMsg.content).not.toContain("hub-research-readme");

    // Merged main now contains the agent's custom README + the report folder and passes checkLibrary.
    const verifyClone = path.join(rootDir, "verify-first");
    execFileSync("git", ["clone", "--branch", "main", bareDir, verifyClone], { stdio: "pipe" });
    const readme = fs.readFileSync(path.join(verifyClone, "docs/research/README.md"), "utf8");
    expect(readme).toContain("Mobile UX and animation");
    expect(readme).toContain("`audio`");
    const { checkLibrary } = await loadResearchScript();
    expect(checkLibrary(verifyClone)).toEqual([]);
  });

  it("applyResearchDecisionsToLedger handles single-item and re-applied updates cleanly", () => {
    const sample = [
      "# Test",
      "",
      "## Claims",
      "",
      "| ID | Recommendation | Status | Evidence / why |",
      "|---|---|---|---|",
      "| A01 | First idea | open | Report C01: recommendation, high confidence, sources 1. Not checked against the code yet. |",
      ""
    ].join("\n");
    const q = [{ id: "A01", question: "First idea", options: [{ label: "Adopt" }, { label: "Park" }, { label: "Reject" }] }];
    const first = applyResearchDecisionsToLedger(sample, { questions: q, answers: { A01: "Adopt" }, date: "2026-12-11" });
    expect(first.changedIds).toEqual(["A01"]);
    expect(first.updatedText).toContain("| A01 | First idea | open | Adopted 2026-12-11, not built. Report C01:");
  });
});
