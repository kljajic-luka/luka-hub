import { expect, it } from "vitest";
import type { AccountSnapshot, QuotaWindow } from "../src/types.ts";
import { USAGE_STALE_MS, usageSignal } from "../src/utils/usageWarning.ts";

const now = Date.parse("2026-12-14T10:00:00Z");
const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
const snap = (five: number | null, week: number | null, over: Partial<AccountSnapshot["quota"]> = {}, status?: string): AccountSnapshot => ({
  agent: "claude",
  displayName: "Claude Code",
  models: [],
  selection: { model: "opus", effort: null },
  cliDefault: null,
  quota: {
    source: "live",
    observedAt: at(0),
    activeGroup: "Claude subscription",
    groups: [{
      name: "Claude subscription",
      windows: [
        ...(five === null ? [] : [{ window: "5h", usedFraction: five, resetsAt: at(3), ...(status ? { status } : {}) } satisfies QuotaWindow]),
        ...(week === null ? [] : [{ window: "week", usedFraction: week, resetsAt: at(72) } satisfies QuotaWindow])
      ]
    }],
    ...over
  }
});

it("stays quiet under 80% on both windows and with no account", () => {
  expect(usageSignal(undefined, now)).toBeNull();
  expect(usageSignal(snap(0.22, 0.35), now)).toBeNull();
  expect(usageSignal(snap(0.79, 0.79), now)).toBeNull();
});

it("warns at 80% of either window and names the fuller one", () => {
  expect(usageSignal(snap(0.8, 0.1), now)).toEqual({ kind: "warn", window: "5h", pct: 80 });
  expect(usageSignal(snap(0.1, 0.8), now)).toEqual({ kind: "warn", window: "week", pct: 80 });
  expect(usageSignal(snap(0.82, 0.93), now)).toEqual({ kind: "warn", window: "week", pct: 93 });
  // The pill prints whole per cents, so 79.5% reads 80% and warns.
  expect(usageSignal(snap(0.795, 0.1), now)?.kind).toBe("warn");
  expect(usageSignal(snap(0.794, 0.1), now)).toBeNull();
  expect(usageSignal(snap(0.4, 0.1, {}, "allowed_warning"), now)?.kind).toBe("warn");
});

it("says out of usage before anything else", () => {
  expect(usageSignal(snap(1, 0.85), now)).toEqual({ kind: "exhausted", window: "5h", pct: 100 });
  expect(usageSignal(snap(0.61, 0.2, {}, "rejected"), now)).toEqual({ kind: "exhausted", window: "5h", pct: 61 });
});

it("shows a missing or failed reading as unknown", () => {
  expect(usageSignal(snap(null, null, { source: "none", observedAt: null, groups: [], activeGroup: null }), now)).toEqual({ kind: "unknown" });
  expect(usageSignal(snap(0.2, 0.2, { error: "Claude /usage unavailable." }), now)).toEqual({ kind: "unknown" });
});

it("shows an old reading as stale, but not a 5-hour window that only reset", () => {
  const reset = snap(0.5, 0.3, { source: "last_run", observedAt: at(-6) });
  reset.quota.groups[0]!.windows[0]!.resetsAt = at(-1);
  expect(usageSignal(reset, now)).toBeNull();
  expect(usageSignal(snap(0.2, 0.3, { source: "last_run", observedAt: new Date(now - USAGE_STALE_MS).toISOString() }), now)).toEqual({ kind: "stale" });
  const weekOver = snap(0.2, 0.3, { source: "last_run", observedAt: at(-5) });
  weekOver.quota.groups[0]!.windows[1]!.resetsAt = at(-1);
  expect(usageSignal(weekOver, now)).toEqual({ kind: "stale" });
  // A window that reset no longer counts as near its limit.
  const wasFull = snap(0.95, 0.3, { source: "last_run", observedAt: at(-6) });
  wasFull.quota.groups[0]!.windows[0]!.resetsAt = at(-1);
  expect(usageSignal(wasFull, now)).toBeNull();
});
