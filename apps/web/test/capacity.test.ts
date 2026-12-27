import { describe, expect, it } from "vitest";
import type { AccountSnapshot, AgyAccountInfo, ThreadMessage } from "../src/types.ts";
import {
  capacityTrigger,
  loadDismissedCapacityKeys,
  rankCapacityOptions,
  saveDismissedCapacityKeys,
  windowRemaining
} from "../src/utils/capacity.ts";

const NOW = Date.parse("2026-12-06T12:00:00Z");
const LATER = "2026-12-06T16:00:00Z";
const WEEK = "2026-12-12T00:00:00Z";

function agy(opts: {
  geminiUsed: number;
  claudePoolUsed: number;
  claudePoolWeekUsed?: number;
  active?: string;
  accounts?: AgyAccountInfo[];
}): AccountSnapshot {
  return {
    agent: "antigravity",
    displayName: "Antigravity",
    quota: {
      source: "live",
      observedAt: "2026-12-06T11:59:00Z",
      groups: [
        {
          name: "Gemini Models",
          windows: [
            { window: "5h", usedFraction: opts.geminiUsed, resetsAt: LATER },
            { window: "week", usedFraction: 0.4, resetsAt: WEEK }
          ]
        },
        {
          name: "Claude and GPT models",
          windows: [
            { window: "5h", usedFraction: opts.claudePoolUsed, resetsAt: LATER },
            { window: "week", usedFraction: opts.claudePoolWeekUsed ?? 0.2, resetsAt: WEEK }
          ]
        }
      ],
      activeGroup: opts.active ?? "Gemini Models"
    },
    models: [
      { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "high"], defaultEffort: "high", quotaGroup: "Gemini Models" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", efforts: ["medium"], defaultEffort: "medium", quotaGroup: "Claude and GPT models" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", efforts: ["medium"], defaultEffort: "medium", quotaGroup: "Claude and GPT models" }
    ],
    selection: { model: "gemini-4-neon", effort: "high" },
    cliDefault: null,
    ...(opts.accounts
      ? { agyAccounts: opts.accounts, activeAccount: opts.accounts.find((a) => a.active)?.slot ?? null }
      : {})
  };
}

/** One Google account row (ADR 0013) with its own Gemini and Claude & GPT 5h readings. */
function acct(
  slot: number,
  opts: { geminiUsed: number; claudePoolUsed: number; active?: boolean; signedIn?: boolean; email?: string }
): AgyAccountInfo {
  const signedIn = opts.signedIn ?? true;
  return {
    slot,
    label: `A${slot}`,
    email: opts.email ?? `luka.${slot}@gmail.com`,
    signedIn,
    active: opts.active ?? false,
    quota: {
      source: signedIn ? "live" : "none",
      observedAt: signedIn ? "2026-12-06T11:59:00Z" : null,
      groups: signedIn
        ? [
            { name: "Gemini Models", windows: [{ window: "5h", usedFraction: opts.geminiUsed, resetsAt: LATER }] },
            { name: "Claude and GPT models", windows: [{ window: "5h", usedFraction: opts.claudePoolUsed, resetsAt: LATER }] }
          ]
        : [],
      activeGroup: signedIn ? "Gemini Models" : null
    }
  };
}

function claude(used: number | null): AccountSnapshot {
  return {
    agent: "claude",
    displayName: "Claude Code",
    quota: {
      source: used === null ? "none" : "last_run",
      observedAt: used === null ? null : "2026-12-06T11:00:00Z",
      groups:
        used === null
          ? []
          : [{ name: "Claude subscription", windows: [{ window: "5h", usedFraction: used, resetsAt: LATER }] }],
      activeGroup: used === null ? null : "Claude subscription"
    },
    models: [{ id: "opus", label: "Opus 5.5", efforts: ["medium"], defaultEffort: "medium" }],
    selection: { model: "opus", effort: "medium" },
    cliDefault: null
  };
}

function msg(partial: Partial<ThreadMessage>): ThreadMessage {
  return {
    id: "m1",
    threadId: "t1",
    role: "assistant",
    agent: "antigravity",
    content: "",
    createdAt: "2026-12-06T11:58:00Z",
    metadata: null,
    ...partial
  } as ThreadMessage;
}

describe("capacity trigger", () => {
  it("fires at <= 15% left on the active pool's 5h window, not above", () => {
    expect(capacityTrigger({ accounts: [agy({ geminiUsed: 0.84, claudePoolUsed: 0 })], selectedAgent: "antigravity", now: NOW })).toBeNull();
    const t = capacityTrigger({ accounts: [agy({ geminiUsed: 0.85, claudePoolUsed: 0 })], selectedAgent: "antigravity", now: NOW });
    expect(t?.reason).toBe("low");
    expect(t?.groupName).toBe("Gemini Models");
    expect(t?.remaining).toBeCloseTo(0.15);
    // Dismissal is scoped to this quota window.
    expect(t?.dismissKey).toBe(`low:antigravity:Gemini Models:${LATER}`);
    expect(t?.accountLabel).toBeNull();
  });

  it("names the active Google account and scopes the dismissal to it", () => {
    const snap = agy({
      geminiUsed: 0.9,
      claudePoolUsed: 0,
      accounts: [acct(1, { geminiUsed: 0.2, claudePoolUsed: 0 }), acct(2, { geminiUsed: 0.9, claudePoolUsed: 0, active: true })]
    });
    const t = capacityTrigger({ accounts: [snap], selectedAgent: "antigravity", now: NOW });
    expect(t?.accountLabel).toBe("A2");
    expect(t?.dismissKey).toBe(`low:antigravity:A2:Gemini Models:${LATER}`);
  });

  it("treats a window that rolled over since the reading as full", () => {
    expect(windowRemaining({ window: "5h", usedFraction: 0.99, resetsAt: "2026-12-06T10:00:00Z" }, NOW)).toBe(1);
    const snap = agy({ geminiUsed: 0.99, claudePoolUsed: 0 });
    snap.quota.groups[0].windows[0].resetsAt = "2026-12-06T10:00:00Z";
    expect(capacityTrigger({ accounts: [snap], selectedAgent: "antigravity", now: NOW })).toBeNull();
  });

  it("fires immediately when the latest turn on this agent hit a quota limit", () => {
    const accounts = [agy({ geminiUsed: 0.2, claudePoolUsed: 0 })];
    const rl = msg({ id: "m9", metadata: { usage: { status: "rate_limited", code: "quota_exceeded", label: "Quota exceeded" } } });
    const t = capacityTrigger({ accounts, selectedAgent: "antigravity", threadId: "t1", messages: [rl], now: NOW });
    expect(t?.reason).toBe("rate_limited");
    expect(t?.dismissKey).toBe("rl:t1:m9");
    // A later successful turn clears it; another agent's error does not count.
    expect(capacityTrigger({ accounts, selectedAgent: "antigravity", messages: [rl, msg({ id: "m10" })], now: NOW })).toBeNull();
    expect(capacityTrigger({ accounts, selectedAgent: "antigravity", messages: [{ ...rl, agent: "claude" }], now: NOW })).toBeNull();
  });

  it("never fires for Grok", () => {
    expect(capacityTrigger({ accounts: [], selectedAgent: "grok", now: NOW })).toBeNull();
  });
});

describe("capacity option ranking", () => {
  it("recommends the unused agy pool first (same session), then Claude Code", () => {
    const options = rankCapacityOptions({
      accounts: [claude(0.3), agy({ geminiUsed: 0.9, claudePoolUsed: 0.1 })],
      selectedAgent: "antigravity",
      hasThread: true,
      now: NOW
    });
    expect(options.map((o) => o.kind)).toEqual(["pool_hop", "cross_agent"]);
    const [hop, handoff] = options;
    expect(hop.recommended).toBe(true);
    expect(hop.label).toBe("Switch to Claude Opus 5.5");
    expect(hop.detail).toContain("90% 5h left");
    expect(hop).toMatchObject({ targetAgent: "antigravity", model: "claude-opus-5-5", effort: "medium" });
    expect(handoff).toMatchObject({ label: "Hand off to Claude Code", targetAgent: "claude" });
    expect(handoff.recommended).toBeUndefined();
  });

  it("ranks a roomier Claude Code above a nearly-full agy pool", () => {
    const options = rankCapacityOptions({
      accounts: [claude(0.05), agy({ geminiUsed: 0.95, claudePoolUsed: 0.7 })],
      selectedAgent: "antigravity",
      hasThread: true,
      now: NOW
    });
    expect(options[0]).toMatchObject({ kind: "cross_agent", recommended: true });
    expect(options[1].kind).toBe("pool_hop");
  });

  it("only offers pools with real capacity: >25% 5h left and some weekly room", () => {
    const tight = rankCapacityOptions({
      accounts: [agy({ geminiUsed: 0.9, claudePoolUsed: 0.76 })],
      selectedAgent: "antigravity",
      hasThread: false,
      now: NOW
    });
    expect(tight.some((o) => o.kind === "pool_hop")).toBe(false);
    const weekGone = rankCapacityOptions({
      accounts: [agy({ geminiUsed: 0.9, claudePoolUsed: 0.1, claudePoolWeekUsed: 0.95 })],
      selectedAgent: "antigravity",
      hasThread: false,
      now: NOW
    });
    expect(weekGone.some((o) => o.kind === "pool_hop")).toBe(false);
  });

  it("needs a thread and an available, non-exhausted agent for a handoff", () => {
    const base = { selectedAgent: "antigravity", now: NOW } as const;
    const accounts = [claude(0.2), agy({ geminiUsed: 0.9, claudePoolUsed: 0.9 })];
    expect(rankCapacityOptions({ ...base, accounts, hasThread: false }).some((o) => o.kind === "cross_agent")).toBe(false);
    expect(
      rankCapacityOptions({ ...base, accounts, hasThread: true, isAgentAvailable: () => false }).some((o) => o.kind === "cross_agent")
    ).toBe(false);
    const exhausted = [claude(0.9), agy({ geminiUsed: 0.9, claudePoolUsed: 0.9 })];
    expect(rankCapacityOptions({ ...base, accounts: exhausted, hasThread: true }).some((o) => o.kind === "cross_agent")).toBe(false);
    // No Claude reading yet still offers the handoff, said plainly.
    const unknown = rankCapacityOptions({ ...base, accounts: [claude(null), agy({ geminiUsed: 0.9, claudePoolUsed: 0.9 })], hasThread: true });
    expect(unknown.find((o) => o.kind === "cross_agent")?.detail).toContain("no recent usage reading");
  });

  it("hands off from Claude to the agy pool with the most room, picking a model there", () => {
    const options = rankCapacityOptions({
      accounts: [claude(0.9), agy({ geminiUsed: 0.95, claudePoolUsed: 0.2 })],
      selectedAgent: "claude",
      hasThread: true,
      now: NOW
    });
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({
      kind: "cross_agent",
      label: "Hand off to Antigravity",
      targetAgent: "antigravity",
      model: "claude-opus-5-5",
      recommended: true
    });
    expect(options[0].detail).toContain("Claude & GPT");
  });

  it("never offers paid overflow; on agy's Claude pool it hops back to Gemini", () => {
    const options = rankCapacityOptions({
      accounts: [agy({ geminiUsed: 0.1, claudePoolUsed: 0.9, active: "Claude and GPT models" })],
      selectedAgent: "antigravity",
      hasThread: false,
      now: NOW
    });
    expect(options.map((o) => o.kind)).toEqual(["pool_hop"]);
    expect(options[0]).toMatchObject({ model: "gemini-4-neon", effort: "high" });
  });
});

describe("capacity ranking across Google accounts (ADR 0013)", () => {
  it("offers another signed-in account on the same pool, keeping the model, ranked by room left", () => {
    const options = rankCapacityOptions({
      accounts: [
        claude(0.5),
        agy({
          geminiUsed: 0.9,
          claudePoolUsed: 0.6,
          accounts: [
            acct(1, { geminiUsed: 0.9, claudePoolUsed: 0.6, active: true }),
            acct(2, { geminiUsed: 0.05, claudePoolUsed: 0.5, email: "second@example.com" }),
            acct(3, { geminiUsed: 0, claudePoolUsed: 0, signedIn: false })
          ]
        })
      ],
      selectedAgent: "antigravity",
      hasThread: true,
      now: NOW
    });
    expect(options.map((o) => o.id)).toEqual(["account:2", "agent:claude", "pool:Claude and GPT models"]);
    expect(options[0]).toMatchObject({ kind: "account_switch", label: "Switch to A2", account: 2, recommended: true });
    expect(options[0].model).toBeUndefined();
    expect(options[0].detail).toBe("second@example.com · Gemini 95% 5h left · tries same conversation");
    // Signed-out and active accounts are never offered.
    expect(options.some((o) => o.account === 3 || o.account === 1)).toBe(false);
  });

  it("moves to another account's other pool with a model there when only that pool has room", () => {
    const options = rankCapacityOptions({
      accounts: [
        agy({
          geminiUsed: 0.95,
          claudePoolUsed: 0.95,
          accounts: [
            acct(1, { geminiUsed: 0.95, claudePoolUsed: 0.95, active: true }),
            acct(2, { geminiUsed: 0.9, claudePoolUsed: 0.3 })
          ]
        })
      ],
      selectedAgent: "antigravity",
      hasThread: false,
      now: NOW
    });
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({
      kind: "account_switch",
      label: "Switch to A2 · Claude Opus 5.5",
      account: 2,
      model: "claude-opus-5-5",
      effort: "medium"
    });
  });

  it("breaks ties toward keeping the conversation: pool hop, then account switch, then handoff", () => {
    const options = rankCapacityOptions({
      accounts: [
        claude(0.2),
        agy({
          geminiUsed: 0.9,
          claudePoolUsed: 0.2,
          accounts: [acct(1, { geminiUsed: 0.9, claudePoolUsed: 0.2, active: true }), acct(2, { geminiUsed: 0.2, claudePoolUsed: 0.9 })]
        })
      ],
      selectedAgent: "antigravity",
      hasThread: true,
      now: NOW
    });
    expect(options.map((o) => o.kind)).toEqual(["pool_hop", "account_switch", "cross_agent"]);
  });

  it("hands off from Claude to the agy account with the most room", () => {
    const options = rankCapacityOptions({
      accounts: [
        claude(0.95),
        agy({
          geminiUsed: 0.9,
          claudePoolUsed: 0.9,
          accounts: [
            acct(1, { geminiUsed: 0.9, claudePoolUsed: 0.9, active: true }),
            acct(3, { geminiUsed: 0.1, claudePoolUsed: 0.5 })
          ]
        })
      ],
      selectedAgent: "claude",
      hasThread: true,
      now: NOW
    });
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({
      kind: "cross_agent",
      label: "Hand off to Antigravity · A3",
      targetAgent: "antigravity",
      account: 3,
      remaining: 0.9
    });
    // Same pool as the current pick: no model change needed.
    expect(options[0].model).toBeUndefined();
  });
});

describe("capacity dismissals", () => {
  it("round-trips through storage and tolerates junk", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v)
    };
    saveDismissedCapacityKeys(["low:antigravity:Gemini Models:x"], storage);
    expect(loadDismissedCapacityKeys(storage)).toEqual(["low:antigravity:Gemini Models:x"]);
    store.set("luka-hub.capacityDismissed", "{not json");
    expect(loadDismissedCapacityKeys(storage)).toEqual([]);
    expect(loadDismissedCapacityKeys(null)).toEqual([]);
  });
});
