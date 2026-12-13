import { spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import type {
  AgentEvent,
  AgentId,
  AgentRequest,
  AgentResponse,
  ContextWindowUsage,
  FileChangeSummary,
  GrokPersonaMeta,
  HandoffPayload,
  UsageSignal
} from "../types.js";
import { TurnRequestMeter } from "./requestUsage.js";
import { classifyUsageSignal, sanitizeContextUsage } from "./usageParser.js";

const MAX_STDERR_CHARS = 64 * 1024;
const MAX_STDOUT_LINE_CHARS = 2 * 1024 * 1024;

export function appendBoundedTail(buf: string, addition: string, maxChars: number): string {
  if (!addition) return buf;
  const combined = buf + addition;
  return combined.length <= maxChars ? combined : combined.slice(-maxChars);
}

export function killProcessTree(child: { pid?: number; kill(signal?: NodeJS.Signals | number): boolean }): void {
  const pid = child.pid;
  const send = (sig: NodeJS.Signals) => {
    if (typeof pid === "number" && pid > 0 && process.platform !== "win32") {
      try {
        process.kill(-pid, sig);
        return;
      } catch {
        // Process may not be a group leader (e.g. test stub); fall through to direct kill.
      }
    }
    try {
      child.kill(sig);
    } catch {
      // Child already exited.
    }
  };
  send("SIGTERM");
  if (typeof pid === "number" && pid > 0) {
    const timer = setTimeout(() => send("SIGKILL"), 2000);
    timer.unref();
  }
}

export interface ChildProcessLike {
  pid?: number;
  stdin?: Writable | null;
  stdout: Readable | null;
  stderr: Readable | null;
  on(event: "error", listener: (err: Error) => void): this;
  on(event: "close", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export type SpawnLike = (
  command: string,
  args: string[],
  options: SpawnOptions
) => ChildProcessLike;

export type BinaryChecker = (bin: string) => Promise<boolean>;

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export const defaultSpawn: SpawnLike = (command, args, options) =>
  nodeSpawn(command, args, options) as unknown as ChildProcessLike;

export async function defaultCheckBinary(bin: string): Promise<boolean> {
  if (!bin) return false;
  if (bin.includes("/") || bin.includes(path.sep)) {
    try {
      await fs.access(bin, fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  const pathEnv = process.env.PATH ?? "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    try {
      await fs.access(path.join(dir, bin), fsConstants.X_OK);
      return true;
    } catch {
      // continue scanning PATH
    }
  }
  return false;
}

export function formatPromptWithContext(prompt: string, context?: string): string {
  if (!context?.trim()) return prompt;
  return `Shared hub context:\n${context.trim()}\n\nUser request:\n${prompt}`;
}

/**
 * Extracts a concise preview from a tool's output payload (string or Claude content blocks),
 * keeping the tail lines when long so recent command results stay readable.
 */
export function toolOutputText(raw: unknown): string {
  let text = "";
  if (typeof raw === "string") {
    text = raw;
  } else if (Array.isArray(raw)) {
    text = raw
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "text" in item && typeof (item as { text?: unknown }).text === "string") {
          return (item as { text: string }).text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.message === "string") text = obj.message;
    else if (typeof obj.output === "string") text = obj.output;
  }
  return text;
}

export function clipToolOutput(raw: unknown, max = 500): string | undefined {
  const trimmed = toolOutputText(raw).trim();
  if (!trimmed) return undefined;
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const tail = lines.length > 8 ? `…\n${lines.slice(-8).join("\n")}` : lines.join("\n");
  if (tail.length <= max) return tail;
  return `…${tail.slice(-(max - 1))}`;
}

export function formatHandoffPrompt(from: AgentId, payload: HandoffPayload): string {
  const instruction = payload.instruction?.trim() || "Continue and refine this work.";
  return [
    `Handoff from agent "${from}":`,
    instruction,
    "",
    "--- Previous agent output ---",
    payload.output
  ].join("\n");
}

/**
 * Formats a clean copy-ready prompt bundle for the iOS/web Grok app,
 * carrying persona role instructions, active workspace label, and merged hub context.
 */
export function formatGrokPackedPrompt(opts: {
  prompt: string;
  context?: string;
  transcript?: string;
  threadState?: string;
  persona?: GrokPersonaMeta;
  workspaceName?: string;
  conversationId?: string;
}): string {
  const lines: string[] = [];
  if (opts.persona) {
    lines.push(`Persona: ${opts.persona.handle} (${opts.persona.role})`);
    if (opts.persona.content?.trim()) {
      lines.push("", "--- Persona Instructions ---", opts.persona.content.trim());
    }
  }
  if (opts.workspaceName?.trim()) {
    lines.push("", `Workspace: ${opts.workspaceName.trim()}`);
  }
  if (opts.conversationId?.trim()) {
    lines.push(`Request ID: ${opts.conversationId.trim()}`);
  }
  if (opts.threadState?.trim()) {
    lines.push("", "--- Thread State ---", opts.threadState.trim());
  }
  if (opts.context?.trim()) {
    lines.push("", "--- Shared Hub Context ---", opts.context.trim());
  }
  if (opts.transcript?.trim()) {
    lines.push("", "--- Thread Transcript ---", opts.transcript.trim());
  }
  lines.push("", "--- Request ---", opts.prompt.trim());
  return lines.join("\n").trim();
}

/**
 * Appends a streamed chunk to accumulated progress text. Whole `message` blocks
 * (e.g. one per Claude assistant step) are separated by a blank line so
 * multi-step narration never runs together.
 */
export function appendProgressText(acc: string, ev: Pick<AgentEvent, "type" | "text">): string {
  if (!ev.text) return acc;
  if (ev.type === "delta") return acc + ev.text;
  if (ev.type === "message") {
    if (!acc) return ev.text;
    return acc.endsWith("\n\n") ? `${acc}${ev.text}` : `${acc.replace(/\n?$/, "\n")}\n${ev.text}`;
  }
  return acc;
}

/**
 * Picks the text to keep for a finished turn: the CLI's final `done` result when it
 * has one (Claude's `result`, agy's `result`), otherwise the accumulated progress.
 * Claude emits one `message` per step ("I'll look at the files…" before tool use),
 * so keeping only the first message would lose the actual answer.
 */
export function finalTurnText(progressText: string, doneText?: string): string {
  return doneText?.trim() ? doneText : progressText;
}

/**
 * A stream that refuses to run: emits `start` then a single `error`, without spawning.
 */
export async function* refusedStream(agentId: string, reason: string): AsyncIterable<AgentEvent> {
  yield { type: "start", agent: agentId };
  yield {
    type: "error",
    agent: agentId,
    error: reason,
    usage: {
      status: "error",
      code: "config_error",
      label: "Error",
      hint: reason
    }
  };
}

export async function collectStreamEvents(
  agentId: string,
  events: AsyncIterable<AgentEvent>,
  onToolEvent?: AgentRequest["onToolEvent"]
): Promise<AgentResponse> {
  let progressText = "";
  let doneText: string | undefined;
  let pendingText: string | undefined;
  let conversationId: string | undefined;
  let pending = false;
  let resultPath: string | undefined;
  let error: string | undefined;
  let usage: UsageSignal | undefined;
  let contextUsage: ContextWindowUsage | undefined;
  let sessionCompacted = false;
  const requestMeter = new TurnRequestMeter();
  let model: string | undefined;
  let contextWindow: number | undefined;
  let changedFiles: FileChangeSummary[] | undefined;
  let worktreePath: string | undefined;
  let worktreeBranch: string | undefined;
  let packedPrompt: string | undefined;
  let persona: GrokPersonaMeta | undefined;
  let webhookTriggered: boolean | undefined;
  let requestPath: string | undefined;
  let transcriptMode: AgentResponse["transcriptMode"];

  for await (const ev of events) {
    if (ev.type === "tool") onToolEvent?.(ev);
    sessionCompacted ||= Boolean(ev.sessionCompacted);
    requestMeter.add(ev);
    if (ev.conversationId) conversationId = ev.conversationId;
    if (ev.resultPath) resultPath = ev.resultPath;
    if (ev.usage) usage = ev.usage;
    if (ev.model) model = ev.model;
    if (typeof ev.contextWindow === "number" && ev.contextWindow > 0) {
      contextWindow = ev.contextWindow;
    }
    if (ev.contextUsage) {
      contextUsage = {
        ...contextUsage,
        ...ev.contextUsage,
        contextWindow: ev.contextUsage.contextWindow ?? contextUsage?.contextWindow ?? contextWindow,
        model: ev.contextUsage.model ?? contextUsage?.model ?? model
      };
    } else if (contextUsage && (ev.contextWindow || ev.model)) {
      contextUsage = {
        ...contextUsage,
        ...(ev.contextWindow && !contextUsage.contextWindow ? { contextWindow: ev.contextWindow } : {}),
        ...(ev.model && !contextUsage.model ? { model: ev.model } : {})
      };
    }
    if (ev.changedFiles) changedFiles = ev.changedFiles;
    if (ev.worktreePath) worktreePath = ev.worktreePath;
    if (ev.worktreeBranch) worktreeBranch = ev.worktreeBranch;
    if (ev.packedPrompt) packedPrompt = ev.packedPrompt;
    if (ev.persona) persona = ev.persona;
    if (ev.webhookTriggered !== undefined) webhookTriggered = ev.webhookTriggered;
    if (ev.requestPath) requestPath = ev.requestPath;
    if (ev.transcriptMode) transcriptMode = ev.transcriptMode;

    if (ev.type === "delta" || ev.type === "message") {
      progressText = appendProgressText(progressText, ev);
    } else if (ev.type === "pending") {
      pending = true;
      if (ev.text) pendingText = ev.text;
    } else if (ev.type === "done" && ev.text) {
      doneText = ev.text;
    } else if (ev.type === "error") {
      error = ev.error || "Unknown agent error";
    }
  }

  const text = finalTurnText(progressText, doneText) || pendingText || "";

  const safeContextUsage = contextUsage
    ? (sanitizeContextUsage(contextUsage, agentId, model) ?? undefined)
    : undefined;

  const requests = requestMeter.summary();

  return {
    agent: agentId,
    text,
    conversationId,
    pending: pending || undefined,
    ...(requests ? { requests } : {}),
    ...(sessionCompacted ? { sessionCompacted } : {}),
    resultPath,
    error,
    usage:
      usage ??
      classifyUsageSignal({
        agentId,
        pending,
        error
      }),
    ...(safeContextUsage ? { contextUsage: safeContextUsage } : {}),
    changedFiles,
    worktreePath,
    worktreeBranch,
    packedPrompt,
    persona,
    ...(webhookTriggered !== undefined ? { webhookTriggered } : {}),
    ...(requestPath ? { requestPath } : {}),
    ...(transcriptMode ? { transcriptMode } : {})
  };
}

export async function* streamChildProcessNdjson(opts: {
  agentId: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  spawnFn: SpawnLike;
  parseLine: (line: string) => AgentEvent[];
  /** Written to the child and closed right after. Missing: the child gets no stdin at all. */
  stdin?: string;
}): AsyncIterable<AgentEvent> {
  if (opts.signal?.aborted) {
    yield {
      type: "error",
      agent: opts.agentId,
      error: "Aborted",
      usage: classifyUsageSignal({ agentId: opts.agentId, error: "Aborted" })
    };
    return;
  }

  const child = opts.spawnFn(opts.command, opts.args, {
    cwd: opts.cwd,
    env: opts.env,
    detached: process.platform !== "win32",
    stdio: [opts.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"]
  });
  if (opts.stdin !== undefined && child.stdin) {
    // A child that refuses to start closes the pipe first; its own error is the one to show.
    child.stdin.on("error", () => undefined);
    child.stdin.end(opts.stdin);
  }

  const queue: AgentEvent[] = [{ type: "start", agent: opts.agentId }];
  let wake: (() => void) | null = null;
  let finished = false;
  let aborted = false;
  let childExited = false;
  let stdoutBuf = "";
  let stderrBuf = "";
  const stdoutDecoder = new StringDecoder("utf8");
  const stderrDecoder = new StringDecoder("utf8");
  let lastUsage: UsageSignal | undefined;
  let emittedError = false;
  let emittedDone = false;

  const wakeWaiter = () => {
    if (wake) {
      const fn = wake;
      wake = null;
      fn();
    }
  };

  const push = (...items: AgentEvent[]) => {
    if (items.length === 0) return;
    for (const item of items) {
      if (item.usage) lastUsage = item.usage;
      if (item.type === "error") emittedError = true;
      if (item.type === "done") emittedDone = true;
    }
    queue.push(...items);
    wakeWaiter();
  };

  const onAbort = () => {
    aborted = true;
    killProcessTree(child);
    const errMsg = "Aborted";
    push({
      type: "error",
      agent: opts.agentId,
      error: errMsg,
      usage: classifyUsageSignal({ agentId: opts.agentId, error: errMsg })
    });
    finished = true;
    wakeWaiter();
  };
  opts.signal?.addEventListener("abort", onAbort, { once: true });

  child.stdout?.on("data", (chunk: Buffer | string) => {
    if (aborted) return;
    const text = typeof chunk === "string" ? chunk : stdoutDecoder.write(chunk);
    stdoutBuf += text;
    if (stdoutBuf.length > MAX_STDOUT_LINE_CHARS && !stdoutBuf.includes("\n")) {
      stdoutBuf = stdoutBuf.slice(-MAX_STDOUT_LINE_CHARS);
    }
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      push(...opts.parseLine(line));
    }
  });

  child.stderr?.on("data", (chunk: Buffer | string) => {
    if (aborted) return;
    const text = typeof chunk === "string" ? chunk : stderrDecoder.write(chunk);
    stderrBuf = appendBoundedTail(stderrBuf, text, MAX_STDERR_CHARS);
  });

  child.on("error", (err: Error) => {
    childExited = true;
    if (aborted) return;
    push({
      type: "error",
      agent: opts.agentId,
      error: err.message,
      usage: classifyUsageSignal({
        agentId: opts.agentId,
        error: err.message,
        stderr: stderrBuf
      })
    });
    finished = true;
    wakeWaiter();
  });

  child.on("close", (code) => {
    childExited = true;
    if (aborted) {
      finished = true;
      wakeWaiter();
      return;
    }
    stdoutBuf += stdoutDecoder.end();
    stderrBuf = appendBoundedTail(stderrBuf, stderrDecoder.end(), MAX_STDERR_CHARS);
    if (stdoutBuf.trim()) {
      push(...opts.parseLine(stdoutBuf));
      stdoutBuf = "";
    }
    // The engine's own error (a usage limit, a refused resume) says more than the exit code
    // that follows it, so the exit adds an error only when none was reported.
    if (code !== 0 && code !== null && !emittedError) {
      const errText = stderrBuf.trim() || `${opts.command} exited with code ${code}`;
      push({
        type: "error",
        agent: opts.agentId,
        error: errText,
        usage: classifyUsageSignal({
          agentId: opts.agentId,
          error: errText,
          stderr: stderrBuf,
          exitCode: code
        })
      });
    } else if (!emittedError && !emittedDone) {
      push({
        type: "done",
        agent: opts.agentId,
        usage: lastUsage ?? classifyUsageSignal({ agentId: opts.agentId })
      });
    }
    finished = true;
    wakeWaiter();
  });

  try {
    while (!finished || queue.length > 0) {
      if (queue.length > 0) {
        yield queue.shift()!;
      } else if (!finished) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    }
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
    if (!childExited) {
      aborted = true;
      killProcessTree(child);
    }
  }
}

/**
 * Streams a turn that tries to resume a saved CLI conversation, holding initial
 * `start` events until the resume is accepted or refused. On refusal, emits a
 * single fallback notice and reruns once cleanly with `resumeFallbackContext`.
 */
export async function* streamWithFreshResumeRetry(opts: {
  agentId: string;
  req: AgentRequest;
  isRefusal: (error: string | undefined) => boolean;
  fallbackNote: string;
  run: (req: AgentRequest) => AsyncIterable<AgentEvent>;
}): AsyncIterable<AgentEvent> {
  const { agentId, req, isRefusal, fallbackNote, run } = opts;
  if (!req.conversationId || req.resumeFallbackContext === undefined) {
    yield* run(req);
    return;
  }

  const held: AgentEvent[] = [];
  let accepted = false;
  let refused = false;
  for await (const ev of run(req)) {
    if (accepted) {
      yield ev;
      continue;
    }
    const error = ev.type === "error" || ev.type === "done" ? ev.error : undefined;
    if (error && isRefusal(error)) {
      refused = true;
      break;
    }
    held.push(ev);
    if (ev.type !== "start") {
      accepted = true;
      for (const h of held) yield h;
      held.length = 0;
    }
  }
  if (!refused) {
    for (const h of held) yield h;
    return;
  }
  yield {
    type: "tool",
    agent: agentId,
    text: "Fresh conversation",
    toolDetail: fallbackNote,
    toolStatus: "done"
  };
  yield* run({ ...req, conversationId: undefined, context: req.resumeFallbackContext });
}
