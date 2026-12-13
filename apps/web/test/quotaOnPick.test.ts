import { describe, expect, it } from "vitest";
import type { AccountSnapshot } from "../src/types.ts";
import * as capacity from "../src/utils/capacity.ts";

/**
 * F1: picking Antigravity or Claude Code in the composer must refresh that agent's usage
 * numbers by itself, so the strip never shows the other agent's stale reading. The policy is
 * a pure function, `quotaRefreshOnPick`, read off the module namespace so a missing function
 * is an assertion failure (the red state), not an import error.
 */
type Plan = "live" | "reload" | "none";
type Policy = (opts: { agent: string; snapshot: AccountSnapshot | undefined; busy?: boolean; now?: number }) => Plan;
const policy = (capacity as unknown as { quotaRefreshOnPick?: Policy }).quotaRefreshOnPick;

const NOW = Date.parse("2026-12-11T12:00:00Z");

function snap(
  agent: "claude" | "antigravity",
  opts: { observedAgoMin: number | null; probe?: boolean; error?: string; readOnly?: boolean }
): AccountSnapshot {
  return {
    agent,
    displayName: agent === "claude" ? "Claude Code" : "Antigravity",
    quota: {
      source: opts.observedAgoMin === null ? "none" : agent === "claude" ? "last_run" : "live",
      observedAt: opts.observedAgoMin === null ? null : new Date(NOW - opts.observedAgoMin * 60_000).toISOString(),
      groups: [],
      activeGroup: null,
      ...(opts.probe ? { refreshCost: "Runs one tiny Haiku turn." } : {}),
      ...(opts.readOnly ? { readOnlyRefresh: true } : {}),
      ...(opts.error ? { error: opts.error } : {})
    },
    models: [],
    selection: { model: "m", effort: null },
    cliDefault: null
  };
}

describe("quota refresh when the agent is picked (F1)", () => {
  it("is a function the composer can call", () => {
    expect(policy).toBeTypeOf("function");
  });

  it("re-reads Antigravity live on every pick, because its check is free", () => {
    expect(policy).toBeTypeOf("function");
    expect(policy!({ agent: "antigravity", snapshot: snap("antigravity", { observedAgoMin: 0.2 }), now: NOW })).toBe("live");
  });

  it("re-reads Antigravity live even while a run is going", () => {
    expect(policy).toBeTypeOf("function");
    expect(policy!({ agent: "antigravity", snapshot: snap("antigravity", { observedAgoMin: 30 }), busy: true, now: NOW })).toBe("live");
  });

  it("reloads even stale or missing Claude data on legacy servers offering probes", () => {
    expect(policy).toBeTypeOf("function");
    expect(policy!({ agent: "claude", snapshot: snap("claude", { observedAgoMin: 45, probe: true }), now: NOW })).toBe("reload");
    expect(policy!({ agent: "claude", snapshot: snap("claude", { observedAgoMin: null, probe: true }), now: NOW })).toBe("reload");
  });

  it("only reloads Claude's saved reading when it is fresh, so a pick never spends a turn for nothing", () => {
    expect(policy).toBeTypeOf("function");
    expect(policy!({ agent: "claude", snapshot: snap("claude", { observedAgoMin: 2, probe: true }), now: NOW })).toBe("reload");
  });

  it("never probes Claude when no probe is configured, or one just failed, or a run is going", () => {
    expect(policy).toBeTypeOf("function");
    expect(policy!({ agent: "claude", snapshot: snap("claude", { observedAgoMin: 90 }), now: NOW })).toBe("reload");
    expect(policy!({ agent: "claude", snapshot: snap("claude", { observedAgoMin: 90, probe: true, error: "probe failed" }), now: NOW })).toBe("reload");
    expect(policy!({ agent: "claude", snapshot: snap("claude", { observedAgoMin: 90, probe: true }), busy: true, now: NOW })).toBe("reload");
  });

  it("re-reads Claude live on a pick when the server offers the free, prompt-free read", () => {
    expect(policy).toBeTypeOf("function");
    expect(
      policy!({ agent: "claude", snapshot: snap("claude", { observedAgoMin: 45, readOnly: true }), now: NOW }),
      "picking Claude refreshes its usage by itself when the free read is offered"
    ).toBe("live");
  });

  it("only reloads Claude while a run is going, even with the free read", () => {
    expect(policy).toBeTypeOf("function");
    expect(policy!({ agent: "claude", snapshot: snap("claude", { observedAgoMin: 45, readOnly: true }), busy: true, now: NOW })).toBe("reload");
  });

  it("does nothing for agents with no subscription quota", () => {
    expect(policy).toBeTypeOf("function");
    expect(policy!({ agent: "grok-bot", snapshot: undefined, now: NOW })).toBe("none");
  });

  // Control: an existing pure helper next to the new one, passes before and after.
  it("control: a window that rolled over since the reading counts as full again", () => {
    const w = { window: "5h", usedFraction: 0.9, resetsAt: "2026-12-11T11:00:00Z" } as Parameters<typeof capacity.windowRemaining>[0];
    expect(capacity.windowRemaining(w, NOW)).toBe(1);
  });
});
