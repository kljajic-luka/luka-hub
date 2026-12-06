import type {
  AgentAdapter,
  AgentCapability,
  AgentEvent,
  AgentId,
  AgentRequest,
  AgentResponse,
  HandoffPayload
} from "../types.js";
import {
  collectStreamEvents,
  defaultCheckBinary,
  defaultSpawn,
  formatHandoffPrompt,
  formatPromptWithContext,
  streamChildProcessNdjson,
  type BinaryChecker,
  type SpawnLike
} from "./spawnUtils.js";

export interface ClaudeCodeConfig {
  bin?: string;
  personalAnthropicApiKey?: string;
  claudeConfigDir?: string;
  cwd?: string;
  spawnFn?: SpawnLike;
  checkBinary?: BinaryChecker;
  baseEnv?: NodeJS.ProcessEnv;
}

/**
 * Scrubs all ambient ANTHROPIC_* and CLAUDE_* env vars so company credentials
 * can never leak into the child process, then applies only the configured
 * personal API key or personal CLAUDE_CONFIG_DIR.
 */
export function buildClaudeChildEnv(
  baseEnv: NodeJS.ProcessEnv,
  config: Pick<ClaudeCodeConfig, "personalAnthropicApiKey" | "claudeConfigDir">
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (/^(ANTHROPIC|CLAUDE)_/i.test(key) || key === "PERSONAL_ANTHROPIC_API_KEY") {
      continue;
    }
    clean[key] = value;
  }
  if (config.personalAnthropicApiKey) {
    clean.ANTHROPIC_API_KEY = config.personalAnthropicApiKey;
  }
  if (config.claudeConfigDir) {
    clean.CLAUDE_CONFIG_DIR = config.claudeConfigDir;
  }
  return clean;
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

  if (data.type === "error") {
    const errMsg =
      typeof data.error === "string"
        ? data.error
        : typeof (data.error as { message?: string } | undefined)?.message === "string"
          ? (data.error as { message: string }).message
          : JSON.stringify(data);
    return [{ type: "error", agent: agentId, error: errMsg, conversationId: sessionId, raw: data }];
  }

  if (data.type === "content_block_delta") {
    const delta = data.delta as { text?: string } | undefined;
    if (typeof delta?.text === "string") {
      return [{ type: "delta", agent: agentId, text: delta.text, conversationId: sessionId, raw: data }];
    }
  }

  if (data.type === "assistant") {
    const message = data.message as { content?: Array<{ type?: string; text?: string; name?: string }> } | undefined;
    const blocks = Array.isArray(message?.content) ? message.content : [];
    const events: AgentEvent[] = [];
    for (const block of blocks) {
      if (block.type === "text" && typeof block.text === "string") {
        events.push({ type: "message", agent: agentId, text: block.text, conversationId: sessionId, raw: data });
      } else if (block.type === "tool_use" && typeof block.name === "string") {
        events.push({ type: "tool", agent: agentId, text: block.name, conversationId: sessionId, raw: data });
      }
    }
    if (events.length > 0) return events;
  }

  if (data.type === "result") {
    const resultText = typeof data.result === "string" ? data.result : undefined;
    return [
      {
        type: "done",
        agent: agentId,
        text: resultText,
        conversationId: sessionId,
        raw: data
      }
    ];
  }

  if (data.type === "system") {
    return [{ type: "start", agent: agentId, conversationId: sessionId, raw: data }];
  }

  return [{ type: "delta", agent: agentId, text: "", conversationId: sessionId, raw: data }];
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
  private readonly spawnFn: SpawnLike;
  private readonly checkBinary: BinaryChecker;
  private readonly baseEnv: NodeJS.ProcessEnv;

  constructor(config: ClaudeCodeConfig = {}) {
    this.bin = config.bin || process.env.CLAUDE_BIN || "claude";
    this.personalAnthropicApiKey =
      config.personalAnthropicApiKey ?? process.env.PERSONAL_ANTHROPIC_API_KEY;
    this.claudeConfigDir = config.claudeConfigDir ?? process.env.CLAUDE_CONFIG_DIR;
    this.defaultCwd = config.cwd;
    this.spawnFn = config.spawnFn ?? defaultSpawn;
    this.checkBinary = config.checkBinary ?? defaultCheckBinary;
    this.baseEnv = config.baseEnv ?? process.env;
  }

  async available(): Promise<boolean> {
    return this.checkBinary(this.bin);
  }

  buildArgs(req: AgentRequest): string[] {
    const prompt = formatPromptWithContext(req.prompt, req.context);
    const args = ["-p", prompt, "--output-format", "stream-json", "--verbose"];
    if (req.conversationId) {
      args.push("--resume", req.conversationId);
    }
    return args;
  }

  stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    const env = buildClaudeChildEnv(this.baseEnv, {
      personalAnthropicApiKey: this.personalAnthropicApiKey,
      claudeConfigDir: this.claudeConfigDir
    });
    return streamChildProcessNdjson({
      agentId: this.id,
      command: this.bin,
      args: this.buildArgs(req),
      cwd: req.cwd ?? this.defaultCwd,
      env,
      signal: req.signal,
      spawnFn: this.spawnFn,
      parseLine: (line) => parseClaudeNdjsonLine(line, this.id)
    });
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    return collectStreamEvents(this.id, this.stream(req));
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return this.send({
      prompt: formatHandoffPrompt(from, payload),
      context: payload.context,
      conversationId: payload.conversationId,
      metadata: payload.metadata
    });
  }
}
