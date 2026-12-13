import type { AgentEvent, ModelRequestUsage } from "@luka-ai-hub/core";

/**
 * What one agy turn cost (ADR 0032, slice 3). agy's stream-json carries token counts in two
 * places, and the difference matters:
 *
 * - every `agent_response` step has `step_update.usage`: the tokens of that one model call;
 * - the final `result` event has `result.usage`, `duration_seconds` and `num_turns`, and those
 *   are CUMULATIVE for the whole conversation. A resumed turn (a repair, a steer) reports its
 *   own tokens plus every earlier turn's. Recording `result.usage` per turn would count a
 *   repair three times.
 *
 * Checked on the eight runs of 2026-12-08: the step counts of a log add up exactly to its last
 * `result.usage`. So a turn's own cost is the sum of its steps, and that sum is also what a
 * live ceiling can watch while the turn runs. The cumulative `result.usage` is kept only to
 * cross-check and as a fallback for a first turn whose steps carried no counts.
 *
 * Counts as agy reports them: `input` is uncached input (the figure the report's envelope
 * means), `cacheRead` is input served from cache (reported, never charged against a ceiling),
 * `thinking` is a part of `output`, not on top of it.
 */
export interface TokenCounts {
  input: number;
  output: number;
  thinking: number;
  cacheRead: number;
}

export const NO_TOKENS: Readonly<TokenCounts> = Object.freeze({ input: 0, output: 0, thinking: 0, cacheRead: 0 });

export function addTokens(a: TokenCounts, b: TokenCounts): TokenCounts {
  return { input: a.input + b.input, output: a.output + b.output, thinking: a.thinking + b.thinking, cacheRead: a.cacheRead + b.cacheRead };
}

function count(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

/** agy's `usage` object (`input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens`), or null. */
export function tokensOf(raw: unknown): TokenCounts | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const u = raw as Record<string, unknown>;
  const counts = { input: count(u.input_tokens), output: count(u.output_tokens), thinking: count(u.thinking_tokens), cacheRead: count(u.cache_read_tokens) };
  return counts.input + counts.output + counts.thinking + counts.cacheRead > 0 ? counts : null;
}

/** The last `result` event of a stream, as agy reports it: cumulative for the conversation. */
export interface ReportedUsage extends TokenCounts {
  /** Seconds, cumulative. */
  durationSeconds?: number;
  /** Turns in the conversation so far. */
  numTurns?: number;
}

function readReported(result: Record<string, unknown>): ReportedUsage | null {
  const tokens = tokensOf(result.usage);
  if (!tokens) return null;
  return {
    ...tokens,
    ...(typeof result.duration_seconds === "number" ? { durationSeconds: result.duration_seconds } : {}),
    ...(typeof result.num_turns === "number" ? { numTurns: result.num_turns } : {})
  };
}

/**
 * Claude's counts in the same shape. `input` is everything that was not read from the cache,
 * so tokens written to the cache count as input. Claude has no separate thinking count.
 */
function claudeTokensOf(raw: unknown): TokenCounts | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const u = raw as Record<string, unknown>;
  return {
    input: count(u.input_tokens) + count(u.cache_creation_input_tokens),
    output: count(u.output_tokens),
    thinking: 0,
    cacheRead: count(u.cache_read_input_tokens)
  };
}

const READ_TOOL = /read|view|cat|open|find|grep|search|list/i;

/**
 * Adds up one turn as its events stream in: tokens, tool calls, and what the agent kept
 * doing (for the cost autopsy). It never needs the log file, so a ceiling can stop the turn
 * the moment a step crosses it.
 */
export class UsageMeter {
  tokens: TokenCounts = { ...NO_TOKENS };
  toolCalls = 0;
  /** Steps that carried a usage object. 0 means this agy build reports counts only at the end. */
  stepsWithUsage = 0;
  reported: ReportedUsage | null = null;
  private readonly seen = new WeakSet<object>();
  private readonly toolIds = new Set<string>();
  private readonly byTool = new Map<string, number>();
  private readonly targets = new Map<string, number>();
  private last = "";
  /** Codex: the model requests already counted. */
  private readonly requestIds = new Set<string>();
  /** Claude: the highest counts seen for each model call, by message id. */
  private readonly claudeCalls = new Map<string, TokenCounts>();
  private claudeCall = "";

  observe(ev: AgentEvent): void {
    const raw = ev.raw;
    if (raw && typeof raw === "object" && !this.seen.has(raw)) {
      this.seen.add(raw);
      const data = raw as Record<string, unknown>;
      if (data.event === "step_update" && data.step_update && typeof data.step_update === "object") {
        const usage = tokensOf((data.step_update as Record<string, unknown>).usage);
        if (usage) {
          this.tokens = addTokens(this.tokens, usage);
          this.stepsWithUsage += 1;
        }
      } else if (data.event === "result" && data.result && typeof data.result === "object") {
        this.reported = readReported(data.result as Record<string, unknown>) ?? this.reported;
      }
    }
    if (ev.type === "tool" && ev.toolStatus === "running" && ev.text) {
      if (ev.toolId) {
        if (this.toolIds.has(ev.toolId)) return;
        this.toolIds.add(ev.toolId);
      }
      this.toolCalls += 1;
      this.byTool.set(ev.text, (this.byTool.get(ev.text) ?? 0) + 1);
      const detail = ev.toolDetail?.trim();
      this.last = detail ? `${ev.text} ${detail}` : ev.text;
      if (detail && READ_TOOL.test(ev.text)) {
        const key = `${ev.text} ${detail}`;
        this.targets.set(key, (this.targets.get(key) ?? 0) + 1);
      }
    }
  }

  /**
   * One model request of a Codex turn, as its adapter reports it: the prompt (cache reads
   * included) and the output. `input` is what was not read from the cache, as for Claude.
   */
  observeRequest(request: ModelRequestUsage): void {
    if (this.requestIds.has(request.id)) return;
    this.requestIds.add(request.id);
    const read = Math.max(0, request.cacheReadTokens ?? 0);
    this.tokens = addTokens(this.tokens, { input: Math.max(0, request.promptTokens - read), output: Math.max(0, request.outputTokens), thinking: 0, cacheRead: read });
    this.stepsWithUsage += 1;
  }

  /**
   * One stdout line of `claude -p --output-format stream-json --include-partial-messages`.
   * A model call's usage arrives in pieces: `message_start` has its input, `message_delta` its
   * growing output, and each finished block repeats the message with an early output count. So
   * every call keeps the highest figure seen, and the turn is the sum of its calls. The final
   * `result` covers this run of the CLI only, also on a resumed session.
   */
  observeClaudeLine(line: string): void {
    if (!line.includes('"usage"')) return;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (data.type === "result") {
      const total = claudeTokensOf(data.usage);
      if (total) this.reported = { ...total, ...(typeof data.num_turns === "number" ? { numTurns: data.num_turns } : {}) };
      return;
    }
    const ev = (data.type === "stream_event" ? data.event : data) as Record<string, unknown> | undefined;
    const message = ev?.message as Record<string, unknown> | undefined;
    if (ev?.type === "message_start" && typeof message?.id === "string") this.claudeCall = message.id;
    const id = typeof message?.id === "string" ? message.id : ev?.type === "message_delta" ? this.claudeCall : "";
    const usage = claudeTokensOf(message?.usage ?? ev?.usage);
    if (!id || !usage) return;
    const seen = this.claudeCalls.get(id);
    if (!seen) this.stepsWithUsage += 1;
    const best = seen ?? { ...NO_TOKENS };
    this.claudeCalls.set(id, {
      input: Math.max(best.input, usage.input),
      output: Math.max(best.output, usage.output),
      thinking: 0,
      cacheRead: Math.max(best.cacheRead, usage.cacheRead)
    });
    this.tokens = [...this.claudeCalls.values()].reduce(addTokens, { ...NO_TOKENS });
  }

  /**
   * This turn's own tokens: the sum of its steps. A fresh conversation whose steps carried no
   * counts falls back to the final cumulative figure (equal to the turn's own); a resumed one
   * has no safe figure, so it reports what it saw rather than a cumulative total.
   */
  turnTokens(resumed: boolean): TokenCounts {
    if (this.stepsWithUsage > 0 || resumed || !this.reported) return { ...this.tokens };
    const { input, output, thinking, cacheRead } = this.reported;
    return { input, output, thinking, cacheRead };
  }

  /** One plain sentence on where the turn went: tool calls by kind, what it kept reading, its last step. */
  autopsy(): string {
    if (this.toolCalls === 0) return "No tool calls were made.";
    const kinds = [...this.byTool.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3);
    const repeated = [...this.targets.entries()]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3);
    const parts = [`${this.toolCalls} tool calls (${kinds.map(([k, n]) => `${k} ${n}`).join(", ")})`];
    if (repeated.length) parts.push(`read most often: ${repeated.map(([k, n]) => `${k} x${n}`).join(", ")}`);
    if (this.last) parts.push(`last step: ${this.last}`);
    return `${parts.join("; ")}.`;
  }
}

/** `412k`, `1.2M`, `980`: a count for a card or a reason. */
export function compactCount(n: number): string {
  if (n >= 1_000_000) return `${Math.round(n / 100_000) / 10}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${Math.round(n / 100) / 10}k`;
  return String(Math.round(n));
}
