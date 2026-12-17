import type { ThreadRecord } from "../types.ts";
import { formatTokensShort, resolveCacheView } from "./cacheState.ts";
import { getAgentVisual } from "./format.ts";

/**
 * Guards before a costly send (agents plan, slice d, section 6). Both are hints: they say what
 * the next turn will reread and offer a cheaper way, and they never block Send.
 */

/** A cold thread is worth a hint only when the reread is larger than this. */
export const COLD_REREAD_MIN = 100_000;
/** A model change in a warm thread is worth a hint only above this. */
export const MODEL_CHANGE_MIN = 50_000;

function usedTokens(thread: ThreadRecord | null, agent: string): number {
  return thread?.agentContextUsage?.[agent]?.usedTokens ??
    (thread?.contextUsage?.agent === agent ? thread.contextUsage.usedTokens : 0);
}

export interface ColdHint {
  /** One dismissal covers one cold period of one thread on one engine. */
  key: string;
  text: string;
}

/**
 * The hint above the composer. Null unless the engine's cache for this thread has run out and
 * the conversation it would read again is over the threshold. An engine with no known cache
 * window (Antigravity) and a thread that was never measured get no hint: the hub does not know.
 */
export function coldHint(thread: ThreadRecord | null, agent: string, now: number): ColdHint | null {
  const view = resolveCacheView(thread, agent, now);
  if (!thread || view?.state !== "cold") return null;
  const tokens = usedTokens(thread, agent);
  if (tokens <= COLD_REREAD_MIN) return null;
  return {
    key: `${thread.id}:${agent}:${thread.agentContextUsage?.[agent]?.cache?.lastRequestAt ?? thread.contextUsage?.cache?.lastRequestAt ?? ""}`,
    text: `${view.label}. Sending makes ${getAgentVisual(agent).shortName} read about ${formatTokensShort(tokens)} tokens again.`
  };
}

export interface ModelChangeHint {
  /** "rereads 62k", shown next to every model but the current one. */
  reread: string;
  /** The picker's first line. */
  note: string;
}

/**
 * The hint inside the model picker. Null unless the cache is still warm and the conversation is
 * over the threshold: only then does another model throw away something an effort change keeps.
 */
export function modelChangeHint(thread: ThreadRecord | null, agent: string, now: number): ModelChangeHint | null {
  if (resolveCacheView(thread, agent, now)?.state !== "warm") return null;
  const tokens = usedTokens(thread, agent);
  if (tokens <= MODEL_CHANGE_MIN) return null;
  return {
    reread: `rereads ${formatTokensShort(tokens)}`,
    note: `Thinking keeps the cache. Another model may reread about ${formatTokensShort(tokens)} tokens again.`
  };
}
