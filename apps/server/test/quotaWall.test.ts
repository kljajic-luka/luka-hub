import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  RepoHubStore, classifyUsageSignal, composeTidyFrame, type AgentAdapter, type AgentEvent, type AgentRequest, type AgentResponse
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountsService } from "../src/accounts.js";
import { AutoRunLedger } from "../src/autoRun/ledger.js";
import { CLAUDE_SLOT } from "../src/autoRun/lanes.js";
import { suggestHandoffIntent } from "../src/handoff/router.js";
import type { QuotaWindowRow } from "../src/quotaClock.js";
import { createAppServer } from "../src/server.js";
import { interruptedWork, originalRequest, resumePrompt, resumeRefusal, wallReading } from "../src/usage/quotaWall.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.parse("2026-12-12T12:00:00Z");
const LIMIT = "You've hit your session limit · resets 3:45pm";

describe("what a stopped turn had done", () => {
  const tool = (command: string, over: Partial<AgentEvent> = {}): AgentEvent =>
    ({ type: "tool", agent: "claude", toolCommand: command, toolStatus: "done", toolExitCode: 0, ...over });

  it("keeps the changed files and the commands in order, and nothing when there is neither", () => {
    expect(interruptedWork([], [])).toBeNull();
    expect(interruptedWork(undefined, undefined)).toBeNull();
    const work = interruptedWork(
      [tool("sh  tools/bump.sh"), { type: "tool", agent: "claude", text: "Read" }, tool("npm test", { toolExitCode: 1 }), tool("git push", { toolExitCode: undefined, toolStatus: "error" })],
      [{ path: "NOTES.md" }, { path: "NOTES.md" }, { path: "src/a.ts" }] as never
    );
    expect(work).toEqual({
      files: ["NOTES.md", "src/a.ts"], moreFiles: 0, earlierCommands: 0,
      commands: [{ command: "sh tools/bump.sh", exitCode: 0 }, { command: "npm test", exitCode: 1 }, { command: "git push", exitCode: 1 }]
    });
  });

  it("caps long lists and says how much it left out", () => {
    const many = interruptedWork(
      Array.from({ length: 25 }, (_, i) => tool(`step ${i} ${"x".repeat(400)}`)),
      Array.from({ length: 34 }, (_, i) => ({ path: `f${i}.ts` })) as never
    )!;
    expect(many.files).toHaveLength(30);
    expect(many.moreFiles).toBe(4);
    expect(many.commands).toHaveLength(20);
    expect(many.earlierCommands).toBe(5);
    expect(many.commands[0].command.startsWith("step 5 ")).toBe(true);
    expect(many.commands[0].command).toHaveLength(300);
  });
});

describe("the request as it is sent again", () => {
  const work = { files: ["NOTES.md"], moreFiles: 2, commands: [{ command: "sh tools/bump.sh", exitCode: 0 }, { command: "git status", exitCode: null }], earlierCommands: 3 };

  it("names the engine that ran out, what is done and the whole request", () => {
    const text = resumePrompt({ request: "  Do the three steps.\nThen say so.  ", from: "claude", to: "codex", work });
    expect(text.split("\n")).toEqual([
      "Claude ran out of usage before it finished this request. Carry on with it.",
      "First check what is already done. Do not repeat a finished step, and do not run a command again that already ran, unless the request asks for it twice.",
      "",
      "Files the stopped turn left changed:",
      "- NOTES.md",
      "- and 2 more (see Git)",
      "",
      "Commands the stopped turn already ran, in order:",
      "- 3 earlier commands not listed",
      "- `sh tools/bump.sh` (exit 0)",
      "- `git status`",
      "",
      "The request:",
      "Do the three steps.",
      "Then say so."
    ]);
  });

  it("never nests its own lines when a request meets a second limit", () => {
    const first = resumePrompt({ request: "Do the three steps.\n\nThe request:\nis my own heading.", from: "claude", to: "codex", work: null });
    expect(originalRequest(first)).toBe("Do the three steps.\n\nThe request:\nis my own heading.");
    const second = resumePrompt({ request: first, from: "codex", to: "antigravity", work: null });
    expect(second.startsWith("Codex ran out of usage before it finished this request.")).toBe(true);
    expect(second.match(/ran out of usage before/g)).toHaveLength(1);
    expect(second.endsWith("The request:\nDo the three steps.\n\nThe request:\nis my own heading.")).toBe(true);
    const again = resumePrompt({ request: resumePrompt({ request: "Go", from: "claude", to: "claude", work: null }), from: "claude", to: "claude", work: null });
    expect(again.match(/The usage limit stopped your last turn/g)).toHaveLength(1);
    // Only a text that opens with the hub's own lead is unwrapped.
    expect(originalRequest("Please read this.\n\nThe request:\nfix it")).toBe("Please read this.\n\nThe request:\nfix it");
  });

  it("speaks to the same engine after a reset, and says so when the hub saw nothing done", () => {
    const text = resumePrompt({ request: "Go", from: "codex", to: "codex", work: null });
    expect(text).toContain("The usage limit stopped your last turn before this request was finished. The limit has reset.");
    expect(text).toContain("The hub saw no file change and no command from the stopped turn.");
    expect(text.endsWith("The request:\nGo")).toBe(true);
  });
});

describe("which limit stopped the turn", () => {
  const row = (over: Partial<QuotaWindowRow> = {}): QuotaWindowRow => ({
    provider: "claude", account: "hash", pool: "subscription", window: "5h",
    resetsAt: T0 + HOUR, usedFraction: 1, confidence: "reported", observedAt: T0, ...over
  });
  const read = (rows: QuotaWindowRow[], over: Partial<Parameters<typeof wallReading>[0]> = {}) =>
    wallReading({ rows, errorText: LIMIT, turnStartedAt: T0 - MIN, now: T0, ...over });

  it("is confirmed when the turn's own reading shows a used-up window", () => {
    expect(read([row(), row({ window: "week", usedFraction: 0.4, resetsAt: T0 + 90 * HOUR })]))
      .toEqual({ window: "5h", pool: "subscription", resetAt: T0 + HOUR, confirmed: true, passed: false });
  });

  it("waits for the later reset when both windows are used up", () => {
    expect(read([row(), row({ window: "week", resetsAt: T0 + 90 * HOUR })]))
      .toMatchObject({ window: "week", resetAt: T0 + 90 * HOUR, confirmed: true });
  });

  it("is unconfirmed on a reading from before the turn, and on the error's own words", () => {
    // 97% an hour ago: the reset time is still that window's, but nothing confirmed the wall.
    expect(read([row({ usedFraction: 0.97, observedAt: T0 - HOUR })]))
      .toEqual({ window: "5h", pool: "subscription", resetAt: T0 + HOUR, confirmed: false, passed: false });
    expect(read([], { cooldownUntil: new Date(T0 + 30 * MIN).toISOString() }))
      .toEqual({ window: "5h", pool: null, resetAt: T0 + 30 * MIN, confirmed: false, passed: false });
    expect(read([], { errorText: "You've hit your weekly limit" }))
      .toEqual({ window: "week", pool: null, resetAt: null, confirmed: false, passed: false });
  });

  it("does not trust an estimate or an old window that already reopened", () => {
    expect(read([row({ confidence: "estimate" })]).resetAt).toBeNull();
    expect(read([row({ resetsAt: T0 - MIN, observedAt: T0 - 6 * HOUR })])).toMatchObject({ resetAt: null, passed: false });
  });

  it("says the reset has passed once it has", () => {
    expect(read([row()], { now: T0 + HOUR })).toMatchObject({ resetAt: T0 + HOUR, passed: true });
  });

  it("picks the used-up pool among an account's pools", () => {
    expect(read([row({ provider: "antigravity", pool: "Gemini models", usedFraction: 0.2 }), row({ provider: "antigravity", pool: "Claude models" })]).pool)
      .toBe("Claude models");
  });
});

describe("whether a waiting request may go at the reset", () => {
  const fine = { threadExists: true, stillLast: true, busy: false, guard: { ok: true as const } };
  it("goes only when nothing changed, and says why not in one sentence", () => {
    expect(resumeRefusal(fine)).toBeNull();
    expect(resumeRefusal({ ...fine, threadExists: false })).toBe("The thread no longer exists, so this was not sent.");
    expect(resumeRefusal({ ...fine, stillLast: false })).toBe("The thread moved on before the reset, so this was not sent.");
    expect(resumeRefusal({ ...fine, busy: true })).toBe("The thread was busy at the reset, so this was not sent.");
    expect(resumeRefusal({ ...fine, guard: { ok: false, text: "Claude is not signed in." } })).toBe("Claude is not signed in. This was not sent.");
  });
});

describe("a limit is not a stuck turn", () => {
  it("briefs the next engine to continue, not to debug", () => {
    expect(suggestHandoffIntent({ error: LIMIT, usage: { code: "quota_exceeded" } })).toBe("continue");
    expect(suggestHandoffIntent({ error: "429", usage: { code: "rate_limited" } })).toBe("continue");
    expect(suggestHandoffIntent({ error: "tests failed", usage: { code: "exit_error" } })).toBe("unstick");
    expect(suggestHandoffIntent({ cancelled: true })).toBe("unstick");
    expect(suggestHandoffIntent({})).toBe("continue");
  });
});

describe("the out-of-usage card on a thread", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) await fn();
    vi.useRealTimers();
  });

  /** An engine that runs one command and hits its limit when told to, and answers otherwise. */
  class ScriptedAdapter implements AgentAdapter {
    readonly capabilities = ["chat"] as const;
    readonly mode = "test";
    readonly stub = false;
    calls: AgentRequest[] = [];
    wall: (() => void) | null = null;
    constructor(readonly id: string, readonly displayName: string) {}
    async available() {
      return true;
    }
    async send(): Promise<AgentResponse> {
      return { agent: this.id, text: "ok" };
    }
    async handoff(): Promise<AgentResponse> {
      return this.send();
    }
    async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
      this.calls.push(req);
      const base = { agent: this.id, conversationId: `${this.id}-session` };
      yield { type: "start", ...base };
      if (!this.wall) {
        yield { type: "delta", ...base, text: "carried on" };
        yield { type: "done", ...base, text: "carried on" };
        return;
      }
      const hit = this.wall;
      this.wall = null;
      const tool = { type: "tool" as const, ...base, toolId: "t1", text: "Bash", toolCommand: "sh tools/bump.sh" };
      req.onToolEvent?.({ ...tool, toolStatus: "running" });
      yield { ...tool, toolStatus: "running" };
      req.onToolEvent?.({ ...tool, toolStatus: "done", toolExitCode: 0 });
      yield { ...tool, toolStatus: "done", toolExitCode: 0 };
      hit();
      yield { type: "error", ...base, error: LIMIT, usage: classifyUsageSignal({ agentId: this.id, error: LIMIT }) };
    }
  }

  async function setup(opts: { reading?: boolean; firstTurn?: Record<string, unknown> } = {}) {
    // Only the wall clock is faked, so the job's time can pass while real requests still work.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "hub-wall-"));
    const dirs = { hubDir: path.join(root, "hub"), brainDir: path.join(root, "brain"), projectsRoot: path.join(root, "projects") };
    await Promise.all(Object.values(dirs).map((d) => fs.mkdir(d, { recursive: true })));
    const stateDir = path.join(dirs.hubDir, ".hub");
    await fs.mkdir(stateDir, { recursive: true });
    const claude = new ScriptedAdapter("claude", "Claude Code");
    const codex = new ScriptedAdapter("codex", "Codex");
    const accounts = new AccountsService({ stateDir, claudeEnv: () => ({ CLAUDE_CONFIG_DIR: "/home/someone/.claude-personal" }) });
    const { server, db, resumeAfterReset } = createAppServer({
      adapters: [claude, codex], contextStore: new RepoHubStore(dirs.hubDir), ...dirs, accounts
    });
    accounts.startResetChecks(db, () => false, { resume_request: resumeAfterReset });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
    cleanups.push(async () => {
      for (const check of accounts.resetChecks) check.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    const reset = T0 + HOUR;
    const thread = db.createThread({ workspaceId: "global", title: "Three steps", activeAgent: "claude" });
    const call = async (method: string, url: string, body?: unknown) => {
      const res = await fetch(`${base}${url}`, {
        method, headers: { "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      });
      const text = await res.text();
      return { status: res.status, json: text.startsWith("{") ? JSON.parse(text) : null };
    };
    const turn = (agent: string, prompt: string, extra: Record<string, unknown> = {}) =>
      call("POST", "/api/chat/stream", { threadId: thread.id, agent, prompt, ...extra });
    // The first turn runs one command and then hits the limit.
    claude.wall = () => {
      if (opts.reading === false) return;
      accounts.recordClaudeRateLimit({
        observedAt: new Date().toISOString(),
        windows: [{ window: "5h", usedFraction: 1, resetsAt: new Date(reset).toISOString(), status: "rejected" }]
      });
    };
    expect((await turn("claude", "Do the three steps.", opts.firstTurn)).status).toBe(200);
    const failed = db.listMessages(thread.id).at(-1)!;
    const wall = `/api/threads/${thread.id}/quota-wall/${failed.id}`;
    const settle = async (check: () => boolean | Promise<boolean>) => {
      for (let i = 0; i < 200; i += 1) {
        if (await check()) return;
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error("the thread did not settle");
    };
    return { db, accounts, claude, codex, thread, failed, wall, call, turn, reset, settle, stateDir };
  }

  it("keeps what the stopped turn did, its session, and offers every engine the same request", async () => {
    const { db, thread, failed, wall, call, reset } = await setup();
    expect(failed.metadata).toMatchObject({
      error: LIMIT, usage: { code: "quota_exceeded" },
      interruptedWork: { files: [], commands: [{ command: "sh tools/bump.sh", exitCode: 0 }] }
    });
    expect(db.getThread(thread.id)!.agentSessions).toMatchObject({ claude: "claude-session" });
    const view = (await call("GET", wall)).json;
    expect(view).toMatchObject({
      agent: "claude", window: "5h", resetAt: new Date(reset).toISOString(), confirmed: true, passed: false, waitNote: null, wait: null
    });
    expect(view.prompts.codex).toContain("Claude ran out of usage before it finished this request.");
    expect(view.prompts.codex).toContain("- `sh tools/bump.sh` (exit 0)");
    expect(view.prompts.codex.endsWith("The request:\nDo the three steps.")).toBe(true);
    expect(view.prompts.claude).toContain("The limit has reset.");
    expect((await call("GET", `/api/threads/${thread.id}/quota-wall/nope`)).status).toBe(404);
  });

  it("offers the request with the frame Tidy up added, as it was sent", async () => {
    const { wall, call } = await setup({ firstTurn: { tidyFrame: { kind: "review", ambition: "solid" } } });
    const view = (await call("GET", wall)).json;
    const frame = composeTidyFrame({ kind: "review", ambition: "solid" });
    expect(view.prompts.codex.endsWith(`The request:\nDo the three steps.\n\n${frame}`)).toBe(true);
  });

  it("offers what he marked in a file too, also when he wrote no words", async () => {
    const fileMarks = [{ kind: "pick", id: "out-gone", version: 1, title: "Lagoon" }];
    const { wall, call } = await setup({ firstTurn: { prompt: "", fileMarks } });
    const { prompts } = (await call("GET", wall)).json;
    expect(prompts.codex).toMatch(/The request:\n<marked_files>\nI picked "Lagoon" \(version 1\)[\s\S]*<\/marked_files>$/);
  });

  it("sends a waiting request once, one minute after the reset, into the engine's own session", async () => {
    const { db, accounts, claude, thread, failed, wall, call, reset, settle } = await setup();
    const waiting = (await call("POST", `${wall}/wait`)).json;
    expect(waiting.wait).toMatchObject({ state: "waiting", dueAt: reset + MIN, result: null });
    // A second click is the same wait.
    expect((await call("POST", `${wall}/wait`)).json.wait.id).toBe(waiting.wait.id);
    expect(accounts.quotaClock!.waiting("resume_request")).toHaveLength(1);
    expect(db.getMessage(failed.id)!.metadata).toMatchObject({ resetWait: { jobId: waiting.wait.id } });

    vi.setSystemTime(reset + MIN - 1);
    accounts.quotaClock!.reconcileWake();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(claude.calls).toHaveLength(1);

    vi.setSystemTime(reset + MIN);
    accounts.quotaClock!.reconcileWake();
    await settle(() => db.listMessages(thread.id).at(-1)!.content === "carried on");
    const sent = claude.calls.at(-1)!;
    expect(sent.conversationId).toBe("claude-session");
    expect(sent.prompt).toContain("The usage limit stopped your last turn before this request was finished. The limit has reset.");
    expect(sent.prompt).toContain("- `sh tools/bump.sh` (exit 0)");
    const [asked, reply] = db.listMessages(thread.id).slice(-2);
    expect(asked).toMatchObject({ role: "user", metadata: { sentAfterReset: { of: failed.id, agent: "claude" } } });
    expect(sent.prompt).toContain(asked.content);
    expect(reply.metadata).toMatchObject({ resetWaitOf: failed.id });
    const done = (await call("GET", wall)).json;
    expect(done.wait).toMatchObject({ state: "done" });
    expect(done.wait.result).toMatch(/^Sent to Claude at \d\d:\d\d\.$/);

    // Never a second time, whatever the clock is asked.
    vi.setSystemTime(reset + 2 * HOUR);
    accounts.quotaClock!.reconcileWake();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(claude.calls).toHaveLength(2);
  });

  it("does not send a request the hub slept past, and says so", async () => {
    const { accounts, claude, wall, call, reset } = await setup();
    await call("POST", `${wall}/wait`);
    vi.setSystemTime(reset + 2 * MIN + 1);
    accounts.quotaClock!.reconcileWake();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const view = (await call("GET", wall)).json;
    expect(view.wait).toMatchObject({ state: "missed", result: "The hub was not running at the reset, so this was skipped." });
    expect(view).toMatchObject({ passed: true, waitNote: "This limit has already reset." });
    expect(claude.calls).toHaveLength(1);
  });

  it("drops a waiting request when the thread moves on, and when Luka cancels it", async () => {
    const { codex, wall, call, turn, settle, db, thread } = await setup();
    const first = (await call("POST", `${wall}/wait`)).json.wait;
    expect((await call("DELETE", `${wall}/wait`)).json.wait).toMatchObject({ id: first.id, state: "cancelled" });
    const second = (await call("POST", `${wall}/wait`)).json.wait;
    expect(second.id).not.toBe(first.id);

    // Continue on Codex: the same request, moved with the thread.
    const view = (await call("GET", wall)).json;
    expect((await turn("codex", view.prompts.codex, { switchAgent: true })).status).toBe(200);
    await settle(() => db.listMessages(thread.id).at(-1)!.content === "carried on");
    expect(db.getThread(thread.id)!.activeAgent).toBe("codex");
    expect(codex.calls.at(-1)!.prompt).toContain("Claude ran out of usage before it finished this request.");
    const after = (await call("GET", wall)).json;
    expect(after.wait).toMatchObject({ id: second.id, state: "cancelled" });
    expect(after.waitNote).toBe("The thread has moved on.");
    expect((await call("POST", `${wall}/wait`)).status).toBe(409);
  });

  it("refuses to wait for a reset nobody reported", async () => {
    const { wall, call } = await setup({ reading: false });
    const view = (await call("GET", wall)).json;
    // The error's own "resets 3:45pm" is shown, but only as unconfirmed.
    expect(view).toMatchObject({ confirmed: false, wait: null, waitNote: "The provider has not confirmed when this limit resets, so the hub cannot wait for it." });
    expect(typeof view.resetAt).toBe("string");
    const refused = await call("POST", `${wall}/wait`);
    expect(refused.status).toBe(409);
    expect(refused.json).toMatchObject({ code: "cannot_wait", error: view.waitNote });
  });

  it("refuses to wait on a turn that failed for another reason", async () => {
    const { db, failed, wall, call, accounts } = await setup();
    db.updateMessageMetadata(failed.id, { usage: { status: "error", code: "exit_error" } });
    const refused = await call("POST", `${wall}/wait`);
    expect(refused.status).toBe(409);
    expect(refused.json).toEqual({ code: "cannot_wait", error: "This turn did not stop on a usage limit, so there is no reset to wait for." });
    expect(accounts.quotaClock?.waiting("resume_request")).toEqual([]);
  });

  it("does not send at the reset while automation is paused on the account", async () => {
    const { accounts, claude, wall, call, reset, settle, stateDir } = await setup();
    await call("POST", `${wall}/wait`);
    new AutoRunLedger(path.join(stateDir, "auto-run", "ledger.json")).pause(CLAUDE_SLOT, 24, "luka");
    vi.setSystemTime(reset + MIN);
    accounts.quotaClock!.reconcileWake();
    let view = (await call("GET", wall)).json;
    await settle(async () => (view = (await call("GET", wall)).json).wait.state !== "waiting" && view.wait.state !== "running");
    expect(view.wait).toMatchObject({ state: "failed", result: "Automation is paused on this Claude account. This was not sent." });
    expect(claude.calls).toHaveLength(1);
  });
});
