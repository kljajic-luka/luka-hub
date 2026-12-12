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
  sendIncludedOnly: vi.fn(async (_prompt: string) => {}),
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
    expect(provider.sendIncludedOnly.mock.calls.map(args => args[0])).toEqual(["Reply only OK"]);
    expect(job.status().result).toBe("Unconfirmed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("claims once across shared models, two connections and restarts on either side of dispatch", async () => {
    const { job, provider } = schedule();
    job.stop();
    const peer = new DatabaseSync(join(dir, "db"));
    const a = new QuotaKickoff(peer, provider);
    const b = new QuotaKickoff(db, provider);
    provider.sendIncludedOnly.mockRejectedValueOnce(new Error("timeout"));
    await advance(2 * min);
    a.stop();
    b.stop();
    peer.close();
    const recovered = new QuotaKickoff(db, provider);
    recovered.observe(active(reset));
    await advance(hour);
    expect(recovered.status().result).toBe("Unconfirmed");
    expect(provider.sendIncludedOnly).toHaveBeenCalledTimes(1);
    expect(provider.read).toHaveBeenCalledTimes(1);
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
    expect(provider.sendIncludedOnly).not.toHaveBeenCalled();
    provider.read.mockImplementationOnce(async () => reading()).mockImplementationOnce(async () => active(reset + 5 * hour));
    await advance(min);
    expect(job.status()).toMatchObject({ result: "Confirmed", checkAt: "2026-12-12T18:01:00.000Z" });
  });

  it.each(["disabled", "switched", "paused", "running", "sleep"])("avoids even a read when %s", async reason => {
    const { job, provider } = schedule();
    if (reason === "disabled") job.select(null);
    else if (reason === "switched") job.observe(reading({ scope: "other" }));
    else if (reason === "sleep") vi.setSystemTime(reset + 24 * hour);
    else provider.blocked.mockReturnValue(reason);
    await advance(24 * hour);
    expect(provider.read).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([null, { observed: reset - hour }, { weekLeft: 0 }, { weekLeft: null }, { weekLeft: 0.19 },
    { includedOnly: false }, { scope: "other" }, { state: "unknown" as const }, { state: "active" as const, reset: reset + 5 * hour }])("fails closed on inconclusive or unsafe eligibility %j", async data => {
    const { provider } = schedule();
    provider.read.mockImplementationOnce(async () => data && reading(data));
    await advance(2 * min);
    expect(provider.sendIncludedOnly).not.toHaveBeenCalled();
  });

  it("reconciles a suspended timer on wake without adding a repeating timer", async () => {
    const { job, provider } = schedule();
    vi.setSystemTime(reset + min);
    job.reconcileWake();
    await advance(1);
    expect(provider.sendIncludedOnly).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels when disabled during preflight", async () => {
    const { job, provider } = schedule();
    provider.read.mockImplementationOnce(async () => {
      job.select(null);
      return reading();
    });
    await advance(2 * min);
    expect(provider.sendIncludedOnly).not.toHaveBeenCalled();
  });

  it("loses authentication safely", async () => {
    const { provider, job } = schedule();
    provider.read.mockRejectedValueOnce(new Error("signed out"));
    await advance(2 * min);
    expect(job.status().result).toBe("No verified account reading");
    expect(provider.sendIncludedOnly).not.toHaveBeenCalled();
  });

  it("rechecks pause after the async read", async () => {
    const { provider } = schedule();
    provider.blocked.mockReturnValueOnce(null).mockReturnValue("paused");
    await advance(2 * min);
    expect(provider.sendIncludedOnly).not.toHaveBeenCalled();
  });

  it("simulates three days with user activity, overnight windows, downtime and weekly exhaustion", async () => {
    const { job, provider } = schedule();
    let next = reset;
    let remaining = 0.9;
    const sends: number[] = [];
    provider.read.mockImplementation(async () => next > Date.now() ? active(next) : reading({ weekLeft: remaining }));
    provider.sendIncludedOnly.mockImplementation(async () => {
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
    expect(sends).toHaveLength(2);
    awake.observe(active(next = Date.now() + 5 * hour));
    await advance(6 * hour);
    remaining = 0;
    await advance(36 * hour);
    expect(sends).toHaveLength(3);
    expect(awake.status().result).toMatch(/Weekly/);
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

describe("simulated subscription kickoffs", () => {
  it("merges weekly and session resets but never prompts inside an active session", async () => {
    const { job, provider } = schedule();
    job.observe({ ...active(reset), weekly: reset });
    await advance(2 * min);
    expect(provider.sendIncludedOnly).toHaveBeenCalledTimes(1);
    job.observe({ ...active(reset + 4 * hour), weekly: reset + hour });
    provider.read.mockImplementation(async () => active(reset + 4 * hour));
    await advance(hour);
    expect(provider.sendIncludedOnly).toHaveBeenCalledTimes(1);
    expect(job.status().checkAt).toBe(new Date(reset + 4 * hour + min).toISOString());
  });

  it("checks weekly recovery even without a pending session", async () => {
    const { job, provider } = schedule();
    job.select(reading({ weekly: reset }));
    await advance(2 * min);
    expect(provider.sendIncludedOnly).toHaveBeenCalledTimes(1);
  });

  it("keeps a user start through a restart even if the turn has finished", async () => {
    const { job, provider } = schedule();
    await advance(90000);
    job.activity();
    job.stop();
    const restarted = new QuotaKickoff(db, provider);
    await advance(30000);
    expect(provider.sendIncludedOnly).not.toHaveBeenCalled();
    expect(restarted.status().result).toBe("User activity");
  });

  it("separates independent subscriptions, and keeps old observation settings read-only", async () => {
    const { provider } = schedule();
    const other = new QuotaKickoff(db, { ...provider, provider: "other" });
    other.select({ ...active(reset), scope: "other:one:pool" }, false);
    await advance(2 * min);
    expect(provider.sendIncludedOnly).toHaveBeenCalledTimes(1);
    expect(other.status().automatic).toBe(false);
  });

  it.each(["claude", "antigravity", "codex"])("downgrades legacy %s opt-ins on restart and ignores restored dispatch flags", async provider => {
    const account = provider + ":personal:shared";
    const old = new QuotaKickoff(db, { ...source(), provider });
    const saved = { ...active(reset), scope: account, weekly: reset + hour };
    old.select(saved);
    expect(old.status().automatic).toBe(true);
    old.stop();
    const legacy = {
      provider, blocked: () => null, send: vi.fn(),
      read: vi.fn(async () => reading({ scope: account, weekly: reset + hour }))
    };
    const job = new QuotaKickoff(db, legacy);
    expect(db.prepare("SELECT enabled FROM quota_kickoff").get()).toEqual({ enabled: 1 });
    expect(job.status()).toMatchObject({ enabled: true, automatic: false });
    expect(() => job.select(saved, true)).toThrow("$0");
    await advance(2 * min);
    expect(job.status().result).toBe("Checked · no prompt");
    db.exec("UPDATE quota_kickoff SET enabled=2");
    job.observe(reading({ scope: account, weekly: reset + hour - min }));
    await advance(hour);
    expect(legacy.read).toHaveBeenCalledTimes(2);
    expect(legacy.send).not.toHaveBeenCalled();
    expect(job.status().automatic).toBe(false);
  });

  it("never authorizes Codex from a plan name, ordinary usage or credit balance", () => {
    for (const planType of ["team", "expired", "free", "plus", null]) {
      for (const credits of [undefined, plus.rateLimits.credits, { hasCredits: true, unlimited: false }]) {
        const value = codexWindow({ ...plus, planType, rateLimits: { ...plus.rateLimits, credits } });
        expect(value?.includedOnly).not.toBe(true);
      }
    }
  });
});
