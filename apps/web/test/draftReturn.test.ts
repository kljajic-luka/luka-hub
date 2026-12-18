import { describe, expect, it } from "vitest";
import { escapeReturns, nextReturnTarget } from "../src/utils/draftReturn.ts";

const key = (over: Partial<Parameters<typeof escapeReturns>[0]> = {}) => ({
  key: "Escape",
  defaultPrevented: false,
  isComposing: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...over
});
const ctx = { hasTarget: true, layerOpen: false, inOtherField: false };

describe("Esc from a new draft (ADR 0079 decision 2)", () => {
  it("remembers the thread a draft was opened from, and keeps it across a second New", () => {
    const first = nextReturnTarget(null, { viewMode: "thread", threadId: "t1", workspaceId: "rhythm" });
    expect(first).toEqual({ threadId: "t1", workspaceId: "rhythm" });
    expect(nextReturnTarget(first, { viewMode: "thread", threadId: null, workspaceId: "studio" })).toBe(first);
    expect(nextReturnTarget(first, { viewMode: "hub", threadId: null, workspaceId: "rhythm" })).toBeNull();
    expect(nextReturnTarget(null, { viewMode: "hub", threadId: null, workspaceId: "rhythm" })).toBeNull();
  });

  it("goes back on a plain Esc only", () => {
    expect(escapeReturns(key(), ctx)).toBe(true);
    expect(escapeReturns(key({ key: "Enter" }), ctx)).toBe(false);
    for (const mod of ["metaKey", "ctrlKey", "altKey", "shiftKey"] as const) expect(escapeReturns(key({ [mod]: true }), ctx), mod).toBe(false);
  });

  it("lets an IME composition, an open layer, another field or an earlier handler take Esc first", () => {
    expect(escapeReturns(key({ isComposing: true }), ctx)).toBe(false);
    expect(escapeReturns(key({ defaultPrevented: true }), ctx)).toBe(false);
    expect(escapeReturns(key(), { ...ctx, layerOpen: true })).toBe(false);
    expect(escapeReturns(key(), { ...ctx, inOtherField: true })).toBe(false);
    expect(escapeReturns(key(), { ...ctx, hasTarget: false })).toBe(false);
  });
});
