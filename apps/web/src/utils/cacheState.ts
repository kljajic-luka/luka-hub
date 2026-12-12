import type { CacheBreak, ThreadRecord } from "../types.ts";
import { formatModelBadge, getAgentVisual } from "./format.ts";

/**
 * Warm or cold (agents plan, slice c): whether the engine still holds this thread's
 * conversation in its prompt cache. Derived from the last request's start and the engine's
 * window, both from the hub, so it stays right without asking again.
 */
export interface CacheView {
  /** "open": measured, but the hub knows no window for this engine, so it claims neither. */
  state: "warm" | "cold" | "open" | "unmeasured";
  /** "Warm until 21:45", "Cold since 21:45", "No known window", "Not measured". */
  label: string;
  /** What that means for the next turn. */
  detail: string;
  /** The last turn's first request, when the engine showed it. */
  firstRequest: string | null;
  /** Why the last turn found the cache gone, as one sentence. */
  breakText: string | null;
  /** When a warm cache runs out (ms), so the text can change on time. */
  expiresAt: number | null;
}

const PART_LABEL: Record<string, string> = {
  cli: "CLI version",
  account: "Google account",
  mode: "mode",
  effort: "thinking level",
  tools: "tool list",
  denied: "denied tools",
  settings: "settings",
  brain: "brain core",
  folder: "folder",
  flags: "start options"
};
/** Parts whose value says something; the others are hashes. */
const READABLE = new Set(["cli", "mode", "effort"]);

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function formatTokensShort(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(n);
}

export function cacheBreakText(found: CacheBreak | null | undefined, windowSec: number): string | null {
  if (!found) return null;
  switch (found.cause) {
    case "compaction":
      return "The session was compacted, so the cache started over.";
    case "idle":
      return windowSec > 0
        ? `The thread was idle longer than the cache's ${Math.round(windowSec / 60)} minutes.`
        : "The engine let the cache go between turns.";
    case "model": {
      const change = found.changes[0];
      return change
        ? `The model changed from ${formatModelBadge(change.before) ?? "unknown"} to ${formatModelBadge(change.after) ?? "unknown"}.`
        : "The model changed.";
    }
    case "prefix": {
      const parts = found.changes.map((c) => {
        const label = PART_LABEL[c.part] ?? c.part;
        return READABLE.has(c.part) && c.before && c.after ? `${label} (${c.before} to ${c.after})` : label;
      });
      return `Changed since the turn before: ${parts.join(", ")}.`;
    }
    default:
      return "The cache was gone, and the hub sees no change that explains it.";
  }
}

/** Null when the thread has no saved session on this engine: the next turn starts fresh anyway. */
export function resolveCacheView(thread: ThreadRecord | null, agent: string, now: number): CacheView | null {
  if (!thread?.agentSessions?.[agent]) return null;
  const cache =
    thread.agentContextUsage?.[agent]?.cache ?? (thread.contextUsage?.agent === agent ? thread.contextUsage.cache : null);
  if (!cache) {
    return {
      state: "unmeasured",
      label: "Not measured",
      detail: "The engine did not show the last turn's first request.",
      firstRequest: null,
      breakText: null,
      expiresAt: null
    };
  }
  const { first, windowSec } = cache;
  const share = first.promptTokens > 0 ? Math.round((first.cacheReadTokens / first.promptTokens) * 100) : 0;
  const expiresAt = Date.parse(cache.lastRequestAt) + windowSec * 1000;
  const warm = windowSec > 0 && now < expiresAt;
  return {
    state: warm ? "warm" : windowSec > 0 ? "cold" : "open",
    label: warm ? `Warm until ${clock(expiresAt)}` : windowSec > 0 ? `Cold since ${clock(expiresAt)}` : "No known window",
    detail: warm
      ? "The next turn reuses what the engine already read."
      : windowSec > 0
        ? "The next turn reads the whole conversation again."
        : `The hub does not count on ${getAgentVisual(agent).shortName}'s cache between turns.`,
    firstRequest: `${formatTokensShort(first.promptTokens)} tokens, ${formatTokensShort(first.cacheReadTokens)} from cache (${share}%)`,
    breakText: cacheBreakText(cache.cacheBreak, windowSec),
    expiresAt: warm ? expiresAt : null
  };
}
