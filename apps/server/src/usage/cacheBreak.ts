import { PROMPT_PREFIX_PARTS, type PromptPrefix, type PromptPrefixPart, type TurnRequestUsage } from "@luka-ai-hub/core";

/**
 * Why a resumed turn did not find its conversation in the engine's prompt cache (agents
 * plan, slice c). Pure: the numbers come from the turn's own requests and the thread's
 * last turn on the same engine.
 */
export type CacheBreakCause = "compaction" | "idle" | "model" | "prefix" | "unknown";

/** One thing that differs from the turn before. */
export interface CacheBreakChange {
  part: "model" | PromptPrefixPart;
  before: string | null;
  after: string | null;
}

export interface CacheBreak {
  cause: CacheBreakCause;
  changes: CacheBreakChange[];
}

/** What the thread's last measured turn on this engine left behind. */
export interface PreviousTurnCache {
  /** Start of its last request (ms). */
  lastRequestAt: number;
  model: string | null;
  lastPromptTokens: number | null;
  prefix: PromptPrefix | null;
  compactedAfterLast: boolean;
}

/** A read under this share of what the cache should hold counts as a break. */
export const CACHE_BREAK_SHARE = 0.5;

function prefixChanges(before: PromptPrefix | null, after: PromptPrefix | undefined): CacheBreakChange[] {
  if (!before || !after) return [];
  return PROMPT_PREFIX_PARTS.filter((part) => before[part] !== after[part]).map((part) => ({
    part,
    before: before[part] ?? null,
    after: after[part] ?? null
  }));
}

/** Null when the turn did not resume, was not measured, or found its context in the cache. */
export function classifyCacheBreak(input: {
  resumed: boolean;
  requests?: TurnRequestUsage;
  previous: PreviousTurnCache | null;
  /** The engine's warm window (`warmWindowSec`); 0 for an engine with no known window. */
  windowSec: number;
}): CacheBreak | null {
  const { resumed, requests, previous, windowSec } = input;
  const first = requests?.first;
  if (!resumed || !first) return null;
  // A long new prompt is never in the cache, so compare with what the last turn left there.
  const expected = Math.min(first.promptTokens, previous?.lastPromptTokens ?? first.promptTokens);
  if (first.cacheReadTokens >= expected * CACHE_BREAK_SHARE) return null;

  if (requests.compactedBeforeFirst || previous?.compactedAfterLast) return { cause: "compaction", changes: [] };
  if (!previous) return { cause: "unknown", changes: [] };
  if (windowSec > 0 && first.startedAt - previous.lastRequestAt > windowSec * 1000) return { cause: "idle", changes: [] };
  if (previous.model && first.model && previous.model !== first.model) {
    return { cause: "model", changes: [{ part: "model", before: previous.model, after: first.model }] };
  }
  const changes = prefixChanges(previous.prefix, requests.prefix);
  if (changes.length) return { cause: "prefix", changes };
  return { cause: windowSec > 0 ? "unknown" : "idle", changes: [] };
}

/** What a thread keeps per engine, so the app can say warm or cold without asking the hub again. */
export interface ThreadCacheState {
  /** ISO start of the last request: the cache lives from here. */
  lastRequestAt: string;
  /** Seconds the engine keeps it; 0 when the hub knows no window for this engine. */
  windowSec: number;
  first: { promptTokens: number; cacheReadTokens: number; cacheWriteTokens: number | null };
  resumed: boolean;
  cacheBreak: CacheBreak | null;
}

/** Undefined when the turn was not measured. */
export function threadCacheState(input: {
  resumed: boolean;
  requests?: TurnRequestUsage;
  windowSec: number;
  cacheBreak: CacheBreak | null;
}): ThreadCacheState | undefined {
  const first = input.requests?.first;
  const last = input.requests?.lastStartedAt;
  if (!first || last === undefined) return undefined;
  return {
    lastRequestAt: new Date(last).toISOString(),
    windowSec: input.windowSec,
    first: {
      promptTokens: first.promptTokens,
      cacheReadTokens: first.cacheReadTokens,
      cacheWriteTokens: first.cacheWriteTokens
    },
    resumed: input.resumed,
    cacheBreak: input.cacheBreak
  };
}
