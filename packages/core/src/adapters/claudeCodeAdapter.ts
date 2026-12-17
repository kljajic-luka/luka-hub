import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  base64EncodedBytes,
  CLAUDE_IMAGE_MAX_EDGE_PX,
  CLAUDE_IMAGE_MAX_PER_REQUEST,
  CLAUDE_IMAGE_MAX_RAW_BYTES,
  CLAUDE_IMAGE_TOTAL_MAX_BASE64_BYTES,
  type PreparedAttachmentImage
} from "../attachments.js";
import type {
  AgentAdapter,
  AgentCapability,
  AgentEvent,
  AgentId,
  AgentRequest,
  AgentResponse,
  ContextWindowUsage,
  EffortLevel,
  HandoffPayload,
  ModelSelection,
  PlanTodoItem,
  QuotaWindow
} from "../types.js";
import {
  clipToolOutput,
  toolOutputText,
  collectStreamEvents,
  defaultCheckBinary,
  refusedStream,
  defaultSpawn,
  formatHandoffPrompt,
  formatPromptWithContext,
  streamChildProcessNdjson,
  streamWithFreshResumeRetry,
  type BinaryChecker,
  type SpawnLike
} from "./spawnUtils.js";
import { createClaudeRequestReader, hashPrefixPart, withEventPatch, type PromptPrefix } from "./requestUsage.js";
import { classifyUsageSignal, sanitizeContextUsage, scrubPersonalEnv } from "./usageParser.js";
import {
  applyAgentGuards,
  CLAUDE_DISALLOWED_TOOLS,
  claudeProtectedFileDenies,
  CLAUDE_PERSONA_DENIED_READS,
  CLAUDE_PR_DISALLOWED_TOOLS,
  editModeIdentityError
} from "./agentGuards.js";
import {
  bareDefaultAlert,
  CLAUDE_PROBE_UNAVAILABLE,
  claudeGuardSettingsArg,
  claudeRepoGuardFlags,
  isClaudeMissingSignIn,
  missingSignInAlert,
  parseClaudeHelp,
  readClaudeRepoGuardItems,
  type ClaudeCliProbe,
  type ClaudeGuardAlert,
  type ClaudeRepoGuardFlags
} from "./claudeGuard.js";

export interface ClaudeCodeConfig {
  checkPersonalLogin?: () => Promise<boolean>;
  onLoginRejected?: () => void;
  bin?: string;
  personalAnthropicApiKey?: string;
  claudeConfigDir?: string;
  cwd?: string;
  editPermissionMode?: "bypassPermissions" | "acceptEdits";
  spawnFn?: SpawnLike;
  checkBinary?: BinaryChecker;
  baseEnv?: NodeJS.ProcessEnv;
  /**
   * Refuse to run unless CLAUDE_CONFIG_DIR points at a dedicated personal config
   * dir (not the host default `~/.claude`, which may hold a work login, work hooks
   * and work plugins). Default true.
   */
  requireIsolatedConfig?: boolean;
  /** Overrides the host default config dir used for the isolation check (tests). */
  hostDefaultConfigDir?: string;
  /** The user's current model/effort pick, read at the start of every turn. */
  getSelection?: () => ModelSelection;
  /** Receives the subscription windows from every `rate_limit_event` the CLI emits. */
  onRateLimit?: (snapshot: ClaudeRateLimitSnapshot) => void;
  /** ADR 0039: allow branch pushes & PR creation/merge via guarded hooks + personal `gh` dir. */
  allowPrWorkflow?: boolean;
  personalGhConfigDir?: string;
  gitGuardHooksDir?: string;
  /** Load no MCP server or claude.ai connector in any turn (unattended runs, ADR 0053). */
  strictMcp?: boolean;
  /**
   * Reads `claude --help` for the probe (ADR 0051 decision 4). Default: run the CLI once.
   * Tests pass recorded help text.
   */
  readHelp?: () => Promise<string | undefined>;
  /**
   * The repo preflight: which of the repo's hooks and `.mcp.json` servers stay off for this
   * turn. Unset: none are switched off. A resolver that throws switches all of them off.
   */
  resolveRepoGuard?: (req: AgentRequest, cwd: string) => Promise<ClaudeRepoGuardFlags | undefined> | ClaudeRepoGuardFlags | undefined;
  /** Called whenever the guard's alerts change (the `--bare` alarm, a missing sign-in). */
  onGuardAlerts?: (alerts: ClaudeGuardAlert[]) => void;
  /**
   * The compiled brain core for `--append-system-prompt-file` (ADR 0051 decision 5), asked
   * before each turn. A request's own `systemPromptFile` wins.
   */
  resolveSystemPromptFile?: () => Promise<string | undefined> | string | undefined;
  /**
   * Absolute paths no turn may change (`core.md`, the CLI settings files; ADR 0042 decision
   * 12), from `hubProtectedFiles`. Secret `.env` reads are denied on every turn regardless.
   */
  protectedFiles?: string[];
}

/** Claude subscription usage, exactly as Claude Code's `rate_limit_event` reported it. */
export interface ClaudeRateLimitSnapshot {
  observedAt: string;
  status?: string;
  usingOverage?: boolean;
  windows: QuotaWindow[];
}

const CLAUDE_WINDOW_KEYS: Array<[string, QuotaWindow["window"]]> = [
  ["five_hour", "5h"],
  ["seven_day", "week"]
];

/**
 * Reads the 5-hour and 7-day windows from a `claude -p --output-format stream-json`
 * `rate_limit_event` (`rate_limit_info.unifiedWindows.*.utilization` is 0..1 and
 * `resetsAt` is epoch seconds). Returns undefined for any other line.
 */
export function parseClaudeRateLimitEvent(
  data: unknown,
  now: Date = new Date()
): ClaudeRateLimitSnapshot | undefined {
  if (!data || typeof data !== "object") return undefined;
  const rec = data as Record<string, unknown>;
  if (rec.type !== "rate_limit_event") return undefined;
  const info = rec.rate_limit_info as Record<string, unknown> | undefined;
  const unified = info?.unifiedWindows as Record<string, Record<string, unknown> | undefined> | undefined;
  if (!unified) return undefined;
  const windows: QuotaWindow[] = [];
  for (const [key, window] of CLAUDE_WINDOW_KEYS) {
    const w = unified[key];
    if (!w || typeof w.utilization !== "number" || !Number.isFinite(w.utilization)) continue;
    windows.push({
      window,
      usedFraction: Math.max(0, w.utilization),
      resetsAt:
        typeof w.resetsAt === "number" && w.resetsAt > 0
          ? new Date(w.resetsAt * 1000).toISOString()
          : null,
      status: typeof w.status === "string" ? w.status : undefined
    });
  }
  if (windows.length === 0) return undefined;
  const writtenAt = typeof rec.written_at === "string" ? rec.written_at : undefined;
  return {
    observedAt: writtenAt && !Number.isNaN(Date.parse(writtenAt)) ? writtenAt : now.toISOString(),
    status: typeof info?.status === "string" ? info.status : undefined,
    ...(typeof info?.isUsingOverage === "boolean" ? { usingOverage: info.isUsingOverage } : {}),
    windows
  };
}

/**
 * Explains why the configured Claude config dir is not an isolated personal one,
 * or returns undefined when it is.
 */
export function claudeConfigIsolationError(
  claudeConfigDir: string | undefined,
  hostDefaultConfigDir = path.join(os.homedir(), ".claude")
): string | undefined {
  const fix =
    "Set CLAUDE_CONFIG_DIR to a dedicated personal dir (e.g. ~/.claude-personal), then run `CLAUDE_CONFIG_DIR=~/.claude-personal claude` once and sign in with your personal account.";
  if (!claudeConfigDir?.trim()) {
    return `CLAUDE_CONFIG_DIR is not set, so \`claude\` would use the host default ~/.claude (its login, hooks and plugins). ${fix}`;
  }
  if (path.resolve(claudeConfigDir) === path.resolve(hostDefaultConfigDir)) {
    return `CLAUDE_CONFIG_DIR points at the host default ~/.claude. ${fix}`;
  }
  return undefined;
}

/**
 * Scrubs all ambient ANTHROPIC_*, CLAUDE_*, and work/company env vars so company
 * credentials can never leak into the child process, then applies only the
 * configured personal API key or personal CLAUDE_CONFIG_DIR.
 */
export function buildClaudeChildEnv(
  baseEnv: NodeJS.ProcessEnv,
  config: Pick<ClaudeCodeConfig, "personalAnthropicApiKey" | "claudeConfigDir">
): NodeJS.ProcessEnv {
  const clean = scrubPersonalEnv(baseEnv, [
    /^(ANTHROPIC|CLAUDE)_/i,
    /^PERSONAL_ANTHROPIC_API_KEY$/i,
    /^(GEMINI|GOOGLE)_API_KEY$/i,
    /^XAI_API_KEY$/i,
    /^AGY_/i
  ]);
  if (config.personalAnthropicApiKey) {
    clean.ANTHROPIC_API_KEY = config.personalAnthropicApiKey;
  }
  if (config.claudeConfigDir) {
    clean.CLAUDE_CONFIG_DIR = config.claudeConfigDir;
  }
  // ADR 0052 decision 7: no telemetry, error reporting or other non-essential calls. Checked on
  // 2.1.340: the `rate_limit_event` the usage bars read still arrives with this set.
  clean.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  // ADR 0042 decision 13: no /feedback, which can upload the session.
  clean.DISABLE_FEEDBACK_COMMAND = "1";
  // ADR 0051 decision 4 and ADR 0042 decision 11: the compiled brain replaces Claude's private
  // memory, so hub turns neither read nor write `projects/<dir>/memory/`. Its notes were moved
  // into the brain and docs/LESSONS.md first (kickoff slice 3).
  clean.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  return clean;
}

function shortTailPath(rawPath: string): string {
  const parts = rawPath.split(/[\\/]/).filter(Boolean);
  return parts.length <= 2 ? rawPath : parts.slice(-2).join("/");
}

function clipOneLine(text: string, max = 64): string {
  const clean = text.trim().split(/\r?\n/)[0] ?? "";
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function formatClaudeToolDetail(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const obj = input as Record<string, unknown>;
  const filePath =
    typeof obj.file_path === "string"
      ? obj.file_path
      : typeof obj.path === "string"
        ? obj.path
        : typeof obj.notebook_path === "string"
          ? obj.notebook_path
          : undefined;
  if (filePath?.trim()) return shortTailPath(filePath.trim());
  if (typeof obj.command === "string" && obj.command.trim()) {
    return clipOneLine(obj.command, 64);
  }
  if (typeof obj.pattern === "string" && obj.pattern.trim()) {
    return clipOneLine(obj.pattern, 48);
  }
  if (typeof obj.query === "string" && obj.query.trim()) {
    return clipOneLine(obj.query, 48);
  }
  if (typeof obj.url === "string" && obj.url.trim()) {
    try {
      const u = new URL(obj.url.trim());
      return clipOneLine(`${u.hostname}${u.pathname}`, 64);
    } catch {
      return clipOneLine(obj.url, 64);
    }
  }
  return undefined;
}

function sumClaudeContextTokens(usageObj: Record<string, unknown> | undefined): number {
  if (!usageObj) return 0;
  const input = typeof usageObj.input_tokens === "number" ? usageObj.input_tokens : 0;
  const cacheRead =
    typeof usageObj.cache_read_input_tokens === "number" ? usageObj.cache_read_input_tokens : 0;
  const cacheCreate =
    typeof usageObj.cache_creation_input_tokens === "number"
      ? usageObj.cache_creation_input_tokens
      : 0;
  return Math.max(0, input + cacheRead + cacheCreate);
}

function extractClaudeMessageContextUsage(
  message: { model?: string; usage?: Record<string, unknown> } | undefined
): ContextWindowUsage | undefined {
  const usedTokens = sumClaudeContextTokens(message?.usage);
  if (usedTokens <= 0) return undefined;
  const outputTokens =
    typeof message?.usage?.output_tokens === "number" ? message.usage.output_tokens : undefined;
  const cacheReadTokens =
    typeof message?.usage?.cache_read_input_tokens === "number" &&
    message.usage.cache_read_input_tokens > 0
      ? message.usage.cache_read_input_tokens
      : undefined;
  const cacheCreationTokens =
    typeof message?.usage?.cache_creation_input_tokens === "number" &&
    message.usage.cache_creation_input_tokens > 0
      ? message.usage.cache_creation_input_tokens
      : undefined;
  const model = typeof message?.model === "string" ? message.model : undefined;
  return {
    usedTokens,
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheCreationTokens !== undefined ? { cacheCreationTokens } : {}),
    ...(model ? { model } : {}),
    source: "claude"
  };
}

function extractClaudeContextUsage(data: Record<string, unknown>): ContextWindowUsage | undefined {
  if (data.type === "assistant") {
    return extractClaudeMessageContextUsage(
      data.message as { model?: string; usage?: Record<string, unknown> } | undefined
    );
  }

  if (data.type === "result") {
    const usageObj = data.usage as Record<string, unknown> | undefined;
    const iterations = Array.isArray(usageObj?.iterations)
      ? (usageObj.iterations as Array<Record<string, unknown>>)
      : [];
    const lastIter = iterations.length > 0 ? iterations[iterations.length - 1] : undefined;
    const hasSingleIterFallback = !lastIter && data.num_turns === 1;
    const refUsage =
      lastIter && sumClaudeContextTokens(lastIter) > 0
        ? lastIter
        : hasSingleIterFallback
          ? usageObj
          : undefined;
    const usedTokens = sumClaudeContextTokens(refUsage);

    const { contextWindow, model } = extractClaudeResultMeta(data);

    if (usedTokens <= 0) return undefined;
    const candidate: ContextWindowUsage = {
      usedTokens,
      ...(contextWindow ? { contextWindow } : {}),
      ...(typeof usageObj?.output_tokens === "number" ? { outputTokens: usageObj.output_tokens } : {}),
      ...(typeof refUsage?.cache_read_input_tokens === "number" && refUsage.cache_read_input_tokens > 0
        ? { cacheReadTokens: refUsage.cache_read_input_tokens }
        : {}),
      ...(typeof refUsage?.cache_creation_input_tokens === "number" &&
      refUsage.cache_creation_input_tokens > 0
        ? { cacheCreationTokens: refUsage.cache_creation_input_tokens }
        : {}),
      ...(model ? { model } : {}),
      source: "claude"
    };
    return sanitizeContextUsage(candidate, "claude", model) ?? undefined;
  }

  return undefined;
}

function extractClaudeResultMeta(data: Record<string, unknown>): {
  contextWindow?: number;
  model?: string;
} {
  let contextWindow: number | undefined;
  let model: string | undefined;
  const modelUsage = data.modelUsage as Record<string, Record<string, unknown> | undefined> | undefined;
  if (modelUsage && typeof modelUsage === "object") {
    for (const [key, entry] of Object.entries(modelUsage)) {
      if (!model && key) model = key;
      if (entry && typeof entry.contextWindow === "number" && entry.contextWindow > 0) {
        contextWindow = entry.contextWindow;
        model = key || model;
        break;
      }
    }
  }
  return { contextWindow, model };
}

const CLAUDE_RESUME_REFUSAL_PATTERNS: readonly RegExp[] = [
  /no conversation found/i,
  /conversation\b[^.\n]*\bnot found/i,
  /session\b[^.\n]*\bnot found/i,
  /could not find session/i,
  /invalid session id/i
];

const CLAUDE_RESUME_FALLBACK_NOTE =
  "The saved Claude session could not be resumed, so the turn continues in a fresh session with thread context.";

/** True when Claude CLI refused to resume the saved `--resume` session id. */
export function isClaudeResumeRefusal(error: string | undefined): boolean {
  if (!error) return false;
  return CLAUDE_RESUME_REFUSAL_PATTERNS.some((re) => re.test(error));
}

function extractClaudeRawUsage(data: Record<string, unknown>): {
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
} {
  const usageObj = data.usage as Record<string, unknown> | undefined;
  const inputTokens =
    typeof usageObj?.input_tokens === "number" ? usageObj.input_tokens : undefined;
  const outputTokens =
    typeof usageObj?.output_tokens === "number" ? usageObj.output_tokens : undefined;
  const costUsd = typeof data.total_cost_usd === "number" ? data.total_cost_usd : undefined;
  return { inputTokens, outputTokens, costUsd };
}

function parseClaudeStreamEvent(
  ev: Record<string, unknown>,
  agentId: string,
  sessionId: string | undefined,
  raw: Record<string, unknown>
): AgentEvent[] {
  if (ev.type === "message_start") {
    const message = ev.message as { model?: string; usage?: Record<string, unknown> } | undefined;
    const model = typeof message?.model === "string" ? message.model : undefined;
    const contextUsage = extractClaudeMessageContextUsage(message);
    if (!model && !contextUsage) return [];
    return [
      {
        type: "start",
        agent: agentId,
        conversationId: sessionId,
        ...(model ? { model } : {}),
        ...(contextUsage ? { contextUsage } : {}),
        raw
      }
    ];
  }

  if (ev.type === "content_block_delta") {
    const delta = ev.delta as { type?: string; text?: string; thinking?: string } | undefined;
    if (delta?.type === "thinking_delta" && typeof delta.thinking === "string" && delta.thinking) {
      return [{ type: "thinking", agent: agentId, text: delta.thinking, conversationId: sessionId, raw }];
    }
    if (
      typeof delta?.text === "string" &&
      (delta.type === undefined || delta.type === "text_delta")
    ) {
      if (delta.text === "" && raw !== ev) return [];
      return [{ type: "delta", agent: agentId, text: delta.text, conversationId: sessionId, raw }];
    }
    return [];
  }

  return [];
}

/**
 * Stateful filter over one Claude CLI process stream: tracks partial-message
 * deltas so trailing `assistant` summary blocks do not duplicate streamed
 * text or thinking, while preserving tool calls, context usage, and a
 * paragraph break between multi-step text outputs.
 */
export interface ClaudeStdinImageBlock {
  type: "image";
  source: {
    type: "base64";
    media_type: "image/png" | "image/jpeg";
    data: string;
  };
}

/**
 * Turns prepared pictures into Claude `--input-format stream-json` content blocks.
 * Validates Claude's documented size, dimension, count and turn-total caps fail-closed.
 */
export function claudeImageBlocks(
  images: readonly PreparedAttachmentImage[] | undefined
): ClaudeStdinImageBlock[] {
  if (!images || images.length === 0) return [];
  if (images.length > CLAUDE_IMAGE_MAX_PER_REQUEST) {
    throw new Error(
      `Claude allows at most ${CLAUDE_IMAGE_MAX_PER_REQUEST} pictures per turn (${images.length} attached).`
    );
  }
  const blocks: ClaudeStdinImageBlock[] = [];
  let totalBase64Bytes = 0;
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (img.mimeType !== "image/png" && img.mimeType !== "image/jpeg") {
      throw new Error(`Picture ${i + 1} has unsupported media type "${String(img.mimeType)}".`);
    }
    if (img.bytes.byteLength <= 0) {
      throw new Error(`Picture ${i + 1} is empty.`);
    }
    if (img.bytes.byteLength > CLAUDE_IMAGE_MAX_RAW_BYTES) {
      throw new Error(`Picture ${i + 1} exceeds Claude's 3.75 MB raw limit.`);
    }
    if (
      img.width <= 0 ||
      img.height <= 0 ||
      img.width > CLAUDE_IMAGE_MAX_EDGE_PX ||
      img.height > CLAUDE_IMAGE_MAX_EDGE_PX
    ) {
      throw new Error(
        `Picture ${i + 1} exceeds Claude's ${CLAUDE_IMAGE_MAX_EDGE_PX}px edge limit (${img.width}x${img.height}).`
      );
    }
    totalBase64Bytes += base64EncodedBytes(img.bytes.byteLength);
    if (totalBase64Bytes > CLAUDE_IMAGE_TOTAL_MAX_BASE64_BYTES) {
      throw new Error("Pictures exceed Claude's 24 MB turn limit.");
    }
    const data = Buffer.from(img.bytes.buffer, img.bytes.byteOffset, img.bytes.byteLength).toString(
      "base64"
    );
    blocks.push({
      type: "image",
      source: {
        type: "base64",
        media_type: img.mimeType,
        data
      }
    });
  }
  return blocks;
}

/** One user turn for `--input-format stream-json`: a single NDJSON line. */
export function claudeStdinMessage(
  prompt: string,
  images?: readonly PreparedAttachmentImage[]
): string {
  const content: Array<{ type: "text"; text: string } | ClaudeStdinImageBlock> = [
    { type: "text", text: prompt },
    ...claudeImageBlocks(images)
  ];
  return `${JSON.stringify({
    type: "user",
    message: { role: "user", content }
  })}\n`;
}

/** Flags that do not change the prompt's prefix. The model is recorded on its own; effort keeps the cache. */
const CLAUDE_TURN_FLAGS = new Set(["--resume", "--input-format", "--output-format", "--model", "--effort"]);

/**
 * What decides Claude's cached prefix, from the arguments of this run: each part on its own,
 * so a cache break can name the one that changed. Values that can hold text are hashed.
 */
export function claudePromptPrefix(args: readonly string[], cwd?: string): PromptPrefix {
  const prefix: PromptPrefix = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === "--print" || flag === "--verbose" || flag === "--include-partial-messages") continue;
    const values: string[] = [];
    // The prompt itself may start with a dash, so `-p` always takes the next argument.
    if (flag === "-p") {
      i++;
      continue;
    }
    while (i + 1 < args.length && !args[i + 1].startsWith("--")) values.push(args[++i]);
    if (CLAUDE_TURN_FLAGS.has(flag)) continue;
    if (flag === "--permission-mode") prefix.mode = values[0];
    else if (flag === "--disallowedTools") prefix.denied = hashPrefixPart(values);
    else if (flag === "--settings") prefix.settings = hashPrefixPart(values);
    else if (flag === "--append-system-prompt-file") prefix.brain = hashPrefixPart(readPrefixFile(values[0]));
    else rest.push(flag, ...values);
  }
  prefix.flags = hashPrefixPart(rest);
  if (cwd) prefix.folder = hashPrefixPart(cwd);
  return prefix;
}

/** The file's text, so an edited brain counts as a change even at the same path. */
function readPrefixFile(file: string | undefined): string {
  try {
    return file ? readFileSync(file, "utf8") : "";
  } catch {
    return file ?? "";
  }
}

function createClaudeStreamDeduper(agentId: string): (events: AgentEvent[]) => AgentEvent[] {
  let streamedTextInStep = false;
  let streamedThinkingInStep = false;
  let hasEmittedText = false;
  let gapPending = false;
  let tailNewlines = 0;

  const updateTail = (text: string) => {
    hasEmittedText = true;
    const match = text.match(/\n+$/);
    tailNewlines = match ? Math.min(2, match[0].length) : 0;
  };

  return (events) => {
    if (events.length === 0) return events;
    const out: AgentEvent[] = [];
    let preservedUsage = false;

    for (const ev of events) {
      const raw = ev.raw as { type?: string; event?: { type?: string; content_block?: { type?: string } } } | undefined;
      const rawType = raw?.type;
      const innerType = rawType === "stream_event" ? raw?.event?.type : rawType;

      if (innerType === "message_start") {
        streamedTextInStep = false;
        streamedThinkingInStep = false;
        if (hasEmittedText) gapPending = true;
        out.push(ev);
        continue;
      }

      if (rawType === "stream_event" || rawType === "content_block_delta") {
        if (ev.type === "thinking" && ev.text) {
          streamedThinkingInStep = true;
          out.push(ev);
        } else if (ev.type === "delta" && ev.text) {
          streamedTextInStep = true;
          let text = ev.text;
          if (gapPending) {
            const leading = text.match(/^\n+/)?.[0].length ?? 0;
            const needed = Math.max(0, 2 - tailNewlines - leading);
            if (needed > 0) text = `${"\n".repeat(needed)}${text}`;
            gapPending = false;
          }
          updateTail(text);
          out.push(text === ev.text ? ev : { ...ev, text });
        } else {
          out.push(ev);
        }
        continue;
      }

      if (rawType === "assistant") {
        const dropThinking = ev.type === "thinking" && streamedThinkingInStep;
        const dropMessage = ev.type === "message" && streamedTextInStep;
        if (dropThinking || dropMessage) {
          // If nothing else in this assistant message carries its contextUsage/model,
          // retain a metadata-only empty delta so telemetry still updates live.
          const hasSiblingKeeper = events.some(
            (other) =>
              other !== ev &&
              !(other.type === "thinking" && streamedThinkingInStep) &&
              !(other.type === "message" && streamedTextInStep)
          );
          if (!hasSiblingKeeper && !preservedUsage && (ev.contextUsage || ev.model)) {
            preservedUsage = true;
            out.push({
              type: "delta",
              agent: agentId,
              text: "",
              conversationId: ev.conversationId,
              ...(ev.contextUsage ? { contextUsage: ev.contextUsage } : {}),
              ...(ev.model ? { model: ev.model } : {}),
              raw: ev.raw
            });
          }
          continue;
        }
        if (ev.type === "message" && ev.text) {
          updateTail(ev.text);
        }
        out.push(ev);
        continue;
      }

      if (rawType === "user") {
        streamedTextInStep = false;
        streamedThinkingInStep = false;
        if (hasEmittedText) gapPending = true;
        out.push(ev);
        continue;
      }

      out.push(ev);
    }

    const sawAssistantLine = events.some((ev) => (ev.raw as { type?: string } | undefined)?.type === "assistant");
    if (sawAssistantLine) {
      streamedTextInStep = false;
      streamedThinkingInStep = false;
      if (hasEmittedText) gapPending = true;
    }

    return out;
  };
}

/**
 * Parses one NDJSON line emitted by `claude -p --output-format stream-json --verbose`.
 */
export function parseClaudeNdjsonLine(line: string, agentId = "claude"): AgentEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return [{ type: "delta", agent: agentId, text: `${trimmed}\n`, raw: line }];
  }

  const sessionId =
    typeof data.session_id === "string" ? data.session_id : undefined;

  if (data.type === "stream_event") {
    const inner = data.event as Record<string, unknown> | undefined;
    if (!inner || typeof inner !== "object" || Array.isArray(inner)) return [];
    return parseClaudeStreamEvent(inner, agentId, sessionId, data);
  }

  if (data.type === "error") {
    const errMsg =
      typeof data.error === "string"
        ? data.error
        : typeof (data.error as { message?: string } | undefined)?.message === "string"
          ? (data.error as { message: string }).message
          : JSON.stringify(data);
    return [
      {
        type: "error",
        agent: agentId,
        error: errMsg,
        conversationId: sessionId,
        usage: classifyUsageSignal({ agentId, error: errMsg }),
        raw: data
      }
    ];
  }

  if (data.type === "content_block_delta") {
    return parseClaudeStreamEvent(data, agentId, sessionId, data);
  }

  if (data.type === "assistant") {
    const message = data.message as
      | {
          content?: Array<{
            id?: string;
            type?: string;
            text?: string;
            thinking?: string;
            name?: string;
            input?: unknown;
          }>;
        }
      | undefined;
    const blocks = Array.isArray(message?.content) ? message.content : [];
    const contextUsage = extractClaudeContextUsage(data);
    const events: AgentEvent[] = [];
    for (const block of blocks) {
      if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) {
        events.push({
          type: "thinking",
          agent: agentId,
          text: block.thinking,
          conversationId: sessionId,
          ...(contextUsage ? { contextUsage } : {}),
          raw: data
        });
      } else if (block.type === "text" && typeof block.text === "string") {
        events.push({
          type: "message",
          agent: agentId,
          text: block.text,
          conversationId: sessionId,
          ...(contextUsage ? { contextUsage } : {}),
          raw: data
        });
      } else if (block.type === "tool_use" && typeof block.name === "string") {
        const toolDetail = formatClaudeToolDetail(block.input);
        const input = block.input as Record<string, unknown> | undefined;
        const toolPath = input?.file_path ?? input?.path;
        const toolCommand = input?.command;
        events.push({
          type: "tool",
          agent: agentId,
          text: block.name,
          ...(toolDetail ? { toolDetail } : {}),
          ...(typeof toolPath === "string" ? { toolPath } : {}),
          ...(typeof toolCommand === "string" ? { toolCommand } : {}),
          ...(typeof block.id === "string" ? { toolId: block.id } : {}),
          toolStatus: "running",
          conversationId: sessionId,
          ...(contextUsage ? { contextUsage } : {}),
          raw: data
        });
        if (block.name === "TodoWrite") {
          const todos = parseClaudeTodos(block.input);
          if (todos.length > 0) {
            events.push({
              type: "todos",
              agent: agentId,
              todos,
              conversationId: sessionId,
              raw: data
            });
          }
        }
      }
    }
    if (events.length > 0) return events;
    if (contextUsage) {
      return [{ type: "delta", agent: agentId, text: "", conversationId: sessionId, contextUsage, raw: data }];
    }
  }

  if (data.type === "user") {
    const message = data.message as
      | {
          content?: Array<{
            type?: string;
            tool_use_id?: string;
            is_error?: boolean;
            content?: unknown;
          }>;
        }
      | undefined;
    const blocks = Array.isArray(message?.content) ? message.content : [];
    const events: AgentEvent[] = [];
    for (const block of blocks) {
      if (block.type === "tool_result") {
        const toolOutput = clipToolOutput(block.content);
        const toolResult = data.tool_use_result as Record<string, unknown> | undefined;
        const rawToolOutput = toolOutputText(block.content) ||
          [toolResult?.stdout, toolResult?.stderr].filter((value) => typeof value === "string").join("\n");
        const reportedExit = toolResult?.exitCode ?? toolResult?.exit_code;
        const exitMatch = /^Exit code (\d+)\b/i.exec(rawToolOutput);
        const toolExitCode = Number.isInteger(reportedExit) ? Number(reportedExit)
          : exitMatch ? Number(exitMatch[1]) : !block.is_error ? 0 : undefined;
        events.push({
          type: "tool",
          agent: agentId,
          text: "tool_result",
          ...(typeof block.tool_use_id === "string" ? { toolId: block.tool_use_id } : {}),
          toolStatus: block.is_error ? "error" : "done",
          ...(toolOutput ? { toolOutput } : {}),
          ...(rawToolOutput ? { rawToolOutput } : {}),
          ...(toolExitCode !== undefined ? { toolExitCode } : {}),
          conversationId: sessionId,
          raw: data
        });
      }
    }
    if (events.length > 0) return events;
  }

  if (data.type === "result") {
    const resultText = typeof data.result === "string" ? data.result : undefined;
    const rawUsage = extractClaudeRawUsage(data);
    const contextUsage = extractClaudeContextUsage(data);
    const { contextWindow, model } = extractClaudeResultMeta(data);
    if (data.is_error === true) {
      const errMsg = resultText || "Claude CLI returned an error result";
      return [
        {
          type: "error",
          agent: agentId,
          error: errMsg,
          conversationId: sessionId,
          usage: classifyUsageSignal({ agentId, error: errMsg, rawUsage }),
          ...(contextUsage ? { contextUsage } : {}),
          ...(contextWindow ? { contextWindow } : {}),
          ...(model ? { model } : {}),
          raw: data
        }
      ];
    }
    return [
      {
        type: "done",
        agent: agentId,
        text: resultText,
        conversationId: sessionId,
        usage: classifyUsageSignal({ agentId, rawUsage }),
        ...(contextUsage ? { contextUsage } : {}),
        ...(contextWindow ? { contextWindow } : {}),
        ...(model ? { model } : {}),
        raw: data
      }
    ];
  }

  if (data.type === "system") {
    // Claude's own list of background work. It keeps the process open for these after `result`.
    if (data.subtype === "background_tasks_changed") {
      return Array.isArray(data.tasks) ? [{ type: "background", agent: agentId, conversationId: sessionId, openTasks: data.tasks.length }] : [];
    }
    const model = typeof data.model === "string" ? data.model : undefined;
    return [{
      type: "start", agent: agentId, conversationId: sessionId, ...(model ? { model } : {}),
      ...(data.subtype === "compact_boundary" ? { sessionCompacted: true } : {}), raw: data
    }];
  }

  return [{ type: "delta", agent: agentId, text: "", conversationId: sessionId, raw: data }];
}

/** Extracts structured items from Claude Code's TodoWrite tool input. */
export function parseClaudeTodos(input: unknown): PlanTodoItem[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) return [];
  const raw = (input as { todos?: unknown }).todos;
  if (!Array.isArray(raw)) return [];
  const out: PlanTodoItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const content = typeof obj.content === "string" ? obj.content.trim() : "";
    if (!content) continue;
    const rawStatus = typeof obj.status === "string" ? obj.status : "pending";
    const status: PlanTodoItem["status"] =
      rawStatus === "in_progress" || rawStatus === "completed" ? rawStatus : "pending";
    const activeForm =
      typeof obj.activeForm === "string" && obj.activeForm.trim()
        ? obj.activeForm.trim()
        : undefined;
    out.push({
      content,
      status,
      ...(activeForm ? { activeForm } : {})
    });
  }
  return out;
}

export class ClaudeCodeAdapter implements AgentAdapter {
  readonly id = "claude";
  readonly displayName = "Claude Code";
  readonly capabilities: readonly AgentCapability[] = [
    "code",
    "edits-files",
    "refactor",
    "test",
    "chat"
  ];
  readonly stub = false;
  readonly mode = "cli";

  private readonly bin: string;
  private readonly personalAnthropicApiKey?: string;
  private readonly claudeConfigDir?: string;
  private readonly defaultCwd?: string;
  private readonly editPermissionMode: "bypassPermissions" | "acceptEdits";
  private readonly spawnFn: SpawnLike;
  private cliProbe?: Promise<ClaudeCliProbe>;
  private readonly readHelp?: () => Promise<string | undefined>;
  private readonly resolveRepoGuard?: ClaudeCodeConfig["resolveRepoGuard"];
  private readonly resolveSystemPromptFile?: ClaudeCodeConfig["resolveSystemPromptFile"];
  private readonly checkPersonalLogin?: ClaudeCodeConfig["checkPersonalLogin"];
  private readonly onLoginRejected?: ClaudeCodeConfig["onLoginRejected"];
  private readonly onGuardAlerts?: (alerts: ClaudeGuardAlert[]) => void;
  private readonly alerts = new Map<ClaudeGuardAlert["id"], ClaudeGuardAlert>();
  private readonly checkBinary: BinaryChecker;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly requireIsolatedConfig: boolean;
  private readonly hostDefaultConfigDir?: string;
  private readonly getSelection?: () => ModelSelection;
  private readonly onRateLimit?: (snapshot: ClaudeRateLimitSnapshot) => void;
  private readonly allowPrWorkflow: boolean;
  private readonly personalGhConfigDir?: string;
  private readonly gitGuardHooksDir?: string;
  private readonly strictMcp: boolean;
  private readonly protectedFiles: string[];

  constructor(config: ClaudeCodeConfig = {}) {
    this.bin = config.bin || process.env.CLAUDE_BIN || "claude";
    this.personalAnthropicApiKey =
      config.personalAnthropicApiKey ?? process.env.PERSONAL_ANTHROPIC_API_KEY;
    this.claudeConfigDir = config.claudeConfigDir ?? process.env.CLAUDE_CONFIG_DIR;
    this.defaultCwd = config.cwd;
    const envPermMode = process.env.CLAUDE_EDIT_PERMISSION_MODE;
    this.editPermissionMode =
      config.editPermissionMode ??
      (envPermMode === "acceptEdits" ? "acceptEdits" : "bypassPermissions");
    this.spawnFn = config.spawnFn ?? defaultSpawn;
    this.checkBinary = config.checkBinary ?? defaultCheckBinary;
    this.baseEnv = config.baseEnv ?? process.env;
    this.requireIsolatedConfig = config.requireIsolatedConfig ?? true;
    this.hostDefaultConfigDir = config.hostDefaultConfigDir;
    this.getSelection = config.getSelection;
    this.onRateLimit = config.onRateLimit;
    this.allowPrWorkflow = Boolean(config.allowPrWorkflow);
    this.personalGhConfigDir = config.personalGhConfigDir;
    this.gitGuardHooksDir = config.gitGuardHooksDir;
    this.strictMcp = Boolean(config.strictMcp);
    this.protectedFiles = [...(config.protectedFiles ?? [])];
    this.readHelp = config.readHelp;
    this.resolveRepoGuard = config.resolveRepoGuard;
    this.resolveSystemPromptFile = config.resolveSystemPromptFile;
    this.checkPersonalLogin = config.checkPersonalLogin;
    this.onLoginRejected = config.onLoginRejected;
    this.onGuardAlerts = config.onGuardAlerts;
  }

  /** What needs Luka about the Claude guard right now, oldest first. */
  guardAlerts(): ClaudeGuardAlert[] {
    return [...this.alerts.values()].sort((a, b) => a.since.localeCompare(b.since));
  }

  private setAlert(id: ClaudeGuardAlert["id"], alert: ClaudeGuardAlert | undefined): void {
    const had = this.alerts.get(id);
    if (!alert && !had) return;
    if (alert && had && had.line === alert.line && had.level === alert.level) return;
    if (alert) this.alerts.set(id, had ? { ...alert, since: had.since } : alert);
    else this.alerts.delete(id);
    try {
      this.onGuardAlerts?.(this.guardAlerts());
    } catch {
      // An alert listener must never break a turn.
    }
  }

  /**
   * Reads `claude --help` once per process (the hub probes at startup too, so the alarm shows
   * before the first turn) and raises or clears the `--bare` alarm.
   */
  probeCli(): Promise<ClaudeCliProbe> {
    if (!this.cliProbe) {
      const read =
        this.readHelp ??
        (this.spawnFn === defaultSpawn
          ? () =>
              new Promise<string | undefined>((resolve) => {
                const env = buildClaudeChildEnv(this.baseEnv, {
                  personalAnthropicApiKey: this.personalAnthropicApiKey,
                  claudeConfigDir: this.claudeConfigDir
                });
                execFile(this.bin, ["--help"], { env, timeout: 5_000 }, (error, stdout) => {
                  resolve(error ? undefined : stdout);
                });
              })
          : // Custom spawns are used by tests and may have no host CLI.
            async () => undefined);
      this.cliProbe = read()
        .catch(() => undefined)
        .then((help) => {
          const probe = help === undefined ? CLAUDE_PROBE_UNAVAILABLE : parseClaudeHelp(help);
          this.setAlert("bare-default", bareDefaultAlert(probe, { personalApiKey: Boolean(this.personalAnthropicApiKey) }));
          return probe;
        });
    }
    return this.cliProbe;
  }

  /** The repo's hooks and servers that stay off for this turn. Fails closed. */
  private async repoGuardFlags(req: AgentRequest, cwd: string | undefined): Promise<ClaudeRepoGuardFlags | undefined> {
    if (!cwd || !this.resolveRepoGuard) return undefined;
    try {
      return await this.resolveRepoGuard(req, cwd);
    } catch {
      return claudeRepoGuardFlags(readClaudeRepoGuardItems(cwd), () => false);
    }
  }

  /** The model/effort for this turn: the request's own, else the user's saved pick. */
  resolveSelection(req: Pick<AgentRequest, "model" | "effort">): { model?: string; effort?: EffortLevel } {
    const saved = this.getSelection?.() ?? {};
    return { model: req.model || saved.model || undefined, effort: req.effort === null ? undefined : req.effort ?? saved.effort };
  }

  configError(): string | undefined {
    if (!this.requireIsolatedConfig) return undefined;
    return claudeConfigIsolationError(this.claudeConfigDir, this.hostDefaultConfigDir);
  }

  async diagnose(): Promise<string | undefined> {
    const configErr = this.configError();
    if (configErr) return configErr;
    if (!(await this.checkBinary(this.bin))) return `\`${this.bin}\` not found on PATH.`;
    return undefined;
  }

  async available(): Promise<boolean> {
    if (this.configError()) return false;
    return this.checkBinary(this.bin);
  }

  buildArgs(
    req: AgentRequest,
    excludeDynamicSections = false,
    guard: { keepSignInFlag?: string; repoGuard?: ClaudeRepoGuardFlags } = {}
  ): string[] {
    const prompt = formatPromptWithContext(req.prompt, req.context);
    const execMode = req.executionMode ?? "ask";
    // A persona is not a planner: it answers in `dontAsk`, where anything not
    // pre-approved is denied, with only its own read-only tools loaded.
    const persona = req.personaTools;
    // A side question is not one either, and it loads no tools at all. In `plan` the CLI
    // (seen on 2.1.340) also answers `--model haiku` with Sonnet, so the cheap calls were not cheap.
    const permissionMode =
      persona || req.sideQuestion ? "dontAsk" : execMode === "edit" ? this.editPermissionMode : "plan";
    const useStdin = Boolean(req.promptOverStdin || req.images?.length);
    const args = [
      // With files or pictures the turn goes over stdin (`claudeStdinMessage`), never in arguments.
      ...(useStdin ? ["--print", "--input-format", "stream-json"] : ["-p", prompt]),
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--permission-mode",
      permissionMode,
      "--disallowedTools",
      ...(this.allowPrWorkflow ? CLAUDE_PR_DISALLOWED_TOOLS : CLAUDE_DISALLOWED_TOOLS),
      ...claudeProtectedFileDenies(this.protectedFiles),
      ...(persona ? CLAUDE_PERSONA_DENIED_READS : [])
    ];
    if (excludeDynamicSections) args.push("--exclude-dynamic-system-prompt-sections");
    if (guard.keepSignInFlag) args.push(guard.keepSignInFlag);
    const guardSettings = claudeGuardSettingsArg(guard.repoGuard);
    if (guardSettings) args.push("--settings", guardSettings);
    const { model, effort } = this.resolveSelection(req);
    if (model) args.push("--model", model);
    if (effort) args.push("--effort", effort);
    if (req.sideQuestion) {
      // A /btw side question answers from the prompt alone: no built-in tools, no MCP
      // connectors (`--tools ""` leaves claude.ai connectors loaded), nothing saved.
      args.push("--tools", "", "--strict-mcp-config", "--no-session-persistence");
      // ADR 0061 decision 2: a side question may bring its own short system prompt in place of
      // Claude Code's default one. Never `--bare`: the personal sign-in and the guards stay.
      const systemPrompt = req.systemPrompt?.trim();
      if (systemPrompt) args.push("--system-prompt", systemPrompt);
    }
    if (persona) {
      const tools = [
        ...(persona.includes("read") ? ["Read", "Glob", "Grep"] : []),
        ...(persona.includes("web") ? ["WebSearch", "WebFetch"] : [])
      ];
      args.push("--tools", tools.join(","), "--strict-mcp-config", "--no-session-persistence");
      // Reads inside the working folder need no approval; the web tools do.
      if (persona.includes("web")) args.push("--allowedTools", "WebSearch", "WebFetch");
    }
    if (this.strictMcp && !req.sideQuestion && !persona) args.push("--strict-mcp-config");
    if (req.conversationId) {
      args.push("--resume", req.conversationId);
    }
    for (const dir of req.addDirs ?? []) {
      args.push("--add-dir", dir);
    }
    // Personas get the brain through the bundle like everyone else; a side question needs none.
    if (req.systemPromptFile && !req.sideQuestion) {
      args.push("--append-system-prompt-file", req.systemPromptFile);
    }
    return args;
  }

  stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    const refusal = this.configError() ?? editModeIdentityError(req.executionMode, req.gitIdentity);
    if (refusal) {
      return refusedStream(this.id, refusal);
    }
    const env = applyAgentGuards(
      buildClaudeChildEnv(this.baseEnv, {
        personalAnthropicApiKey: this.personalAnthropicApiKey,
        claudeConfigDir: this.claudeConfigDir
      }),
      {
        gitIdentity: req.gitIdentity,
        allowPrWorkflow: this.allowPrWorkflow,
        personalGhConfigDir: this.personalGhConfigDir,
        gitGuardHooksDir: this.gitGuardHooksDir
      }
    );
    const run = async function* (this: ClaudeCodeAdapter, r: AgentRequest): AsyncGenerator<AgentEvent> {
      let stdin: string | undefined;
      if (r.promptOverStdin || r.images?.length) {
        try {
          stdin = claudeStdinMessage(formatPromptWithContext(r.prompt, r.context), r.images);
        } catch (err) {
          yield* refusedStream(this.id, err instanceof Error ? err.message : String(err));
          return;
        }
      }
      if (this.checkPersonalLogin && !(await this.checkPersonalLogin())) {
        yield* refusedStream(this.id, "Check your personal Claude sign-in in Usage.");
        return;
      }
      const probe = await this.probeCli();
      // ADR 0051 decision 4: bare skips the personal sign-in. With no flag to keep it and no
      // API key Luka set himself, stop rather than let the CLI look for another credential.
      if (probe.bareDefault && !probe.keepSignInFlag && !this.personalAnthropicApiKey) {
        yield* refusedStream(
          this.id,
          "Claude Code now runs -p in bare mode, which skips your personal sign-in, and this version has no flag to turn that off. The hub stopped the turn instead of switching to an API key. See docs/claude-fallback.md."
        );
        return;
      }
      const cwd = r.cwd ?? this.defaultCwd;
      const repoGuard = await this.repoGuardFlags(r, cwd);
      // The brain core goes in the system prompt; a failed lookup only means it rides in the bundle.
      if (!r.systemPromptFile && this.resolveSystemPromptFile) {
        const file = await Promise.resolve(this.resolveSystemPromptFile()).catch(() => undefined);
        if (file) r = { ...r, systemPromptFile: file };
      }
      const dedupeEvents = createClaudeStreamDeduper(this.id);
      const args = this.buildArgs(r, probe.excludeDynamicSections, { keepSignInFlag: probe.keepSignInFlag, repoGuard });
      const readRequest = createClaudeRequestReader(claudePromptPrefix(args, cwd));
      const events = streamChildProcessNdjson({
        agentId: this.id,
        command: this.bin,
        args,
        cwd,
        env,
        signal: r.signal,
        spawnFn: this.spawnFn,
        ...(stdin !== undefined ? { stdin } : {}),
        parseLine: (line) => {
          const events = parseClaudeNdjsonLine(line, this.id);
          if (this.onRateLimit) {
            for (const ev of events) {
              const snapshot = parseClaudeRateLimitEvent(ev.raw);
              if (snapshot) {
                try {
                  this.onRateLimit(snapshot);
                } catch {
                  // Usage capture must never break a turn.
                }
              }
            }
          }
          return withEventPatch(dedupeEvents(events), this.id, readRequest(line));
        }
      });
      for await (const ev of events) {
        if (ev.type === "error" && isClaudeMissingSignIn(ev.error)) {
          if (this.onLoginRejected) this.onLoginRejected();
          else this.setAlert("signin-missing", missingSignInAlert());
        }
        else if (ev.type === "done") this.setAlert("signin-missing", undefined);
        yield ev;
      }
    };

    return streamWithFreshResumeRetry({
      agentId: this.id,
      req,
      isRefusal: isClaudeResumeRefusal,
      fallbackNote: CLAUDE_RESUME_FALLBACK_NOTE,
      run: run.bind(this)
    });
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    return collectStreamEvents(this.id, this.stream(req), req.onToolEvent);
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return this.send({
      prompt: formatHandoffPrompt(from, payload),
      context: payload.context,
      conversationId: payload.conversationId,
      cwd: payload.cwd,
      executionMode: payload.executionMode,
      gitIdentity: payload.gitIdentity,
      persona: payload.persona,
      workspaceName: payload.workspaceName,
      metadata: payload.metadata
    });
  }
}
