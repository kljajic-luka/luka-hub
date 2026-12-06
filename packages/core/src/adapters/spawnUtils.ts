import { spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import type { AgentEvent, AgentId, AgentResponse, HandoffPayload } from "../types.js";

export interface ChildProcessLike {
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

export async function collectStreamEvents(
  agentId: string,
  events: AsyncIterable<AgentEvent>
): Promise<AgentResponse> {
  let text = "";
  let conversationId: string | undefined;
  let pending = false;
  let resultPath: string | undefined;
  let error: string | undefined;

  for await (const ev of events) {
    if (ev.conversationId) conversationId = ev.conversationId;
    if (ev.resultPath) resultPath = ev.resultPath;
    if (ev.type === "delta" && ev.text) {
      text += ev.text;
    } else if (ev.type === "message" && ev.text) {
      text = text ? `${text}${ev.text}` : ev.text;
    } else if (ev.type === "pending") {
      pending = true;
      if (ev.text && !text) text = ev.text;
    } else if (ev.type === "done" && ev.text && !text) {
      text = ev.text;
    } else if (ev.type === "error") {
      error = ev.error || "Unknown agent error";
    }
  }

  return {
    agent: agentId,
    text,
    conversationId,
    pending: pending || undefined,
    resultPath,
    error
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
}): AsyncIterable<AgentEvent> {
  const child = opts.spawnFn(opts.command, opts.args, {
    cwd: opts.cwd,
    env: opts.env,
    stdio: ["ignore", "pipe", "pipe"]
  });

  const queue: AgentEvent[] = [{ type: "start", agent: opts.agentId }];
  let wake: (() => void) | null = null;
  let finished = false;
  let stdoutBuf = "";
  let stderrBuf = "";

  const push = (...items: AgentEvent[]) => {
    if (items.length === 0) return;
    queue.push(...items);
    if (wake) {
      const fn = wake;
      wake = null;
      fn();
    }
  };

  const onAbort = () => {
    child.kill("SIGTERM");
    push({ type: "error", agent: opts.agentId, error: "Aborted" });
    finished = true;
  };
  opts.signal?.addEventListener("abort", onAbort, { once: true });

  child.stdout?.on("data", (chunk: Buffer | string) => {
    stdoutBuf += chunk.toString();
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      push(...opts.parseLine(line));
    }
  });

  child.stderr?.on("data", (chunk: Buffer | string) => {
    stderrBuf += chunk.toString();
  });

  child.on("error", (err: Error) => {
    push({ type: "error", agent: opts.agentId, error: err.message });
    finished = true;
    if (wake) {
      const fn = wake;
      wake = null;
      fn();
    }
  });

  child.on("close", (code) => {
    if (stdoutBuf.trim()) {
      push(...opts.parseLine(stdoutBuf));
      stdoutBuf = "";
    }
    if (code !== 0 && code !== null) {
      push({
        type: "error",
        agent: opts.agentId,
        error: stderrBuf.trim() || `${opts.command} exited with code ${code}`
      });
    } else {
      push({ type: "done", agent: opts.agentId });
    }
    finished = true;
    if (wake) {
      const fn = wake;
      wake = null;
      fn();
    }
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
  }
}
