import { execFile } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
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
  ModelSelection
} from "../types.js";
import {
  appendBoundedTail,
  clipToolOutput,
  toolOutputText,
  collectStreamEvents,
  defaultCheckBinary,
  defaultSpawn,
  killProcessTree,
  refusedStream,
  formatHandoffPrompt,
  formatPromptWithContext,
  streamChildProcessNdjson,
  streamWithFreshResumeRetry,
  type BinaryChecker,
  type SpawnLike
} from "./spawnUtils.js";
import { agyRunTotals, createAgyRequestReader, hashPrefixPart, withEventPatch, type PromptPrefix } from "./requestUsage.js";
import { classifyUsageSignal, inferContextWindow, scrubPersonalEnv } from "./usageParser.js";
import { applyAgentGuards, editModeIdentityError } from "./agentGuards.js";

export interface AntigravityConfig {
  bin?: string;
  model?: string;
  workspace?: string;
  /**
   * Resolved once at the start of every turn: the home folder of the Google account the
   * turn runs on (ADR 0013, `.hub/agy-accounts/<n>/`). agy keeps its login per home
   * folder. Undefined = the host's own login. The hub also copies the conversation's
   * local files into that folder before answering, so `--conversation` can resume there.
   */
  resolveAccountHome?: (req: AgentRequest) => string | undefined | Promise<string | undefined>;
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
  /** ADR 0039: allow branch pushes & PR creation/merge via guarded hooks + personal `gh` dir. */
  allowPrWorkflow?: boolean;
  personalGhConfigDir?: string;
  gitGuardHooksDir?: string;
  /** Wrapper dir from `ensurePersonalGhWrapper` so isolated-HOME turns keep `gh` Keychain access. */
  ghShimDir?: string;
}

/** What the installed `agy` CLI actually supports, derived from `agy --help`. */
export interface AgyCliSupport {
  print: boolean;
  model: boolean;
  effort: boolean;
  mode: boolean;
  outputFormat: boolean;
  streamJson: boolean;
  /** Prompts over stdin (agy 1.5.x `--input-format stream-json`). */
  inputFormat: boolean;
  conversation: boolean;
  skipPermissions: boolean;
  addDir: boolean;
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
    inputFormat: helpHasFlag(helpText, "--input-format"),
    conversation: helpHasFlag(helpText, "--conversation"),
    skipPermissions: helpHasFlag(helpText, "--dangerously-skip-permissions"),
    addDir: helpHasFlag(helpText, "--add-dir"),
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
  const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const unknownModes = [modes.askMode, modes.editMode].filter(
    (m) => !new RegExp(`(^|[^\\w-])${escapeRe(m)}(?![\\w-])`).test(support.helpText)
  );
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

/** Env var supported by agy 1.5.25+ to bypass the OS keyring and store tokens in-folder. */
export const AGY_FORCE_FILE_TOKEN_STORAGE_ENV = "AGY_CLI_FORCE_FILE_TOKEN_STORAGE";

/**
 * Scrubs work/company credentials and every ambient Gemini/Google API key before
 * spawning `agy`, so turns always run on a Google AI Pro login (ADR 0013: no paid key).
 * `home` points the turn at one account's own home folder, where agy keeps that login,
 * and sets `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` so macOS Keychain writes never pop up
 * "Keychain Not Found" when `HOME` has no `Library/Keychains`.
 */
export function buildAntigravityChildEnv(
  baseEnv: NodeJS.ProcessEnv,
  config: { home?: string } = {}
): NodeJS.ProcessEnv {
  const blocked: RegExp[] = [
    /^(ANTHROPIC|CLAUDE)_/i,
    /^PERSONAL_ANTHROPIC_API_KEY$/i,
    /^(GEMINI|GOOGLE)_API_KEY$/i,
    /^GOOGLE_APPLICATION_CREDENTIALS$/i,
    /^(GOOGLE_CLOUD|VERTEX|GCLOUD)_/i,
    /^XAI_API_KEY$/i,
    /^AGY_ACCOUNT$/i
  ];
  if (config.home) {
    blocked.push(/^XDG_(CONFIG|DATA|CACHE|STATE)_HOME$/i);
  }
  const clean = scrubPersonalEnv(baseEnv, blocked);
  if (config.home) {
    clean.HOME = config.home;
    clean[AGY_FORCE_FILE_TOKEN_STORAGE_ENV] = "1";
  } else {
    // The host login lives in the Keychain. An inherited flag (e.g. a hub started from an
    // auto-run agent's shell) would point host turns at a token file that doesn't exist.
    delete clean[AGY_FORCE_FILE_TOKEN_STORAGE_ENV];
  }
  return clean;
}

/**
 * agy's answer when this login can't resume a conversation: `conversation "<id>" not
 * found` (checked on agy 1.5.25), or a permission error for another account's conversation.
 */
export function isAgyResumeRefusal(error: string | undefined): boolean {
  if (!error) return false;
  return (
    /conversation/i.test(error) &&
    /not found|no such|unknown|does not exist|permission|denied|forbidden|unauthori[sz]ed|not authori[sz]ed|\b40[34]\b/i.test(error)
  );
}

/** The `error` field of agy's JSON result, when stdout holds one. */
function agyJsonError(stdout: string): string | undefined {
  try {
    const parsed = JSON.parse(stdout.trim()) as { error?: unknown };
    return typeof parsed.error === "string" && parsed.error.trim() ? parsed.error.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The reply text of a failed agy run: the `response` field when stdout is agy's JSON
 * result (so the raw JSON never shows up as an answer), else stdout itself.
 */
export function agyFailedRunText(stdout: string): string {
  const trimmed = stdout.trim();
  if (!trimmed.startsWith("{")) return trimmed;
  try {
    const parsed = JSON.parse(trimmed) as { response?: unknown };
    return typeof parsed.response === "string" ? parsed.response.trim() : "";
  } catch {
    return trimmed;
  }
}

const RESUME_FALLBACK_NOTE =
  "This account could not resume the saved agy conversation, so the turn continues in a fresh conversation with a handoff brief.";

function shortAgyPath(rawPath: string): string {
  const parts = rawPath.split(/[\\/]/).filter(Boolean);
  return parts.length <= 2 ? rawPath : parts.slice(-2).join("/");
}

function clipAgyLine(text: string, max = 64): string {
  const clean = text.trim().split(/\r?\n/)[0] ?? "";
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function formatAgyToolDetail(toolInfo: unknown): string | undefined {
  if (!toolInfo || typeof toolInfo !== "object" || Array.isArray(toolInfo)) return undefined;
  const info = toolInfo as Record<string, unknown>;
  const params =
    info.parameters && typeof info.parameters === "object" && !Array.isArray(info.parameters)
      ? (info.parameters as Record<string, unknown>)
      : info;
  const pathVal =
    typeof params.Path === "string"
      ? params.Path
      : typeof params.TargetFile === "string"
        ? params.TargetFile
        : typeof params.SearchPath === "string"
          ? params.SearchPath
          : typeof params.DirectoryPath === "string"
            ? params.DirectoryPath
            : undefined;
  if (pathVal?.trim()) return shortAgyPath(pathVal.trim());
  const cmdVal =
    typeof params.CommandLine === "string"
      ? params.CommandLine
      : typeof params.Query === "string"
        ? params.Query
        : typeof params.Url === "string"
          ? params.Url
          : undefined;
  if (cmdVal?.trim()) return clipAgyLine(cmdVal, 64);
  return undefined;
}

function extractAgyContextUsage(usageObj: unknown): ContextWindowUsage | undefined {
  if (!usageObj || typeof usageObj !== "object" || Array.isArray(usageObj)) return undefined;
  const u = usageObj as Record<string, unknown>;
  const input =
    typeof u.input_tokens === "number"
      ? u.input_tokens
      : typeof u.inputTokens === "number"
        ? u.inputTokens
        : 0;
  const cacheRead =
    typeof u.cache_read_tokens === "number"
      ? u.cache_read_tokens
      : typeof u.cacheReadTokens === "number"
        ? u.cacheReadTokens
        : 0;
  const cacheCreation =
    typeof u.cache_creation_tokens === "number"
      ? u.cache_creation_tokens
      : typeof u.cache_write_tokens === "number"
        ? u.cache_write_tokens
        : typeof u.cacheCreationTokens === "number"
          ? u.cacheCreationTokens
          : typeof u.cacheWriteTokens === "number"
            ? u.cacheWriteTokens
            : 0;
  const usedTokens = Math.max(0, input + cacheRead + cacheCreation);
  if (usedTokens <= 0) return undefined;
  const outputTokens =
    typeof u.output_tokens === "number"
      ? u.output_tokens
      : typeof u.outputTokens === "number"
        ? u.outputTokens
        : undefined;
  const contextWindow =
    typeof u.context_window === "number" && u.context_window > 0
      ? u.context_window
      : typeof u.contextWindow === "number" && u.contextWindow > 0
        ? u.contextWindow
        : undefined;
  return {
    usedTokens,
    ...(contextWindow ? { contextWindow } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cacheRead > 0 ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheCreation > 0 ? { cacheCreationTokens: cacheCreation } : {}),
    source: "antigravity"
  };
}

/** Extracts non-cumulative window/model hints from an agy `result` payload. */
function extractAgyResultMeta(result: Record<string, unknown>): {
  contextWindow?: number;
  model?: string;
} {
  const usageObj =
    result.usage && typeof result.usage === "object" && !Array.isArray(result.usage)
      ? (result.usage as Record<string, unknown>)
      : undefined;
  const rawWindow =
    result.context_window ?? result.contextWindow ?? usageObj?.context_window ?? usageObj?.contextWindow;
  const contextWindow = typeof rawWindow === "number" && rawWindow > 0 ? rawWindow : undefined;
  const model = typeof result.model === "string" && result.model.trim() ? result.model.trim() : undefined;
  return { contextWindow, model };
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
export function interpretAgyResult(result: Record<string, unknown>, activeStepsSucceeded = false): {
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
  const historicalDagError = /^(ERROR|FAILED|FAILURE)$/i.test(status) &&
    activeStepsSucceeded && Boolean(response.trim()) && !result.error;
  if (status !== "SUCCESS" && !historicalDagError) {
    const detail = typeof result.error === "string" && result.error.trim() ? `: ${result.error.trim()}` : "";
    return { text, error: `Antigravity finished with status ${status}${detail}`, conversationId };
  }
  return { text, conversationId };
}

/** One user turn for `--input-format stream-json`. agy names the kind `event`, and takes text blocks only. */
export function agyStdinMessage(prompt: string): string {
  return `${JSON.stringify({
    event: "user",
    message: { role: "user", content: [{ type: "text", text: prompt }] }
  })}\n`;
}

/** What decides agy's cached prefix, from the arguments of this run. The prompt is always last. */
export function agyPromptPrefix(args: readonly string[], cwd?: string, home?: string): PromptPrefix {
  const prefix: PromptPrefix = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length && args[i] !== "-p"; i++) {
    const flag = args[i];
    if (flag === "--model" || flag === "--conversation" || flag === "--input-format" || flag === "--output-format") i++;
    else if (flag === "--mode") prefix.mode = args[++i];
    else if (flag === "--effort") prefix.effort = args[++i];
    else rest.push(flag);
  }
  prefix.flags = hashPrefixPart(rest);
  if (cwd) prefix.folder = hashPrefixPart(cwd);
  if (home) prefix.account = hashPrefixPart(home);
  return prefix;
}

/**
 * Defensively parses NDJSON lines from `agy --output-format stream-json`.
 * Unknown JSON shapes or non-JSON lines fall back to raw text events.
 */
export function parseAntigravityNdjsonLine(
  line: string, agentId = "antigravity", activeSteps?: Map<unknown, string>
): AgentEvent[] {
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
    const contextUsage = extractAgyContextUsage(step.usage);
    if (activeSteps && step.step_index !== undefined && typeof step.state === "string") {
      activeSteps.set(step.step_index, step.state);
    }

    if (step.step_type === "tool" && typeof step.tool_name === "string") {
      const toolId = step.step_index !== undefined ? String(step.step_index) : undefined;
      const toolDetail = formatAgyToolDetail(step.tool_info);
      const info = step.tool_info as Record<string, unknown> | undefined;
      const params = (info?.parameters ?? info) as Record<string, unknown> | undefined;
      const toolPath = params?.Path ?? params?.TargetFile ?? params?.SearchPath ?? params?.DirectoryPath;
      const toolCommand = params?.CommandLine;
      const toolInput = {
        ...(typeof toolPath === "string" ? { toolPath } : {}),
        ...(typeof toolCommand === "string" ? { toolCommand } : {})
      };
      if (step.state === "ACTIVE") {
        return [
          {
            type: "tool",
            agent: agentId,
            text: step.tool_name,
            ...(toolDetail ? { toolDetail } : {}),
            ...toolInput,
            ...(toolId ? { toolId } : {}),
            toolStatus: "running",
            conversationId: stepConversation,
            ...(contextUsage ? { contextUsage } : {}),
            raw: data
          }
        ];
      }
      if (step.state === "DONE" || step.state === "ERROR" || step.state === "FAILED") {
        const toolInfo =
          step.tool_info && typeof step.tool_info === "object" && !Array.isArray(step.tool_info)
            ? (step.tool_info as Record<string, unknown>)
            : undefined;
        const toolDurationMs =
          typeof step.duration_seconds === "number" && Number.isFinite(step.duration_seconds)
            ? Math.max(0, Math.round(step.duration_seconds * 1000))
            : undefined;
        const output = toolInfo?.output ?? toolInfo?.error;
        const toolOutput = clipToolOutput(output);
        const rawToolOutput = toolOutputText(output) || (output == null ? "" : JSON.stringify(output));
        const outputRecord = output as Record<string, unknown> | undefined;
        const toolExitCode = toolInfo?.exit_code ?? toolInfo?.exitCode ??
          outputRecord?.exit_code ?? outputRecord?.exitCode ?? step.exit_code;
        return [
          {
            type: "tool",
            agent: agentId,
            text: step.tool_name,
            ...(toolDetail ? { toolDetail } : {}),
            ...toolInput,
            ...(toolId ? { toolId } : {}),
            toolStatus: step.state === "DONE" ? "done" : "error",
            ...(toolDurationMs !== undefined ? { toolDurationMs } : {}),
            ...(toolOutput ? { toolOutput } : {}),
            ...(rawToolOutput ? { rawToolOutput } : {}),
            ...(Number.isInteger(toolExitCode) ? { toolExitCode: Number(toolExitCode) } : {}),
            conversationId: stepConversation,
            ...(contextUsage ? { contextUsage } : {}),
            raw: data
          }
        ];
      }
      return [
        {
          type: "delta",
          agent: agentId,
          text: "",
          conversationId: stepConversation,
          ...(contextUsage ? { contextUsage } : {}),
          raw: data
        }
      ];
    }

    const thinkingText =
      typeof step.thinking_delta === "string"
        ? step.thinking_delta
        : typeof step.thought === "string"
          ? step.thought
          : step.step_type === "thinking" && typeof step.text_delta === "string"
            ? step.text_delta
            : "";
    if (thinkingText) {
      return [
        {
          type: "thinking",
          agent: agentId,
          text: thinkingText,
          conversationId: stepConversation,
          ...(contextUsage ? { contextUsage } : {}),
          raw: data
        }
      ];
    }

    const text =
      step.step_type === "agent_response" && typeof step.text_delta === "string"
        ? step.text_delta
        : "";
    if (step.step_type === "agent_response" && step.state === "DONE" && text) {
      return [
        {
          type: "message",
          agent: agentId,
          text,
          conversationId: stepConversation,
          ...(contextUsage ? { contextUsage } : {}),
          raw: data
        }
      ];
    }
    return [
      {
        type: "delta",
        agent: agentId,
        text,
        conversationId: stepConversation,
        ...(contextUsage ? { contextUsage } : {}),
        raw: data
      }
    ];
  }
  if (data.event === "result" && data.result && typeof data.result === "object") {
    const result = data.result as Record<string, unknown>;
    const states = [...(activeSteps?.values() ?? [])];
    const interpreted = interpretAgyResult(result, states.includes("DONE") &&
      states.every((state) => state === "DONE"));
    const rawUsage = extractAgyRawUsage(result);
    // Do NOT emit result.usage as contextUsage: agy's `result.usage` is a cumulative
    // lifetime total across every step and prior turn in the conversation (causing 2M/1M+ counts).
    // Per-step prompt context is emitted by `step_update.usage`.
    const { contextWindow, model } = extractAgyResultMeta(result);
    if (interpreted.error) {
      return [
        {
          type: "error",
          agent: agentId,
          error: interpreted.error,
          conversationId: interpreted.conversationId,
          usage: classifyUsageSignal({ agentId, error: interpreted.error, rawUsage }),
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
        text: interpreted.text,
        conversationId: interpreted.conversationId,
        usage: classifyUsageSignal({ agentId, rawUsage }),
        ...(contextWindow ? { contextWindow } : {}),
        ...(model ? { model } : {}),
        raw: data
      }
    ];
  }
  if (data.event === "init") {
    const initObj =
      data.init && typeof data.init === "object" && !Array.isArray(data.init)
        ? (data.init as Record<string, unknown>)
        : undefined;
    const initModel = typeof initObj?.model === "string" ? initObj.model : undefined;
    return [
      {
        type: "start",
        agent: agentId,
        conversationId,
        ...(initModel ? { model: initModel } : {}),
        raw: data
      }
    ];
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
  private readonly resolveAccountHome?: AntigravityConfig["resolveAccountHome"];
  private readonly askCliMode: string;
  private readonly editCliMode: string;
  private readonly editSkipPermissions: boolean;
  private readonly spawnFn: SpawnLike;
  private readonly checkBinary: BinaryChecker;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly probeHelp: (bin: string) => Promise<string>;
  private supportPromise: Promise<AgyCliSupport> | null = null;
  private readonly getSelection?: () => ModelSelection;
  private readonly allowPrWorkflow: boolean;
  private readonly personalGhConfigDir?: string;
  private readonly gitGuardHooksDir?: string;
  private readonly ghShimDir?: string;

  constructor(config: AntigravityConfig = {}) {
    this.bin = config.bin || process.env.AGY_BIN || "agy";
    // Empty = let agy pick its own default model (no guessed model names).
    this.model = config.model ?? process.env.AGY_MODEL ?? "";
    this.workspace = config.workspace || process.env.AGY_WORKSPACE || undefined;
    this.resolveAccountHome = config.resolveAccountHome;
    this.askCliMode = config.askMode || process.env.AGY_ASK_MODE || "plan";
    this.editCliMode = config.editMode || process.env.AGY_EDIT_MODE || "accept-edits";
    this.editSkipPermissions =
      config.editSkipPermissions ?? process.env.AGY_EDIT_SKIP_PERMISSIONS !== "false";
    this.spawnFn = config.spawnFn ?? defaultSpawn;
    this.checkBinary = config.checkBinary ?? defaultCheckBinary;
    this.baseEnv = config.baseEnv ?? process.env;
    this.probeHelp = config.probeHelp ?? defaultProbeHelp;
    this.getSelection = config.getSelection;
    this.allowPrWorkflow = Boolean(config.allowPrWorkflow);
    this.personalGhConfigDir = config.personalGhConfigDir;
    this.gitGuardHooksDir = config.gitGuardHooksDir;
    this.ghShimDir = config.ghShimDir;
    if (config.helpText !== undefined) {
      this.supportPromise = Promise.resolve(parseAgyHelp(config.helpText));
    }
  }

  /** Probes `agy --help` once (cached on success; transient empty/failed probes retry). */
  getCliSupport(): Promise<AgyCliSupport> {
    if (!this.supportPromise) {
      const pending = this.probeHelp(this.bin)
        .then((text) => {
          const parsed = parseAgyHelp(text);
          if (!text.trim() && this.supportPromise === pending) {
            this.supportPromise = null;
          }
          return parsed;
        })
        .catch(() => {
          if (this.supportPromise === pending) {
            this.supportPromise = null;
          }
          return parseAgyHelp("");
        });
      this.supportPromise = pending;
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
      effort: req.effort === null ? undefined : req.effort ?? saved.effort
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
    if (support?.addDir ?? true) {
      for (const dir of req.addDirs ?? []) args.push("--add-dir", dir);
    }
    if (req.promptOverStdin) args.push("--input-format", "stream-json", "-p", "");
    else args.push("-p", prompt);
    return args;
  }

  private buildEnv(req: AgentRequest, home: string | undefined): NodeJS.ProcessEnv {
    return applyAgentGuards(buildAntigravityChildEnv(this.baseEnv, { home }), {
      gitIdentity: req.gitIdentity,
      allowPrWorkflow: this.allowPrWorkflow,
      personalGhConfigDir: this.personalGhConfigDir,
      gitGuardHooksDir: this.gitGuardHooksDir,
      ghShimDir: home ? this.ghShimDir : undefined
    });
  }

  /** The account home for this turn, or an error that refuses the turn (never a silent fallback). */
  private async accountHome(req: AgentRequest): Promise<{ home?: string; error?: string }> {
    if (!this.resolveAccountHome) return {};
    try {
      const home = await this.resolveAccountHome(req);
      return home ? { home } : {};
    } catch (err) {
      return { error: `Could not prepare the Google account for this turn: ${(err as Error).message}` };
    }
  }

  private async refusal(req: AgentRequest): Promise<string | undefined> {
    const refused = (await this.supportError()) ?? editModeIdentityError(req.executionMode, req.gitIdentity);
    if (refused || !req.promptOverStdin) return refused;
    const support = await this.getCliSupport();
    return support.inputFormat && support.streamJson
      ? undefined
      : "This Antigravity CLI cannot take files over stdin. Update agy, or send the file to another agent.";
  }

  /** The same turn in a fresh conversation, carrying the handoff brief instead of the resume. */
  private freshRetry(req: AgentRequest): AgentRequest {
    return { ...req, conversationId: undefined, context: req.resumeFallbackContext };
  }

  private canRetryFresh(req: AgentRequest): boolean {
    return Boolean(req.conversationId) && req.resumeFallbackContext !== undefined;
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
    const account = await this.accountHome(req);
    if (account.error) {
      yield* refusedStream(this.id, account.error);
      return;
    }
    const support = await this.getCliSupport();
    const env = this.buildEnv(req, account.home);
    const run = (r: AgentRequest) => {
      const activeSteps = new Map<unknown, string>();
      const args = this.buildArgs(r, "stream-json", support);
      const readRequest = createAgyRequestReader(agyPromptPrefix(args, r.cwd ?? this.workspace, account.home));
      return streamChildProcessNdjson({
        agentId: this.id,
        command: this.bin,
        args,
        cwd: r.cwd ?? this.workspace,
        env,
        signal: r.signal,
        spawnFn: this.spawnFn,
        ...(r.promptOverStdin ? { stdin: agyStdinMessage(formatPromptWithContext(r.prompt, r.context)) } : {}),
        parseLine: (line) => withEventPatch(parseAntigravityNdjsonLine(line, this.id, activeSteps), this.id, readRequest(line))
      });
    };

    yield* streamWithFreshResumeRetry({
      agentId: this.id,
      req,
      isRefusal: isAgyResumeRefusal,
      fallbackNote: RESUME_FALLBACK_NOTE,
      run
    });
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    const refusal = await this.refusal(req);
    if (refusal) {
      return collectStreamEvents(this.id, refusedStream(this.id, refusal));
    }
    const account = await this.accountHome(req);
    if (account.error) {
      return collectStreamEvents(this.id, refusedStream(this.id, account.error));
    }
    const support = await this.getCliSupport();
    if ((req.onToolEvent || req.promptOverStdin) && support.streamJson) {
      return collectStreamEvents(this.id, this.stream(req), req.onToolEvent);
    }
    const env = this.buildEnv(req, account.home);
    const first = await this.sendOnce(req, env, support);
    if (this.canRetryFresh(req) && isAgyResumeRefusal(first.error)) {
      return this.sendOnce(this.freshRetry(req), env, support);
    }
    return first;
  }

  private sendOnce(req: AgentRequest, env: NodeJS.ProcessEnv, support: AgyCliSupport): Promise<AgentResponse> {
    if (req.signal?.aborted) {
      return Promise.resolve({
        agent: this.id,
        text: "",
        error: "Aborted",
        usage: classifyUsageSignal({ agentId: this.id, error: "Aborted" })
      });
    }
    return new Promise<AgentResponse>((resolve) => {
      const child = this.spawnFn(this.bin, this.buildArgs(req, "json", support), {
        cwd: req.cwd ?? this.workspace,
        env,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"]
      });

      const MAX_JSON_STDOUT = 8 * 1024 * 1024;
      const MAX_STDERR = 64 * 1024;
      let stdout = "";
      let stderr = "";
      const stdoutDecoder = new StringDecoder("utf8");
      const stderrDecoder = new StringDecoder("utf8");
      let settled = false;
      const selection = this.resolveSelection(req);

      const finish = (res: AgentResponse) => {
        if (settled) return;
        settled = true;
        req.signal?.removeEventListener("abort", onAbort);
        resolve(res);
      };

      const onAbort = () => {
        killProcessTree(child);
        finish({
          agent: this.id,
          text: stdout.trim(),
          error: "Aborted",
          usage: classifyUsageSignal({ agentId: this.id, error: "Aborted", stderr })
        });
      };
      req.signal?.addEventListener("abort", onAbort, { once: true });

      child.stdout?.on("data", (chunk: Buffer | string) => {
        const text = typeof chunk === "string" ? chunk : stdoutDecoder.write(chunk);
        if (stdout.length < MAX_JSON_STDOUT) {
          stdout += text.slice(0, MAX_JSON_STDOUT - stdout.length);
        }
      });
      child.stderr?.on("data", (chunk: Buffer | string) => {
        const text = typeof chunk === "string" ? chunk : stderrDecoder.write(chunk);
        stderr = appendBoundedTail(stderr, text, MAX_STDERR);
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
        stdout += stdoutDecoder.end();
        stderr = appendBoundedTail(stderr, stderrDecoder.end(), MAX_STDERR);
        if (code !== 0 && code !== null) {
          const errText = agyJsonError(stdout) || stderr.trim() || `${this.bin} exited with code ${code}`;
          finish({
            agent: this.id,
            text: agyFailedRunText(stdout),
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
          const parsedModel =
            typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : selection.model;
          const contextWindow = inferContextWindow(this.id, parsedModel);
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
            const requests = req.conversationId ? undefined : agyRunTotals(parsed, parsedModel);
            const contextUsage =
              rawUsage?.inputTokens !== undefined
                ? {
                    usedTokens: rawUsage.inputTokens,
                    contextWindow,
                    outputTokens: rawUsage.outputTokens,
                    model: parsedModel,
                    source: this.id
                  }
                : undefined;
            finish({
              agent: this.id,
              text: interpreted.text,
              error: interpreted.error,
              conversationId: interpreted.conversationId,
              ...(contextUsage ? { contextUsage } : {}),
              ...(requests ? { requests } : {}),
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
          const contextUsage =
            rawUsage?.inputTokens !== undefined
              ? {
                  usedTokens: rawUsage.inputTokens,
                  contextWindow,
                  outputTokens: rawUsage.outputTokens,
                  model: parsedModel,
                  source: this.id
                }
              : undefined;
          finish({
            agent: this.id,
            text,
            conversationId,
            ...(contextUsage ? { contextUsage } : {}),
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
