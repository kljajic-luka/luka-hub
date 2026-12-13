import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCodexRateLimits } from "@luka-ai-hub/core";
import { codexWindow, QuotaKickoff, type WindowCheck } from "../src/quotaKickoff.js";
import { AccountsService } from "../src/accounts.js";
import { HubDatabase } from "../src/db.js";

const min = 60_000;
const hour = 60 * min;
const reset = Date.parse("2026-12-12T13:00:00Z");
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let dir: string;
let db: DatabaseSync;
const scope = "fake:personal:shared";
const reading = (changes: Partial<WindowCheck> = {}): WindowCheck => ({
  scope, observed: Date.now(), reset: null, state: "idle", weekLeft: 0.5, includedOnly: true, ...changes
});
const active = (at: number) => reading({ state: "active", reset: at });
const source = () => ({
  provider: "fake",
  read: vi.fn<() => Promise<WindowCheck | null>>(async () => reading()),
  send: vi.fn(async (_prompt: string) => {}),
  blocked: vi.fn<() => string | null>(() => null)
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(reset - min);
  dir = mkdtempSync(join(tmpdir(), "kickoff-"));
  db = new DatabaseSync(join(dir, "db"));
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function schedule() {
  const provider = source();
  const job = new QuotaKickoff(db, provider);
  job.select(active(reset));
  return { job, provider };
}

describe("one-shot quota checks with a simulated idle-capable subscription", () => {
  it.each(["2026-12-12T13:00:00Z", "2026-12-13T01:00:00Z", "2027-03-28T01:59:00+01:00", "2027-10-31T02:59:00+02:00"])("fires only at +60s across local clock changes %s", async iso => {
    const at = Date.parse(iso);
    vi.setSystemTime(at - min);
    const provider = source();
    const job = new QuotaKickoff(db, provider);
    job.select(active(at));
    job.observe(active(at));
    expect(vi.getTimerCount()).toBe(1);
    await advance(119999);
    expect(provider.read).not.toHaveBeenCalled();
    await advance(1);
    expect(provider.send.mock.calls.map(args => args[0])).toEqual(["Reply only OK"]);
    expect(job.status().result).toBe("Unconfirmed");
    expect(job.status().recovering).toBe(true);
  });

  it("claims once across shared models, two connections and restarts on either side of dispatch", async () => {
    const { job, provider } = schedule();
    job.stop();
    const peer = new DatabaseSync(join(dir, "db"));
    const a = new QuotaKickoff(peer, provider);
    const b = new QuotaKickoff(db, provider);
    provider.send.mockRejectedValueOnce(new Error("timeout"));
    await advance(2 * min);
    a.stop();
    b.stop();
    peer.close();
    const recovered = new QuotaKickoff(db, provider);
    recovered.observe(active(reset));
    await advance(hour);
    expect(recovered.status().result).toBe("Unconfirmed");
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(provider.read.mock.calls.length).toBeGreaterThan(1);
  });

  it("a user turn 30 seconds after reset supersedes the timer", async () => {
    const { job, provider } = schedule();
    await advance(90000);
    job.observe(active(Date.now() + 5 * hour));
    await advance(30000);
    expect(provider.read).not.toHaveBeenCalled();
    expect(job.status().result).toBe("Window already started");
  });

  it("moves a corrected deadline and uses only a confirmed next reset", async () => {
    const { job, provider } = schedule();
    job.observe(active(reset + min));
    await advance(2 * min);
    expect(provider.send).not.toHaveBeenCalled();
    provider.read.mockImplementationOnce(async () => reading()).mockImplementationOnce(async () => active(reset + 5 * hour));
    await advance(min);
    expect(job.status()).toMatchObject({ result: "Confirmed", checkAt: "2026-12-12T18:01:00.000Z" });
  });

  it.each(["disabled", "switched", "paused", "running"])("avoids even a read when %s", async reason => {
    const { job, provider } = schedule();
    if (reason === "disabled") job.select(null);
    else if (reason === "switched") job.observe(reading({ scope: "other" }));
    else provider.blocked.mockReturnValue(reason);
    await advance(24 * hour);
    expect(provider.read).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([null, { observed: reset - hour },
    { includedOnly: false }, { scope: "other" }, { state: "unknown" as const }, { state: "active" as const, reset: reset + 5 * hour }])("fails closed on inconclusive or unsafe eligibility %j", async data => {
    const { provider } = schedule();
    provider.read.mockImplementationOnce(async () => data && reading(data));
    await advance(2 * min);
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("checks a missed reset on wake and skips if another device already started", async () => {
    const { job, provider } = schedule();
    vi.setSystemTime(reset + hour);
    provider.read.mockResolvedValueOnce(active(reset + 4 * hour));
    job.reconcileWake();
    await advance(1);
    expect(job.status().result).toBe("Window already started");
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("reconciles a suspended timer on wake without adding a repeating timer", async () => {
    const { job, provider } = schedule();
    vi.setSystemTime(reset + min);
    job.reconcileWake();
    await advance(1);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(job.status().recovering).toBe(true);
  });

  it("cancels when disabled during preflight", async () => {
    const { job, provider } = schedule();
    provider.read.mockImplementationOnce(async () => {
      job.select(null);
      return reading();
    });
    await advance(2 * min);
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("retries a failed read across restart and resumes the next cycle", async () => {
    const { job, provider } = schedule();
    provider.read.mockResolvedValueOnce(null);
    await advance(2 * min);
    expect(job.status().checkAt).toBe(new Date(reset + 2 * min).toISOString());
    job.stop();
    const restarted = new QuotaKickoff(db, provider);
    const peer = new QuotaKickoff(db, provider);
    provider.read.mockImplementationOnce(async () => reading()).mockImplementationOnce(async () => active(reset + 5 * hour));
    await advance(min);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(restarted.status().result).toBe("Confirmed");
    await advance(5 * hour - min);
    expect(provider.send).toHaveBeenCalledTimes(2);
    peer.stop();
    restarted.stop();
  });

  it("recovers a delayed confirmation without another send", async () => {
    const { job, provider } = schedule();
    await advance(2 * min);
    provider.read.mockImplementationOnce(async () => active(reset + 5 * hour));
    await advance(min);
    expect(job.status()).toMatchObject({ recovering: false, result: "Window confirmed" });
    expect(provider.send).toHaveBeenCalledTimes(1);
  });

  it("uses a read-only recovery for a legacy claim with no session clock", async () => {
    const { job, provider } = schedule();
    job.stop();
    db.prepare("UPDATE quota_kickoff SET reset=NULL, through=?, result='Unconfirmed'").run(reset - hour);
    const restarted = new QuotaKickoff(db, provider);
    await advance(min);
    expect(provider.send).not.toHaveBeenCalled();
    provider.read.mockImplementationOnce(async () => active(reset + 4 * hour));
    await advance(3 * min);
    expect(restarted.status().checkAt).toBe(new Date(reset + 4 * hour + min).toISOString());
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("cancels the retry when disabled and respects a busy account", async () => {
    const { job, provider } = schedule();
    provider.blocked.mockReturnValueOnce("Turn running");
    await advance(2 * min);
    expect(job.status().recovering).toBe(true);
    job.select(null);
    await advance(hour);
    expect(provider.read).not.toHaveBeenCalled();
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("loses authentication safely", async () => {
    const { provider, job } = schedule();
    provider.read.mockRejectedValueOnce(new Error("signed out"));
    await advance(2 * min);
    expect(job.status().result).toBe("No verified account reading");
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("rechecks pause after the async read", async () => {
    const { provider } = schedule();
    provider.blocked.mockReturnValueOnce(null).mockReturnValue("paused");
    await advance(2 * min);
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("simulates three days with user activity, overnight windows, downtime and weekly exhaustion", async () => {
    const { job, provider } = schedule();
    let next = reset;
    let remaining = 0.9;
    const sends: number[] = [];
    provider.read.mockImplementation(async () => next > Date.now() ? active(next) : reading({ weekLeft: remaining }));
    provider.send.mockImplementation(async () => {
      sends.push(Date.now());
      next = Date.now() + 5 * hour;
      remaining -= 0.1;
    });
    await advance(2 * min);
    await advance(5 * hour + 30000);
    next = Date.now() + 5 * hour;
    job.observe(active(next));
    await advance(10 * hour);
    expect(sends.map(at => new Date(at).getUTCHours())).toEqual([13, 23]);
    job.stop();
    await advance(24 * hour);
    const awake = new QuotaKickoff(db, provider);
    await advance(1);
    expect(sends).toHaveLength(3);
    awake.observe(active(next = Date.now() + 5 * hour));
    await advance(6 * hour);
    remaining = 0;
    await advance(36 * hour);
    expect(sends.length).toBeGreaterThan(3);
    expect(awake.status().result).toMatch(/Confirmed/); awake.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

const plus = {
  accountId: "personal", accountType: "chatgpt", planType: "plus", allowed: true, models: { data: [] },
  rateLimits: {
    limitId: "codex", planType: "plus", credits: { hasCredits: false, unlimited: false, balance: "0" },
    primary: { usedPercent: 14, windowDurationMins: 300, resetsAt: reset / 1000 },
    secondary: { usedPercent: 11, windowDurationMins: 10080, resetsAt: reset / 1000 + 86400 }
  }
};

describe("installed Codex protocol", () => {
  it("rejects other buckets, API keys, plans and unverified durations", () => {
    expect(codexWindow({ ...plus, accountType: "apiKey" })).toBeNull();
    expect(codexWindow({ ...plus, planType: "pro" })).toBeNull();
    expect(codexWindow({ ...plus, rateLimits: { ...plus.rateLimits, limitId: "codex_other" } })).toBeNull();
    for (const windowDurationMins of [null, 15, 60, 1440, 10080]) {
      const rateLimits = { ...plus.rateLimits, primary: { ...plus.rateLimits.primary, windowDurationMins } };
      expect(codexWindow({ ...plus, rateLimits })).toBeNull();
      expect(parseCodexRateLimits(rateLimits)?.windows.some(w => w.window === "5h")).toBe(false);
    }
    expect(codexWindow(plus)?.scope).not.toContain("personal");
  });

  it("opt-in performs one quota-only read, never equates zero with idle", async () => {
    const hub = new HubDatabase(":memory:");
    const codexRead = vi.fn(async (_only?: boolean) => plus);
    const accounts = new AccountsService({ stateDir: dir, codexRead });
    accounts.startResetChecks(hub, () => false);
    expect(codexRead).not.toHaveBeenCalled();
    expect((await accounts.snapshot("codex")).resetCheck?.enabled).toBe(false);
    expect((await accounts.setResetCheck(true)).resetCheck?.checkAt).toBe("2026-12-12T13:01:00.000Z");
    codexRead.mockResolvedValue({ ...plus, rateLimits: { ...plus.rateLimits, primary: { ...plus.rateLimits.primary, usedPercent: 0 } } });
    codexRead.mockClear();
    await advance(2 * min);
    expect(codexRead.mock.calls).toEqual([[true]]);
    expect((await accounts.snapshot("codex")).resetCheck?.result).toBe("Checked · no prompt");
    expect(vi.getTimerCount()).toBe(1); // weekly recheck only
    for (const check of accounts.resetChecks) check.stop();
    hub.close();
  });
});

describe("approved subscription kickoffs", () => {
  it.each([0, 0.01, 0.19, 0.38, null])("starts an idle window on enable once at weekly share %s", async weekLeft => {
    const provider = source();
    const job = new QuotaKickoff(db, provider);
    const idle = reading({ weekLeft });
    provider.read.mockResolvedValue(idle);
    job.select(idle);
    await Promise.all([job.startIfIdle(idle), job.startIfIdle(idle)]);
    job.select(null);
    job.select(idle);
    await job.startIfIdle(idle);
    expect(provider.send).toHaveBeenCalledTimes(1);
  });

  it("merges weekly and session resets but never prompts inside an active session", async () => {
    const { job, provider } = schedule();
    job.observe({ ...active(reset), weekly: reset });
    await advance(2 * min);
    expect(provider.send).toHaveBeenCalledTimes(1);
    job.observe({ ...active(reset + 4 * hour), weekly: reset + hour });
    provider.read.mockImplementation(async () => active(reset + 4 * hour));
    await advance(hour);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(job.status().checkAt).toBe(new Date(reset + 4 * hour + min).toISOString());
  });

  it("checks weekly recovery even without a pending session", async () => {
    const { job, provider } = schedule();
    job.select(reading({ weekly: reset }));
    await advance(2 * min);
    expect(provider.send).toHaveBeenCalledTimes(1);
  });

  it("keeps a user start through a restart even if the turn has finished", async () => {
    const { job, provider } = schedule();
    await advance(90000);
    job.activity();
    job.stop();
    const restarted = new QuotaKickoff(db, provider);
    await advance(30000);
    expect(provider.send).not.toHaveBeenCalled();
    expect(restarted.status().result).toBe("User activity");
  });

  it("separates independent subscriptions, and keeps old observation settings read-only", async () => {
    const { provider } = schedule();
    const other = new QuotaKickoff(db, { ...provider, provider: "other" });
    other.select({ ...active(reset), scope: "other:one:pool" }, false);
    await advance(2 * min);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(other.status().automatic).toBe(false);
  });

  it("refuses available credits and API sign-in before Codex opt-in", async () => {
    const hub = new HubDatabase(":memory:");
    for (const login of [{ ...plus, accountType: "apiKey" },
      { ...plus, rateLimits: { ...plus.rateLimits, credits: { hasCredits: true, unlimited: false } } }]) {
      const accounts = new AccountsService({ stateDir: dir, codexRead: async () => plus, quotaLogin: async () => login });
      accounts.startResetChecks(hub, () => false);
      await expect(accounts.setResetCheck(true, "codex", true)).rejects.toThrow(/sign-in/);
    }
    expect(vi.getTimerCount()).toBe(0);
    hub.close();
  });

  it("confirms a rounded zero Codex turn only after its new reset stops moving", async () => {
    const hub = new HubDatabase(":memory:");
    let started = 0;
    const send = vi.fn(async () => { started = Date.now(); return 54; });
    const accounts = new AccountsService({
      stateDir: dir, codexRead: async () => ({ ...plus, planType: "team", accountId: "different" }), codexKickoff: send,
      quotaLogin: async () => Date.now() < reset ? plus : ({
        ...plus, rateLimits: { ...plus.rateLimits, primary: {
          usedPercent: 0, windowDurationMins: 300, resetsAt: ((started || Date.now()) + 5 * hour) / 1000
        } }
      })
    });
    accounts.startResetChecks(hub, () => false);
    await accounts.setResetCheck(true, "codex", true);
    await advance(2 * min + 16000);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await accounts.snapshot("codex")).resetCheck).toMatchObject({
      automatic: true, result: "Confirmed · 54 tokens", checkAt: "2026-12-12T18:02:00.000Z"
    });
    hub.close();
  });
});

it("keeps a small local history across restarts without exposing errors or other accounts", async () => {
  const { provider, job } = schedule();
  provider.read.mockRejectedValue(new Error("raw provider secret"));
  await advance(26 * hour);
  job.stop();
  const restarted = new QuotaKickoff(db, provider);
  expect(restarted.history()).toHaveLength(8);
  const rows = db.prepare("SELECT * FROM quota_kickoff_history").all();
  expect(rows).toHaveLength(32);
  expect(JSON.stringify(rows)).not.toContain("secret");
  expect(JSON.stringify(restarted.history())).not.toContain(scope);
  restarted.select(reading({ scope: "fake:other:shared" }));
  expect(restarted.history()).toEqual([]);
  restarted.stop();
});

it("makes sense of the old failed-check status when a new deadline is already on disk", () => {
  const { job } = schedule();
  db.prepare("UPDATE quota_kickoff SET through=?, result='No verified account reading'").run(reset - 5 * hour);
  expect(job.status().result).toBe("Window active · earlier check failed");
  expect(job.history()).toEqual([]);
});
