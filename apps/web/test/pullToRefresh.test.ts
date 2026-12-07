import { describe, expect, it } from "vitest";
import { PULL_MAX, PULL_THRESHOLD, pullOffset, pullTriggers } from "../src/utils/pullToRefresh.ts";

describe("pull to refresh", () => {
  it("follows the finger with growing resistance and never passes the max", () => {
    expect(pullOffset(0)).toBe(0);
    expect(pullOffset(-40)).toBe(0);
    const a = pullOffset(40);
    const b = pullOffset(80);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(b - a).toBeLessThan(a);
    expect(pullOffset(2000)).toBeLessThanOrEqual(PULL_MAX);
  });

  it("refreshes only past the threshold", () => {
    expect(pullTriggers(40)).toBe(false);
    expect(pullTriggers(120)).toBe(false);
    expect(pullTriggers(260)).toBe(true);
    expect(pullOffset(260)).toBeGreaterThanOrEqual(PULL_THRESHOLD);
  });
});
