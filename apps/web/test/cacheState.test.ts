import { describe, expect, it } from "vitest";
import type { ThreadCacheState, ThreadRecord } from "../src/types.ts";
import { cacheBreakText, formatTokensShort, resolveCacheView } from "../src/utils/cacheState.ts";
import { formatModelBadge } from "../src/utils/format.ts";

const T0 = Date.parse("2026-12-12T12:00:00Z");
const cache = (over: Partial<ThreadCacheState> = {}): ThreadCacheState => ({
  lastRequestAt: new Date(T0).toISOString(),
  windowSec: 1500,
  first: { promptTokens: 25_267, cacheReadTokens: 11_990, cacheWriteTokens: 13_275 },
  resumed: true,
  cacheBreak: null,
  ...over
});
const thread = (state?: ThreadCacheState | null, sessions: Record<string, string> = { codex: "s1" }) =>
  ({
    agentSessions: sessions,
    agentContextUsage: { codex: { usedTokens: 1, agent: "codex", updatedAt: "", cache: state } }
  }) as unknown as ThreadRecord;

describe("warm or cold", () => {
  it("turns cold exactly when the engine's window ends", () => {
    const warm = resolveCacheView(thread(cache()), "codex", T0 + 1_499_999);
    expect(warm).toMatchObject({ state: "warm", expiresAt: T0 + 1_500_000 });
    expect(warm?.label).toMatch(/^Warm until \d\d:\d\d$/);
    const cold = resolveCacheView(thread(cache()), "codex", T0 + 1_500_000);
    expect(cold).toMatchObject({ state: "cold", expiresAt: null });
    expect(cold?.label).toMatch(/^Cold since \d\d:\d\d$/);
    expect(cold?.firstRequest).toBe("25.3k tokens, 12.0k from cache (47%)");
  });

  it("says not measured, never a guess, and nothing without a session", () => {
    for (const state of [null, undefined]) {
      expect(resolveCacheView(thread(state), "codex", T0)).toMatchObject({ state: "unmeasured", label: "Not measured", firstRequest: null });
    }
    expect(resolveCacheView(thread(cache(), {}), "codex", T0)).toBeNull();
    expect(resolveCacheView(null, "codex", T0)).toBeNull();
  });

  it("claims neither warm nor cold for an engine with no window", () => {
    expect(resolveCacheView(thread(cache({ windowSec: 0 })), "codex", T0))
      .toMatchObject({ state: "open", label: "No known window", firstRequest: "25.3k tokens, 12.0k from cache (47%)", expiresAt: null });
  });

  it("says why in one sentence", () => {
    const text = (cause: "compaction" | "idle" | "model" | "prefix" | "unknown", changes: Array<{ part: string; before: string | null; after: string | null }> = []) =>
      cacheBreakText({ cause, changes }, 3300);
    expect(text("idle")).toBe("The thread was idle longer than the cache's 55 minutes.");
    expect(text("model", [{ part: "model", before: "opus", after: "sonnet" }])).toBe("The model changed from Opus 5.5 to Sonnet 5.5.");
    expect(text("prefix", [{ part: "mode", before: "plan", after: "edit" }, { part: "tools", before: "aa", after: "bb" }]))
      .toBe("Changed since the turn before: mode (plan to edit), tool list.");
    expect(text("compaction")).toContain("compacted");
    expect(text("unknown")).toContain("no change");
    expect(cacheBreakText(null, 3300)).toBeNull();
  });

  it("names the model that answered the way the picker does", () => {
    expect(["claude-haiku-5-5", "claude-haiku-5-5-20260901", "claude-fable-6", "claude-opus-5-5-medium", "haiku", "gpt-6.2-sol", "gemini-4-neon"].map((m) => formatModelBadge(m)))
      .toEqual(["Haiku 5.5", "Haiku 5.5", "Fable 6", "Opus 5.5", "Haiku 5.5", "GPT 6.2 Sol", "Gemini 4 Neon"]);
    // S25: an id is not a word. Names keep the casing their makers give them.
    expect(["gpt-6.2-sol-high", "GPT-6.2", "o3", "o4-mini", "gpt-6-codex", "sgpt-1"].map((m) => formatModelBadge(m)))
      .toEqual(["GPT 6.2 Sol", "GPT 6.2", "o3", "o4 Mini", "GPT 6 Codex", "Sgpt 1"]);
  });

  it("shortens token counts", () => {
    expect([950, 1_250, 125_400, 2_300_000].map(formatTokensShort)).toEqual(["950", "1.3k", "125k", "2.3M"]);
  });
});
