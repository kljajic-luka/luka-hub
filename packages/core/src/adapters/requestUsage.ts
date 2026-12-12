import { createHash } from "node:crypto";
import type { AgentEvent } from "../types.js";

/**
 * The model requests of one turn, read from each engine's own stream (agents plan, slice c).
 *
 * A turn is many requests (one per tool round), and only the first one says whether the
 * engine still had the conversation in its prompt cache. Checked on one real turn per
 * engine on 2026-12-12 (Claude Code 2.1.340, Codex 0.175.0, agy 1.5.30):
 * - Claude: `message_start.message.usage`, with uncached, cache read and cache write apart.
 * - Codex: `thread/tokenUsage/updated` `last`; `inputTokens` already holds the cached part.
 * - Antigravity: a finished `agent_response` step's `usage`; `input_tokens` leaves the cached part out.
 *
 * A request with no cache figure is never guessed: it is left out, and the turn shows "not measured".
 */
export interface ModelRequestUsage {
  /** Stable within the turn; a later reading with the same id replaces the earlier one. */
  id: string;
  /** The whole prompt: uncached + read from cache + written to cache. */
  promptTokens: number;
  cacheReadTokens: number;
  /** Null when the engine does not report cache writes. */
  cacheWriteTokens: number | null;
  outputTokens: number;
  /** The model that answered, when the engine says so (it can differ from the one asked for). */
  model?: string;
  /** When the request started (ms). */
  startedAt: number;
}

/**
 * What decides the cached prefix of a turn, as short values or hashes per part. The model is
 * recorded apart. Effort is only here for Antigravity: on Claude and Codex it keeps the cache.
 */
export type PromptPrefix = Partial<Record<PromptPrefixPart, string>>;
export const PROMPT_PREFIX_PARTS = ["cli", "account", "mode", "effort", "tools", "denied", "settings", "brain", "folder", "flags"] as const;
export type PromptPrefixPart = (typeof PROMPT_PREFIX_PARTS)[number];

/** A turn's requests added up. */
export interface TurnRequestUsage {
  /** Null when only the turn's totals are known. */
  count: number | null;
  /** The turn's first request; absent when the engine's output did not show it. */
  first?: ModelRequestUsage;
  /** When the last request started (ms). */
  lastStartedAt?: number;
  promptTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number | null;
  outputTokens: number;
  /** The last request's whole prompt: what the next turn should find in the cache. */
  lastPromptTokens?: number;
  /** The model that answered the last request. */
  model?: string;
  prefix?: PromptPrefix;
  /** The session was compacted before the turn's first request. */
  compactedBeforeFirst?: boolean;
  /** The session was compacted after the turn's last request, so the next turn starts on a new prefix. */
  compactedAfterLast?: boolean;
}

export function hashPrefixPart(value: unknown): string {
  return createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value) ?? "").digest("hex").slice(0, 12);
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** Puts `patch` on the line's first event, or on an empty delta when the line has none. */
export function withEventPatch(events: AgentEvent[], agent: string, patch: Partial<AgentEvent> | undefined): AgentEvent[] {
  if (!patch) return events;
  if (events.length === 0) return [{ type: "delta", agent, text: "", ...patch }];
  return [{ ...events[0], ...patch }, ...events.slice(1)];
}

function parseLine(line: string): Record<string, unknown> | undefined {
  try {
    return record(JSON.parse(line));
  } catch {
    return undefined;
  }
}

type LineReader = (line: string) => Partial<AgentEvent> | undefined;

/** Reads one Claude Code run's requests and its prefix. Subagent requests are left out. */
export function createClaudeRequestReader(prefix: PromptPrefix = {}, now: () => number = Date.now): LineReader {
  let current: ModelRequestUsage | undefined;
  return (line) => {
    const isEvent = line.includes('"message_start"') || line.includes('"message_delta"');
    if (!isEvent && !line.includes('"init"')) return undefined;
    const data = parseLine(line);
    if (!data || data.parent_tool_use_id) return undefined;
    if (data.type === "system" && data.subtype === "init") {
      return {
        promptPrefix: {
          ...prefix,
          ...(typeof data.claude_code_version === "string" ? { cli: data.claude_code_version } : {}),
          ...(Array.isArray(data.tools) ? { tools: hashPrefixPart(data.tools) } : {})
        }
      };
    }
    if (data.type !== "stream_event") return undefined;
    const event = record(data.event);
    if (event?.type === "message_start") {
      current = undefined;
      const message = record(event.message);
      const usage = record(message?.usage);
      const uncached = count(usage?.input_tokens);
      const read = count(usage?.cache_read_input_tokens);
      const written = count(usage?.cache_creation_input_tokens);
      if (uncached === undefined || read === undefined || written === undefined || typeof message?.id !== "string") return undefined;
      current = {
        id: message.id,
        promptTokens: uncached + read + written,
        cacheReadTokens: read,
        cacheWriteTokens: written,
        outputTokens: count(usage?.output_tokens) ?? 0,
        ...(typeof message.model === "string" && message.model ? { model: message.model } : {}),
        startedAt: now() - (count(data.ttft_ms) ?? 0)
      };
      return { request: current };
    }
    if (event?.type === "message_delta" && current) {
      const output = count(record(event.usage)?.output_tokens);
      if (output === undefined || output === current.outputTokens) return undefined;
      current = { ...current, outputTokens: output };
      return { request: current };
    }
    return undefined;
  };
}

/** Reads one `agy --output-format stream-json` run's requests and its prefix. */
export function createAgyRequestReader(prefix: PromptPrefix = {}, now: () => number = Date.now): LineReader {
  let model: string | undefined;
  let conversation: string | undefined;
  return (line) => {
    if (!line.includes('"init"') && !line.includes('"agent_response"')) return undefined;
    const data = parseLine(line);
    if (data?.event === "init") {
      const init = record(data.init);
      if (typeof init?.model === "string" && init.model) model = init.model;
      if (typeof data.conversation_id === "string") conversation = data.conversation_id;
      return { promptPrefix: { ...prefix, ...(Array.isArray(init?.tools) ? { tools: hashPrefixPart(init.tools) } : {}) } };
    }
    const step = data?.event === "step_update" ? record(data.step_update) : undefined;
    if (step?.step_type !== "agent_response" || step.state !== "DONE" || step.step_index === undefined) return undefined;
    if (conversation && typeof step.conversation_id === "string" && step.conversation_id !== conversation) return undefined;
    const usage = record(step.usage);
    const uncached = count(usage?.input_tokens);
    const read = count(usage?.cache_read_tokens);
    if (uncached === undefined || read === undefined || uncached + read === 0) return undefined;
    return {
      request: {
        id: `step-${String(step.step_index)}`,
        promptTokens: uncached + read,
        cacheReadTokens: read,
        cacheWriteTokens: null,
        outputTokens: count(usage?.output_tokens) ?? 0,
        ...(model ? { model } : {}),
        startedAt: now() - Math.round((count(step.duration_seconds) ?? 0) * 1000)
      }
    };
  };
}

/**
 * The totals of one `agy --output-format json` run. Its counters belong to the whole
 * conversation, so they are this run's own only when it started the conversation, and the
 * first request cannot be told apart.
 */
export function agyRunTotals(result: Record<string, unknown>, model?: string): TurnRequestUsage | undefined {
  const usage = record(result.usage);
  const uncached = count(usage?.input_tokens);
  const read = count(usage?.cache_read_tokens);
  if (uncached === undefined || read === undefined) return undefined;
  return {
    count: null,
    promptTokens: uncached + read,
    cacheReadTokens: read,
    cacheWriteTokens: null,
    outputTokens: count(usage?.output_tokens) ?? 0,
    ...(model ? { model } : {})
  };
}

/**
 * Reads a Codex turn's requests. Resuming a thread replays the previous turn's count under
 * that turn's id before anything is sent, so only counts of the turn that started here are read.
 */
export class CodexRequestReader {
  private turnId?: string;
  private startedAt = 0;
  private requests = 0;
  private lastTotal?: number;

  constructor(private readonly now: () => number = Date.now) {}

  turnStarted(turnId: unknown): void {
    if (typeof turnId !== "string" || !turnId) return;
    this.turnId = turnId;
    this.startedAt = this.now();
    this.requests = 0;
    this.lastTotal = undefined;
  }

  /** The next request starts when the tool it waits for is done. */
  toolCompleted(): void {
    if (this.requests > 0) this.startedAt = this.now();
  }

  tokenCount(turnId: unknown, tokenUsage: unknown, model?: string): ModelRequestUsage | undefined {
    if (!this.turnId || turnId !== this.turnId) return undefined;
    const usage = record(tokenUsage);
    const last = record(usage?.last);
    const prompt = count(last?.inputTokens);
    const read = count(last?.cachedInputTokens);
    if (prompt === undefined || read === undefined || prompt === 0 || read > prompt) return undefined;
    // The same count sent twice is one request.
    const total = count(record(usage?.total)?.totalTokens);
    if (total !== undefined && total === this.lastTotal) return undefined;
    this.lastTotal = total;
    const request: ModelRequestUsage = {
      id: `${this.turnId}:${++this.requests}`,
      promptTokens: prompt,
      cacheReadTokens: read,
      // Codex always sends 0 here, also on a first request, so a zero says nothing.
      cacheWriteTokens: count(last?.cacheWriteInputTokens) || null,
      outputTokens: count(last?.outputTokens) ?? 0,
      ...(model ? { model } : {}),
      startedAt: this.startedAt
    };
    this.startedAt = this.now();
    return request;
  }
}

/** Folds a turn's events into its request usage. */
export class TurnRequestMeter {
  private readonly requests = new Map<string, ModelRequestUsage>();
  private prefix?: PromptPrefix;
  private compactedAfterLast = false;
  private compactedBeforeFirst = false;

  add(ev: AgentEvent): void {
    if (ev.promptPrefix) this.prefix = ev.promptPrefix;
    if (ev.sessionCompacted) {
      this.compactedAfterLast = true;
      if (this.requests.size === 0) this.compactedBeforeFirst = true;
    }
    if (ev.request) {
      if (!this.requests.has(ev.request.id)) this.compactedAfterLast = false;
      this.requests.set(ev.request.id, ev.request);
    }
  }

  summary(): TurnRequestUsage | undefined {
    const all = [...this.requests.values()];
    const first = all[0];
    const last = all[all.length - 1];
    if (!first || !last) return undefined;
    const sum = (pick: (r: ModelRequestUsage) => number) => all.reduce((n, r) => n + pick(r), 0);
    return {
      count: all.length,
      first,
      lastStartedAt: last.startedAt,
      promptTokens: sum((r) => r.promptTokens),
      cacheReadTokens: sum((r) => r.cacheReadTokens),
      cacheWriteTokens: all.every((r) => r.cacheWriteTokens === null) ? null : sum((r) => r.cacheWriteTokens ?? 0),
      outputTokens: sum((r) => r.outputTokens),
      lastPromptTokens: last.promptTokens,
      ...(last.model ? { model: last.model } : {}),
      ...(this.prefix ? { prefix: this.prefix } : {}),
      ...(this.compactedBeforeFirst ? { compactedBeforeFirst: true } : {}),
      ...(this.compactedAfterLast ? { compactedAfterLast: true } : {})
    };
  }
}
