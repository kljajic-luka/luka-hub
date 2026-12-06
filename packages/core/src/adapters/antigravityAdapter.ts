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
  defaultCheckBinary,
  defaultSpawn,
  formatHandoffPrompt,
  formatPromptWithContext,
  streamChildProcessNdjson,
  type BinaryChecker,
  type SpawnLike
} from "./spawnUtils.js";

export interface AntigravityConfig {
  bin?: string;
  model?: string;
  workspace?: string;
  geminiApiKey?: string;
  spawnFn?: SpawnLike;
  checkBinary?: BinaryChecker;
  baseEnv?: NodeJS.ProcessEnv;
}

/**
 * Defensively parses NDJSON lines from `agy --output-format stream-json`.
 * Unknown JSON shapes or non-JSON lines fall back to raw text events.
 */
export function parseAntigravityNdjsonLine(line: string, agentId = "antigravity"): AgentEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return [{ type: "delta", agent: agentId, text: `${trimmed}\n`, raw: line }];
  }

  const conversationId =
    typeof data.conversationId === "string"
      ? data.conversationId
      : typeof data.conversation_id === "string"
        ? data.conversation_id
        : undefined;

  if (data.type === "error" || typeof data.error === "string") {
    return [
      {
        type: "error",
        agent: agentId,
        error: typeof data.error === "string" ? data.error : JSON.stringify(data),
        conversationId,
        raw: data
      }
    ];
  }

  if (data.type === "delta" && typeof data.text === "string") {
    return [{ type: "delta", agent: agentId, text: data.text, conversationId, raw: data }];
  }

  if (data.type === "message" && typeof data.text === "string") {
    return [{ type: "message", agent: agentId, text: data.text, conversationId, raw: data }];
  }

  if (typeof data.content === "string") {
    return [{ type: "delta", agent: agentId, text: data.content, conversationId, raw: data }];
  }

  if (typeof data.result === "string") {
    return [{ type: "done", agent: agentId, text: data.result, conversationId, raw: data }];
  }

  // Unknown JSON shape -> surface as raw text event so nothing is silently lost
  const fallbackText =
    typeof data.text === "string" ? data.text : `${JSON.stringify(data)}\n`;
  return [{ type: "delta", agent: agentId, text: fallbackText, conversationId, raw: data }];
}

export class AntigravityAdapter implements AgentAdapter {
  readonly id = "antigravity";
  readonly displayName = "Antigravity";
  readonly capabilities: readonly AgentCapability[] = [
    "code",
    "edits-files",
    "longContext",
    "research",
    "chat"
  ];
  readonly stub = false;
  readonly mode = "cli";

  private readonly bin: string;
  private readonly model: string;
  private readonly workspace?: string;
  private readonly geminiApiKey?: string;
  private readonly spawnFn: SpawnLike;
  private readonly checkBinary: BinaryChecker;
  private readonly baseEnv: NodeJS.ProcessEnv;

  constructor(config: AntigravityConfig = {}) {
    this.bin = config.bin || process.env.AGY_BIN || "agy";
    this.model = config.model || process.env.AGY_MODEL || "gemini-4-hydrogen-high";
    this.workspace = config.workspace || process.env.AGY_WORKSPACE || undefined;
    this.geminiApiKey = config.geminiApiKey ?? process.env.GEMINI_API_KEY;
    this.spawnFn = config.spawnFn ?? defaultSpawn;
    this.checkBinary = config.checkBinary ?? defaultCheckBinary;
    this.baseEnv = config.baseEnv ?? process.env;
  }

  async available(): Promise<boolean> {
    return this.checkBinary(this.bin);
  }

  buildArgs(req: AgentRequest, outputFormat: "stream-json" | "json"): string[] {
    const prompt = formatPromptWithContext(req.prompt, req.context);
    const args = [
      "-p",
      prompt,
      "--model",
      this.model,
      "--mode",
      "accept-edits",
      "--output-format",
      outputFormat
    ];
    if (req.conversationId) {
      args.push("--conversation", req.conversationId);
    }
    return args;
  }

  private buildEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...this.baseEnv };
    if (this.geminiApiKey) {
      env.GEMINI_API_KEY = this.geminiApiKey;
    }
    return env;
  }

  stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    return streamChildProcessNdjson({
      agentId: this.id,
      command: this.bin,
      args: this.buildArgs(req, "stream-json"),
      cwd: req.cwd ?? this.workspace,
      env: this.buildEnv(),
      signal: req.signal,
      spawnFn: this.spawnFn,
      parseLine: (line) => parseAntigravityNdjsonLine(line, this.id)
    });
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    return new Promise<AgentResponse>((resolve) => {
      const child = this.spawnFn(this.bin, this.buildArgs(req, "json"), {
        cwd: req.cwd ?? this.workspace,
        env: this.buildEnv(),
        stdio: ["ignore", "pipe", "pipe"]
      });

      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (chunk: Buffer | string) => {
        stdout += chunk.toString();
      });
      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderr += chunk.toString();
      });
      child.on("error", (err) => {
        resolve({ agent: this.id, text: "", error: err.message });
      });
      child.on("close", (code) => {
        if (code !== 0 && code !== null) {
          resolve({
            agent: this.id,
            text: stdout.trim(),
            error: stderr.trim() || `${this.bin} exited with code ${code}`
          });
          return;
        }
        const trimmed = stdout.trim();
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          const text =
            typeof parsed.text === "string"
              ? parsed.text
              : typeof parsed.result === "string"
                ? parsed.result
                : typeof parsed.response === "string"
                  ? parsed.response
                  : trimmed;
          const conversationId =
            typeof parsed.conversationId === "string"
              ? parsed.conversationId
              : typeof parsed.conversation_id === "string"
                ? parsed.conversation_id
                : undefined;
          resolve({ agent: this.id, text, conversationId, raw: parsed });
        } catch {
          resolve({ agent: this.id, text: trimmed, raw: trimmed });
        }
      });
    });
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
