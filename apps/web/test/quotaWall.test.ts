import { describe, expect, it } from "vitest";
import type { AccountSnapshot } from "../src/types.ts";
import { capacityBanner, type CapacityOption, type CapacityTrigger } from "../src/utils/capacity.ts";
import { isQuotaWall, wallCard, wallTarget, wallTargetFor, type QuotaWallView, type WallTarget } from "../src/utils/quotaWall.ts";
import { classifyRunError } from "../src/utils/runErrors.ts";

// Local time, so the clock in a sentence reads the same wherever the test runs.
const NOW = new Date(2026, 11, 12, 13, 0, 0).getTime();
const at = (h: number, m: number, day = 12) => new Date(2026, 11, day, h, m, 0).getTime();
const later = new Date(at(18, 0)).toISOString();

function account(agent: AccountSnapshot["agent"], used5h: number | null, usedWeek: number | null = null): AccountSnapshot {
  const windows = [
    ...(used5h === null ? [] : [{ window: "5h" as const, usedFraction: used5h, resetsAt: later }]),
    ...(usedWeek === null ? [] : [{ window: "week" as const, usedFraction: usedWeek, resetsAt: later }])
  ];
  return {
    agent,
    displayName: agent,
    quota: { source: "live", observedAt: null, groups: windows.length ? [{ name: "main", windows }] : [], activeGroup: windows.length ? "main" : null },
    models: [],
    selection: { model: "m", effort: null },
    cliDefault: null
  };
}

const view = (over: Partial<QuotaWallView> = {}): QuotaWallView => ({
  agent: "claude",
  window: "5h",
  resetAt: new Date(at(15, 45)).toISOString(),
  confirmed: true,
  passed: false,
  waitNote: null,
  wait: null,
  prompts: { claude: "again on claude", codex: "carry on, codex", antigravity: "carry on, agy" },
  ...over
});
const codex: WallTarget = { agent: "codex", name: "Codex", left: 0.42 };
const card = (over: Partial<Parameters<typeof wallCard>[0]> = {}) =>
  wallCard({ agent: "claude", isLast: true, load: "ready", view: view(), target: codex, now: NOW, ...over });
const ids = (c: ReturnType<typeof wallCard>) => c.actions.map((a) => `${a.id}${a.primary ? "*" : ""}`);

describe("the best engine to carry a stopped request on", () => {
  const all = () => true;

  it("is the one with the most room on its tighter window", () => {
    const accounts = [account("claude", 1), account("codex", 0.2, 0.7), account("antigravity", 0.5)];
    expect(wallTarget({ from: "claude", accounts, isAvailable: all, now: NOW })).toEqual({ agent: "antigravity", name: "Antigravity", left: 0.5 });
    expect(wallTarget({ from: "antigravity", accounts: [account("claude", 0.4), account("codex", 0.2)], isAvailable: all, now: NOW })?.agent).toBe("codex");
  });

  it("never offers a used-up engine, the engine that stopped or one that is not installed", () => {
    const accounts = [account("claude", 1), account("codex", 0.99), account("antigravity", 0.3, 1)];
    expect(wallTarget({ from: "claude", accounts, isAvailable: all, now: NOW })).toBeNull();
    expect(wallTarget({ from: "claude", accounts: [account("codex", 0.1)], isAvailable: (id) => id !== "codex", now: NOW })?.agent).toBe("antigravity");
  });

  it("ranks an engine with no reading after one that shows room", () => {
    const accounts = [account("claude", 1), account("codex", null), account("antigravity", 0.9)];
    expect(wallTarget({ from: "claude", accounts, isAvailable: all, now: NOW })).toMatchObject({ agent: "antigravity" });
    expect(wallTarget({ from: "claude", accounts: null, isAvailable: all, now: NOW })).toEqual({ agent: "codex", name: "Codex", left: null });
  });
});

describe("the out-of-usage card", () => {
  it("states the engine, the reset and the best target, with two actions", () => {
    const c = card();
    expect(c.headline).toBe("Claude is out of usage");
    expect(c.lines).toEqual(["Its 5-hour limit resets at 15:45.", "Codex has the most room, 42% left."]);
    expect(c.actions).toEqual([
      { id: "continue", label: "Continue on Codex", primary: true, agent: "codex", prompt: "carry on, codex" },
      { id: "wait", label: "Wait for reset", primary: false }
    ]);
    expect(c.recheckAt).toBe(at(15, 45) + 2_000);
  });

  it("marks a stale time as unconfirmed and names the day of a later reset", () => {
    expect(card({ view: view({ confirmed: false, waitNote: "The provider has not confirmed when this limit resets, so the hub cannot wait for it." }) }).lines).toEqual([
      "Its 5-hour limit should reset at 15:45 (unconfirmed).",
      "Codex has the most room, 42% left.",
      "The provider has not confirmed when this limit resets, so the hub cannot wait for it."
    ]);
    const week = card({ view: view({ window: "week", resetAt: new Date(at(9, 0, 15)).toISOString() }) });
    expect(week.lines[0]).toMatch(/^Its weekly limit resets \S+ at 09:00\.$/);
  });

  it("offers no wait when nothing says when the limit resets, and says so once", () => {
    const c = card({ view: view({ resetAt: null, confirmed: false, waitNote: "The provider has not confirmed when this limit resets, so the hub cannot wait for it." }) });
    expect(c.lines).toEqual(["The provider has not said when its 5-hour limit resets.", "Codex has the most room, 42% left."]);
    expect(ids(c)).toEqual(["continue*"]);
    expect(c.recheckAt).toBeNull();
  });

  it("makes Wait the main action when no other engine has room", () => {
    const c = card({ target: null });
    expect(c.lines[1]).toBe("No other engine has room right now.");
    expect(ids(c)).toEqual(["wait*"]);
    expect(card({ target: { agent: "codex", name: "Codex", left: null } }).lines[1]).toBe("Codex can carry on; the hub has no usage reading for it.");
  });

  it("offers the same engine again once the limit has reset", () => {
    const c = card({ view: view({ passed: true, waitNote: "This limit has already reset." }) });
    expect(c.lines).toEqual(["Its 5-hour limit has reset."]);
    expect(c.actions[0]).toEqual({ id: "retry", label: "Try again on Claude", primary: true, agent: "claude", prompt: "again on claude" });
    expect(ids(c)).toEqual(["retry*", "continue"]);
    // The page's own clock passing the reset counts too, before the hub is asked again.
    expect(ids(card({ now: at(15, 46) }))).toEqual(["retry*", "continue"]);
  });

  it("shows a waiting request with when it is sent and a way to cancel", () => {
    const c = card({ view: view({ wait: { id: "j1", state: "waiting", dueAt: at(15, 46), result: null } }) });
    expect(c.lines).toEqual([
      "The hub sends this request to Claude at 15:46, one minute after the reset.",
      "A new message in this thread cancels it."
    ]);
    expect(ids(c)).toEqual(["cancel_wait", "continue"]);
    expect(c.recheckAt).toBe(at(15, 46) + 2_000);
    // Past its time and still waiting: the page keeps asking, a few seconds apart.
    expect(card({ now: at(15, 50), view: view({ wait: { id: "j1", state: "waiting", dueAt: at(15, 46), result: null } }) }).recheckAt).toBe(at(15, 50) + 2_000);
  });

  it("has a state for every way a waiting request ends, and never offers to replay one", () => {
    const ended = (state: NonNullable<QuotaWallView["wait"]>["state"], result: string | null, isLast = true) =>
      card({ isLast, view: view({ passed: true, wait: { id: "j1", state, dueAt: at(15, 46), result } }) });
    expect(ended("running", null)).toMatchObject({ lines: ["The hub is sending this request to Claude now."], actions: [] });
    expect(ended("done", "Sent to Claude at 15:46.", false)).toMatchObject({ lines: ["Sent to Claude at 15:46."], actions: [], recheckAt: null });
    const missed = ended("missed", null);
    expect(missed.lines).toEqual(["The hub or this Mac was off at the reset, so the request was not sent. The hub never sends it late."]);
    expect(ids(missed)).toEqual(["retry*", "continue"]);
    const unknown = ended("unknown", null);
    expect(unknown.lines[0]).toMatch(/^The hub stopped while it was sending this request\. Check the thread/);
    expect(ids(unknown)).toEqual(["retry", "continue"]);
    const failed = ended("failed", "The thread was busy at the reset, so this was not sent.");
    expect(failed.lines).toEqual(["The thread was busy at the reset, so this was not sent."]);
    expect(ids(failed)).toEqual(["retry*", "continue"]);
    expect(ended("failed", "The thread moved on before the reset, so this was not sent.", false).actions).toEqual([]);
    // A cancelled wait is the plain card again.
    expect(ids(card({ view: view({ wait: { id: "j1", state: "cancelled", dueAt: at(15, 46), result: null } }) }))).toEqual(["continue*", "wait"]);
    for (const state of ["waiting", "running", "done", "failed", "missed", "unknown"] as const) {
      expect(ended(state, null).actions.length).toBeLessThanOrEqual(3);
    }
  });

  it("offers nothing on a turn the thread has moved past, or with no request to send", () => {
    expect(card({ isLast: false, view: null })).toMatchObject({ lines: ["The thread has moved on."], actions: [] });
    expect(card({ isLast: false })).toMatchObject({ lines: ["The thread has moved on."], actions: [] });
    expect(card({ view: view({ prompts: {} }) })).toMatchObject({ actions: [], lines: ["Its 5-hour limit resets at 15:45.", "The hub found no request to send again."] });
  });

  it("stays quiet while loading, says so after 300 ms, and offers one way back when the hub is away", () => {
    expect(card({ view: null, load: "loading" })).toMatchObject({ headline: "Claude is out of usage", lines: [], actions: [] });
    expect(card({ view: null, load: "slow" }).lines).toEqual(["Checking when the limit resets."]);
    const failed = card({ view: null, load: "failed" });
    expect(failed.lines).toEqual(["The hub did not answer, so the reset time is not known."]);
    expect(ids(failed)).toEqual(["reload*"]);
  });

  it("is used for a turn that ended on a subscription limit of one of the engines", () => {
    for (const text of [
      "You've hit your session limit · resets 3:45pm",
      "You've hit your weekly limit · resets Dec 15 at 9am",
      "You've hit your Opus limit · resets 3:45pm",
      "Individual quota reached. Resets in 145h55m7s"
    ]) {
      expect(isQuotaWall(classifyRunError(text, { agent: "claude" }).kind, "claude")).toBe(true);
    }
    expect(isQuotaWall(classifyRunError("x", { agent: "codex", usage: { code: "quota_exceeded" } as never }).kind, "codex")).toBe(true);
    expect(isQuotaWall(classifyRunError("429 too many requests", { agent: "claude" }).kind, "claude")).toBe(false);
    expect(isQuotaWall("quota", "grok")).toBe(false);
    expect(isQuotaWall("quota", null)).toBe(false);
  });
});

describe("the strip above the composer", () => {
  const trigger = (reason: CapacityTrigger["reason"]): CapacityTrigger =>
    ({ reason, agent: "claude", groupName: null, accountLabel: null, remaining: 0.1, dismissKey: "k" });
  const option = (kind: CapacityOption["kind"], id: string): CapacityOption =>
    ({ id, kind, label: id, detail: "", targetAgent: "antigravity", remaining: 0.5 });

  it("names the engine that has room instead of saying nothing has", () => {
    expect(capacityBanner(trigger("low"), [], { name: "Codex", left: 0.42 })).toEqual({ show: true, options: [], note: "Codex has room, 42% left." });
    expect(capacityBanner(trigger("low"), [], { name: "Codex", left: null }).note).toBe("Codex is available; the hub has no usage reading for it.");
    expect(capacityBanner(trigger("low"), [], null).note).toBe("No engine has room right now.");
    expect(capacityBanner(trigger("low"), [option("cross_agent", "a")], null)).toMatchObject({ show: true, note: "Keep working in this thread:" });
  });

  it("leaves the other engines to the card after a turn that stopped on a limit", () => {
    const options = [{ ...option("cross_agent", "agent"), recommended: true }, option("pool_hop", "pool"), option("account_switch", "acct")];
    const strip = capacityBanner(trigger("rate_limited"), options, { name: "Codex", left: 0.42 });
    expect(strip.options.map((o) => [o.id, o.recommended])).toEqual([["pool", true], ["acct", false]]);
    expect(capacityBanner(trigger("rate_limited"), [option("cross_agent", "agent")], null).show).toBe(false);
    expect(capacityBanner(trigger("rate_limited"), [], null).show).toBe(false);
  });
});

describe("wallTargetFor", () => {
  it("offers only engines the hub calls available, and none before it has answered", () => {
    const accounts = [account("claude", 0.9), account("codex", 0.2), account("antigravity", 0.1)];
    const agents = [{ id: "codex", available: true }, { id: "antigravity", available: false }];
    expect(wallTargetFor(accounts, agents)("claude")?.agent).toBe("codex");
    expect(wallTargetFor(accounts, undefined)("claude")).toBeNull();
  });
});
