import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { RepoHubStore, type AgentAdapter, type AgentEvent, type AgentRequest, type AgentResponse, type TurnRequestUsage } from "@luka-ai-hub/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsService } from "../src/accounts.js";
import { AutoRunLedger } from "../src/autoRun/ledger.js";
import { CLAUDE_SLOT } from "../src/autoRun/lanes.js";
import { HubDatabase } from "../src/db.js";
import { QuotaClock, ResetTimer, type QuotaJob } from "../src/quotaClock.js";
import { createAppServer } from "../src/server.js";
import { classifyCacheBreak, threadCacheState, type PreviousTurnCache } from "../src/usage/cacheBreak.js";
import { guardHubTurn } from "../src/usage/guard.js";
import { startOfLocalDay, usageKind } from "../src/usage/kinds.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.parse("2026-12-12T12:00:00Z");

const requests = (over: Partial<TurnRequestUsage> & { read?: number; prompt?: number; startedAt?: number; model?: string } = {}): TurnRequestUsage => {
  const { read = 1_000, prompt = 40_000, startedAt = T0, model = "claude-opus-5-5", ...rest } = over;
  return {
    count: 1, promptTokens: prompt, cacheReadTokens: read, cacheWriteTokens: prompt - read, outputTokens: 10, lastPromptTokens: prompt,
    lastStartedAt: startedAt, model, prefix: { cli: "2.1.340", mode: "plan", tools: "aaa" },
    first: { id: "r1", promptTokens: prompt, cacheReadTokens: read, cacheWriteTokens: prompt - read, outputTokens: 10, startedAt, model },
    ...rest
  };
};
const previous = (over: Partial<PreviousTurnCache> = {}): PreviousTurnCache => ({
  lastRequestAt: T0 - 5 * MIN, model: "claude-opus-5-5", lastPromptTokens: 39_000,
  prefix: { cli: "2.1.340", mode: "plan", tools: "aaa" }, compactedAfterLast: false, ...over
});

describe("cache-break detector", () => {
  const classify = (r = requests(), p: PreviousTurnCache | null = previous(), windowSec = 3300, resumed = true) =>
    classifyCacheBreak({ resumed, requests: r, previous: p, windowSec });

  it("says nothing about a fresh, unmeasured or warm turn", () => {
    expect(classify(undefined, undefined, undefined, false)).toBeNull();
    expect(classifyCacheBreak({ resumed: true, previous: previous(), windowSec: 3300 })).toBeNull();
    expect(classify(requests({ read: 39_000 }))).toBeNull();
  });

  it("draws the line at half of what the last turn left in the cache", () => {
    expect(classify(requests({ read: 19_500 }))).toBeNull();
    expect(classify(requests({ read: 19_499 }))?.cause).toBe("unknown");
    // A very long new message is not a break: the old conversation was all read from the cache.
    expect(classify(requests({ prompt: 200_000, read: 39_000 }))).toBeNull();
  });

  it("names the cause, most certain first", () => {
    const other = requests({ model: "claude-sonnet-5-5", prefix: { cli: "2.1.341", mode: "plan", tools: "bbb" } });
    expect(classify({ ...other, compactedBeforeFirst: true }, previous({ lastRequestAt: T0 - 2 * HOUR }))?.cause).toBe("compaction");
    expect(classify(requests(), previous({ compactedAfterLast: true }))?.cause).toBe("compaction");
    expect(classify(other, previous({ lastRequestAt: T0 - 2 * HOUR }))?.cause).toBe("idle");
    expect(classify(other)).toEqual({ cause: "model", changes: [{ part: "model", before: "claude-opus-5-5", after: "claude-sonnet-5-5" }] });
    expect(classify({ ...other, first: { ...other.first!, model: "claude-opus-5-5" } })).toEqual({
      cause: "prefix",
      changes: [{ part: "cli", before: "2.1.340", after: "2.1.341" }, { part: "tools", before: "aaa", after: "bbb" }]
    });
  });

  it("uses the engine's window to the second, and idle is Antigravity's last answer", () => {
    expect(classify(requests(), previous({ lastRequestAt: T0 - 3_300_000 }))?.cause).toBe("unknown");
    expect(classify(requests(), previous({ lastRequestAt: T0 - 3_300_001 }))?.cause).toBe("idle");
    expect(classify(requests(), previous(), 0)?.cause).toBe("idle");
    expect(classify(requests({ model: "gemini-4-neon" }), previous(), 0)?.cause).toBe("model");
    expect(classify(requests(), null)?.cause).toBe("unknown");
  });

  it("keeps no state for a turn with no first request", () => {
    expect(threadCacheState({ resumed: true, windowSec: 1500, cacheBreak: null })).toBeUndefined();
    expect(threadCacheState({ resumed: true, requests: { ...requests(), first: undefined }, windowSec: 1500, cacheBreak: null })).toBeUndefined();
  });
});

describe("guard for turns the hub starts", () => {
  const now = new Date(T0);
  const later = new Date(T0 + HOUR).toISOString();
  const open = { pausedUntil: null, signedIn: null, windows: [] };
  const code = (agent: string, kind: Parameters<typeof guardHubTurn>[0]["kind"], facts: Partial<Parameters<typeof guardHubTurn>[1]>) => {
    const verdict = guardHubTurn({ agent, kind }, { ...open, ...facts }, now);
    return verdict.ok ? "ok" : verdict.code;
  };

  it("refuses with a reason code and a plain sentence", () => {
    expect(code("claude", "naming", {})).toBe("ok");
    expect(code("claude", "naming", { pausedUntil: new Date(T0 + 1) })).toBe("paused");
    expect(code("claude", "naming", { pausedUntil: new Date(T0) })).toBe("ok");
    expect(code("antigravity", "narrator", { signedIn: false })).toBe("not_signed_in");
    expect(code("claude", "retro", { windows: [{ window: "week", usedFraction: 1, resetsAt: later }] })).toBe("out_of_quota");
    expect(guardHubTurn({ agent: "claude", kind: "retro" }, { ...open, windows: [{ window: "5h", usedFraction: 0.4, status: "rejected", resetsAt: later }] }, now))
      .toEqual({ ok: false, code: "out_of_quota", text: "Claude has used up its 5-hour limit.", retryAt: later });
  });

  it("keeps no percentage reserve (ADR 0059), except Gemini's last 5% for extras", () => {
    const at = (usedFraction: number, resetsAt: string | null = later) => ({ windows: [{ window: "week" as const, usedFraction, resetsAt }] });
    expect(code("claude", "retro", at(0.99))).toBe("ok");
    expect(code("antigravity", "narrator", at(0.949))).toBe("ok");
    expect(code("antigravity", "narrator", at(0.95))).toBe("low_quota");
    expect(code("antigravity", "naming", at(0.99))).toBe("ok");
    // The window has reset since the reading.
    expect(code("antigravity", "narrator", at(1, new Date(T0 - 1).toISOString()))).toBe("ok");
  });

  it("reads the auto-run pause of the account it would use", async () => {
    const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), "hub-guard-"));
    try {
      const accounts = new AccountsService({ stateDir });
      expect(accounts.guardHubTurn("claude", "naming").ok).toBe(true);
      const ledger = new AutoRunLedger(path.join(stateDir, "auto-run", "ledger.json"));
      ledger.pause(CLAUDE_SLOT, 1, "luka");
      expect(accounts.guardHubTurn("claude", "naming")).toMatchObject({ ok: false, code: "paused" });
      expect(accounts.guardHubTurn("codex", "naming").ok).toBe(true);
    } finally {
      await fs.rm(stateDir, { recursive: true, force: true });
    }
  });
});

describe("reset clock", () => {
  const key = { provider: "claude", account: "hash", pool: "subscription" };
  const five = { ...key, window: "5h" as const };
  const reset = T0 + HOUR;
  const reading = (at: number | null, usedFraction = 0.5) => [
    { window: "5h" as const, usedFraction, resetsAt: at === null ? null : new Date(at).toISOString() }
  ];
  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  let dir: string;
  let db: DatabaseSync;
  let runs: QuotaJob[];
  const runner = vi.fn(async (job: QuotaJob): Promise<string | void> => {
    runs.push(job);
    return "Sent";
  });
  const open = (on = db) => new QuotaClock(on, { resume_request: runner });

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "hub-clock-"));
    db = new DatabaseSync(path.join(dir, "db"));
    runs = [];
    runner.mockClear();
  });
  afterEach(async () => {
    vi.clearAllTimers();
    vi.useRealTimers();
    db.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const waiting = (clock: QuotaClock, payload: unknown = { threadId: "t1" }) => {
    clock.observe(key, reading(reset), Date.now());
    const made = clock.schedule("resume_request", five, payload);
    if (!made.ok) throw new Error(made.text);
    return made.job;
  };

  it("fires once, one minute after the reset, across a restart", async () => {
    const first = open();
    const job = waiting(first);
    expect(job).toMatchObject({ state: "waiting", resetAt: reset, dueAt: reset + MIN });
    await advance(30 * MIN);
    first.stop();

    const second = open();
    await advance(31 * MIN - 1);
    expect(runs).toHaveLength(0);
    await advance(1);
    expect(runs).toHaveLength(1);
    expect(runs[0].payload).toEqual({ threadId: "t1" });
    expect(second.job(job.id)).toMatchObject({ state: "done", result: "Sent" });
    second.stop();

    const third = open();
    await advance(24 * HOUR);
    expect(runs).toHaveLength(1);
    expect(third.job(job.id)?.state).toBe("done");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never replays a job whose time passed while the hub was off", async () => {
    const first = open();
    const job = waiting(first);
    first.stop();
    vi.setSystemTime(reset + 2 * MIN + 1);
    const second = open();
    await advance(24 * HOUR);
    expect(runs).toHaveLength(0);
    expect(second.job(job.id)).toMatchObject({ state: "missed", result: "The hub was not running at the reset, so this was skipped." });
  });

  it("marks a job missed on wake when the Mac slept past it, and still runs one inside the grace minute", async () => {
    const clock = open();
    const job = waiting(clock);
    vi.setSystemTime(reset + 10 * MIN);
    clock.reconcileWake();
    await advance(1);
    expect(clock.job(job.id)?.state).toBe("missed");

    clock.observe(key, reading(reset + 5 * HOUR), Date.now());
    const next = clock.schedule("resume_request", five, {});
    if (!next.ok) throw new Error(next.text);
    vi.setSystemTime(next.job.dueAt + 30_000);
    clock.reconcileWake();
    await advance(1);
    expect(runs.map((j) => j.id)).toEqual([next.job.id]);
  });

  it("does not repeat a job the hub was stopped in", async () => {
    const first = open();
    const job = waiting(first);
    runner.mockImplementationOnce(() => new Promise(() => undefined));
    await advance(HOUR + MIN);
    expect(first.job(job.id)?.state).toBe("running");
    first.stop();
    const second = open();
    await advance(HOUR);
    expect(second.job(job.id)?.state).toBe("unknown");
    expect(runner).toHaveBeenCalledTimes(1);
  });

  it("two open hubs run one job once", async () => {
    const peer = new DatabaseSync(path.join(dir, "db"));
    const a = open();
    waiting(a);
    const b = open(peer);
    await advance(2 * HOUR);
    expect(runner).toHaveBeenCalledTimes(1);
    a.stop();
    b.stop();
    peer.close();
  });

  it("follows a corrected reset, but not the next window's or an estimate", async () => {
    const clock = open();
    const job = waiting(clock);
    clock.observe(key, reading(reset + 10 * MIN), Date.now());
    expect(clock.job(job.id)?.dueAt).toBe(reset + 11 * MIN);
    clock.observe(key, reading(Date.now() + 5 * HOUR, 0), Date.now());
    expect(clock.windows()[0].confidence).toBe("estimate");
    expect(clock.job(job.id)?.dueAt).toBe(reset + 11 * MIN);
    await advance(HOUR + 10 * MIN + 10_000);
    clock.observe(key, reading(Date.now() + 4 * HOUR), Date.now());
    expect(clock.job(job.id)?.dueAt).toBe(reset + 11 * MIN);
    await advance(MIN);
    expect(runs).toHaveLength(1);
  });

  it("refuses with a reason instead of guessing", () => {
    const clock = open();
    const code = (kind: "resume_request" | "keep_warm" = "resume_request") => {
      const made = clock.schedule(kind, five, {});
      return made.ok ? "ok" : made.code;
    };
    expect(code()).toBe("no_reset_known");
    clock.observe(key, reading(null), T0);
    expect(code()).toBe("no_reset_known");
    clock.observe(key, reading(T0 - 1), T0);
    expect(code()).toBe("reset_passed");
    clock.observe(key, reading(reset), T0);
    expect(code("keep_warm")).toBe("no_runner");
    expect(code()).toBe("ok");
    expect(code()).toBe("already_waiting");
    // An older reading never replaces a newer one.
    clock.observe(key, reading(reset + HOUR), T0 - 1);
    expect(clock.windows()[0].resetsAt).toBe(reset);
  });

  it("cancels a waiting job, and says why a failed one failed", async () => {
    const clock = open();
    const job = waiting(clock);
    expect(clock.cancel(job.id)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    runner.mockRejectedValueOnce(new Error("Claude is not signed in."));
    const again = waiting(clock);
    await advance(2 * HOUR);
    expect(clock.job(job.id)?.state).toBe("cancelled");
    expect(clock.job(again.id)).toMatchObject({ state: "failed", result: "Claude is not signed in." });
  });

  it("the shared timer reaches a time past Node's longest delay", async () => {
    const fire = vi.fn();
    new ResetTimer().set(T0 + 40 * 24 * HOUR, fire);
    await advance(40 * 24 * HOUR - 1);
    expect(fire).not.toHaveBeenCalled();
    await advance(1);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it("the accounts service feeds it hashed accounts only", async () => {
    const hub = new HubDatabase(":memory:");
    const accounts = new AccountsService({
      stateDir: dir,
      claudeEnv: () => ({ CLAUDE_CONFIG_DIR: "/home/someone/.claude-personal" }),
      codexRead: async () => ({
        accountId: "acct-someone", accountType: "chatgpt", planType: "team", allowed: true, models: { data: [] },
        rateLimits: { limitId: "codex", primary: { usedPercent: 14, windowDurationMins: 300, resetsAt: reset / 1000 } }
      })
    });
    accounts.startResetChecks(hub, () => false);
    accounts.recordClaudeRateLimit({ observedAt: new Date().toISOString(), windows: reading(reset) });
    await accounts.refresh("codex");
    const rows = accounts.quotaClock!.windows();
    expect(rows.map((r) => [r.provider, r.pool, r.window, r.confidence])).toEqual([
      ["claude", "subscription", "5h", "reported"], ["codex", "codex", "5h", "reported"]
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/someone/);
    for (const check of accounts.resetChecks) check.stop();
    hub.close();
  });
});

describe("background spend meter", () => {
  it("counts the hub's calls of today by engine and kind, and leaves thread turns and old rows out", () => {
    const db = new HubDatabase(":memory:");
    try {
      db.recordUsage({ agent: "claude", status: "ok", inputTokens: 999_999 });
      db.recordUsage({ agent: "claude", status: "ok", kind: "thread", requests: requests() });
      // Asked for Haiku, answered by Sonnet: the meter names the one that answered.
      db.recordAgentUsage({ agent: "claude", kind: "btw", model: "haiku", response: { text: "a", requests: requests({ prompt: 1_000, read: 400, model: "claude-sonnet-5-5" }) } });
      db.recordAgentUsage({ agent: "claude", kind: "btw", model: "haiku", response: { text: "b" } });
      db.recordAgentUsage({ agent: "antigravity", kind: "narrator", response: { text: "n" } });
      db.recordAgentUsage({ agent: "claude", kind: "autorun", inputTokens: 5_000, outputTokens: 50, response: { text: "" } });
      const rows = db.backgroundSpend(startOfLocalDay(new Date()));
      expect(rows.map(({ models: _models, ...r }) => r)).toEqual([
        { agent: "claude", kind: "auto_run", calls: 1, tokens: 5_050 },
        { agent: "claude", kind: "side_question", calls: 2, tokens: 610 },
        { agent: "antigravity", kind: "narrator", calls: 1, tokens: null }
      ]);
      expect(rows[1].models).toContain("claude-sonnet-5-5");
      expect(db.backgroundSpend(new Date(Date.now() + HOUR))).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("knows every name a recorder writes", () => {
    expect(["btw", "narrator", "run_summary", "thread_name", "retro_triage", "voice_tidy", "autorun_premerge_review", "persona", "distill", "surprise"].map(usageKind))
      .toEqual(["side_question", "narrator", "summary", "naming", "retro", "tidy", "auto_run", "persona", "distill", "other"]);
  });

  it("adds the columns to an older database and rewrites no row", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hub-usage-"));
    const file = path.join(dir, "hub.sqlite");
    try {
      new HubDatabase(file).close();
      const raw = new DatabaseSync(file);
      for (const column of ["kind", "model", "cache_break", "cache_json", "first_prompt_tokens"]) {
        raw.exec("DROP INDEX IF EXISTS idx_usage_thread_agent");
        raw.exec(`ALTER TABLE usage_events DROP COLUMN ${column}`);
      }
      raw.exec("INSERT INTO usage_events (agent, status, detail, created_at) VALUES ('claude', 'ok', 'kind=btw', '2026-12-01T00:00:00Z')");
      raw.close();
      new HubDatabase(file).close();
      const after = new DatabaseSync(file);
      expect(after.prepare("SELECT agent, detail, kind, model, first_prompt_tokens AS first, created_at AS at FROM usage_events").all())
        .toEqual([{ agent: "claude", detail: "kind=btw", kind: null, model: null, first: null, at: "2026-12-01T00:00:00Z" }]);
      after.close();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("a thread's turns", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const fn of cleanups.splice(0)) await fn();
  });

  /** An engine that keeps one session and reports the requests the test asks for. */
  class MeasuredAdapter implements AgentAdapter {
    readonly capabilities = ["chat"] as const;
    readonly mode = "test";
    readonly stub = false;
    next: { read: number; startedAt: number; tools?: string; silent?: boolean } = { read: 0, startedAt: Date.now() };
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
    async *stream(_req: AgentRequest): AsyncIterable<AgentEvent> {
      const { read, startedAt, tools = "aaa", silent } = this.next;
      const base = { agent: this.id, conversationId: `${this.id}-session` };
      yield { type: "start", ...base, model: "m1", promptPrefix: { cli: "1.0", tools } };
      yield {
        type: "delta", ...base, text: "ok", contextUsage: { usedTokens: 40_000, source: this.id },
        ...(silent ? {} : { request: { id: String(startedAt), promptTokens: 40_000, cacheReadTokens: read, cacheWriteTokens: null, outputTokens: 5, model: "m1", startedAt } })
      };
      yield { type: "done", ...base, text: "ok" };
    }
  }

  async function setup() {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "hub-turns-"));
    const dirs = { hubDir: path.join(root, "hub"), brainDir: path.join(root, "brain"), projectsRoot: path.join(root, "projects") };
    await Promise.all(Object.values(dirs).map((d) => fs.mkdir(d, { recursive: true })));
    const claude = new MeasuredAdapter("claude", "Claude Code");
    const codex = new MeasuredAdapter("codex", "Codex");
    const { server, db } = createAppServer({ adapters: [claude, codex], contextStore: new RepoHubStore(dirs.hubDir), ...dirs });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    const thread = db.createThread({ workspaceId: "global", title: "Cache", activeAgent: "claude" });
    const turn = async (adapter: MeasuredAdapter, next: MeasuredAdapter["next"]) => {
      adapter.next = next;
      const res = await fetch(`${base}/api/chat/stream`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, agent: adapter.id, prompt: "Go" })
      });
      await res.text();
      expect(res.status).toBe(200);
      return db.getThread(thread.id)!.agentContextUsage[adapter.id];
    };
    return { base, db, claude, codex, turn };
  }

  it("shows a cold first request per engine, names the cause, and says when one was not measured", async () => {
    const { base, claude, codex, turn } = await setup();
    const start = Date.now();
    const fresh = await turn(claude, { read: 0, startedAt: start });
    expect(fresh.cache).toMatchObject({ windowSec: 3300, resumed: false, cacheBreak: null, first: { promptTokens: 40_000, cacheReadTokens: 0 } });
    expect((await turn(claude, { read: 39_000, startedAt: start + MIN })).cache).toMatchObject({ resumed: true, cacheBreak: null });
    expect((await turn(claude, { read: 0, startedAt: start + 2 * MIN, tools: "bbb" })).cache?.cacheBreak)
      .toEqual({ cause: "prefix", changes: [{ part: "tools", before: "aaa", after: "bbb" }] });
    expect((await turn(claude, { read: 0, startedAt: start + 2 * HOUR, tools: "bbb" })).cache?.cacheBreak?.cause).toBe("idle");
    expect((await turn(claude, { read: 0, startedAt: start, silent: true })).cache).toBeNull();

    expect((await turn(codex, { read: 2_000, startedAt: start })).cache).toMatchObject({ windowSec: 1500, resumed: false });

    // Thread turns are Luka's own, so the meter stays empty.
    const meter = (await (await fetch(`${base}/api/usage/background`)).json()) as { rows: unknown[] };
    expect(meter.rows).toEqual([]);
  });
});
