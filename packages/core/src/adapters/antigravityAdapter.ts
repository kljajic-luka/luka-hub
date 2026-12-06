import { execFile } from "node:child_process";
import type {
  AgentAdapter,
  AgentCapability,
  AgentEvent,
  AgentId,
  AgentRequest,
  AgentResponse,
  EffortLevel,
  HandoffPayload,
  ModelSelection
} from "../types.js";
import {
  collectStreamEvents,
  defaultCheckBinary,
  defaultSpawn,
  refusedStream,
  formatHandoffPrompt,
  formatPromptWithContext,
  streamChildProcessNdjson,
  type BinaryChecker,
  type SpawnLike
} from "./spawnUtils.js";
import { classifyUsageSignal, scrubPersonalEnv } from "./usageParser.js";
import { applyAgentGuards, editModeIdentityError } from "./agentGuards.js";

export interface AntigravityConfig {
  bin?: string;
  model?: string;
  workspace?: string;
  geminiApiKey?: string;
  askMode?: string;
  editMode?: string;
  /**
   * Edit turns pass `--dangerously-skip-permissions` (Antigravity "turbo": file writes and
   * terminal commands auto-approved; headless agy otherwise denies every command). Default on.
   */
  editSkipPermissions?: boolean;
  spawnFn?: SpawnLike;
  checkBinary?: BinaryChecker;
  baseEnv?: NodeJS.ProcessEnv;
  /** Injected `agy --help` output (tests). Otherwise the real CLI is probed once. */
  helpText?: string;
  probeHelp?: (bin: string) => Promise<string>;
  /** The user's current model/effort pick, read at the start of every turn. */
  getSelection?: () => ModelSelection;
}

/** What the installed `agy` CLI actually supports, derived from `agy --help`. */
export interface AgyCliSupport {
  print: boolean;
  model: boolean;
  effort: boolean;
  mode: boolean;
  outputFormat: boolean;
  streamJson: boolean;
  conversation: boolean;
  skipPermissions: boolean;
  helpText: string;
}

function helpHasFlag(help: string, flag: string): boolean {
  const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[\\s,\\[])${escaped}(?![\\w-])`, "m").test(help);
}

export function parseAgyHelp(helpText: string): AgyCliSupport {
  return {
    print: helpHasFlag(helpText, "-p") || helpHasFlag(helpText, "--print") || helpHasFlag(helpText, "--prompt"),
    model: helpHasFlag(helpText, "--model"),
    effort: helpHasFlag(helpText, "--effort"),
    mode: helpHasFlag(helpText, "--mode"),
    outputFormat: helpHasFlag(helpText, "--output-format"),
    streamJson: /stream-json/.test(helpText),
    conversation: helpHasFlag(helpText, "--conversation"),
    skipPermissions: helpHasFlag(helpText, "--dangerously-skip-permissions"),
    helpText
  };
}

/**
 * Returns why the hub must refuse to drive this `agy`, or undefined when the flags
 * it depends on (non-interactive prompt + a mode switch that keeps Ask read-only)
 * are all present. Fails closed: an unknown CLI never runs.
 */
export function agySupportError(
  support: AgyCliSupport,
  modes: { askMode: string; editMode: string }
): string | undefined {
  const missing: string[] = [];
  if (!support.print) missing.push("-p/--print");
  if (!support.mode) missing.push("--mode");
  if (missing.length > 0) {
    return `Installed agy CLI does not list ${missing.join(", ")} in \`agy --help\`; refusing to run (Ask mode could not be kept read-only). Update AntigravityAdapter for this agy version.`;
  }
  const unknownModes = [modes.askMode, modes.editMode].filter((m) => !support.helpText.includes(m));
  if (unknownModes.length > 0) {
    return `\`agy --help\` does not mention mode(s) ${unknownModes.map((m) => `"${m}"`).join(", ")}; set AGY_ASK_MODE / AGY_EDIT_MODE to modes this agy supports.`;
  }
  return undefined;
}

function defaultProbeHelp(bin: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(bin, ["--help"], { timeout: 10_000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const out = `${stdout ?? ""}\n${stderr ?? ""}`.trim();
      resolve(err && !out ? "" : out);
    });
  });
}

/**
 * Scrubs work/company credentials and ambient Gemini/Google API keys before
 * spawning `agy`, applying at most a single explicit `GEMINI_API_KEY` (never
 * multi-account key rotation, per Google APIs ToS 2(d) and AGENTS.md Rule 4).
 */
export function buildAntigravityChildEnv(
  baseEnv: NodeJS.ProcessEnv,
  config: Pick<AntigravityConfig, "geminiApiKey">
): NodeJS.ProcessEnv {
  const clean = scrubPersonalEnv(baseEnv, [
    /^(ANTHROPIC|CLAUDE)_/i,
    /^PERSONAL_ANTHROPIC_API_KEY$/i,
    /^(GEMINI|GOOGLE)_API_KEY$/i,
    /^AGY_ACCOUNT$/i
  ]);
  if (config.geminiApiKey) {
    clean.GEMINI_API_KEY = config.geminiApiKey;
  }
  return clean;
}

function extractAgyRawUsage(data: Record<string, unknown>): {
  inputTokens?: number;
  outputTokens?: number;
} {
  const usageObj = data.usage as Record<string, unknown> | undefined;
  const inputTokens =
    typeof usageObj?.inputTokens === "number"
      ? usageObj.inputTokens
      : typeof usageObj?.input_tokens === "number"
        ? usageObj.input_tokens
        : undefined;
  const outputTokens =
    typeof usageObj?.outputTokens === "number"
      ? usageObj.outputTokens
      : typeof usageObj?.output_tokens === "number"
        ? usageObj.output_tokens
        : undefined;
  return { inputTokens, outputTokens };
}

/**
 * Reads agy's final result object (`--output-format json`, or the `result` event of
 * stream-json): `{conversation_id, status, response, usage, denied_actions?}`.
 * A non-SUCCESS status becomes an error; denied actions are appended as a note so a
 * blocked edit is never silently reported as done.
 */
export function interpretAgyResult(result: Record<string, unknown>): {
  text: string;
  error?: string;
  conversationId?: string;
} {
  const response = typeof result.response === "string" ? result.response : "";
  const status = typeof result.status === "string" ? result.status : "SUCCESS";
  const conversationId =
    typeof result.conversation_id === "string" ? result.conversation_id : undefined;
  const denied = Array.isArray(result.denied_actions)
    ? (result.denied_actions as Array<Record<string, unknown>>)
        .map((d) => String(d.display_name ?? d.action ?? ""))
        .filter(Boolean)
    : [];
  const note = denied.length
    ? `\n\n_Antigravity was not allowed to: ${[...new Set(denied)].join(", ")} (blocked in this mode)._`
    : "";
  const text = `${response.trimEnd()}${note}`.trim();
  if (status !== "SUCCESS") {
    return { text, error: `Antigravity finished with status ${status}`, conversationId };
  }
  return { text, conversationId };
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

  // agy 1.5.x stream-json: {"event":"init"|"step_update"|"result", ...}
  if (data.event === "step_update" && data.step_update && typeof data.step_update === "object") {
    const step = data.step_update as Record<string, unknown>;
    const stepConversation =
      typeof step.conversation_id === "string" ? step.conversation_id : conversationId;
    const text =
      step.step_type === "agent_response" && typeof step.text_delta === "string"
        ? step.text_delta
        : "";
    return [{ type: "delta", agent: agentId, text, conversationId: stepConversation, raw: data }];
  }
  if (data.event === "result" && data.result && typeof data.result === "object") {
    const result = data.result as Record<string, unknown>;
    const interpreted = interpretAgyResult(result);
    const rawUsage = extractAgyRawUsage(result);
    if (interpreted.error) {
      return [
        {
          type: "error",
          agent: agentId,
          error: interpreted.error,
          conversationId: interpreted.conversationId,
          usage: classifyUsageSignal({ agentId, error: interpreted.error, rawUsage }),
          raw: data
        }
      ];
    }
    return [
      {
        type: "done",
        agent: agentId,
        text: interpreted.text,
        conversationId: interpreted.conversationId,
        usage: classifyUsageSignal({ agentId, rawUsage }),
        raw: data
      }
    ];
  }
  if (data.event === "init") {
    return [{ type: "delta", agent: agentId, text: "", conversationId, raw: data }];
  }

  if (data.type === "error" || typeof data.error === "string") {
    const errMsg = typeof data.error === "string" ? data.error : JSON.stringify(data);
    return [
      {
        type: "error",
        agent: agentId,
        error: errMsg,
        conversationId,
        usage: classifyUsageSignal({ agentId, error: errMsg }),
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
    const rawUsage = extractAgyRawUsage(data);
    return [
      {
        type: "done",
        agent: agentId,
        text: data.result,
        conversationId,
        usage: classifyUsageSignal({ agentId, rawUsage }),
        raw: data
      }
    ];
  }

  // Unknown JSON shape (tool calls, progress, telemetry): keep it in `raw` for
  // debugging but never dump JSON blobs into the chat transcript.
  const fallbackText = typeof data.text === "string" ? data.text : "";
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
  private readonly askCliMode: string;
  private readonly editCliMode: string;
  private readonly editSkipPermissions: boolean;
  private readonly spawnFn: SpawnLike;
  private readonly checkBinary: BinaryChecker;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly probeHelp: (bin: string) => Promise<string>;
  private supportPromise: Promise<AgyCliSupport> | null = null;
  private readonly getSelection?: () => ModelSelection;

  constructor(config: AntigravityConfig = {}) {
    this.bin = config.bin || process.env.AGY_BIN || "agy";
    // Empty = let agy pick its own default model (no guessed model names).
    this.model = config.model ?? process.env.AGY_MODEL ?? "";
    this.workspace = config.workspace || process.env.AGY_WORKSPACE || undefined;
    this.geminiApiKey = config.geminiApiKey ?? process.env.GEMINI_API_KEY;
    this.askCliMode = config.askMode || process.env.AGY_ASK_MODE || "plan";
    this.editCliMode = config.editMode || process.env.AGY_EDIT_MODE || "accept-edits";
    this.editSkipPermissions =
      config.editSkipPermissions ?? process.env.AGY_EDIT_SKIP_PERMISSIONS !== "false";
    this.spawnFn = config.spawnFn ?? defaultSpawn;
    this.checkBinary = config.checkBinary ?? defaultCheckBinary;
    this.baseEnv = config.baseEnv ?? process.env;
    this.probeHelp = config.probeHelp ?? defaultProbeHelp;
    this.getSelection = config.getSelection;
    if (config.helpText !== undefined) {
      this.supportPromise = Promise.resolve(parseAgyHelp(config.helpText));
    }
  }

  /** Probes `agy --help` once (cached) to learn which flags really exist. */
  getCliSupport(): Promise<AgyCliSupport> {
    if (!this.supportPromise) {
      this.supportPromise = this.probeHelp(this.bin)
        .then(parseAgyHelp)
        .catch(() => parseAgyHelp(""));
    }
    return this.supportPromise;
  }

  private async supportError(): Promise<string | undefined> {
    if (!(await this.checkBinary(this.bin))) return `\`${this.bin}\` not found on PATH.`;
    const support = await this.getCliSupport();
    return agySupportError(support, { askMode: this.askCliMode, editMode: this.editCliMode });
  }

  async diagnose(): Promise<string | undefined> {
    return this.supportError();
  }

  async available(): Promise<boolean> {
    return !(await this.supportError());
  }

  /**
   * The model/effort for this turn: the request's own, else the user's saved pick,
   * else AGY_MODEL. agy resolves a base model (`gemini-4-neon`) plus `--effort` to the
   * matching level id (`gemini-4-neon-low`).
   */
  resolveSelection(req: Pick<AgentRequest, "model" | "effort">): { model?: string; effort?: EffortLevel } {
    const saved = this.getSelection?.() ?? {};
    return {
      model: req.model || saved.model || this.model || undefined,
      effort: req.effort ?? saved.effort
    };
  }

  buildArgs(
    req: AgentRequest,
    outputFormat: "stream-json" | "json",
    support?: AgyCliSupport
  ): string[] {
    const prompt = formatPromptWithContext(req.prompt, req.context);
    const cliMode = (req.executionMode ?? "ask") === "edit" ? this.editCliMode : this.askCliMode;
    // agy parses flags Go-style (parsing stops at the first non-flag argument), so every
    // option goes first and the prompt is the very last argument.
    const args: string[] = [];
    const { model, effort } = this.resolveSelection(req);
    if (model && (support?.model ?? true)) {
      args.push("--model", model);
    }
    if (effort && (support?.effort ?? true)) {
      args.push("--effort", effort);
    }
    args.push("--mode", cliMode);
    if (
      (req.executionMode ?? "ask") === "edit" &&
      this.editSkipPermissions &&
      (support?.skipPermissions ?? true)
    ) {
      args.push("--dangerously-skip-permissions");
    }
    if (support?.outputFormat ?? true) {
      const fmt = outputFormat === "stream-json" && support && !support.streamJson ? "json" : outputFormat;
      args.push("--output-format", fmt);
    }
    if (req.conversationId && (support?.conversation ?? true)) {
      args.push("--conversation", req.conversationId);
    }
    args.push("-p", prompt);
    return args;
  }

  private buildEnv(req: AgentRequest): NodeJS.ProcessEnv {
    return applyAgentGuards(
      buildAntigravityChildEnv(this.baseEnv, {
        geminiApiKey: this.geminiApiKey
      }),
      { gitIdentity: req.gitIdentity }
    );
  }

  private async refusal(req: AgentRequest): Promise<string | undefined> {
    return (await this.supportError()) ?? editModeIdentityError(req.executionMode, req.gitIdentity);
  }

  stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    return this.streamChecked(req);
  }

  private async *streamChecked(req: AgentRequest): AsyncIterable<AgentEvent> {
    const refusal = await this.refusal(req);
    if (refusal) {
      yield* refusedStream(this.id, refusal);
      return;
    }
    const support = await this.getCliSupport();
    yield* streamChildProcessNdjson({
      agentId: this.id,
      command: this.bin,
      args: this.buildArgs(req, "stream-json", support),
      cwd: req.cwd ?? this.workspace,
      env: this.buildEnv(req),
      signal: req.signal,
      spawnFn: this.spawnFn,
      parseLine: (line) => parseAntigravityNdjsonLine(line, this.id)
    });
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    const refusal = await this.refusal(req);
    if (refusal) {
      return collectStreamEvents(this.id, refusedStream(this.id, refusal));
    }
    const support = await this.getCliSupport();
    return new Promise<AgentResponse>((resolve) => {
      const child = this.spawnFn(this.bin, this.buildArgs(req, "json", support), {
        cwd: req.cwd ?? this.workspace,
        env: this.buildEnv(req),
        stdio: ["ignore", "pipe", "pipe"]
      });

      let stdout = "";
      let stderr = "";
      let settled = false;

      const finish = (res: AgentResponse) => {
        if (settled) return;
        settled = true;
        req.signal?.removeEventListener("abort", onAbort);
        resolve(res);
      };

      const onAbort = () => {
        child.kill("SIGTERM");
        finish({
          agent: this.id,
          text: stdout.trim(),
          error: "Aborted",
          usage: classifyUsageSignal({ agentId: this.id, error: "Aborted", stderr })
        });
      };
      req.signal?.addEventListener("abort", onAbort, { once: true });

      child.stdout?.on("data", (chunk: Buffer | string) => {
        stdout += chunk.toString();
      });
      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderr += chunk.toString();
      });
      child.on("error", (err) => {
        finish({
          agent: this.id,
          text: "",
          error: err.message,
          usage: classifyUsageSignal({ agentId: this.id, error: err.message, stderr })
        });
      });
      child.on("close", (code) => {
        if (code !== 0 && code !== null) {
          const errText = stderr.trim() || `${this.bin} exited with code ${code}`;
          finish({
            agent: this.id,
            text: stdout.trim(),
            error: errText,
            usage: classifyUsageSignal({
              agentId: this.id,
              error: errText,
              stderr,
              exitCode: code
            })
          });
          return;
        }
        const trimmed = stdout.trim();
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          if (typeof parsed.error === "string" && parsed.error.trim()) {
            finish({
              agent: this.id,
              text: "",
              error: parsed.error,
              usage: classifyUsageSignal({
                agentId: this.id,
                error: parsed.error,
                stderr
              }),
              raw: parsed
            });
            return;
          }
          if (typeof parsed.response === "string" || typeof parsed.status === "string") {
            const interpreted = interpretAgyResult(parsed);
            const rawUsage = extractAgyRawUsage(parsed);
            finish({
              agent: this.id,
              text: interpreted.text,
              error: interpreted.error,
              conversationId: interpreted.conversationId,
              usage: classifyUsageSignal({
                agentId: this.id,
                rawUsage,
                ...(interpreted.error ? { error: interpreted.error } : {})
              }),
              raw: parsed
            });
            return;
          }
          const text =
            typeof parsed.text === "string"
              ? parsed.text
              : typeof parsed.result === "string"
                ? parsed.result
                : trimmed;
          const conversationId =
            typeof parsed.conversationId === "string"
              ? parsed.conversationId
              : typeof parsed.conversation_id === "string"
                ? parsed.conversation_id
                : undefined;
          const rawUsage = extractAgyRawUsage(parsed);
          finish({
            agent: this.id,
            text,
            conversationId,
            usage: classifyUsageSignal({ agentId: this.id, rawUsage }),
            raw: parsed
          });
        } catch {
          finish({
            agent: this.id,
            text: trimmed,
            usage: classifyUsageSignal({ agentId: this.id }),
            raw: trimmed
          });
        }
      });
    });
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
