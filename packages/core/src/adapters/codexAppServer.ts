import type { SpawnOptions } from "node:child_process";
import { appendBoundedTail, killProcessTree, type ChildProcessLike, type SpawnLike } from "./spawnUtils.js";

/**
 * JSON-RPC 2.0 over stdio to `codex app-server` (ADR 0051 A01).
 *
 * Messages are newline-delimited JSON. The client sends requests (with `id`) and
 * notifications (without); the server answers requests, sends notifications, and sends
 * its own requests (approvals), which the client must answer.
 *
 * Checked against codex-cli 0.175.0 (`codex app-server generate-ts`). The hub never
 * reads `~/.codex/auth.json`: the app-server uses Luka's own `codex login`.
 */

export interface CodexRpcMessage {
  jsonrpc?: "2.0";
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

export class CodexRpcError extends Error {
  constructor(
    readonly method: string,
    message: string,
    readonly code?: number
  ) {
    super(`${method}: ${message}`);
  }
}

export interface CodexAppServerOptions {
  bin: string;
  cwd?: string;
  env: NodeJS.ProcessEnv;
  spawnFn: SpawnLike;
  /** How long one request may wait for its answer. Turns stream through notifications, so this stays short. */
  requestTimeoutMs?: number;
  clientVersion?: string;
}

type NotificationListener = (method: string, params: unknown) => void;
/** Answers a server request; return undefined to decline with an error. */
type ServerRequestHandler = (method: string, params: unknown) => unknown;

/** One `codex app-server` child; one per hub turn, so each turn gets its own guarded env. */
export class CodexAppServer {
  private child?: ChildProcessLike;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { method: string; resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private readonly listeners = new Set<NotificationListener>();
  private serverRequestHandler: ServerRequestHandler = () => undefined;
  private stderrTail = "";
  /** The CLI's own version, from the handshake (`luka_hub/0.175.0 (...)`). */
  cliVersion?: string;
  private exitError?: Error;
  private readonly exitListeners = new Set<(err: Error) => void>();

  constructor(private readonly opts: CodexAppServerOptions) {}

  get stderr(): string {
    return this.stderrTail;
  }

  get exited(): boolean {
    return this.exitError !== undefined;
  }

  onNotification(listener: NotificationListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onExit(listener: (err: Error) => void): () => void {
    if (this.exitError) listener(this.exitError);
    else this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  onServerRequest(handler: ServerRequestHandler): void {
    this.serverRequestHandler = handler;
  }

  /** Spawns the server and runs the `initialize` handshake. */
  async start(): Promise<Record<string, unknown>> {
    const spawnOptions: SpawnOptions = {
      cwd: this.opts.cwd,
      env: this.opts.env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32"
    };
    const child = this.opts.spawnFn(this.opts.bin, ["app-server"], spawnOptions);
    this.child = child;
    child.stdout?.setEncoding?.("utf8");
    child.stdout?.on("data", (chunk: Buffer | string) => this.onData(String(chunk)));
    child.stderr?.on("data", (chunk: Buffer | string) => {
      this.stderrTail = appendBoundedTail(this.stderrTail, String(chunk), 4000);
    });
    child.on("error", (err) => this.fail(err));
    child.on("close", (code, signal) => {
      const tail = this.stderrTail.trim().split("\n").slice(-3).join(" ").trim();
      this.fail(new Error(`codex app-server exited (${signal ?? `code ${code ?? "?"}`})${tail ? `: ${tail}` : ""}`));
    });
    const result = (await this.request("initialize", {
      clientInfo: { name: "luka_hub", title: "Luka Hub", version: this.opts.clientVersion ?? "0.1.0" },
      capabilities: null
    })) as Record<string, unknown>;
    this.cliVersion = typeof result?.userAgent === "string" ? /^[^/\s]+\/(\S+)/.exec(result.userAgent)?.[1] : undefined;
    this.notify("initialized");
    return result;
  }

  request(method: string, params?: unknown): Promise<unknown> {
    if (this.exitError) return Promise.reject(this.exitError);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new CodexRpcError(method, `no answer after ${this.opts.requestTimeoutMs ?? 60_000} ms`));
      }, this.opts.requestTimeoutMs ?? 60_000);
      timer.unref?.();
      this.pending.set(id, { method, resolve, reject, timer });
      this.write({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    });
  }

  notify(method: string, params?: unknown): void {
    this.write({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
  }

  close(): void {
    if (this.child && !this.exitError) killProcessTree(this.child);
    this.fail(new Error("codex app-server closed"));
  }

  private write(message: CodexRpcMessage): void {
    try {
      this.child?.stdin?.write(`${JSON.stringify(message)}\n`);
    } catch (err) {
      this.fail(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let newline: number;
    while ((newline = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message: CodexRpcMessage;
      try {
        message = JSON.parse(line) as CodexRpcMessage;
      } catch {
        continue;
      }
      this.dispatch(message);
    }
  }

  private dispatch(message: CodexRpcMessage): void {
    if (message.id !== undefined && message.method) {
      // A request from the server (an approval): always answer, or the turn hangs.
      let result: unknown;
      try {
        result = this.serverRequestHandler(message.method, message.params);
      } catch {
        result = undefined;
      }
      this.write(
        result === undefined
          ? { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `Luka Hub does not handle ${message.method}` } }
          : { jsonrpc: "2.0", id: message.id, result }
      );
      return;
    }
    if (message.id !== undefined) {
      const entry = this.pending.get(Number(message.id));
      if (!entry) return;
      this.pending.delete(Number(message.id));
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new CodexRpcError(entry.method, message.error.message ?? "error", message.error.code));
      else entry.resolve(message.result);
      return;
    }
    if (message.method) {
      for (const listener of this.listeners) listener(message.method, message.params);
    }
  }

  private fail(err: Error): void {
    if (this.exitError) return;
    this.exitError = err;
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
    for (const listener of this.exitListeners) listener(err);
    this.exitListeners.clear();
  }
}
